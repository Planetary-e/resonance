/** Real-store/public-runtime control. No sockets/HTTP; setup transport is explicitly synthetic. */
import { expect, it } from 'vitest';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2, generateSigningKeyPair, generateIdentity,
  generateRelationshipKeyMaterial, createAdmissionRequestBindingV2, createLeasedIndexGenerationIdV1,
  parseClientHeldFrameV1, OFFLINE_FETCH_FRAME_TYPE, OFFLINE_ACK_FETCH_FRAME_TYPE } from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createConfiguredAdmissionVerifier } from '@resonance/relay';
import { openManagedAdmissionWallet } from '../managed-admission-wallet.js';
import { ClientHeldRuntime, CLIENT_HELD_MIN_REFRESH_INTERVAL_MS, type ClientHeldTransportFactory } from '../client-held-runtime.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

it('separates a genuine paid sender ACK from unfunded fresh inbox coverage and restores exactly-once receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dec026-paid-coverage-'));
  const network = new MemoryClientHeldNetwork(join(root, 'relays'), () => now, 5);
  const wallets: Awaited<ReturnType<typeof openManagedAdmissionWallet>>[] = [];
  const verifiers: Awaited<ReturnType<typeof createConfiguredAdmissionVerifier>>[] = [];
  const running = new Set<ClientHeldRuntime>();
  let now = Date.now(), phase = 'setup';
  const counts: Record<string, { attempted: number; exhausted: number; accepted: number; returned: number }> = {};
  const ackBytes = new Set<string>(); let recipientAckCalls = 0, unexpectedAdmissionFailures = 0;
  const row = (method: string) => counts[phase+':'+method] ??= { attempted: 0, exhausted: 0, accepted: 0, returned: 0 };
  try {
    const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, { modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) });
    const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, 'paid-coverage-fixture', keys.privateKey, keys.publicKey);
    const der = Buffer.from(await crypto.subtle.exportKey('spki', keys.publicKey)).toString('base64');
    const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
    const scope = { issuer: 'paid-coverage-fixture', community: 'public', epoch: 'one' };
    const signing = generateSigningKeyPair(), authority = Buffer.from(signing.publicKey).toString('base64url');
    now = Date.now();
    const policy = await signAdmissionPolicy({ version: 1, kind: 'admission-policy', revision: 1,
      issuedAt: now-1000, expiresAt: now+86400000, activeKey: admissionKeyFingerprint(issuerPublicKey),
      keys: [{ profile: { version: 1, scope, issuerPublicKey, relayUrls: network.destinations.map(d => d.relayUrl) },
        notBefore: now-1000, issueUntil: now+3600000, spendUntil: now+7200000, retryUntil: now+86400000 }] }, authority, signing.secretKey);
    for (let i=0; i<5; i++) verifiers.push(await createConfiguredAdmissionVerifier({ directory: join(root,'verifier-'+i),
      authority, policy, encryptionKey: randomBytes(32), initialize: true }));
    for (const role of ['inbox', 'sender-ack']) {
      const wallet = await openManagedAdmissionWallet({ directory: join(root,role), encryptionKey: randomBytes(32) });
      wallets.push(wallet); await wallet.installPolicy(policy, authority);
    }
    let issuedInbox = 0;
    const issue = async (wallet: typeof wallets[number], count: number) => {
      const tokens: string[] = [];
      for (let i=0; i<count; i++) {
        const blind = await createBlindAdmissionRequestV2(scope, keys.publicKey);
        tokens.push(await blind.finalize(await issueBlindAdmissionRequestV2(issuer, blind.request)));
      }
      await wallet.importTokens(tokens);
      if (wallet === wallets[0]) issuedInbox += count;
    };
    await issue(wallets[0],1); await issue(wallets[1],5);
    const inventory = () => { const {available,reserved,total}=wallets[0].status(); return {available,reserved,total}; };
    const paid = async (index: number, request: unknown, ack: boolean) => {
      const c = row(ack ? 'sender-ack' : 'inbox'); c.attempted++;
      let admission;
      try { admission = wallets[ack ? 1 : 0].provider()({ relayUrl: network.destinations[index].relayUrl,
        action: 'mailbox-fetch', requestBinding: createAdmissionRequestBindingV2('mailbox-fetch', request) }); }
      catch (error) {
        if (!(error instanceof Error) || !error.message.includes('no unreserved tokens')) unexpectedAdmissionFailures++;
        c.exhausted++; throw error;
      }
      if (!admission) throw new Error('Configured admission capability required');
      parseClientHeldFrameV1(JSON.stringify({ type: ack ? OFFLINE_ACK_FETCH_FRAME_TYPE : OFFLINE_FETCH_FRAME_TYPE, request, admission }));
      const result = await verifiers[index].verifyAndSpend(admission, { action: 'mailbox-fetch',
        requestBinding: createAdmissionRequestBindingV2('mailbox-fetch', request), now });
      expect(result.status).toBe('accepted'); c.accepted++;
      return c;
    };
    const factory = (role: string): ClientHeldTransportFactory => (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      const index = network.destinations.findIndex(d => d.relayId === destination.relayId);
      return { ...client,
        async fetchOfflineDiscovery(request) {
          if (role !== 'requester') return client.fetchOfflineDiscovery(request);
          expect(request.createdAt <= now && now < request.expiresAt).toBe(true);
          const current = network.leased[index].currentByPublication(request.publicationId)!;
          expect(createLeasedIndexGenerationIdV1(current)).toBe(request.generationId);
          expect(network.mailboxes[index].isGenerationQuarantined(request.clientLeaseId,request.generationId)).toBe(false);
          const c = await paid(index,request,false);
          const result = await client.fetchOfflineDiscovery(request); c.returned += result.length; return result;
        },
        async fetchOfflineDiscoveryAck(request) {
          const c = role === 'requester' ? await paid(index,request,true) : undefined;
          const result = await client.fetchOfflineDiscoveryAck(request);
          if (c && result.status === 'acknowledged') c.returned++;
          return result;
        },
        async acknowledgeOfflineDiscovery(bytes) {
          if (role === 'requester') { recipientAckCalls++; ackBytes.add(bytes); }
          return client.acknowledgeOfflineDiscovery(bytes);
        },
      };
    };
    const requesterIdentity = generateIdentity();
    const start = async (role: string) => {
      const runtime = await ClientHeldRuntime.start({ directory: join(root,'runtime-'+role),
        identity: role === 'requester' ? requesterIdentity : generateIdentity(),
        admissionWallet: { provider: () => Object.assign(() => structuredClone(TEST_ADMISSION), { assertMaintenanceDestination: () => {} }) },
        transportFactory: factory(role), now: () => now, autoSchedule: false });
      running.add(runtime); return runtime;
    };
    const owner = await start('owner'); let requester = await start('requester');
    const DAY = CLIENT_HELD_MIN_REFRESH_INTERVAL_MS;
    const input = (itemType: 'need'|'offer') => ({ originalBytes: Buffer.from('paid-coverage-'+itemType), groupId: 'public', itemType,
      derivationId: 'fixture', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(7),
      selectedRelays: network.destinations, createdAt: now, expiresAt: now+7*DAY });
    const target = await owner.publish(input('offer')), source = await requester.publish(input('need'));
    const targetIndex = owner.currentIndex(target.publicationId)!, sourceIndex = requester.currentIndex(source.publicationId)!;
    const desktop = await import(join(__dirname,'../../../app/src/server/client-held-session.ts'));
    const payload = (index: typeof sourceIndex) => desktop.encodeDesktopRequest({ version: 1,
      kind: desktop.CLIENT_HELD_DESKTOP_REQUEST_KIND, matchId: desktop.newDesktopMatchId(), requesterIndex: index,
      relationship: desktop.publicRelationship(generateRelationshipKeyMaterial()), similarity: 1 });
    phase = 'spend-original-one-token';
    const initialReport = await requester.refreshMailboxes();
    expect(initialReport.errors).toEqual([]);
    expect(row('inbox')).toMatchObject({attempted:5,accepted:1,exhausted:4,returned:0});
    const exhausted = inventory(); expect(exhausted).toEqual({available:0,reserved:1,total:1});

    phase = 'prepare-independent-requests';
    const outgoing = await requester.requestOfflineDiscovery({index:targetIndex,destinations:network.destinations,
      payload:payload(sourceIndex),replyCapability:'reply',createdAt:now,expiresAt:now+DAY});
    await owner.refreshMailboxes();
    // Deliberately only one valid accepted resident front, permitted by this public runtime API.
    const incoming = await owner.requestOfflineDiscovery({index:sourceIndex,destinations:[network.destinations[4]],
      payload:payload(targetIndex),replyCapability:'reply',createdAt:now,expiresAt:now+DAY});
    const residentBefore = network.mailboxes.map(store => store.fetch(sourceIndex.mailbox.id,now).length);
    expect(residentBefore).toEqual([0,0,0,0,1]);
    expect(owner.listOfflineRequests().find(v => v.requestId === incoming.requestId)?.generations[0].receiptCount).toBe(1);

    phase = 'positive-ack-unfunded-inbox';
    const nominal = await requester.refreshMailboxes();
    expect(nominal.errors).toEqual([]);
    expect(requester.listOfflineRequests().find(v => v.requestId === outgoing.requestId)?.state).toBe('acknowledged');
    expect(row('sender-ack')).toMatchObject({attempted:5,accepted:5,exhausted:0,returned:1});
    expect(row('inbox')).toMatchObject({attempted:5,accepted:0,exhausted:5,returned:0});
    expect(requester.listOfflineInbox()).toHaveLength(0);
    expect(recipientAckCalls).toBe(0);
    expect(network.mailboxes.map(store => store.fetch(sourceIndex.mailbox.id,now).length)).toEqual(residentBefore);

    await issue(wallets[0],5);
    phase = 'restored-five-fresh-paid-reads';
    expect((await requester.refreshMailboxes()).errors).toEqual([]);
    expect(row('inbox')).toMatchObject({attempted:5,accepted:5,exhausted:0,returned:1});
    const inbox = requester.listOfflineInbox(); expect(inbox).toHaveLength(1);
    expect(inbox[0].requestId).toBe(incoming.requestId);
    const parsed = desktop.parseDesktopPayload(inbox[0].payload);
    expect(parsed.kind).toBe(desktop.CLIENT_HELD_DESKTOP_REQUEST_KIND);
    expect(desktop.desktopMatchSimilarity(sourceIndex,(parsed as any).requesterIndex,now)).toBe(1);
    expect(recipientAckCalls).toBe(1); expect(ackBytes.size).toBe(1);
    expect(network.mailboxes.map(store => store.fetch(sourceIndex.mailbox.id,now).length)).toEqual([0,0,0,0,0]);
    phase = 'stop-after-recovery';
    await requester.stop(); running.delete(requester);
    phase = 'restart-with-exhausted-wallet';
    requester = await start('requester');
    expect(row('inbox')).toMatchObject({attempted:5,accepted:0,exhausted:5,returned:0});
    expect(requester.listOfflineInbox()).toHaveLength(1);
    expect(requester.listOfflineRequests().find(v => v.requestId === outgoing.requestId)?.state).toBe('acknowledged');
    await issue(wallets[0],5);
    phase = 'restart-fully-paid-repeat';
    expect((await requester.refreshMailboxes()).errors).toEqual([]);
    expect(row('inbox')).toMatchObject({attempted:5,accepted:5,exhausted:0,returned:0});
    expect(requester.listOfflineInbox()).toHaveLength(1); expect(recipientAckCalls).toBe(1); expect(ackBytes.size).toBe(1);
    expect(unexpectedAdmissionFailures).toBe(0);
    if (process.env.DEC026_PAID_COVERAGE_OUTPUT) {
      const paths = ['packages/node/src/__tests__/paid-inbox-coverage.control.test.ts','packages/node/src/__tests__/fixtures/client-held-runtime-transport.ts',
        'packages/node/src/client-held-runtime.ts','packages/node/src/managed-admission-wallet.ts','packages/node/src/blind-admission-wallet.ts',
        'packages/relay/src/mailbox-generation-store.ts','packages/app/src/server/client-held-session.ts'];
      writeFileSync(process.env.DEC026_PAID_COVERAGE_OUTPUT,JSON.stringify({ kind:'real-store-paid-inbox-coverage',qualified:false,
        boundary:'Actual public ClientHeldRuntime and encrypted local stores; five real LeasedIndexStores/MailboxGenerationStores; in-memory transport. Requester inbox and sender-ACK fetches use genuine configured-wallet capabilities and independent configured verifiers. Setup publications/deposits and owner receive use synthetic admission fixture; no real relay handler, HTTP, WSS, packets or deadline qualification.',
        unexpectedAdmissionFailures,independentValidResidentFronts:1,residentBefore,spentOneTokenWallet:exhausted,counts,
        nominalStatusErrors:nominal.errors.length,originalSenderAckDurable:true,unrelatedInboxVisibleWithoutFunds:false,
        restoredDurableInboxRows:1,recipientAckTransmissions:recipientAckCalls,distinctRecipientAckBytes:ackBytes.size,
        survivesRequesterRestart:true,issuedInboxTokens:issuedInbox,finalInboxInventory:inventory(),issuedSeparateSenderAckTokens:5,
        authorizationRestoration:'Explicitly issued/imported5 fresh tokens before each complete recovery/repeat pass; same issuer/policy/wallet, no reused binding or implicit refill.',
        source:paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')})) },null,2)+'\n',{flag:'wx'});
    }
  } finally {
    await Promise.allSettled([...running].map(runtime => runtime.stop()));
    for(const wallet of wallets)wallet.close();
    for(const verifier of verifiers){await verifier.drainPolicyObservations();verifier.close();}
    rmSync(root,{recursive:true,force:true});
  }
},60000);

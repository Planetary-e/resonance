/** Bound a recovery-price sample on the stock cold two-hop path with five destination descriptors. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import {
  createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1,
  generateOriginalCommitmentKeyV1, serializeLeasedIndexOperationV1, createOfflineFetchRequestV1,
  createOfflineAckFetchRequestV1,
} from '../packages/core/src/index.js';
import { createRelayServer } from '../packages/relay/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { createRelayClient } from '../packages/node/src/relay-client.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { openFixtureRpcProxy } from './dec026-feed-rpc-proxy.js';

import { installGapPriceCarrier } from './dec026-gap-price-carrier.js';

const compact = process.argv[2] === '--compact';
assert.equal(process.argv.length, compact ? 3 : 2);
const carrier = compact ? installGapPriceCarrier() : undefined;
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const directory = mkdtempSync(join(tmpdir(), 'dec026-gap-price-'));
const tlsFile = (name: string) => readFileSync(join('packages/relay/src/__tests__/fixtures/tls', name));
const trusted = getCACertificates('default');
setDefaultCACertificates([...trusted, tlsFile('test-ca.crt').toString()]);
const write = process.stdout.write;
process.stdout.write = (() => true) as typeof write;
const keys = generateLeasedIndexKeyMaterialV1();
const initial = Date.now();
const index = createLeasedIndexV1({
  leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
  derivationId: 'gap-read-price', fingerprintEpoch: 'pilot-static-v1', fingerprint: randomBytes(64),
  originalCommitment: createOriginalCommitmentV1(randomBytes(32), generateOriginalCommitmentKeyV1()),
  createdAt: initial - 1000, expiresAt: initial + 600000,
}, keys);
const walletPath = (label: string) => ({ path: join(directory, label), encryptionKey: randomBytes(32) });
const ownerPath = walletPath('owner'), senderPath = walletPath('sender');
const owner = OfflineRequestStore.open(ownerPath), sender = OfflineRequestStore.open(senderPath);
owner.retainGeneration(index, keys);
const relays: ReturnType<typeof createRelayServer>[] = [];
const proxies: Awaited<ReturnType<typeof openFixtureRpcProxy>>[] = [];
let funding: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
const rows: {phase: string; elapsedMs: number}[] = [];
type Client = ReturnType<typeof createRelayClient>;
async function call<T>(phase: string, payer: 'sender' | 'owner', op: (client: Client) => Promise<T>) {
  carrier?.phase(phase);
  for (const proxy of proxies) proxy.phase(phase);
  const started = performance.now();
  const client = createRelayClient({
    relayUrl: proxies[5].endpoint, privateEntryUrls: [proxies[0].endpoint], fallbackUrls: [],
    admissionCapabilityProvider: payer === 'sender' ? funding!.senderProvider : funding!.receiverProvider,
  });
  try {
    const result = await op(client);
    const elapsedMs = performance.now() - started;
    assert(elapsedMs < 10000, 'original single RPC deadline');
    rows.push({ phase, elapsedMs });
    return result;
  } finally { client.disconnect(); }
}
function query() {
  const now = Date.now();
  return createOfflineFetchRequestV1({ index, createdAt: now, expiresAt: now + 10000 }, keys);
}
try {
  for (let i = 0; i < 6; i++) {
    const host = i === 0 ? '127.0.0.1' : '::1';
    const proxy = await openFixtureRpcProxy(host);
    proxies.push(proxy);
    const persistDir = join(directory, 'relay' + i);
    if (i === 5) {
      const leased = new LeasedIndexStore();
      assert.equal(leased.apply(serializeLeasedIndexOperationV1(index), Date.now()).status, 'accepted');
      leased.save(join(persistDir, 'client-held'));
      funding = await createHandoffAdmission(join(directory, 'paid'), proxy.endpoint, 4);
    }
    const relay = createRelayServer({
      host, port: 0, persistDir, identityPassphrase: 'isolated recovery pricing',
      tls: {cert: tlsFile('localhost.crt'), key: tlsFile('localhost.key')},
      admissionVerifier: i === 5 ? funding!.destinationVerifier : undefined,
      relayDiscovery: { endpoints: [proxy.endpoint], reachability: 'direct', supportedGroups: ['public'],
        storage: {capacityBytes: 1000000, availableBytes: 900000} },
    });
    relays.push(relay);
    await relay.start();
    proxy.forward(relay.getListeningPort()!);
  }
  for (const relay of relays.slice(1)) assert.equal(relays[0].observeRelayDescriptor(relay.getRelayDescriptor()!), 'accepted');
  const empty = await call('empty', 'owner', client => client.fetchOfflineDiscovery(query()));
  assert.equal(empty.length, 0);
  const destination = { relayId: relays[5].getRelayDescriptor()!.relayId, relayUrl: proxies[5].endpoint };
  const admitted = performance.now();
  const made = sender.createDeposit({
    index, requestNonce: randomBytes(16), payload: 'bounded recovery sample', replyCapability: 'bounded reply',
    createdAt: Date.now(), expiresAt: Date.now() + 60000, destinations: [destination],
    reserveAdmission: r => funding!.senderProvider({relayUrl: r.relayUrl, action: 'mailbox-deposit', requestBinding: r.requestBinding}),
  });
  const send = sender.beginSend(made.requestId, made.generationId);
  const deposited = await call('deposit', 'sender', client => client.depositOfflineDiscoveryReserved(send.depositBytes,
    sender.reservationFor(made.requestId, made.generationId, destination.relayId, destination.relayUrl)));
  assert(deposited.status === 'stored' && deposited.receipt);
  sender.recordReceipt(made.requestId, deposited.receipt);
  const records = await call('nonempty', 'owner', client => client.fetchOfflineDiscovery(query()));
  assert.deepEqual(records, [send.depositBytes]);
  const received = owner.receive(records[0], Date.now(), destination);
  const ack = await call('ackWrite', 'owner', client => client.acknowledgeOfflineDiscovery(received.ackBytes));
  assert.equal(ack.status, 'ok');
  owner.markAcknowledged(received.ackBytes);
  const outbox = sender.listOutbox().find(row => row.requestId === made.requestId)!;
  const secretKey = Buffer.from(outbox.senderSecretKey, 'base64url');
  const ackQuery = createOfflineAckFetchRequestV1({
    offlineRequestId: made.requestId, clientLeaseId: outbox.clientLeaseId, generationId: made.generationId,
    createdAt: Date.now(), expiresAt: Date.now() + Math.max(1, Math.floor(10000 - (performance.now() - admitted))),
  }, {secretKey, publicKey: secretKey.subarray(32)});
  const proof = await call('ackRead', 'sender', client => client.fetchOfflineDiscoveryAck(ackQuery));
  assert(proof.status === 'acknowledged' && proof.ackBytes === received.ackBytes);
  sender.recordGenerationAck(made.requestId, proof.ackBytes);
  assert(performance.now() - admitted < 10000);
  owner.close(); sender.close();
  const checkOwner = OfflineRequestStore.open(ownerPath), checkSender = OfflineRequestStore.open(senderPath);
  try {
    assert.equal(checkOwner.listInbox().length, 1);
    assert.equal(checkOwner.pendingAcks().length, 0);
    const record = checkSender.listOutbox()[0];
    assert(record.state === 'acknowledged' && record.generations[0].ackBytes === proof.ackBytes);
  } finally { checkOwner.close(); checkSender.close(); }
  const streams = (await Promise.all(proxies.map(async (p, role) => (await p.audit(false)).map(row => ({role,...row}))))).flat();
  const phases = rows.map(row => {
    const selected = streams.filter(stream => stream.phase === row.phase);
    assert(selected.length === 5 && selected.every(stream => stream.independentlyClosed));
    const sum = (role: number) => selected.filter(s => s.role === role).reduce((total, s) => total + s.up + s.down, 0);
    assert(selected.every(s => s.role === 0 || s.role === 5));
    return {...row, connections: selected.length, clientEntryBytes: sum(0), entryFrontBytes: sum(5),
      encryptedTcpBytes: sum(0) + sum(5), strictCloseFailures: selected.filter(s => !s.naturalClosePass).length};
  });
  assert.equal(streams.length, phases.length * 5);
  assert.deepEqual(funding!.stats(), {'mailbox-fetch:accepted': 3, 'mailbox-deposit:accepted': 1});
  const restored = carrier?.counts();
  if (compact) assert.deepEqual(restored, Object.fromEntries(rows.map(row => [row.phase, 4])));
  const result = {qualified: false, carrier: compact ? 'RSC1' : 'stock text', restored, phases, admissions: funding!.stats(), exactProofReopened: true,
    sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')};
  write.call(process.stdout, JSON.stringify(result, null, 2) + '\n');
} finally {
  carrier?.close();
  owner.close(); sender.close();
  for (const relay of relays.reverse()) await relay.stop({graceful: false});
  for (const proxy of proxies) await proxy.close();
  await funding?.close();
  setDefaultCACertificates(trusted);
  process.stdout.write = write;
  rmSync(directory, { recursive: true, force: true });
}

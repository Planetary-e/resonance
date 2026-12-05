/** Offline transcript experiment, deliberately NOT an implemented wire protocol. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Sender, Receiver } from 'ws';
import { Aes128Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { generateIdentity, sign, verify, createRelayDescriptorV1, generateRelayTransportKeyV1,
  isRelayDescriptorActiveV1, isRelayTransportKeyActiveV1, MAX_PRIVATE_DISCOVERY_FRAME_BYTES, type Identity, type RelayDescriptorV1,
  type RelayTransportKeyMaterialV1 } from '@resonance/core';
import { verifyPrivateDestinationAddressV1 } from '../packages/node/src/private-destination-dns.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';

const DOMAIN = 'DEC026-OFFLINE-ONLY-NOT-WIRE-route-proof-v0';
const ORIGINAL_DEADLINE_MODE = process.env.DEC026_OFFLINE_CONFIRMATION_ORIGINAL_DEADLINE === '1';
const WINDOW = ORIGINAL_DEADLINE_MODE ? 10000 : 5000, now = 1_800_000_000_100;
const suite = new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const hash = (value: unknown) => createHash('sha256').update(bytes(value)).digest('base64url');
const nonce = (n = 16) => randomBytes(n).toString('base64url');
const blank = '0'.repeat(43);
const assertions: string[] = [];
function check(value: unknown, label: string) { assert(value, label); assertions.push(label); }
function rejects(work: () => unknown, label: string) { assert.throws(work); assertions.push(label); }
interface PublicState { role: number; descriptor: RelayDescriptorV1; key: RelayTransportKeyMaterialV1['attestation']; endpoint: string }
interface Socket { nonce: string; peer: string; open: boolean }
interface Request { wire: any[]; secretHash: string; expected: PublicState; selected: string }
interface Grant { socket: Socket; digest: string; until: number; epoch: number; used: boolean }
function digest(state: PublicState) { return hash([state.role, state.descriptor, state.key, state.endpoint]); }
function current(state: PublicState, at: number) {
  return isRelayDescriptorActiveV1(state.descriptor, at) && isRelayTransportKeyActiveV1(state.key, at)
    && state.descriptor.relayId === state.key.relayId && state.descriptor.endpoints.includes(state.endpoint)
    && state.descriptor.reachability === 'direct'
    && (state.role === 0 ? state.descriptor.capabilities.forwardsQueries : state.descriptor.capabilities.storesMailboxes);
}
class Relay {
  readonly identity = generateIdentity();
  material!: RelayTransportKeyMaterialV1;
  public!: PublicState;
  epoch = 0; enabled = true; possessesKey = true;
  readonly grants = new Map<string, Grant>();
  readonly seen = new Map<string, number>();
  constructor(readonly role: number, readonly endpoint: string, readonly capacity = 64) {}
  async init() {
    this.material = await generateRelayTransportKeyV1(this.identity, now - 1000);
    this.public = { role: this.role, key: this.material.attestation, endpoint: this.endpoint,
      descriptor: createRelayDescriptorV1({ sequence: 1, endpoints: [this.endpoint], reachability: 'direct',
        capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: true, replicaExchange: true },
        supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now - 1000, expiresAt: now + 60_000 }, this.identity) };
    return this;
  }
  socket(peer: string): Socket { return { nonce: nonce(), peer, open: true }; }
  async prove(q: any[], socket: Socket, at = now) {
    assert(bytes(q).length <= MAX_PRIVATE_DISCOVERY_FRAME_BYTES, 'Unchanged discovery frame cap');
    const qhash = hash(q), expiry = q[3];
    for (const [id, grant] of this.grants) if (at >= grant.until) this.grants.delete(id);
    for (const [id, end] of this.seen) if (at >= end) this.seen.delete(id);
    let status = 0, proof = blank;
    if (!socket.open || q.length !== 7 || q[0] !== 0 || q[1] !== this.role || q[4] !== socket.peer || !Number.isSafeInteger(expiry)
      || at < expiry - WINDOW || at >= expiry || !current(this.public, at)) status = 1;
    else if (!this.enabled) status = 2;
    else if (this.seen.has(qhash)) status = 3;
    else if (this.grants.size >= this.capacity || this.seen.size >= this.capacity) status = 4;
    else {
      this.seen.set(qhash, expiry);
      try {
        if (!this.possessesKey) throw Error('Private key unavailable');
        const receiver = await suite.createRecipientContext({ recipientKey: this.material.privateKey,
          enc: Buffer.from(q[5], 'base64url'), info: Buffer.from(DOMAIN) });
        proof = createHash('sha256').update(new Uint8Array(await receiver.open(Buffer.from(q[6], 'base64url'), bytes(q.slice(0, 5))))).digest('base64url');
      } catch { status = 5; }
    }
    const id = nonce();
    if (status === 0) this.grants.set(id, { socket, digest: digest(this.public), until: expiry, epoch: this.epoch, used: false });
    // Constant field widths for success/deny: no conditional full descriptor.
    const body = [0, this.role, qhash, socket.nonce, id, expiry, digest(this.public), status, proof];
    return [...body, Buffer.from(sign(bytes([DOMAIN, body]), this.identity.secretKey)).toString('base64url')];
  }
  consume(id: string, socket: Socket, at = now): boolean {
    const grant = this.grants.get(id);
    if (!grant || grant.used || grant.socket !== socket || !socket.open || at >= grant.until || at < grant.until - WINDOW
      || !this.enabled || !this.possessesKey || grant.epoch !== this.epoch || grant.digest !== digest(this.public) || !current(this.public, at)) return false;
    grant.used = true; return true;
  }
  revoke() { this.enabled = false; this.epoch++; }
}
async function challenge(expected: PublicState, selected: PublicState, roster: Map<string, string>, at = now): Promise<Request> {
  assert(roster.get(expected.endpoint) === expected.descriptor.relayId && roster.get(selected.endpoint) === selected.descriptor.relayId && expected.role !== selected.role, 'Exact configured endpoint is not in the local authorized roster');
  assert(current(expected, at), 'Inactive cached descriptor/key');
  const expiry = Math.min(ORIGINAL_DEADLINE_MODE ? now + 10000 : (Math.floor(at / WINDOW) + 1) * WINDOW, expected.descriptor.expiresAt, expected.key.expiresAt);
  assert(expiry > at, 'Original operation or route expiry elapsed');
  const secret = randomBytes(32);
  const wire: any[] = [0, expected.role, nonce(), expiry, selected.descriptor.relayId];
  const recipientPublicKey = await suite.kem.deserializePublicKey(Buffer.from(expected.key.publicKey, 'base64'));
  const sender = await suite.createSenderContext({ recipientPublicKey, info: Buffer.from(DOMAIN) });
  const cipher = await sender.seal(secret, bytes(wire));
  wire.push(Buffer.from(sender.enc).toString('base64url'), Buffer.from(cipher).toString('base64url'));
  return { wire, secretHash: createHash('sha256').update(secret).digest('base64url'), expected, selected: selected.descriptor.relayId };
}
function accept(request: Request, response: any[], _ignoredIdentity: Identity, socketNonce?: string, at = now): string {
  assert(current(request.expected,at), 'Cached route expired before actual validation');
  assert(response.length === 10 && response[0] === 0 && response[1] === request.expected.role && response[2] === hash(request.wire), 'Wrong challenge/audience/role');
  assert(verify(bytes([DOMAIN, response.slice(0, 9)]), Buffer.from(response[9], 'base64url'), Buffer.from(request.expected.descriptor.relayKey, 'base64')), 'Wrong relay signing key');
  assert(response[5] === request.wire[3] && at >= response[5] - WINDOW && at < response[5], 'Proof expired/outside fixed window');
  assert(response[6] === digest(request.expected) && response[7] === 0 && response[8] === request.secretHash, 'Mismatch/denial/private-key proof failed');
  if (socketNonce !== undefined) assert(response[3] === socketNonce, 'Other actual connection');
  return response[4];
}
async function roundtrip(value:unknown,masked:boolean) {
 const data=bytes(value); const frames=(Sender as any).frame(data,{fin:true,opcode:1,mask:masked,readOnly:true,rsv1:false});
 const receiver=new (Receiver as any)({isServer:masked,maxPayload:MAX_PRIVATE_DISCOVERY_FRAME_BYTES});
 await new Promise<void>((resolve,reject)=>{
  receiver.once('error',reject);receiver.once('message',(message:Buffer)=>{try{assert(message.equals(data));resolve();}catch(error){reject(error);}});
  receiver.write(Buffer.concat(frames.map((frame:Buffer|string)=>Buffer.from(frame))));
 });receiver.end();
}
function framed(value: unknown, masked: boolean) {
  const data = bytes(value);
  const frames = (Sender as any).frame(data, { fin: true, opcode: 1, mask: masked, readOnly: true, rsv1: false });
  return { dataBytes: data.length, websocketBytes: frames.reduce((sum: number, frame: Buffer | string) => sum + Buffer.byteLength(frame), 0) };
}
const entry = await new Relay(0, 'wss://127.0.0.1:19001/').init();
const destination = await new Relay(1, 'wss://[::1]:19002/').init();
const roster = new Map([[entry.endpoint, entry.identity.did], [destination.endpoint, destination.identity.did]]);
const eSocket = entry.socket(destination.identity.did), dSocket = destination.socket(entry.identity.did);
const e = await challenge(entry.public, destination.public, roster), d = await challenge(destination.public, entry.public, roster);
const ep = await entry.prove(e.wire, eSocket), dp = await destination.prove(d.wire, dSocket);
const eg = accept(e, ep, entry.identity, eSocket.nonce), dg = accept(d, dp, destination.identity, dSocket.nonce);
check(entry.consume(eg, eSocket) && destination.consume(dg, dSocket), 'positive: both actual connections grant exactly one dispatch');
check(!entry.consume(eg, eSocket), 'used grant cannot be replayed');
check(e.wire[2] !== d.wire[2] && e.wire[5] !== d.wire[5], 'hop challenges and HPKE ephemeral keys are independent');
const another = await challenge(destination.public, entry.public, roster);
rejects(() => accept(another, dp, destination.identity), 'stale intermediary proof fails fresh challenge');
rejects(() => accept(d, ep, destination.identity), 'entry proof cannot impersonate destination');
const forged = [...dp]; forged[9] = Buffer.from(sign(bytes([DOMAIN, forged.slice(0,9)]), entry.identity.secretKey)).toString('base64url');
rejects(() => accept(d, forged, destination.identity), 'malicious intermediary cannot sign as destination');
rejects(() => accept(d, dp, destination.identity, nonce()), 'known actual connection nonce mismatch fails');
rejects(() => accept(d, dp, destination.identity, undefined, d.wire[3]), 'exact fixed-window expiry rejects proof');
rejects(() => accept(d, dp, destination.identity, undefined, d.wire[3] - WINDOW - 1), 'future-window replay rejects proof');
const replay = await destination.prove(d.wire, dSocket);
rejects(() => accept(d, replay, destination.identity), 'server refuses same challenge replay within window');
const fresh = await challenge(destination.public, entry.public, roster), freshProof = await destination.prove(fresh.wire, dSocket);
const grant = accept(fresh, freshProof, destination.identity);
check(!destination.consume(grant, destination.socket(entry.identity.did)), 'fresh proof cannot transfer to another destination socket');
destination.revoke(); check(!destination.consume(grant, dSocket), 'revocation between proof and dispatch refuses grant');
check(accept(fresh,freshProof,destination.identity)===grant,'counterexample: previously signed proof remains client-valid after unobserved revocation');
const deniedRequest = await challenge(destination.public, entry.public, roster);
const denied = await destination.prove(deniedRequest.wire, dSocket);
check(denied[7] !== 0, 'revoked role denies before granting'); destination.enabled = true;
const cached = structuredClone(destination.public);
destination.material = await generateRelayTransportKeyV1(destination.identity, now);
destination.public = { ...destination.public, key: destination.material.attestation };
const rotationRequest = await challenge(cached, entry.public, roster);
const rotation = await destination.prove(rotationRequest.wire, dSocket);
rejects(() => accept(rotationRequest, rotation, destination.identity), 'rotated current key cannot satisfy retained old expectation');
check(isRelayTransportKeyActiveV1(cached.key, now), 'rotation negative retains time-active historical public key');
destination.public = cached; destination.possessesKey = false;
const lost = await challenge(cached, entry.public, roster), lostProof = await destination.prove(lost.wire, dSocket);
rejects(() => accept(lost, lostProof, destination.identity), 'identity signature without actual retained HPKE private key cannot prove key possession');
destination.possessesKey = true;
const original = structuredClone(entry.public);
entry.public = { ...entry.public, endpoint: 'wss://127.0.0.1:19003/', descriptor: createRelayDescriptorV1({ ...entry.public.descriptor, sequence: 2, endpoints: ['wss://127.0.0.1:19003/'], issuedAt: now }, entry.identity) };
const replacementRequest = await challenge(original, destination.public, roster);
const replaced = await entry.prove(replacementRequest.wire, eSocket);
rejects(() => accept(replacementRequest, replaced, entry.identity), 'endpoint replacement denies old exact endpoint'); entry.public = original;
const wrongRole = await challenge(entry.public, destination.public, roster); wrongRole.wire[1] = 1;
const wrongRoleProof = await entry.prove(wrongRole.wire, eSocket);
rejects(() => accept(wrongRole, wrongRoleProof, entry.identity), 'role substitution breaks transcript');
const noRoster = new Map<string,string>(); let rosterRejected=false;
try { await challenge(entry.public, destination.public, noRoster); } catch { rosterRejected=true; }
check(rosterRejected, 'unconfigured target cannot inherit a scope');
const limited = await new Relay(1, destination.endpoint, 1).init(); const ls = limited.socket(entry.identity.did);
const limitedRoster = new Map(roster).set(limited.endpoint,limited.identity.did);
const l1 = await challenge(limited.public, entry.public, limitedRoster); accept(l1, await limited.prove(l1.wire,ls),limited.identity);
const l2 = await challenge(limited.public, entry.public, limitedRoster); const full = await limited.prove(l2.wire,ls);
rejects(() => accept(l2,full,limited.identity), 'grant capacity fails closed without eviction/reuse');

const metadataRelay = await new Relay(1,destination.endpoint).init();
const metadataRoster = new Map(roster).set(metadataRelay.endpoint,metadataRelay.identity.did);
const beforeMetadata = structuredClone(metadataRelay.public), metadataSocket = metadataRelay.socket(entry.identity.did);
const beforeRequest = await challenge(beforeMetadata,entry.public,metadataRoster);
metadataRelay.public = { ...metadataRelay.public, descriptor: createRelayDescriptorV1({ ...metadataRelay.public.descriptor,
  sequence:2, issuedAt:now, storage:{capacityBytes:1_000_000,availableBytes:0} },metadataRelay.identity) };
const metadataProof = await metadataRelay.prove(beforeRequest.wire,metadataSocket);
check(metadataProof[7]===0 && metadataProof[8]===beforeRequest.secretHash, 'changed storage counterexample still has a valid live-key proof');
rejects(()=>accept(beforeRequest,metadataProof,metadataRelay.identity), 'client rejects changed signed metadata despite live-key proof');
const currentRequest = await challenge(metadataRelay.public,entry.public,metadataRoster);
const currentProof = await metadataRelay.prove(currentRequest.wire,metadataSocket);
const currentGrant=accept(currentRequest,currentProof,metadataRelay.identity);
metadataRelay.public={...metadataRelay.public,descriptor:createRelayDescriptorV1({...metadataRelay.public.descriptor,sequence:3,issuedAt:now,
 capabilities:{...metadataRelay.public.descriptor.capabilities,storesMailboxes:false}},metadataRelay.identity)};
check(!metadataRelay.consume(currentGrant,metadataSocket),'role withdrawal invalidates a still-unexpired grant');
const alien=await new Relay(1,destination.endpoint).init();
const alienProof=await alien.prove(d.wire,alien.socket(entry.identity.did));
rejects(()=>accept(d,alienProof,alien.identity),'same endpoint replacement cannot change the pinned relay identity');
const closedRequest=await challenge(entry.public,destination.public,roster);const closed=entry.socket(destination.identity.did);
const closedProof=await entry.prove(closedRequest.wire,closed), closedGrant=accept(closedRequest,closedProof,entry.identity);closed.open=false;
check(!entry.consume(closedGrant,closed),'closed socket cannot use its own previously valid grant');

const oversized = structuredClone(e.wire);oversized[2]='x'.repeat(MAX_PRIVATE_DISCOVERY_FRAME_BYTES+1);
let oversizedRejected=false;try{await entry.prove(oversized,eSocket);}catch{oversizedRejected=true;}check(oversizedRejected,'unchanged frame cap rejects oversized challenge before proof generation');


const malicious = await new Relay(1,destination.endpoint).init(), maliciousRoster=new Map(roster).set(destination.endpoint,'pending');
maliciousRoster.set(destination.endpoint,malicious.identity.did);
const maliciousRequest=await challenge(malicious.public,entry.public,maliciousRoster), maliciousSocket=malicious.socket(entry.identity.did);
malicious.revoke(); malicious.enabled=true; // Deliberately dishonest authorized signer ignores local revocation.
const maliciousProof=await malicious.prove(maliciousRequest.wire,maliciousSocket); malicious.enabled=false;
check(!!accept(maliciousRequest,maliciousProof,malicious.identity),'counterexample: live authorized signer can claim fresh allowed state despite its undisclosed revocation');

const originalDate = Date.now; let clock = now;
try {
 Date.now=()=>clock; const limiter=new RateLimiter();
 for(let i=0;i<20;i++) check([limiter.check('one-source','discovery'),limiter.check('one-source','discovery'),limiter.check('one-source','discovery')].every(Boolean), `fixed-window: complete entry proof+app charge ${i+1}`);
 check(!limiter.check('one-source','discovery'),'fixed-window: 21st complete entry RPC cannot bypass 60 gate');
 for(let i=0;i<59;i++) limiter.check('partial-source','discovery');
 check(limiter.check('partial-source','discovery')&&!limiter.check('partial-source','discovery')&&!limiter.check('partial-source','discovery'),'partial proof failure retains its already consumed per-frame charge');
 clock=now+60000; check(!limiter.check('one-source','discovery'),'inclusive exact rate-window boundary does not reset');
 clock++; check(limiter.check('one-source','discovery'),'first millisecond after rate window restores allowance');
} finally { Date.now=originalDate; }
const originalDeadline = now + 10000;
const lateRequest=await challenge(entry.public,destination.public,roster,now+9000);
const lateProof=await entry.prove(lateRequest.wire,eSocket,now+9000);
check(lateRequest.wire[3]<=originalDeadline&&!!accept(lateRequest,lateProof,entry.identity,undefined,now+9000),'late fresh confirmation preserves original operation deadline');
check(!entry.consume(lateProof[4],eSocket,originalDeadline),'late confirmation cannot extend dispatch beyond original deadline');
check(now + 9000 + 2000 > originalDeadline, 'mismatch+refresh cannot reset original ten-second deadline');

const routedChallenge = [0, destination.endpoint, d.wire];
const forwardBody = [0, hash(d.wire), eSocket.nonce, dSocket.nonce, hash(destination.endpoint), '::1', hash(dp), d.wire[3]];
const forwardSignature = Buffer.from(sign(bytes([DOMAIN, 'forward', forwardBody]), entry.identity.secretKey)).toString('base64url');
const routedProof = [forwardBody, forwardSignature, dp];
function acceptForward(request: Request, response: any[], entryState: PublicState, entryNonce: string, at=now): any[] {
 const [body,signature,destinationProof]=response;
 assert(verify(bytes([DOMAIN,'forward',body]),Buffer.from(signature,'base64url'),Buffer.from(entryState.descriptor.relayKey,'base64')),'Wrong forwarding relay signature');
 assert(body[0]===0&&body[1]===hash(request.wire)&&body[2]===entryNonce&&body[3]===destinationProof[3]
  &&body[4]===hash(request.expected.endpoint)&&body[6]===hash(destinationProof)&&body[7]===request.wire[3]&&at<body[7], 'Wrong exact forwarding connection/endpoint/deadline');
 return destinationProof;
}
check(acceptForward(d,routedProof,entry.public,eSocket.nonce)===dp,'entry signs the exact routed endpoint, observed address and both connection nonces');
await verifyPrivateDestinationAddressV1(destination.endpoint,forwardBody[5] as string,'127.0.0.1');
assertions.push('actual-source independent destination address/domain check accepts literal pair without DNS traffic');
let badDns=false;try{await verifyPrivateDestinationAddressV1(destination.endpoint,'127.0.0.1','127.0.0.1');}catch{badDns=true;}
check(badDns,'wrong reported destination address/domain fails independent check');
const staleForward=structuredClone(routedProof);staleForward[0][1]=hash(another.wire);
rejects(()=>acceptForward(d,staleForward,entry.public,eSocket.nonce),'intermediary cannot alter its signed observed-forward binding');
rejects(()=>acceptForward(another,routedProof,entry.public,eSocket.nonce),'old intermediary wrapper cannot satisfy a new destination challenge');
const changedTarget=structuredClone(routedProof);changedTarget[0][4]=hash('wss://[::1]:19003/');
rejects(()=>acceptForward(d,changedTarget,entry.public,eSocket.nonce),'signed exact target cannot be silently replaced');
const owner={active:true,epoch:0,permission:true};const ownerEpoch=owner.epoch;
const localDispatchAllowed=(at=now)=>owner.active&&owner.permission&&owner.epoch===ownerEpoch&&at<originalDeadline;
check(localDispatchAllowed(),'fresh proof still requires separately active local permission');owner.permission=false;
check(!localDispatchAllowed(),'unchanged proof never restores withdrawn local permission');owner.permission=true;owner.epoch++;
check(!localDispatchAllowed(),'rebind fences an old locally held grant');owner.epoch=ownerEpoch;
check(!localDispatchAllowed(originalDeadline)&&!localDispatchAllowed(now+11000),'original deadline rejects dispatch after mismatch+refresh without resetting budget');

const rawProofRows = [
 {name:'entry challenge',copies:1,masked:true,value:e.wire}, {name:'entry proof',copies:1,masked:false,value:ep},
 {name:'routed destination challenge C-E',copies:1,masked:true,value:routedChallenge},
 {name:'destination challenge E-D',copies:1,masked:true,value:d.wire}, {name:'destination proof D-E',copies:1,masked:false,value:dp},
 {name:'attested destination proof E-C',copies:1,masked:false,value:routedProof},
];
for(const row of rawProofRows){await roundtrip(row.value,row.masked);check(framed(row.value,row.masked).dataBytes<=MAX_PRIVATE_DISCOVERY_FRAME_BYTES,`${row.name}: actual WS parse/mask/frame ceiling`);}
const proofRows=rawProofRows.map(({value,...row})=>({...row,...framed(value,row.masked)}));
const proofData = proofRows.reduce((n,r)=>n+r.dataBytes*r.copies,0), proofWs=proofRows.reduce((n,r)=>n+r.websocketBytes*r.copies,0);
const grantCarrier = Buffer.byteLength(JSON.stringify({g:[eg,dg]}))-1 + Buffer.byteLength(JSON.stringify({g:dg}))-1;
check(framed(ep,false).dataBytes === framed(denied,false).dataBytes, 'success/deny proof bodies have equal field widths');
check(proofWs+grantCarrier < 4264, 'measured signed proof+real WS frames+grant carriers under optimistic per-RPC ceiling');
const offlineInput='docs/handover/2026-12-05/dec026-route-metadata-control/offline.json';
const prior=JSON.parse(readFileSync(offlineInput,'utf8')); const available=prior.budget.availableForDiscoveryOrProof, rpcs=prior.budget.privateRPCs;
const counted=proofWs+grantCarrier+12; // worst WS header-width growth for two modified application request frames.
const reserve=available-counted*rpcs;
const setupInput='docs/evals/dec026-wss-setup-control-2026-12-05.json';
const measuredSetup=JSON.parse(readFileSync(setupInput,'utf8')).rows.filter((row:any)=>['private-entry-request','destination-forward'].includes(row.phase)).reduce((sum:number,row:any)=>sum+row.setupBytes,0);
const endpointSensitivity=[128,512,1024,2048].map(length=>{
 const endpoint='wss://relay.example.test/'+'a'.repeat(length-'wss://relay.example.test/'.length);
 const delta=framed([0,endpoint,d.wire],true).websocketBytes-framed(routedChallenge,true).websocketBytes;
 return {configuredDestinationEndpointBytes:Buffer.byteLength(endpoint),bytesPerRpcBeforeTlsIp:counted+delta,
 remainingBeforeTlsIpColdMisses:available-(counted+delta)*rpcs};
});
const require=createRequire(import.meta.url), wsPackage=require.resolve('ws/package.json');
const framerSource=join(dirname(wsPackage),'lib','sender.js');
const framer={packageVersion:JSON.parse(readFileSync(wsPackage,'utf8')).version,
 senderSourceSha256:createHash('sha256').update(readFileSync(framerSource)).digest('hex'),
 caveat:'Installed host framer provenance, not a claim that host dependency closure equals the patched Linux candidate image.'};
const retranscript = await challenge(entry.public,destination.public,roster);
check(retranscript.wire[2]!==e.wire[2]&&retranscript.wire[5]!==e.wire[5], 'second operation has no repeated client nonce or ephemeral encapsulation');
console.log(JSON.stringify({kind:'offline-not-wire-compact-route-confirmation',implementedProtocol:false,productionChanges:0,networkSockets:0,expiryMode:ORIGINAL_DEADLINE_MODE?'original-operation-deadline':'calendar-five-second-experiment',transcriptWindowMs:WINDOW,maximumExistingDiscoveryFrameBytes:MAX_PRIVATE_DISCOVERY_FRAME_BYTES,
 selectedSerialProofRounds:2,localRosterSentOnWire:false,retainedDescriptorOrKeyIdentifierSent:false,
 assertions,framer,proofRows,proofDataBytesBothHops:proofData,proofWebsocketBytesBothHops:proofWs,grantCarrierBytesBothHops:grantCarrier,
 worstApplicationWsHeaderGrowthBytes:12,countedBytesPerRpcBeforeTlsIp:counted,
 budget:{rpcs,availableForProofAndAllRemainingCosts:available,remainingBeforeProofTlsIpMissesUpdates:reserve,
 maximumExtraTlsIpBytesPerRpc:reserve/rpcs,maximumAdditionalColdRefreshBundlesWithZeroExtraTransport:Math.floor(reserve/21948),
 exampleSixAdditionalTlsRecords132Bytes:reserve-132*rpcs,uniformOneExtraFullCoverTranscriptPerRpc:available-(2*proofWs+grantCarrier+12)*rpcs,
 allRpcMismatchPlusOnePaidColdRefresh:reserve-rpcs*21948,
 standaloneWarmProofOnlyCoverSlotSpliceBeforeTlsCloseAndFailures:proofWs+measuredSetup,
 standaloneCoverSlotSplice:{measuredTwoWssSetupBytes:measuredSetup,offlineProofWsBytes:proofWs,warning:'Splice, not a measured standalone operation; excludes further TLS/IP/control/close, cold refresh and scheduling.'},
 coldOwnerEpochSensitivity:[16,44,100].map(owners=>({owners,coldPairs:owners*15,remainingBeforeTlsIpFailures:reserve-owners*15*21948})),
 endpointSensitivity},
 gates:{additionalProofEntry:2*rpcs,additionalProofDestination:rpcs,existingApplicationEntry:rpcs,existingApplicationDestination:rpcs,
 fullRpcsPerEntrySource60sIfNoOtherCharges:20,withOneUniformExtraProofTranscriptPerRpc:12,strictInclusiveWindowPreserved:true},
 mismatch:{mode:'fixed-size proof/deny; client mismatches locally and evicts cached contact; explicit paid cold recovery, never silent target/key swap',coldStreamSpliceBytes:21948,
 proofOfUnchangedRoleAfterGeneration:false,disclosureAfterRevocationPrevented:false},
 limits:['Offline state machine only; connection objects represent an honest server binding grants to an actual transient socket. No WSS/TLS-transcript binding or grant carrier is implemented.',
 'Real HPKE challenge proves possession of the expected per-relay P256 private key; Ed25519 signature proves the pinned relay identity. A malicious authorized relay can still lie about its current role/revocation/storage. No global current-state oracle exists.',
 'A relay state change after proof can invalidate its one-use grant at dispatch; the client may already have disclosed application ciphertext before that atomic check. Fresh discovery has a similar observation-to-use interval; no stronger revocation/disclosure parity is inferred.',
 'No static client/publication/owner identifier, cached descriptor digest/keyId, or complete roster is sent. The opaque fresh HPKE challenge is tried only against the relay current key. Client compares the returned public-state digest locally, avoiding an explicit retained-version tag. Selected public relay identities/digests remain visible; fixed success/deny length does not hide signed status, forced misses or time-to-application from the involved relay.',
 'Entry remote-address assertion is signed and checked against independent DNS exactly as the existing trust boundary, but a malicious entry can lie about what socket it used; this is not an independent proof of operator/network diversity. Destination proof forwarded by an intermediary must stay on the bound destination socket; replay/forgery/wrong-socket controls fail closed. Malicious delay/drop stays an availability failure with charged work.',
 'Six signed/framed proof messages include the exact routing instruction and signed entry forward/address assertion, and add two chosen serial logical rounds before application DATA. Nonce/grant storage, policy/admission, permission, actual address/DNS checks, frame gates and the original deadline remain mandatory.',
 'The selected target endpoint is sent once in the routed challenge and signed by hash in the entry attestation. Long allowed URLs consume the same margin; source supports up to 2048-byte endpoints and sensitivity is retained. Constant-width public metadata hashes are response-side only.',
 'A proof-only cover transcript exposes an unused grant to involved relays and is not observer equality. Its extra six frames/two rounds/three gate charges per slot and whole schedule must be paid; no cover ACK requirement is introduced.',
 'Websocket lengths are measured through installed ws Sender.frame with correct client masking. TLS/IP/local/runtime bytes, deadline/CPU/packet behavior and arbitrary retry/failure schedules remain unmeasured. No physical/header gate is relaxed.'],
 sourceSha256:Object.fromEntries([offlineInput,setupInput,'scripts/dec026-route-confirmation-offline.ts','packages/core/src/crypto.ts','packages/core/src/private-envelope.ts','packages/relay/src/rate-limiter.ts','packages/core/src/relay-discovery.ts','packages/node/src/private-destination-dns.ts','package-lock.json'].map(path=>[path,createHash('sha256').update(readFileSync(path)).digest('hex')]))},null,2));

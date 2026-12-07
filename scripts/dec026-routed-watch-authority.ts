/** Single-writer, one-watch diagnostic destination. The deposit and watch are separate durable commits. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  createMessage, parseMessage, verifyMessage, serializeMessage, OFFLINE_DEPOSIT_FRAME_TYPE, CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
  parseClientHeldFrameV1, parseOfflineDiscoveryDepositV1, serializeOfflineDiscoveryDepositV1,
  verifyOfflineDiscoveryDepositV1, serializeOfflineDiscoveryAckV1, parseOfflineDiscoveryAckV1,
  type Identity, type AdmissionCapabilityV2, type OfflineDiscoveryDepositV1,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { type MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { unpackDepositWatch, watchHash } from './dec026-deposit-watch-format.js';
import { issueWatchActivationReply } from './dec026-watch-activation-reply.js';
import { wakeTicket } from './dec026-feed-tickets.js';

export type GrantState = {
  version: 1; binding: string; couponHash: string; frameHash: string; active: boolean;
  requestId:string; generation:string; route: string; key: string; expiresAt: number; pendingAckHash: string;
};
type Deposit = OfflineDiscoveryDepositV1;
type Options = {
  directory: string; endpoint: string; identity: Identity; ledgerKey: Buffer; mode: 'create-new'|'open-existing';
  openMailbox: () => MailboxGenerationStore;
  current: (deposit: Deposit) => boolean;
  verifyDeposit: (cap: AdmissionCapabilityV2, deposit: Deposit, now: number) => Promise<string>;
  verifyCoupon: (raw: string) => Promise<boolean>;
};
export type WatchTransport = {
  privateRequestId: string; responseKey: string; transportExpiresAt: number; operationDeadline: number; signal?: AbortSignal;
};

const empty: GrantState = {version:1, binding:'', couponHash:'', frameHash:'', active:false, requestId:'',generation:'',route:'', key:'', expiresAt:0, pendingAckHash:''};
const kind = (raw: Buffer) => raw.subarray(0,4).toString('ascii');
const isHash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function validState(input: unknown): input is GrantState {
  const s = input as GrantState;
  if (!s || s.version !== 1 || typeof s.active !== 'boolean') return false;
  if (!s.binding) return Object.keys(empty).every(k => s[k as keyof GrantState] === empty[k as keyof GrantState]);
  return isHash(s.binding) && isHash(s.couponHash) && isHash(s.frameHash) && typeof s.generation==='string' && typeof s.requestId==='string' && typeof s.route === 'string'
    && /^[A-Za-z0-9_-]{32}$/.test(s.route) && /^[a-f0-9]{64}$/.test(s.key)
    && Number.isSafeInteger(s.expiresAt) && s.expiresAt > 0
    && (s.pendingAckHash === '' || (s.active && isHash(s.pendingAckHash)));
}

// Caps are local fixture limits for one issuer epoch. Never evict a spent coupon to admit a new one.
export type Registry = {version:2; grants:Record<string,GrantState>; spent:Record<string,string>};
export const MAX_LIVE = 512, MAX_SPENT = 2048;
function validRegistry(input:unknown): input is Registry {
  const state=input as Registry;
  if (!state || state.version!==2 || !state.grants || !state.spent || typeof state.grants!=='object' || typeof state.spent!=='object') return false;
  const stored=Object.entries(state.grants),spent=Object.entries(state.spent);
  return stored.length<=MAX_LIVE && spent.length<=MAX_SPENT
    && spent.every(([coupon,binding])=>isHash(coupon)&&isHash(binding))
    && stored.every(([binding,grant])=>validState(grant)&&grant.binding===binding&&state.spent[grant.couponHash]===binding);
}

// The standalone control transmits a 32-byte reference instead of sending the paid deposit a second time.
export function packStandaloneWatch(augmented: Uint8Array): Buffer {
  const raw = Buffer.from(augmented);
  assert(raw.length >= 48 && kind(raw) === 'DWR1');
  const end = 16 + raw.readUInt32BE(4);
  assert(end < raw.length);
  const header = Buffer.from(raw.subarray(0,16));
  header.write('DWS1'); header.writeUInt32BE(32,4);
  return Buffer.concat([header,Buffer.from(watchHash(raw.subarray(16,end)),'hex'),raw.subarray(end)]);
}

type PaidRecord={originalFrame:string;depositBytes:string;deposit:Deposit;ackBytes:string};
// Inspect a single frozen, reopened source in pages of eight. Each call continues from the
// last cursor. A traversal that runs out of budget fails closed instead of returning absence.
export function readWatchJournal(store: Pick<MailboxGenerationStore,'syncEvents'>,wanted:ReadonlySet<string>,until=Infinity) {
  const found=new Map<string,PaidRecord>();
  if(!wanted.size)return found;
  let cursor=0,total=0;
  for(;;) {
    assert(Date.now()<until,'original deadline during journal verification');
    const page=store.syncEvents(cursor,8);
    if(!page.events.length) return found;
    total+=page.events.length;
    assert(total<=8192 && page.nextCursor>cursor,'bounded journal cursor or history exceeded');
    for(const event of page.events) {
      if(event.kind==='withdrawal')continue;
      const depositBytes=serializeOfflineDiscoveryDepositV1(event.deposit);
      const originalFrame=JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes,admission:event.admission});
      const hash=watchHash(originalFrame);
      if(!wanted.has(hash))continue;
      const ackBytes=event.kind==='ack'?serializeOfflineDiscoveryAckV1(event.ack):(found.get(hash)?.ackBytes??'');
      found.set(hash,{originalFrame,depositBytes,deposit:event.deposit,ackBytes});
    }
    cursor=page.nextCursor;
  }
}
function readPaidRecord(store:MailboxGenerationStore,hash:string,until=Infinity) {
  return readWatchJournal(store,new Set([hash]),until).get(hash);
}
export function openWatchRegistry(o:Pick<Options,'directory'|'ledgerKey'|'identity'|'endpoint'>,mode:Options['mode']) {
  const state=openEncryptedLocalState<Registry>({
    path:join(o.directory,'receipt-grant'),key:o.ledgerKey,domain:'fixture:routed-receipt-watch:'+o.identity.did+':'+o.endpoint,
    maxBytes:1024*1024,mode,initial:{version:2,grants:{},spent:{}},validate:validRegistry,
  });
  return {read:state.read,close:state.close,write(value:Registry){assert(validRegistry(value),'bounded grant registry');state.write(value);}};
}
export function createWatchAuthority(o: Options) {
  const open=(mode:Options['mode'])=>openWatchRegistry(o,mode);
  let ledger = open(o.mode), busy = false;
  const counts = {ordinaryRequests:0,standaloneRequests:0,bundledRequests:0,depositCalls:0,
    couponChecks:0,couponReservations:0,activations:0,signalsQueued:0};
  function reopen() { ledger.close(); ledger = open('open-existing'); return ledger.read(); }
  function save(grant:GrantState) {
    const state=ledger.read();
    const grants=Object.fromEntries(Object.entries(state.grants).filter(([,row])=>row.expiresAt>Date.now()));
    grants[grant.binding]=grant;
    assert(Object.keys(grants).length<=MAX_LIVE,'active watch capacity');
    const spent={...state.spent,[grant.couponHash]:grant.binding};
    assert(Object.keys(spent).length<=MAX_SPENT,'spent coupon retention capacity');
    ledger.write({version:2,grants,spent});
  }
  function select(binding?:string) {
    const grants=ledger.read().grants;
    if (binding!==undefined) return grants[binding]??empty;
    const records=Object.values(grants);
    assert(records.length<=1,'select the exact watch binding in a multi-watch registry');
    return records[0]??empty;
  }
  function guard(d: Deposit, t: WatchTransport) {
    t.signal?.throwIfAborted();
    const now = Date.now();
    assert(Number.isSafeInteger(t.operationDeadline) && Number.isSafeInteger(t.transportExpiresAt)
      && now < Math.min(t.operationDeadline,t.transportExpiresAt,d.expiresAt,d.createdAt+10000) && now >= d.createdAt, 'original operation or request expired');
    assert(o.current(d), 'withdrawn, stale or unauthorized generation');
    return now;
  }
  type Snapshot={store:MailboxGenerationStore;records:Map<string,PaidRecord>};
  function eligibleRecord(s: GrantState,snapshot?:Snapshot) {
    if (!s.binding || Date.now() >= s.expiresAt) return;
    const store = snapshot?.store??o.openMailbox();
    const record = snapshot?snapshot.records.get(s.frameHash):readPaidRecord(store,s.frameHash);
    if (!record || !o.current(record.deposit) || store.isGenerationQuarantined(record.deposit.clientLeaseId,record.deposit.generationId)) return;
    const proof=store.preflightDeposit(record.depositBytes,Date.now());
    if (proof.status!=='duplicate' || !proof.receipt) return;
    return record;
  }
  function queueCommittedAck(s:GrantState, exact?: string,snapshot?:Snapshot) {
    if (!s.active) return null;
    const record = eligibleRecord(s,snapshot);
    if (!record?.ackBytes || (exact !== undefined && exact !== record.ackBytes)) return null;
    const hash = watchHash(record.ackBytes);
    if (s.pendingAckHash) { assert.equal(s.pendingAckHash,hash,'conflicting receipt'); return null; }
    save({...s,pendingAckHash:hash});
    counts.signalsQueued++;
    return {route:s.route,ticket:wakeTicket(Buffer.from(s.key,'hex'),1),ordinal:1};
  }
  async function handle(rawInput: Uint8Array,t: WatchTransport,hooks: {afterStored?: () => void} = {}) {
    assert(!busy,'single requested action per experimental destination'); busy = true;
    try {
      const raw = Buffer.from(rawInput), mode = kind(raw), standalone = mode === 'DWS1';
      let payload = raw;
      if (standalone) {
        counts.standaloneRequests++;
        assert(raw.length >= 80 && raw.length <= 190*1024 && raw.readUInt32BE(4) === 32);
        const frameRef=raw.subarray(16,48).toString('hex'),grantSize=raw.readUInt32BE(8),couponSize=raw.readUInt32BE(12);
        assert(grantSize>0 && couponSize>0 && 48+grantSize+couponSize+32===raw.length);
        const signed=parseMessage(raw.subarray(48,48+grantSize).toString('utf8'));
        const coupon=raw.subarray(48+grantSize,-32).toString('utf8');
        const requested=signed.payload as {front?:unknown;endpoint?:unknown;originalFrameDigest?:unknown;couponHash?:unknown;originalExpiresAt?:number};
        assert(signed.type==='fixture-request-receipt-grant' && verifyMessage(signed) && requested.front===o.identity.did && requested.endpoint===o.endpoint
          && requested.originalFrameDigest===frameRef && requested.couponHash===watchHash(coupon) && Number.isSafeInteger(requested.originalExpiresAt)
          && Date.now()<Math.min(t.operationDeadline,t.transportExpiresAt,requested.originalExpiresAt!), 'signed scoped reference required');
        t.signal?.throwIfAborted();counts.couponChecks++;
        assert(await o.verifyCoupon(coupon),'independently funded signed watch');t.signal?.throwIfAborted();
        assert(Date.now()<Math.min(t.operationDeadline,t.transportExpiresAt,requested.originalExpiresAt!));
        const spent=ledger.read().spent[watchHash(coupon)];
        assert(!spent || spent===watchHash(JSON.stringify([o.identity.did,o.endpoint,raw.subarray(48,48+grantSize).toString('utf8')])), 'coupon or grant substitution');
        const record = readPaidRecord(o.openMailbox(),frameRef,Math.min(t.operationDeadline,t.transportExpiresAt,requested.originalExpiresAt!));
        assert(record,'original paid deposit unavailable');
        const head = Buffer.from(raw.subarray(0,16));head.write('DWR1');head.writeUInt32BE(Buffer.byteLength(record.originalFrame),4);
        payload = Buffer.concat([head,Buffer.from(record.originalFrame),raw.subarray(48)]);
      } else if (mode === 'DWR1') counts.bundledRequests++;
      else counts.ordinaryRequests++;
      const x = standalone || mode === 'DWR1' ? unpackDepositWatch(payload,{relayId:o.identity.did,endpoint:o.endpoint},Date.now()) : undefined;
      const originalFrame = x?.originalFrame ?? raw.toString('utf8');
      const frame = parseClientHeldFrameV1(originalFrame);
      assert(frame.type===OFFLINE_DEPOSIT_FRAME_TYPE && frame.admission);
      const d = parseOfflineDiscoveryDepositV1(frame.depositBytes);
      assert(originalFrame===JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes:serializeOfflineDiscoveryDepositV1(d),admission:frame.admission}), 'canonical paid fixture frame');
      assert(verifyOfflineDiscoveryDepositV1(d),'signed original deposit');
      guard(d,t);
      const grantBinding = x ? watchHash(JSON.stringify([o.identity.did,o.endpoint,x.grantBytes])) : '';
      const frameHash = watchHash(originalFrame);
      if (x) {
        if (!standalone) {counts.couponChecks++; assert(await o.verifyCoupon(x.coupon),'independently funded signed watch');}
        guard(d,t);
        const registry = ledger.read(), spent = registry.spent[watchHash(x.coupon)];
        assert(!spent || spent===grantBinding, 'coupon or grant substitution');
        assert(!Object.values(registry.grants).some(row=>row.frameHash===frameHash && row.binding!==grantBinding && row.expiresAt>Date.now()),'conflicting grant for original deposit');
        if (!registry.grants[grantBinding]) {
          assert(!spent,'retired grant cannot be resurrected');
          assert(Object.keys(registry.spent).length<MAX_SPENT && Object.values(registry.grants).filter(row=>row.expiresAt>Date.now()).length<MAX_LIVE,'watch capacity');
        }
      }
      const store = o.openMailbox();
      assert(!store.isGenerationQuarantined(d.clientLeaseId,d.generationId), 'conflicting generation');
      let result = store.preflightDeposit(frame.depositBytes,guard(d,t));
      if (result.status==='duplicate') assert(readPaidRecord(store,frameHash,Math.min(t.operationDeadline,t.transportExpiresAt,d.createdAt+10000))?.depositBytes===frame.depositBytes, 'duplicate must match the original durable funded frame before coupon reservation');
      if (standalone) assert(result.status === 'duplicate' && result.receipt,'standalone installation requires durable original');
      else {
        assert(result.status==='admission_required'||result.status==='duplicate','original preflight rejected');
        const admission = await o.verifyDeposit(frame.admission,d,guard(d,t));
        assert(admission === 'accepted' || admission === 'replay','original deposit admission');guard(d,t);
      }
      if (x && !ledger.read().grants[grantBinding]) {
        const grant = parseMessage(x.grantBytes).payload as {route:string};
        save({version:1,binding:grantBinding,couponHash:watchHash(x.coupon),frameHash,active:false,requestId:d.requestId,generation:d.generationId,
          route:grant.route,key:x.ticketKey.toString('hex'),expiresAt:d.expiresAt,pendingAckHash:''});counts.couponReservations++;
      }
      if (!standalone) {
        result = store.depositPreauthorized(frame.depositBytes,frame.admission,guard(d,t));counts.depositCalls++;
        assert((result.status==='stored'||result.status==='duplicate') && result.receipt,'paid deposit failed');
      }
      const durable = o.openMailbox(), original = readPaidRecord(durable,frameHash,Math.min(t.operationDeadline,t.transportExpiresAt,d.createdAt+10000));
      assert(original?.depositBytes===frame.depositBytes && !durable.isGenerationQuarantined(d.clientLeaseId,d.generationId),'exact durable original');
      if (!standalone) hooks.afterStored?.();
      guard(d,t);
      const reply = serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,{
        kind:'offline-deposit',status:result.status,receipt:result.receipt,requestId:d.requestId,
      },o.identity));
      if (!x) return reply;
      const grant=select(grantBinding);
      if (!grant.active) { save({...grant,active:true}); counts.activations++; }
      queueCommittedAck(select(grantBinding)); // A recipient ACK may precede watch activation.
      const saved = reopen().grants[grantBinding];
      guard(d,t);
      return issueWatchActivationReply(reply,{...t,operationDeadline:Math.min(t.operationDeadline,d.createdAt+10000),now:Date.now(),relayId:o.identity.did,endpoint:o.endpoint,
        depositBytes:frame.depositBytes,originalFrame,grantBytes:x.grantBytes,authorized:()=>o.current(d)},o.identity,
        {current:o.current(d),active:saved.active,binding:saved.binding,exactDepositStored:true});
    } finally { busy = false; }
  }
  // Recover the deposit/ACK-to-watch gap after a writer dies with an active grant and no queued ticket.
  if (o.mode === 'open-existing') {
    const active=Object.values(ledger.read().grants).filter(s=>s.active && !s.pendingAckHash && Date.now()<s.expiresAt);
    if(active.length) {
      const store=o.openMailbox(), records=readWatchJournal(store,new Set(active.map(s=>s.frameHash)));
      for(const grant of active) queueCommittedAck(grant,undefined,{store,records});
    }
  }
  return {handle, stats:()=>({...counts}),
    ledgerState:(binding?:string)=>{const {active,binding:exact,couponHash,pendingAckHash}=select(binding); return {active,binding:exact,couponHash,pendingAckHash};},
    // Explicit recovery never completes the original expired foreground transaction or signs a new reply.
    recoverReservedGrant:(binding:string)=>{
      assert(!busy);const grant=select(binding);
      if (!grant.binding || !eligibleRecord(grant)) return {recovered:false,originalSuccess:false};
      if (!grant.active) {save({...grant,active:true});counts.activations++;}
      queueCommittedAck(select(binding));reopen();
      return {recovered:true,originalSuccess:false};
    },
    notifyCommittedAck:(ackBytes:string)=>{
      // Only a matching durable event can enqueue. Return at most one wake for the exact paid deposit.
      const ack=parseOfflineDiscoveryAckV1(ackBytes);
      const grants=Object.values(ledger.read().grants);
      const matching=grants.filter(row=>row.active && row.requestId===ack.requestId && row.generation===ack.generationId && eligibleRecord(row)?.ackBytes===ackBytes);
      assert(matching.length<=1,'multiple eligible routes for exact durable record');
      return matching.length ? queueCommittedAck(matching[0],ackBytes) : null;
    },
    pendingSignal:(binding?:string)=>{const s=select(binding);if(!s.active||!s.pendingAckHash)return null;
      const record=eligibleRecord(s);if(!record?.ackBytes||s.pendingAckHash!==watchHash(record.ackBytes))return null;
      return {route:s.route,ticket:wakeTicket(Buffer.from(s.key,'hex'),1),ordinal:1};},
    close:()=>{assert(!busy);ledger.close();},
  };
}

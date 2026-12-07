/** Single-writer, one-watch diagnostic destination. The deposit and watch are separate durable commits. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  createMessage, parseMessage, serializeMessage, OFFLINE_DEPOSIT_FRAME_TYPE, CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
  parseClientHeldFrameV1, parseOfflineDiscoveryDepositV1, serializeOfflineDiscoveryDepositV1,
  verifyOfflineDiscoveryDepositV1, serializeOfflineDiscoveryAckV1,
  type Identity, type AdmissionCapabilityV2, type OfflineDiscoveryDepositV1,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { type MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { unpackDepositWatch, watchHash } from './dec026-deposit-watch-format.js';
import { issueWatchActivationReply } from './dec026-watch-activation-reply.js';
import { wakeTicket } from './dec026-feed-tickets.js';

type GrantState = {
  version: 1; binding: string; couponHash: string; frameHash: string; active: boolean;
  route: string; key: string; expiresAt: number; pendingAckHash: string;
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

const empty: GrantState = {version:1, binding:'', couponHash:'', frameHash:'', active:false, route:'', key:'', expiresAt:0, pendingAckHash:''};
const kind = (raw: Buffer) => raw.subarray(0,4).toString('ascii');
const isHash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function validState(input: unknown): input is GrantState {
  const s = input as GrantState;
  if (!s || s.version !== 1 || typeof s.active !== 'boolean') return false;
  if (!s.binding) return Object.keys(empty).every(k => s[k as keyof GrantState] === empty[k as keyof GrantState]);
  return isHash(s.binding) && isHash(s.couponHash) && isHash(s.frameHash) && typeof s.route === 'string'
    && /^[A-Za-z0-9_-]{32}$/.test(s.route) && /^[a-f0-9]{64}$/.test(s.key)
    && Number.isSafeInteger(s.expiresAt) && s.expiresAt > 0
    && (s.pendingAckHash === '' || (s.active && isHash(s.pendingAckHash)));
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

function readPaidRecord(store: MailboxGenerationStore, frameHash: string) {
  let cursor = 0, ackBytes = '';
  let found: {originalFrame:string; depositBytes:string; deposit:Deposit} | undefined;
  // This is a finite diagnostic over the underlying durable journal, without a new mailbox query or selector.
  for (let pages = 0; pages < 128; pages++) {
    const next = store.syncEvents(cursor,8);
    if (!next.events.length) return found && {...found,ackBytes};
    for (const event of next.events) {
      if (event.kind === 'withdrawal') continue;
      const depositBytes = serializeOfflineDiscoveryDepositV1(event.deposit);
      const originalFrame = JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes,admission:event.admission});
      if (watchHash(originalFrame) !== frameHash) continue;
      found = {originalFrame,depositBytes,deposit:event.deposit};
      if (event.kind === 'ack') ackBytes = serializeOfflineDiscoveryAckV1(event.ack);
    }
    assert(next.nextCursor > cursor);
    cursor = next.nextCursor;
  }
  throw new Error('fixture journal traversal bound');
}

export function createWatchAuthority(o: Options) {
  const open = (mode: Options['mode']) => openEncryptedLocalState<GrantState>({
    path:join(o.directory,'receipt-grant'),key:o.ledgerKey,domain:'fixture:routed-receipt-watch:'+o.identity.did+':'+o.endpoint,
    maxBytes:4096,mode,initial:empty,validate:validState,
  });
  let ledger = open(o.mode), busy = false;
  const counts = {ordinaryRequests:0,standaloneRequests:0,bundledRequests:0,depositCalls:0,
    couponChecks:0,couponReservations:0,activations:0,signalsQueued:0};
  function reopen() { ledger.close(); ledger = open('open-existing'); return ledger.read(); }
  function guard(d: Deposit, t: WatchTransport) {
    t.signal?.throwIfAborted();
    const now = Date.now();
    assert(Number.isSafeInteger(t.operationDeadline) && Number.isSafeInteger(t.transportExpiresAt)
      && now < Math.min(t.operationDeadline,t.transportExpiresAt,d.expiresAt,d.createdAt+10000) && now >= d.createdAt, 'original operation or request expired');
    assert(o.current(d), 'withdrawn, stale or unauthorized generation');
    return now;
  }
  function eligibleRecord(s: GrantState) {
    if (!s.active || Date.now() >= s.expiresAt) return;
    const store = o.openMailbox(), record = readPaidRecord(store,s.frameHash);
    if (!record || !o.current(record.deposit) || store.isGenerationQuarantined(record.deposit.clientLeaseId,record.deposit.generationId)) return;
    return record;
  }
  function queueCommittedAck(exact?: string) {
    const s = ledger.read(), record = eligibleRecord(s);
    if (!record?.ackBytes || (exact !== undefined && exact !== record.ackBytes)) return null;
    const hash = watchHash(record.ackBytes);
    if (s.pendingAckHash) { assert.equal(s.pendingAckHash,hash,'conflicting receipt'); return null; }
    ledger.write({...s,pendingAckHash:hash});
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
        const record = readPaidRecord(o.openMailbox(),raw.subarray(16,48).toString('hex'));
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
      assert(verifyOfflineDiscoveryDepositV1(d),'signed original deposit');
      guard(d,t);
      const grantBinding = x ? watchHash(JSON.stringify([o.identity.did,o.endpoint,x.grantBytes])) : '';
      const frameHash = watchHash(originalFrame);
      if (x) {
        counts.couponChecks++; assert(await o.verifyCoupon(x.coupon),'independently funded signed watch'); guard(d,t);
        const old = ledger.read();
        assert(!old.binding || (old.binding === grantBinding && old.couponHash === watchHash(x.coupon)), 'coupon or grant substitution');
      }
      const store = o.openMailbox();
      assert(!store.isGenerationQuarantined(d.clientLeaseId,d.generationId), 'conflicting generation');
      let result = store.preflightDeposit(frame.depositBytes,guard(d,t));
      if (standalone) assert(result.status === 'duplicate' && result.receipt,'standalone installation requires durable original');
      else {
        assert(result.status==='admission_required'||result.status==='duplicate','original preflight rejected');
        const admission = await o.verifyDeposit(frame.admission,d,guard(d,t));
        assert(admission === 'accepted' || admission === 'replay','original deposit admission');guard(d,t);
      }
      if (x && !ledger.read().binding) {
        const grant = parseMessage(x.grantBytes).payload as {route:string};
        ledger.write({version:1,binding:grantBinding,couponHash:watchHash(x.coupon),frameHash,active:false,
          route:grant.route,key:x.ticketKey.toString('hex'),expiresAt:d.expiresAt,pendingAckHash:''});counts.couponReservations++;
      }
      if (!standalone) {
        result = store.depositPreauthorized(frame.depositBytes,frame.admission,guard(d,t));counts.depositCalls++;
        assert((result.status==='stored'||result.status==='duplicate') && result.receipt,'paid deposit failed');
      }
      const durable = o.openMailbox(), original = readPaidRecord(durable,frameHash);
      assert(original?.depositBytes===frame.depositBytes && !durable.isGenerationQuarantined(d.clientLeaseId,d.generationId),'exact durable original');
      if (!standalone) hooks.afterStored?.();
      guard(d,t);
      const reply = serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,{
        kind:'offline-deposit',status:result.status,receipt:result.receipt,requestId:d.requestId,
      },o.identity));
      if (!x) return reply;
      if (!ledger.read().active) { ledger.write({...ledger.read(),active:true}); counts.activations++; }
      queueCommittedAck(); // Catch an original ACK already committed when this exact grant became active.
      const saved = reopen();
      guard(d,t);
      return issueWatchActivationReply(reply,{...t,operationDeadline:Math.min(t.operationDeadline,d.createdAt+10000),now:Date.now(),relayId:o.identity.did,endpoint:o.endpoint,
        depositBytes:frame.depositBytes,originalFrame,grantBytes:x.grantBytes,authorized:()=>o.current(d)},o.identity,
        {current:o.current(d),active:saved.active,binding:saved.binding,exactDepositStored:true});
    } finally { busy = false; }
  }
  // Recover the deposit/ACK-to-watch gap after a writer dies with an active grant and no queued ticket.
  if (o.mode === 'open-existing') queueCommittedAck();
  return {handle, stats:()=>({...counts}), ledgerState:()=>{const {active,binding,couponHash,pendingAckHash}=ledger.read(); return {active,binding,couponHash,pendingAckHash};},
    notifyCommittedAck:(ackBytes:string)=>queueCommittedAck(ackBytes),
    pendingSignal:()=>{const s=ledger.read(),record=eligibleRecord(s);if(!s.pendingAckHash||!record?.ackBytes||s.pendingAckHash!==watchHash(record.ackBytes))return null;
      return {route:s.route,ticket:wakeTicket(Buffer.from(s.key,'hex'),1),ordinal:1};},
    close:()=>{assert(!busy);ledger.close();},
  };
}

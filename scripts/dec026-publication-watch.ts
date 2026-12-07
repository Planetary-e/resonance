/** Evaluation-only prepaid, generation-bound publication watch for a single authorized relay. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createLeasedIndexGenerationIdV1, createMessage, isLeasedIndexActiveV1, parseMessage, parseOfflineDiscoveryDepositV1,
  publicKeyToDid, serializeMessage, verifyMessage, type Identity, type LeasedIndexV1 } from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { watchHash } from './dec026-deposit-watch-format.js';
import { wakeTicket, TICKET_LIMIT } from './dec026-feed-tickets.js';

type WatchScope = {front:string; endpoint:string; index:LeasedIndexV1};
type GrantRow = {grant:string; key:string; emitted:string[]};
type Ledger = {version:1; front:string; endpoint:string; grants:Record<string,GrantRow>};
type Wire = {kind:'publication-watch'; grant:string; coupon:string; key:string};
type Context = {requestId:string; valid:()=>boolean};
const GRANT = 'fixture-lease-watch-grant', RECEIPT = 'fixture-lease-watch-active';

function fields(scope:WatchScope, coupon:string, key:string) {
  return {front:scope.front, endpoint:scope.endpoint, publication:scope.index.publicationId,
    generation:createLeasedIndexGenerationIdV1(scope.index), revision:scope.index.signature,
    endsAt:scope.index.expiresAt, cap:TICKET_LIMIT, direction:'inbox',
    couponDigest:watchHash(coupon), keyDigest:watchHash(key)};
}

export function makePublicationWatch(scope:WatchScope, owner:Identity, coupon:string) {
  const key = randomBytes(32).toString('base64url');
  const grant = serializeMessage(createMessage(GRANT,fields(scope,coupon,key),owner));
  const body:Wire = {kind:'publication-watch',grant,coupon,key};
  return {wire:Buffer.from(JSON.stringify(body)), grant, key, coupon};
}

export function checkPublicationWatchReply(raw:string, scope:WatchScope, grant:string, requestId:string) {
  const m = parseMessage(raw);
  assert(verifyMessage(m) && m.from === scope.front && m.type === RECEIPT);
  assert.deepEqual(m.payload, {front:scope.front, endpoint:scope.endpoint, grantDigest:watchHash(grant), requestId});
}

export function publicationWatchService(options:{path:string; encryptionKey:Buffer; identity:Identity;
  endpoint:string; current:()=>LeasedIndexV1|undefined; now:()=>number; verifyCoupon:(value:string)=>Promise<boolean>;
  initialize:boolean}) {
  const {identity,endpoint} = options;
  function open(mode:'create-new'|'open-existing') {
    return openEncryptedLocalState<Ledger>({path:options.path,key:options.encryptionKey,mode,maxBytes:1048576,
      domain:'fixture:lease-watch:v1',initial:{version:1,front:identity.did,endpoint,grants:{}},
      validate:(v:unknown):v is Ledger=>{
        const s = v as Ledger;
        return s?.version===1 && s.front===identity.did && s.endpoint===endpoint && !!s.grants
          && Object.keys(s.grants).length<=272 && Object.entries(s.grants).every(([digest,row])=>
            /^[a-f0-9]{64}$/.test(digest) && typeof row.grant==='string' && typeof row.key==='string'
            && Array.isArray(row.emitted) && row.emitted.length<=TICKET_LIMIT
            && row.emitted.every(e=>typeof e==='string' && /^[a-f0-9]{64}$/.test(e)));
      }});
  }
  if(options.initialize) open('create-new').close();
  function current() {
    const index = options.current();
    assert(index && isLeasedIndexActiveV1(index,options.now()),'current active publication');
    return index;
  }
  function check(w:Wire,index:LeasedIndexV1) {
    const m = parseMessage(w.grant);
    assert(m.type===GRANT && verifyMessage(m) && m.from===publicKeyToDid(Buffer.from(index.publicationKey,'base64')));
    assert.deepEqual(m.payload,fields({front:identity.did,endpoint,index},w.coupon,w.key));
  }
  return {
    async install(raw:Uint8Array,ctx:Context) {
      assert(ctx.valid() && raw.byteLength<=8192 && ctx.requestId.length>0 && ctx.requestId.length<=128);
      const w = JSON.parse(Buffer.from(raw).toString('utf8')) as Wire;
      assert.deepEqual(Object.keys(w).sort(),['coupon','grant','key','kind']);
      assert(w.kind==='publication-watch' && typeof w.grant==='string' && typeof w.coupon==='string' && typeof w.key==='string');
      assert(/^[A-Za-z0-9_-]{43}$/.test(w.key) && Buffer.from(w.key,'base64url').toString('base64url')===w.key);
      check(w,current());
      assert(await options.verifyCoupon(w.coupon),'independent funded publication grant required');
      assert(ctx.valid()); check(w,current());
      const digest = watchHash(w.coupon);
      const ledger = open('open-existing');
      try {
        const s = ledger.read(), previous = s.grants[digest];
        if(previous) assert(previous.grant===w.grant && previous.key===w.key,'one coupon binds one exact grant');
        else {
          assert(Object.keys(s.grants).length<272,'bounded prepaid watches');
          ledger.write({...s,grants:{...s.grants,[digest]:{grant:w.grant,key:w.key,emitted:[]}}});
        }
      } finally { ledger.close(); }
      const reopened = open('open-existing');
      try {
        const row = reopened.read().grants[digest];
        assert(ctx.valid() && row.grant===w.grant && row.key===w.key); check(w,current());
        return serializeMessage(createMessage(RECEIPT,{front:identity.did,endpoint,grantDigest:watchHash(w.grant),requestId:ctx.requestId},identity));
      } finally { reopened.close(); }
    },
    // The calling destination supplies the pending original deposit from its durable, currently authorized mailbox.
    signal(coupon:string,grant:string,depositBytes:string,readCurrentPending:()=>readonly string[]) {
      const ledger = open('open-existing');
      try {
        const s=ledger.read(), digest=watchHash(coupon), row=s.grants[digest];
        assert(row && row.grant===grant,'persisted exact grant');
        const index=current();
        check({kind:'publication-watch',grant,coupon,key:row.key},index);
        const deposit=parseOfflineDiscoveryDepositV1(depositBytes);
        assert(deposit.generationId===createLeasedIndexGenerationIdV1(index) && deposit.clientLeaseId===index.clientLeaseId
          && options.now()<deposit.expiresAt && readCurrentPending().includes(depositBytes),'original current pending deposit');
        const event=watchHash(depositBytes);
        if(row.emitted.includes(event)) return undefined;
        assert(row.emitted.length<TICKET_LIMIT,'prepaid emission cap');
        const emitted=[...row.emitted,event];
        ledger.write({...s,grants:{...s.grants,[digest]:{...row,emitted}}});
        return {ordinal:emitted.length,token:wakeTicket(Buffer.from(row.key,'base64url'),emitted.length)};
      } finally { ledger.close(); }
    },
    stats(coupon:string) {
      const ledger=open('open-existing');
      try {const s=ledger.read();return {grants:Object.keys(s.grants).length,emitted:s.grants[watchHash(coupon)]?.emitted.length??0};}
      finally {ledger.close();}
    },
  };
}

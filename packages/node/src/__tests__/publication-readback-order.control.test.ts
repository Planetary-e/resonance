/** Offline ordering model using actual signed operations, relay stores and writer reconciliation. */
import { afterAll, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLeasedIndexV1, createLeasedIndexWithdrawalV1, generateLeasedIndexKeyMaterialV1,
  generateSigningKeyPair, generateIdentity, createLeasedIndexLookupRequestV1, createMessage,
  serializeMessage, parseMessage, verifyMessage, parseClientHeldResponsePayloadV1,
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE, type LeasedIndexV1 } from '@resonance/core';
import { LeasedIndexStore } from '@resonance/relay';
import { LeasedIndexLocalStore } from '../leased-index-store.js';

const NOW = 1_800_000_000_000;
const receipts: unknown[] = [];
type Mode = 'baseline-post-barrier' | 'eager-inline' | 'fenced-separate-read';
type Fault = 'none' | 'superseded' | 'withdrawn' | 'refused' | 'lost-compound-response';

async function run(mode: Mode, fault: Fault) {
  const root = mkdtempSync(join(tmpdir(), 'dec026-readback-'));
  const keys = generateLeasedIndexKeyMaterialV1();
  const local = LeasedIndexLocalStore.create({ path: join(root,'local.json'), encryptionKey: randomBytes(32), keys,
    originalBytes: new TextEncoder().encode('original'), input: { groupId:'public', itemType:'need', derivationId:'readback-control',
      fingerprintEpoch:'pilot-static-v1', fingerprint:new Uint8Array(64), createdAt:NOW, expiresAt:NOW+86400000 } });
  const stores = Array.from({length:5},()=>new LeasedIndexStore());
  const identities = Array.from({length:5},()=>generateIdentity());
  const raw = local.pendingOperation()!;
  const original = local.currentOperation() as LeasedIndexV1;
  let tick=0;
  const events: Array<{event:string;replica?:number;tick:number}> = [];
  const event=(name:string,replica?:number)=>events.push({event:name,replica,tick:++tick});
  const actions={publicationWrite:0,search:0};
  const newQuery=()=>createLeasedIndexLookupRequestV1({publicationId:original.publicationId,createdAt:NOW+tick,expiresAt:NOW+10000},generateSigningKeyPair());
  const read=(replica:number,query:ReturnType<typeof newQuery>,phase:string)=>{
    expect(NOW+tick).toBeLessThan(query.expiresAt);
    actions.search++; event(phase,replica);
    const answer=createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,{requestId:query.requestId,kind:'lookup',
      operationBytes:stores[replica].getExactBytes(original.publicationId)??null},identities[replica]);
    const exactAnswer=serializeMessage(answer), decoded=parseMessage(exactAnswer);
    expect(verifyMessage(decoded)).toBe(true); expect(decoded.from).toBe(identities[replica].did);
    const payload=parseClientHeldResponsePayloadV1(decoded.payload,query.requestId,'lookup');
    expect(payload.kind).toBe('lookup');
    if(replica===0&&phase==='initial-read') expect(()=>parseClientHeldResponsePayloadV1(decoded.payload,'wrong-request-id','lookup')).toThrow('does not match');
    const exactQuery=JSON.stringify(query);
    expect(Buffer.from(JSON.parse(JSON.stringify({query:Buffer.from(exactQuery).toString('base64')})).query,'base64').toString()).toBe(exactQuery);
    // Exact nested signed message round-trip; no normalization/re-signing is needed for packing.
    const carrier=JSON.stringify({answer:Buffer.from(exactAnswer).toString('base64')});
    expect(Buffer.from(JSON.parse(carrier).answer,'base64').toString()).toBe(exactAnswer);
    return payload.kind==='lookup'?payload.operationBytes:null;
  };
  try {
    const foreign = LeasedIndexLocalStore.create({ path:join(root,'foreign.json'), encryptionKey:randomBytes(32), keys:generateLeasedIndexKeyMaterialV1(),
      originalBytes:new Uint8Array(8),input:{groupId:'public',itemType:'need',derivationId:'readback-control',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64),createdAt:NOW,expiresAt:NOW+86400000} });
    try { expect(()=>local.reconcile([[foreign.pendingOperation()!]])).toThrow('another writer'); } finally { foreign.close(); }
    const initial=newQuery(); const before=stores.map((_,replica)=>read(replica,initial,'initial-read'));
    expect(before).toEqual([null,null,null,null,null]);
    local.reconcile(before.map(value=>value?[value]:[]));
    event('initial-all-replica-read-complete');
    const eagerQuery=mode==='eager-inline'?newQuery():undefined;
    const inline:Array<string|null>=[];
    let releaseSlow!:()=>void;
    const slowGate=new Promise<void>(resolve=>{releaseSlow=resolve;});
    const pending=stores.map(async(store,replica)=>{
      if(replica===4) { event('slow-submission-held',replica); await slowGate; }
      actions.publicationWrite++; event('write',replica);
      if(!(fault==='refused'&&replica===3)) expect(store.apply(raw,NOW+tick).status).toBe('accepted');
      if(eagerQuery) inline[replica]=read(replica,eagerQuery,'inline-read');
      if(fault==='refused'&&replica===3) return {replica,status:'refused'};
      if(fault==='lost-compound-response'&&replica===0) { inline[replica]=null; return {replica,status:'unknown'}; }
      return {replica,status:'accepted'};
    });
    // Replica0 has committed and any eager read has completed; replica4 is still held.
    event('mutation-before-slow-sibling');
    if(fault==='withdrawn') expect(stores[0].apply(JSON.stringify(createLeasedIndexWithdrawalV1(original,keys,NOW+tick)),NOW+tick).status).toBe('accepted');
    if(fault==='superseded') {
      const successor=createLeasedIndexV1({groupId:original.groupId,itemType:original.itemType,derivationId:original.derivationId,
        fingerprintEpoch:original.fingerprint.epoch,fingerprint:new Uint8Array(64),originalCommitment:original.original.commitment,
        leaseSequence:1,semanticRevision:1,createdAt:NOW+tick,expiresAt:original.expiresAt},keys);
      expect(stores[0].apply(JSON.stringify(successor),NOW+tick).status).toBe('accepted');
    }
    releaseSlow(); const submissions=await Promise.all(pending); event('all-submissions-settled');
    const final=mode==='eager-inline'?inline:(()=>{const query=newQuery();return stores.map((_,replica)=>read(replica,query,'post-barrier-read'));})();
    const result=local.reconcile(final.map(value=>value?[value]:[]));
    const finalEvents=events.filter(row=>row.event==='post-barrier-read');
    if(mode!=='eager-inline') expect(finalEvents.every(row=>row.tick>events.find(value=>value.event==='all-submissions-settled')!.tick)).toBe(true);
    expect(actions).toEqual({publicationWrite:5,search:10});
    const row={mode,fault,status:result.status,currentOperationKind:local.currentOperation().kind,
      fastReplicaAnswer:final[0]===raw?'original':final[0]===null?'absent':JSON.parse(final[0]!).kind==='leased-discovery-withdrawal'?'withdrawal':'successor',
      exactOriginalReadbacks:final.filter(value=>value===raw).length,actions,submissions,events,
      originalBudgetMs:10000,modelElapsedTicks:tick,networkConnections:0,
      limit:'Actual cryptographic signed operations/answers and store reconciliation under deterministic controlled ordering; not a runtime transport/protocol implementation or admission-wallet control.'};
    receipts.push(row); return row;
  } finally {local.close();rmSync(root,{recursive:true,force:true});}
}

it.each(['none','superseded','withdrawn','refused','lost-compound-response'] as const)('compares the all-submission barrier with inline readback under %s',async fault=>{
  const baseline=await run('baseline-post-barrier',fault),inline=await run('eager-inline',fault),fenced=await run('fenced-separate-read',fault);
  expect(fenced.status).toBe(baseline.status); expect(fenced.fastReplicaAnswer).toBe(baseline.fastReplicaAnswer);
  if(fault==='superseded') {expect(baseline.status).toBe('waiting');expect(inline.status).toBe('ready');}
  if(fault==='withdrawn') {expect(baseline.status).toBe('withdrawn');expect(inline.status).toBe('ready');}
  if(fault==='none') {expect(baseline.status).toBe('ready');expect(inline.status).toBe('ready');}
  if(fault==='refused') for(const row of [baseline,inline,fenced]) {expect(row.submissions.filter(s=>s.status==='accepted')).toHaveLength(4);expect(row.exactOriginalReadbacks).toBe(4);}
  if(fault==='lost-compound-response') {expect(baseline.exactOriginalReadbacks).toBe(5);expect(inline.exactOriginalReadbacks).toBe(4);}
});

afterAll(()=>{
  if(!process.env.DEC026_READBACK_OUTPUT)return;
  const source=['packages/node/src/client-held-runtime.ts','packages/node/src/leased-index-store.ts','packages/relay/src/leased-index-store.ts',
    'packages/node/src/__tests__/publication-readback-order.control.test.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
  writeFileSync(process.env.DEC026_READBACK_OUTPUT,JSON.stringify({baseCommit:'8c9b6f8',source,receipts,qualified:false,inlineEquivalent:false},null,2)+'\n',{flag:'wx'});
});

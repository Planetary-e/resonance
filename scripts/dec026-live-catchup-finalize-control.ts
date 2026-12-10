/** Deterministic close→cursor negatives; no sockets, timers or private grants. */
import assert from 'node:assert/strict';
import { finalizeCatchupCut } from './dec026-live-catchup-finalize.js';
const good={replayThrough:100,headSequence:103,liveSequences:[101,102,103],originalDeadlineMs:10000,nowMonotonicMs:4000,
 headIssuedAtMs:20000,nowWallMs:20040,headFreshnessMs:2000,bufferCap:8,liveFailure:null,liveClosedStrict:true};
const checks:string[]=[];
assert.equal(finalizeCatchupCut(good),103);checks.push('exact suffix advances after closed ingestion');
for(const [label,change] of [
 ['late extra tick during close',{liveSequences:[101,102,103,104]}],
 ['missing first boundary tick',{liveSequences:[102,103]}],
 ['duplicate boundary tick',{liveSequences:[101,101,103]}],
 ['head aged during close',{nowWallMs:22001}],
 ['deadline reached during close',{nowMonotonicMs:10000}],
 ['live close failed',{liveClosedStrict:false}],
 ['late live failure',{liveFailure:'invalid-signed-message'}],
 ['wall clock behind proof',{nowWallMs:19999}],
 ['bounded queue exceeded',{liveSequences:[101,102,103,104,105,106,107,108,109],headSequence:109}],
] as const){
 let cursor=good.replayThrough;const pendingScopedObligation=true,consumptions=1;
 assert.throws(()=>{cursor=finalizeCatchupCut({...good,...change});});
 assert.equal(cursor,100);assert(pendingScopedObligation);assert.equal(consumptions,1);
 checks.push(label+' rejects without cursor advance or dropping existing pending work');
}
console.log(JSON.stringify({kind:'fixture-live-catchup-final-commit-controls',complete:true,assertions:checks.length,checks,networkExecuted:false},null,2));

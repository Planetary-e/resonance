/** Fixture-only final cursor fence. Call only after live ingestion has stopped at a verified close. */
import assert from 'node:assert/strict';
export function finalizeCatchupCut(input:{replayThrough:number;headSequence:number;liveSequences:readonly number[];
 originalDeadlineMs:number;nowMonotonicMs:number;headIssuedAtMs:number;nowWallMs:number;headFreshnessMs:number;
 bufferCap:number;liveFailure:string|null;liveClosedStrict:boolean}){
 assert(input.liveClosedStrict&&input.liveFailure===null,'live ingestion must have stopped cleanly');
 assert(input.nowMonotonicMs<input.originalDeadlineMs,'original active deadline at final commit');
 assert(input.headIssuedAtMs<=input.nowWallMs&&input.nowWallMs-input.headIssuedAtMs<=input.headFreshnessMs,'head freshness at final commit');
 assert(Number.isSafeInteger(input.replayThrough)&&Number.isSafeInteger(input.headSequence)&&input.headSequence>=input.replayThrough);
 assert(input.liveSequences.length<=input.bufferCap,'bounded queue at final commit');
 assert.equal(input.liveSequences.length,input.headSequence-input.replayThrough,'missing tick or queued work beyond authenticated head');
 input.liveSequences.forEach((sequence,index)=>assert.equal(sequence,input.replayThrough+index+1,'unbroken exact boundary suffix'));
 return input.headSequence;
}

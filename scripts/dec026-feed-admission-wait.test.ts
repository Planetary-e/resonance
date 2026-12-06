import { test } from './dec026-fixture-test.js';
import assert from 'node:assert/strict';
import { waitForFeedCapacity } from './dec026-feed-admission-wait.js';
test('no finite native expiry waits for real active completion without a timer',async()=>{
 let release!:()=>void,finished=false;
 const active=new Promise<void>(r=>{release=r;});
 const waiting=waitForFeedCapacity([active],Infinity).then(()=>{finished=true;});
 await new Promise<void>(r=>setTimeout(r,5));assert.equal(finished,false);release();await waiting;
});
test('missing active work and expiry fails closed',async()=>{
 await assert.rejects(waitForFeedCapacity([],Infinity),/no finite source expiry/);
});
test('finite expiry permits reconsidering the real source snapshot',async()=>{await waitForFeedCapacity([],1);});
test('active completion cancels the long finite wake',async()=>{await waitForFeedCapacity([Promise.resolve()],60001);});
test('active failure is not hidden',async()=>{await assert.rejects(waitForFeedCapacity([Promise.reject(new Error('failed'))],Infinity),/failed/);});

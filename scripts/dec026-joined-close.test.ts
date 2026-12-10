import assert from 'node:assert/strict';
import { test } from './dec026-fixture-test.js';
import { createBlindForwardReturn,MiB } from './dec026-blind-forward-return.js';
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return{promise,resolve};}
const input=()=>({bytes:1,expiresAt:Date.now()+10000,signal:new AbortController().signal});
test('close timeout retains byte and live lease, then actual close releases exactly once',async()=>{
 const m=createBlindForwardReturn({replyClassBytes:MiB,maxBytes:MiB+1,joinCloseMs:10}),closed=deferred();let closes=0;
 await assert.rejects(m.schedule(input(),()=>({sent:Promise.resolve(),response:Promise.resolve({bytes:1}),closed:closed.promise,close:()=>{closes++;}}),async()=>{}),/quarantined/);
 assert.equal(closes,1);assert.equal(m.snapshot().quarantined,1);assert.equal(m.snapshot().reservedBytes,MiB+1);
 await assert.rejects(m.schedule(input(),()=>{throw new Error('must not dispatch');},async()=>{}),/reservation capacity/);
 m.cancelAll();assert.equal(m.snapshot().total,1);closed.resolve();await new Promise<void>(r=>setImmediate(r));assert.equal(m.snapshot().total,0);assert.equal(m.snapshot().live,0);assert.equal(m.snapshot().reservedBytes,0);closed.resolve();await Promise.resolve();assert.equal(m.snapshot().total,0);
});
test('failed close evidence cannot return charged capacity',async()=>{
 const m=createBlindForwardReturn({replyClassBytes:MiB,maxBytes:MiB+1,joinCloseMs:10});
 await assert.rejects(m.schedule(input(),()=>({sent:Promise.resolve(),response:Promise.resolve({bytes:1}),closed:Promise.reject(new Error('unproved close')),close:()=>{}}),async()=>{}),/quarantined/);
 assert.equal(m.snapshot().total,1);assert.equal(m.snapshot().quarantined,1);m.cancelAll();assert.equal(m.snapshot().reservedBytes,MiB+1);
});

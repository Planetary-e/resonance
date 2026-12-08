/** Joined public-feed custody smoke. Run from repository root with tsx. */
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {generateIdentity} from '../packages/core/src/index.js';
import {openGeometryFeed} from './dec026-feed-geometry-wire.js';
import {openPairedFeedCustody} from './dec026-selector-paired-feed.js';
import {openLiveCustody} from './dec026-two-origin-live-custody.js';
import {selectorCodec} from './dec026-selector-format.js';

const root=mkdtempSync(join(tmpdir(),'res-joined-custody-smoke-'));
try{
  const ids=Array.from({length:5},()=>generateIdentity()),epoch=randomBytes(8);
  const codec=selectorCodec(20,ids,epoch).codec,custody=openLiveCustody(join(root,'live'),ids,codec);
  const paired=openPairedFeedCustody(join(root,'paired'),ids,codec,epoch);
  const selected=randomBytes(32),collision=Buffer.from(selected);collision[31]^=1;
  const feed=await openGeometryFeed(2,()=>{},true,custody,false,{pairedCustody:paired,publicReanchor:true,available:f=>f!==4});
  let closed=false;
  try{
    const stop=new AbortController(),deadline=Date.now()+10000;
    let wrongCredited=false;
    const exact=paired.waitFor(0,'due',1,selected,stop.signal,deadline,()=>true);
    const wrong=paired.waitFor(0,'other',1,collision,stop.signal,deadline,()=>true).then(()=>{wrongCredited=true;},()=>{});
    const start=performance.now(),reverseBytesAfterTick:number[]=[];
    for(let n=1;n<=3;n++){
      await delay(Math.max(0,start+(n-1)*1000-performance.now()));
      const bodies=Array.from({length:5},()=>randomBytes(80));
      if(n===1){paired.assign(0,n,0,'due',1,selected);selected.copy(bodies[0],0,0,20);}
      feed.publish(bodies);await delay(400);feed.verify(n);
      reverseBytesAfterTick.push(feed.receiptStreamBytes());
      if(n===1)assert.equal(paired.stats().receipts,0);
      if(n===2)await exact;
    }
    const stats=paired.stats();
    assert.equal(stats.receipts,5);assert.equal(stats.acceptedRows,8);assert.equal(stats.credited.length,1);
    assert.deepEqual(stats.masks.map(r=>[r.front,r.mask]).sort((a,b)=>a[0]-b[0]),[[0,3],[1,3],[2,3],[3,3],[4,0]]);
    assert.equal(stats.oddRemainder,1);assert.equal(stats.unconfirmed,1);assert.equal(wrongCredited,false);
    assert.deepEqual(reverseBytesAfterTick,[0,465,465]);assert.equal(custody.stats().signatures,0);
    stop.abort();await wrong;
    const streams=await feed.closed();closed=true;
    assert.equal(streams.connections,31);
    console.log(JSON.stringify({diagnostic:'fixed two-tick custody on designated live feed edges',paidOperation:false,
      durableSignedRows:stats.acceptedRows,all31StreamsClosed:true,distinctFullValues:!selected.equals(collision),
      equalPublic20BytePrefixes:selected.subarray(0,20).equals(collision.subarray(0,20)),wrongCredited,
      originalPerTickSignatures:custody.stats().signatures,reverseBytesAfterTick,stats,streams},null,2));
  }finally{if(!closed)await feed.closed();}
}finally{rmSync(root,{recursive:true,force:true});}

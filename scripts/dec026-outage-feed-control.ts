/** Partial-feed control. Five signers, three real TLS entries, sixteen real TLS desktop clients. */
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {generateIdentity} from '../packages/core/src/index.js';
import {openGeometryFeed} from './dec026-feed-geometry-wire.js';
import {openLiveCustody} from './dec026-two-origin-live-custody.js';

async function run(compact:boolean) {
  const dir=mkdtempSync(join(tmpdir(),'dec026-partial-'));
  const custody=openLiveCustody(dir,Array.from({length:5},()=>generateIdentity()));
  const marker=randomBytes(32);
  const hits:number[]=[], rounds:boolean[][][]=Array.from({length:16},()=>[]);
  const slotHistory:number[][]=Array.from({length:5},()=>[]);
  let tick=0;
  const feed=await openGeometryFeed(2,(id,payload)=>{
    if(payload.subarray(0,32).equals(marker))hits.push(id);
  },true,custody,false,{
    periodicCompact:compact,
    available:f=>!(f===3 && tick===1 || f===4 && tick>=3 && tick<=5),
    mark:(id,t,p)=>{assert.equal(rounds[id].length,t-1);rounds[id].push([...p]);}
  });
  let closed;
  try {
    const start=performance.now();
    for(tick=1;tick<=34;tick++){
      await delay(Math.max(0,start+(tick-1)*1000-performance.now()));
      const frames=Array.from({length:5},()=>randomBytes(128));
      if(tick===4)marker.copy(frames[0]);
      feed.publish(frames);
      await delay(350);
      feed.verify(tick);
    }
    const tickBytes=feed.tickBytes(),receiptStreamBytes=feed.receiptStreamBytes();
    for(const result of rounds)assert.deepEqual(result,rounds[0]);
    rounds[0].forEach((row,i)=>row.forEach((present,f)=>{
      if(!present)slotHistory[f].push(i+1);
    }));
    assert.deepEqual(slotHistory,[[],[],[],Array.from({length:compact?32:1},(_,i)=>i+1),[3,4,5]]);
    assert.deepEqual(hits.sort((a,b)=>a-b),Array.from({length:16},(_,i)=>i));
    for(const f of [3,4]) {
      for(const missing of slotHistory[f])assert.throws(()=>custody.read(f,missing));
      custody.read(f,34);
    }
    assert.equal(tickBytes[2],tickBytes[3],'same public size on cover and marker');
    closed=await feed.closed();
    return {periodicCompact:compact,actualTicks:34,publicCutoffMs:150,fullAnchorEvery:compact?32:1,
      linkedEncryptedTcpBytes:closed.encryptedTcpBytes,links:closed.connections,tickBytes,
      receiptStreamBytes,unresolvedByOrigin:slotHistory,verifiedMarkerDesktops:hits.length,
      receiverVerification:'Each absent row stayed unknown after the original signed new head, including on disk.'};
  }finally{if(!closed)await feed.closed();rmSync(dir,{recursive:true,force:true});}
}
const [mode,output]=process.argv.slice(2);
assert((mode==='compact' || mode==='full') && output);
writeFileSync(output,JSON.stringify(await run(mode==='compact'),null,2)+'\n');

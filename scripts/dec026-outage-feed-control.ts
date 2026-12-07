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

async function run(mode:string) {
  const compact=mode==='compact', reanchor=mode==='reanchor' || mode==='late', injectDelay=mode==='late';
  const dir=mkdtempSync(join(tmpdir(),'dec026-partial-'));
  const custody=openLiveCustody(dir,Array.from({length:5},()=>generateIdentity()));
  const marker=randomBytes(32);
  const hits:number[]=[], rounds:boolean[][][]=Array.from({length:16},()=>[]);
  const slotHistory:number[][]=Array.from({length:5},()=>[]);
  let tick=0;
  const feed=await openGeometryFeed(2,(id,payload)=>{
    if(payload.subarray(0,32).equals(marker))hits.push(id);
  },true,custody,false,{
    periodicCompact:compact,publicReanchor:reanchor,
    delayMs:(entry,f,t)=>injectDelay && entry===1 && f===1 && t>=7 && t<=11?1050:0,
    available:f=>!(f===3 && tick===1 || f===4 && tick>=3 && tick<=5),
    mark:(id,t,p)=>{assert.equal(rounds[id].length,t-1);rounds[id].push([...p]);}
  });
  let closeStarted=false;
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
    for(const [id,result] of rounds.entries()) {
      if(injectDelay && id%3===1) {
        const delayed=result.flatMap((rows,i)=>rows[1]?[]:[i+1]);
        assert.deepEqual(delayed,[7,8,9,10,11]);
        assert.deepEqual(result.map(rows=>rows.filter((_,f)=>f!==1)),rounds[0].map(rows=>rows.filter((_,f)=>f!==1)));
      } else assert.deepEqual(result,rounds[0]);
    }
    const losses=feed.custodyLosses();
    if(injectDelay) {
      assert.equal(losses.expiredCustodyRows,5);
      for(let t=7;t<=11;t++)assert.throws(()=>custody.read(1,t));
      custody.read(1,12);
    }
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
    closeStarted=true;
    const closed=await feed.closed();
    return {mode,losses,periodicCompact:compact,publicReanchor:reanchor,
      designatedEntryDelayedTicks:injectDelay?[7,8,9,10,11]:[],actualTicks:34,publicCutoffMs:150,sourceAnchorEvery:reanchor?4:compact?32:1,
      linkedEncryptedTcpBytes:closed.encryptedTcpBytes,links:closed.connections,tickBytes,
      receiptStreamBytes,unresolvedByOrigin:slotHistory,verifiedMarkerDesktops:hits.length,
      receiverVerification:'Each absent row stayed unknown after the original signed new head, including on disk.'};
  }finally{if(!closeStarted)await feed.closed();rmSync(dir,{recursive:true,force:true});}
}
const [mode,output]=process.argv.slice(2);
assert((mode==='compact' || mode==='full' || mode==='reanchor' || mode==='late') && output);
writeFileSync(output,JSON.stringify(await run(mode),null,2)+'\n');

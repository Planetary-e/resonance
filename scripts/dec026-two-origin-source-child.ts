/** The two cutoff orderings terminate a real process without orderly publisher shutdown. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { verifyCacheReceipt } from './dec026-two-origin-cache.js';
import { openSource, type SourceInput } from './dec026-two-origin-source-state.js';

import {awaitSlot,persistOriginalCut,resumedLive} from './dec026-two-origin-source-bridge.js';

const input:SourceInput=JSON.parse(readFileSync(process.argv[2],'utf8'));
const mode=process.argv[3],source=openSource(input,mode==='recover'?Number(process.argv[4]):input.cutoff);
const send=(event:object)=>new Promise<void>((resolve,reject)=>process.send!(event,error=>error?reject(error):resolve()));
if(mode==='live-restart'){
  const bridge=await resumedLive(input);await send({kind:'live-restored',bridge});process.disconnect!();
}else{
if(mode==='produce-covered' || mode==='produce-gap'){
  const witness=source.witness('create-new'),publisher=source.publisher('create-new');
  const epoch=publisher.epoch().toString('hex');publisher.close();
  const result=witness.run('deposit',input.deposit,()=>source.store.depositPreauthorized(input.deposit,input.admission,input.cutoff-1));
  assert(result.status==='stored'&&result.receipt);
  assert.equal(source.watch.signal(input.coupon,input.grant,input.deposit,source.pending)?.ordinal,1);
  if(mode==='produce-covered'&&process.argv[5]==='bridge')await awaitSlot(input.cutoff);
  source.saveCut();
  await send({kind:'committed',epoch,depositReceipt:result.receipt});
  if(mode==='produce-gap')process.kill(process.pid,'SIGKILL');
}
const page=source.seal();
if(mode==='produce-covered'&&process.argv[5]==='bridge')persistOriginalCut(input,page);
if(mode==='recover'){
  await send({kind:'recovered-page',page:page.toString('base64')});process.disconnect!();
}else{
  const reply=once(process,'message',{signal:AbortSignal.timeout(20000)});
  await send({kind:'copy-ready',page:page.toString('base64')});
  const [message]=await reply;
  verifyCacheReceipt(Buffer.from(message.receipt,'base64'),input.cacheDid,input.front,page,source.identity.did);
  await send({kind:'verified-cache-barrier'});
  process.kill(process.pid,'SIGKILL');
}
}

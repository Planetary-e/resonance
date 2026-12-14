// Run with the loopback test certificate and NODE_EXTRA_CA_CERTS (see app-bridges.mjs).
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRelayContactHintV1, readBridgeCatalog } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { recentBridgeInvitation } from '../../../mobile/src/bridge-client.ts';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.ts';
import { makePost, recover } from '../../../mobile/src/exchange.ts';

async function port() {
  const s = net.createServer().listen(0,'127.0.0.1');
  await once(s,'listening');
  const p = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return p;
}
async function wait(check,label,timeout=45000,interval=250) {
  const end = Date.now()+timeout;
  while (Date.now()<end) { if (await check()) return; await sleep(interval); }
  throw new Error(label);
}
const root = await mkdtemp(join(tmpdir(),'resonance-replica-hours-'));
const tls = {cert:await readFile(join(process.env.RESONANCE_EVAL_CERT_DIR,'localhost.crt')),
  key:await readFile(join(process.env.RESONANCE_EVAL_CERT_DIR,'localhost.key'))};
const shared = randomBytes(32).toString('hex');
const servers = new Set();
const host = '127.0.0.1';
const make = cfg => createRelayServer({host,...cfg});
async function start(s) { await s.start(); servers.add(s); }
async function stop(s) { await s.stop({graceful:true}); servers.delete(s); }
const memory = new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}});
const disk = new Map();
const save = p=>disk.set(p.record.publicationId,structuredClone(p));
const discovery = endpoints=>({endpoints,reachability:endpoints.length?'direct':'outbound-only',
  supportedGroups:['public'],storage:{capacityBytes:1e7,availableBytes:1e7}});
const getCatalog = endpoint=>readBridgeCatalog({endpoint},(url,raw)=>new Promise((resolve,reject)=>{
  const ws = new WebSocket(url);
  ws.onopen=()=>ws.send(raw); ws.onmessage=e=>{resolve(e.data);ws.close();};
  ws.onerror=()=>reject(new Error('catalog socket error')); ws.onclose=e=>reject(new Error(e.reason || 'closed'));
}));
const fp = new Uint8Array(64).fill(42);
const control = process.env.RESONANCE_SUCCESSOR_STORAGE_CONTROL === '1';
// A fresh process ensures neither the bridge catalog nor a post key can leak between users.
if (process.argv[2] === 'new-user') {
  process.once('message', async ({ invite }) => {
    const offer=makePost('I have a pump','offer',fp,invite);
    let error;
    const began=performance.now();
    try {
      await recover(offer,save);
      for(let i=0;!offer.matches.length && i<3;i++){await sleep(1000); await recover(offer,save);}
    } catch(e){error=e.message;}
    process.send({publicationId:offer.record.publicationId, published:offer.published, matches:offer.matches.map(m=>m.notice.partnerPublicationId),
      elapsedMs:Math.round(performance.now()-began),error},()=>process.disconnect());
    await rm(root,{recursive:true,force:true});
  });
} else {
  async function fresh(invite) {
    const p=fork(fileURLToPath(import.meta.url),['new-user'],{stdio:['ignore','inherit','inherit','ipc']});
    const result=once(p,'message');
    const exit=once(p,'exit');
    p.send({invite});
    const [report]=await result;
    assert.equal((await exit)[0],0);
    return report;
  }
  try {
    const [ap,bp,sp]=await Promise.all([port(),port(),port()]);
    const a='wss://'+host+':'+ap+'/', b='wss://'+host+':'+bp+'/';
    const originDir=join(root,'origin');
    const originId=loadOrCreateRelayIdentity(originDir).did;
    const dirs=[0,1,2].map(i=>join(root,'old-'+i));
    const ids=dirs.map(p=>loadOrCreateRelayIdentity(p).did);
    const pass='disposable-test-identity';
    const aId=loadOrCreateRelayIdentity(join(root,'a'),pass).did;
    const storageUrl='ws://'+host+':'+sp+'/';
    const gw=(name,port,url,targets,other)=>make({port,tls,identityPassphrase:pass,persistDir:join(root,name),
      relayDiscovery:discovery([url]),bridge:{targetIds:targets,directoryKey:shared},
      relayLinks:other?{targets:[createRelayContactHintV1('configured',a,aId)]}:undefined});
    const founder=gw('a',ap,a,[originId,...ids],false);
    await start(founder);
    const origin=make({port:sp,persistDir:originDir,relayDiscovery:discovery([storageUrl]),bridgeSeeds:[a],
      inboundReplicaTargetIds:ids,desiredReplicaCount:3,minimumHealthyReplicaCount:3,replicaRepairIntervalMs:300});
    await start(origin);
    const old=[];
    for(const dir of dirs){
      // These authenticated reverse links supply the initial three receipts.
      const s=make({port:0,persistDir:dir,relayDiscovery:discovery([]),
        relayLinks:{targets:[createRelayContactHintV1('configured',storageUrl,originId)]},replicaRepairIntervalMs:300});
      old.push(s); await start(s);
    }
    await sleep(2200);
    await wait(async()=>origin.getStats().inbound_authenticated_relays===3 &&
      (await getCatalog(a)).targets.some(k=>k.relayId===originId),'initial community');
    const need=makePost('Looking for a pump','need',fp,a+'#bridges');
    await recover(need,save);
    await wait(()=>origin.getReplicaPlacementStatus(need.record.publicationId)?.confirmedReplicaCount===3,'initial copies');
    // Generate successor identities only after the original publication has three receipts.
    const newDirs=[0,1,2,3].map(i=>join(root,'new-'+i));
    const newIds=newDirs.map(p=>loadOrCreateRelayIdentity(p).did);
    const bId=loadOrCreateRelayIdentity(join(root,'b'),pass).did;
    const second=gw('b',bp,b,control?[originId,newIds[0]]:[originId],true);
    await start(second);
    // Allow normal directory refresh (60 s + jitter) at the origin and on the app.
    await wait(async()=>(await getCatalog(b)).targets.some(k=>k.relayId===originId),'origin discovered successor bridge',155000,5000);
    await wait(async()=>{
      await recover(need,save);
      return JSON.parse(memory.get('resonance-bridge-contacts-v1:'+need.relay) ?? '[]').some(h=>h.relayId===bId);
    },'app learned successor bridge through protocol',90000,5000);
    await stop(founder);
    await recover(need,save);
    const invite=recentBridgeInvitation(need.relay,true);
    assert.ok(invite?.startsWith(b+'#bridges='+bId+'&join='),'signed bridge-scoped volunteer invitation');
    const before=await fresh(invite);
    assert.ok(before.matches.includes(need.record.publicationId),'fresh participant can find old publication before storage turnover');

    const successors=[];
    const phases=[];
    // Bring a replacement online before each orderly retirement. Supply only the invitation.
    for(const [i,retiring] of [...old,origin].entries()){
      const s=make({port:0,persistDir:newDirs[i],relayDiscovery:discovery([]),bridgeSeeds:[invite],replicaRepairIntervalMs:300});
      successors.push(s); await start(s);
      await sleep(4500);
      phases.push({replacing:i===3?'origin':'replica-'+i,
        successorTargets:(await getCatalog(b)).targets.filter(k=>newIds.includes(k.relayId)).length,
        successorPublications:successors.map(s=>s.getStats().active_publications)});
      if(i===3) await wait(()=>second.getReplicaPlacementStatus(need.record.publicationId)?.confirmedRelayIds.filter(id=>newIds.includes(id)).length>=3,'three successor receipts before origin retirement');
      await stop(retiring);
    }
    await sleep(2000);
    assert.ok(![founder,origin,...old].some(s=>servers.has(s)));
    const catalog=await getCatalog(b);
    assert.equal(catalog.entry.relayId,bId);
    assert.ok(catalog.targets.every(k=>newIds.includes(k.relayId)));
    const after=await fresh(invite);
    const recovered=after.matches.includes(need.record.publicationId);
    assert.ok(after.published && recovered,'fresh user must match original after full turnover');
    await wait(()=>second.getReplicaPlacementStatus(after.publicationId)?.confirmedReplicaCount>=3,'fresh publication has independent successor receipts');
    console.log('TURNOVER_RESULT', JSON.stringify({control,initialReceipts:3,initialNodesRetired:5,
      successorNodes:servers.size,phases,verifiedInvite:true,liveSuccessorTargets:catalog.targets.length,
      preTurnoverPositive:before.matches.includes(need.record.publicationId),
      successorPublicationsBeforeReader:phases.at(-1).successorPublications,
      successorReceipts:second.getReplicaPlacementStatus(need.record.publicationId)?.confirmedReplicaCount, newPublicationReceipts:second.getReplicaPlacementStatus(after.publicationId)?.confirmedReplicaCount, published:after.published,matchedOriginal:recovered,elapsedMs:after.elapsedMs,error:after.error}));
    assert.ok(after.published && recovered,'fresh user must match original after full turnover');
  } finally {
    for(const s of [...servers].reverse()) await stop(s);
    await rm(root,{recursive:true,force:true});
  }
}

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
import { ReplicaHours } from '../../../relay/src/replica-hours.ts';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.ts';
import { makePost, recover } from '../../../mobile/src/exchange.ts';

async function port() {
  const s = net.createServer().listen(0,'127.0.0.1');
  await once(s,'listening');
  const p = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return p;
}
async function wait(check,label) {
  const end = Date.now()+45000;
  while (Date.now()<end) { if (await check()) return; await sleep(250); }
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
async function stop(s) { await s.stop({graceful:false}); servers.delete(s); }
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
try {
  const [ap,bp,sp] = await Promise.all([port(),port(),port()]);
  const a='wss://'+host+':'+ap+'/', b='wss://'+host+':'+bp+'/';
  const originDir=join(root,'origin');
  const originId=loadOrCreateRelayIdentity(originDir).did;
  const dirs=['day1','day2','evening','night'].map(x=>join(root,x));
  const ids=dirs.map(p=>loadOrCreateRelayIdentity(p).did);
  const aId=loadOrCreateRelayIdentity(join(root,'a'),'disposable-test-identity').did;
  const bridge=(name,port,url,targets,other)=>make({port,tls,identityPassphrase:'disposable-test-identity',persistDir:join(root,name),
    relayDiscovery:discovery([url]),bridge:{targetIds:targets,directoryKey:shared},
    relayLinks:other?{targets:[createRelayContactHintV1('configured',a,aId)]}:undefined});
  const first=bridge('a',ap,a,[originId],false),second=bridge('b',bp,b,[originId,...ids],true);
  await start(first); await start(second);
  const hours=new ReplicaHours(originDir);
  const today=Math.floor(Date.now()/86400000);
  for(let day=today-3;day<today;day++) for(let h=0;h<24;h++)
    hours.observe(h<8?[ids[3]]:h<16?ids.slice(0,2):[ids[2]],day*86400000+h*3600000);
  const url='ws://'+host+':'+sp+'/';
  const origin=make({port:sp,persistDir:originDir,relayDiscovery:discovery([url]),bridgeSeeds:[a,b],
    inboundReplicaTargetIds:ids,desiredReplicaCount:3,minimumHealthyReplicaCount:3,replicaRepairIntervalMs:300});
  await start(origin);
  const replicas=[];
  for(const [i,persistDir] of dirs.entries()){
    const s=make({port:0,persistDir,relayDiscovery:discovery([]),bridgeSeeds:[b],
      relayLinks:{targets:[createRelayContactHintV1('configured',url,originId)]},replicaRepairIntervalMs:300});
    replicas.push(s); await start(s);
  }
  await sleep(2200);
  await wait(async()=> (await getCatalog(a)).targets.some(k=>k.relayId===originId)
    && (await getCatalog(b)).targets.length===5 && origin.getStats().inbound_authenticated_relays===4,'enrollment');
  const pairs=[];
  for(let i=0;i<4;i++){
    const fp=randomBytes(64);
    const need=makePost('need '+i,'need',fp,a+'#bridges');
    await recover(need,save);
    assert.equal(need.bridgeTarget,originId);
    assert.equal(need.matches.length,0);
    const offer=makePost('offer '+i,'offer',fp,a+'#bridges');
    await recover(offer,save);
    pairs.push([need,offer]);
  }
  for(const [need,offer] of pairs){
    for(const p of [need,offer]){
      await wait(()=>origin.getReplicaPlacementStatus(p.record.publicationId)?.confirmedReplicaCount===3,'three durable receipts');
      const selected=origin.getReplicaPlacementStatus(p.record.publicationId).confirmedRelayIds;
      assert.ok(selected.includes(ids[2]) && selected.includes(ids[3]),'evening and night selected');
    }
    assert.equal(need.replicaRelayIds.length,3);
  }
  await stop(first); await stop(origin);
  await stop(replicas[0]); await stop(replicas[1]); await stop(replicas[2]);
  const negative=structuredClone(disk.get(pairs[0][0].record.publicationId));
  const times=[];
  for(const [need,offer] of pairs){
    const reader=structuredClone(disk.get(need.record.publicationId));
    assert.equal(reader.matches.length,0);
    const start=performance.now();
    try {
      await recover(reader,save);
      assert.ok(reader.matches.some(x=>x.notice.partnerPublicationId===offer.record.publicationId));
      assert.equal(reader.bridgeTarget,originId);
      times.push(Math.round(performance.now()-start));
    } catch(e){times.push(null); console.error('Read failed',String(e));}
  }
  console.log('READ_RESULTS',JSON.stringify(times));
  assert.ok(times.every(x=>x!==null),'nonempty verified reads');
  await stop(replicas[3]);
  await assert.rejects(recover(negative,save));
  assert.equal(negative.matches.length,0);
  console.log('CONTROL_PASS no serving replica');
} finally {
  for(const s of [...servers].reverse()) await stop(s);
  await rm(root,{recursive:true,force:true});
}

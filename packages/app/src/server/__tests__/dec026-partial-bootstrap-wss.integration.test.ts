import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rootCertificates,setDefaultCACertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { expect,it } from 'vitest';
import { createRelayServer } from '@resonance/relay';
import { createRelayTestEndpoints } from '../../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';

it('repairs persisted four-of-five private bootstrap through WSS without direct client sockets or healthy discovery reprobes',async()=>{
 const root=mkdtempSync(join(tmpdir(),'dec026-partial-wss-'));
 const entryEndpoints=await createRelayTestEndpoints(1,'127.0.0.1'),destinationEndpoints=await createRelayTestEndpoints(5,'::1');
 const entry=`wss://127.0.0.1:${entryEndpoints[0].port}/`,urls=destinationEndpoints.map(e=>`wss://[::1]:${e.port}/`);
 const relays:ReturnType<typeof createRelayServer>[]=[];
 const certs=join(import.meta.dirname,'../../../../relay/src/__tests__/fixtures/tls');
 setDefaultCACertificates([...rootCertificates,readFileSync(join(certs,'test-ca.crt'))]);
 const child=fork(fileURLToPath(new URL('./fixtures/dec026-partial-bootstrap-client.ts',import.meta.url)),[],{
  execArgv:['--import','tsx'],cwd:join(import.meta.dirname,'../../../../..'),silent:true,
  env:{...process.env,NODE_EXTRA_CA_CERTS:join(certs,'test-ca.crt')},
 });
 let errors='';child.stderr?.on('data',x=>{errors+=String(x);});
 let id=0;const waiting=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void}>();
 child.on('message',(m:any)=>{if(!m.id)return;const w=waiting.get(m.id);waiting.delete(m.id);if(m.error)w?.reject(new Error(m.error));else w?.resolve(m.result);});
 child.once('exit',()=>{for(const pending of waiting.values())pending.reject(new Error('Client fixture exited'));waiting.clear();});
 const request=(kind:string,extra={})=>new Promise<any>((resolve,reject)=>{const next=++id;const timeout=setTimeout(()=>{waiting.delete(next);reject(new Error('Client fixture command timed out: '+kind));},15000);waiting.set(next,{resolve:value=>{clearTimeout(timeout);resolve(value);},reject:error=>{clearTimeout(timeout);reject(error);}});child.send({id:next,kind,...extra});});
 try{
  for(const [index,url]of [entry,...urls].entries()){
   const relay=createRelayServer({port:0,host:index===0?'127.0.0.1':'::1',persistDir:join(root,'relay-'+index),identityPassphrase:'synthetic bounded WSS control',
    tls:{cert:readFileSync(join(certs,'localhost.crt')),key:readFileSync(join(certs,'localhost.key'))},privateEntryMix:false,privateReplyMix:false,
    relayDiscovery:{endpoints:[url],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}}});
   relays.push(relay);await relay.start();(index===0?entryEndpoints[0]:destinationEndpoints[index-1]).forwardTo(relay.getListeningPort()!);
  }
  for(let i=1;i<=4;i++)expect(relays[0].observeRelayDescriptor(relays[i].getRelayDescriptor()!)).toBe('accepted');
  await request('init',{root:join(root,'client'),entry,urls});
  const traffic=()=>[entryEndpoints[0],...destinationEndpoints].map(endpoint=>endpoint.traffic());
  const delta=(before:ReturnType<typeof traffic>,after:ReturnType<typeof traffic>)=>after.map((row,i)=>({connections:row.connections-before[i].connections,streamBytes:row.clientToServerBytes+row.serverToClientBytes-before[i].clientToServerBytes-before[i].serverToClientBytes}));
  const baselineTraffic=traffic();const initialStarted=performance.now();
  const partial=await request('bootstrap');const initialElapsedMs=performance.now()-initialStarted;const initialTraffic=traffic();expect(partial.saved,JSON.stringify(partial.discoveryErrors)).toEqual([0,1,2,3]);expect(partial.calls).toEqual([0,1,2,3,4]);expect(partial.backoffPending).toBe(true);
  const cached=await request('bootstrap');const cachedTraffic=traffic();expect(cached.calls).toEqual(partial.calls);
  const reopened=await request('reopen');const reopenedTraffic=traffic();expect(reopened.saved).toEqual([0,1,2,3]);expect(reopened.calls).toEqual([0,1,2,3,4,4]);
  expect(relays[0].observeRelayDescriptor(relays[5].getRelayDescriptor()!)).toBe('accepted');
  const repairStarted=performance.now();const repaired=await request('repair');const repairElapsedMs=performance.now()-repairStarted;const repairedTraffic=traffic();expect(repaired.saved).toEqual([0,1,2,3,4]);expect(repaired.calls).toEqual([0,1,2,3,4,4,4]);expect(repaired.failures).toBe(0);
  const operation=await request('operation');expect(operation.operation,JSON.stringify(operation.operation)).toEqual({selected:[0,1,2,3,4],rejectedRoutes:0,results:0,legacySelection:4,recoveredSelection:5,bindingChanges:1,originalPreserved:true});
  expect(operation.peers.length).toBeGreaterThan(0);expect(operation.announcedSockets).toBe(operation.peers.length);expect(new Set(operation.peers)).toEqual(new Set([entryEndpoints[0].port]));
  const source=['packages/app/src/server/session.ts','packages/node/src/client-held-runtime.ts','packages/app/src/server/__tests__/fixtures/dec026-partial-bootstrap-client.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(join(import.meta.dirname,'../../../../..',path))).digest('hex')}));
  const receipt={baseCandidate:'a1ea904',source,scope:'real private WSS/descriptor authentication, encrypted cache and ClientHeldRuntime search; no configured blind-admission verifier or model',
   transportCostBoundary:'actual fixture TCP socket encrypted stream bytes across client-entry and entry-destination edges, no IP/TCP packet or fixed deadline claim',
   stageTraffic:{initial:delta(baselineTraffic,initialTraffic),immediateCached:delta(initialTraffic,cachedTraffic),legacyRetry:delta(cachedTraffic,reopenedTraffic),fifthRepair:delta(reopenedTraffic,repairedTraffic)},
   stageElapsedMs:{initial:initialElapsedMs,fifthRepairIncludingExistingBackoff:repairElapsedMs},
   bootstrapCalls:partial.calls,immediateCalls:cached.calls,reopenedCalls:reopened.calls,repairedCalls:repaired.calls,
   operation:operation.operation,selected:operation.operation.selected,rejectedRoutes:0,clientSocketCount:operation.peers.length,allAnnouncedSocketsObservedConnected:operation.announcedSockets===operation.peers.length,clientOnlyEntrySockets:true,
   destinationForwardedConnections:destinationEndpoints.map(x=>x.traffic().connections)};
  if(process.env.DEC026_PARTIAL_BOOTSTRAP_RECEIPT)writeFileSync(process.env.DEC026_PARTIAL_BOOTSTRAP_RECEIPT,JSON.stringify(receipt,null,2)+'\n');
  await request('close');child.disconnect();
 }catch(error){throw new Error(String(error)+'\n'+errors);}
 finally{setDefaultCACertificates(rootCertificates);if(child.connected)child.disconnect();child.kill();await Promise.allSettled(relays.map(r=>r.stop({graceful:false})));await Promise.allSettled([...entryEndpoints,...destinationEndpoints].map(e=>e.close()));rmSync(root,{recursive:true,force:true});}
},30000);

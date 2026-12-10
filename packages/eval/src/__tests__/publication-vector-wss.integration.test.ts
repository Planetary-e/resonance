import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import * as core from '@resonance/core';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { expect, it, vi } from 'vitest';
import { createBlindAdmissionRequestV2, generateSigningKeyPair, issueBlindAdmissionRequestV2, createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, serializeLeasedIndexOperationV1 } from '@resonance/core';
import { admissionPolicyHead } from '@resonance/core/admission-policy-advance';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createConfiguredAdmissionVerifier, createRelayServer, LeasedIndexStore } from '@resonance/relay';
import { createRelayTestEndpoints } from '../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { FixedWindowOfferScheduler } from '../client-held-retry-capacity.js';
import { IntegratedDiscoveryScheduler, scheduleIntegratedOffer } from '../client-held-integrated-scheduler.js';
import { IntegratedNativeFixtureIssuer } from '../client-held-fixture-issuer.js';

const nativeLimiters = vi.hoisted(() => [] as any[]);
vi.mock('../../../relay/src/rate-limiter.js', async importOriginal => {
 const original = await importOriginal<typeof import('../../../relay/src/rate-limiter.js')>();
 return { ...original, RateLimiter: class extends original.RateLimiter {
  readonly accepted = new Map<string, number>();
  constructor(...args: ConstructorParameters<typeof original.RateLimiter>) { super(...args); nativeLimiters.push(this); }
  override checkMany(key: string, action: 'publish' | 'search' | 'discovery' | 'replica', count: number) {
   const accepted = super.checkMany(key, action, count);
   if (accepted && action === 'discovery') this.accepted.set(key, (this.accepted.get(key) ?? 0) + count);
   return accepted;
  }
 } };
});

it.each(['fresh','nonabsent','abort','no-transport-key','bootstrap-change','policy-query'] as const)('ordinary desktop HTTP publication vector: %s with real private WSS', async mode => {
 const limiterStart = nativeLimiters.length;
 const directory = mkdtempSync(join(tmpdir(), 'dec026-vector-'));
 const entryEndpoints = await createRelayTestEndpoints(2, '127.0.0.1'), destinationEndpoints = await createRelayTestEndpoints(5, '::1');
 const entries = entryEndpoints.map(e => `wss://127.0.0.1:${e.port}/`), destinations = destinationEndpoints.map(e => `wss://[::1]:${e.port}/`);
 const certs = join(import.meta.dirname, '../../../relay/src/__tests__/fixtures/tls');
 const relays: ReturnType<typeof createRelayServer>[] = [], verifiers: Awaited<ReturnType<typeof createConfiguredAdmissionVerifier>>[] = [];
 let child: ChildProcess | undefined, stderr = '', token = '', base = '';
 const decisions: Record<string, number>[] = destinations.map(() => ({}));
 let nativeChildrenClosed = false;const applicationFrames=Array(7).fill(0);
 core.setClientHeldDiagnosticObserver(()=>{}, {digestKey:randomBytes(32)});
 let entered!:()=>void,releaseLookup!:()=>void; const lookupEntered=new Promise<void>(resolve=>{entered=resolve;}), heldLookup=new Promise<void>(resolve=>{releaseLookup=resolve;});
 setDefaultCACertificates([...rootCertificates, readFileSync(join(certs, 'test-ca.crt'))]);
 try {
  const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, { modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]) });
  const pem = `-----BEGIN PUBLIC KEY-----\n${Buffer.from(await crypto.subtle.exportKey('spki', keys.publicKey)).toString('base64')}\n-----END PUBLIC KEY-----\n`;
  const authorityKeys = generateSigningKeyPair(), authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
  const scope = { issuer: 'publication-vector-control', community: 'public', epoch: 'one' }, now = Date.now();
  const policy = await signAdmissionPolicy({ version:1, kind:'admission-policy', revision:1, issuedAt:now-1000, expiresAt:now+86400000,
   activeKey: admissionKeyFingerprint(pem), keys:[{ profile:{version:1,scope,issuerPublicKey:pem,relayUrls:destinations}, notBefore:now-1000,issueUntil:now+3600000,spendUntil:now+7200000,retryUntil:now+86400000 }] },authority,authorityKeys.secretKey);
  for (const [index, endpoint] of [...entryEndpoints, ...destinationEndpoints].entries()) {
   const destination = index - entryEndpoints.length;
   const verifier = destination >= 0 ? await createConfiguredAdmissionVerifier({ directory:join(directory,'verifier'+index),authority,policy,encryptionKey:randomBytes(32),initialize:true }) : undefined;
   if (verifier) verifiers.push(verifier);
   const relay = createRelayServer({ port:0,host:destination>=0?'::1':'127.0.0.1',persistDir:join(directory,'relay'+index),identityPassphrase:'local synthetic vector control',
    tls:{cert:readFileSync(join(certs,'localhost.crt')),key:readFileSync(join(certs,'localhost.key'))},privateEntryMix:false,privateReplyMix:false,
    ...(verifier?{admissionVerifier:{async verifyAndSpend(...args:Parameters<typeof verifier.verifyAndSpend>){const result=await verifier.verifyAndSpend(...args);if(mode==='abort'&&destination===0&&args[1].action==='search'){entered();await heldLookup;}const label=args[1].action+':'+result.status;decisions[destination][label]=(decisions[destination][label]??0)+1;return result;}}}:{}),
    diagnosticObserver:event=>{if(event.frameKind==='raw'&&event.direction==='client_to_relay'&&['private-entry-request','destination-forward'].includes(event.phase))applicationFrames[index]++;},
    relayDiscovery:{endpoints:[destination>=0?destinations[destination]:entries[index]],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}} });
   relays.push(relay);await relay.start();endpoint.forwardTo(relay.getListeningPort()!);
  }
  for (const entry of relays.slice(0,2)) for (const destination of relays.slice(2)) expect(entry.observeRelayDescriptor(destination.getRelayDescriptor()!)).toBe('accepted');
  child = spawn(process.execPath,['--import','tsx',join(import.meta.dirname,'../../../app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts')],{cwd:join(import.meta.dirname,'../../../..'),stdio:['pipe','pipe','pipe','ipc'],env:{...process.env,
   NODE_EXTRA_CA_CERTS:join(certs,'test-ca.crt'),RESONANCE_DATA_DIR:join(directory,'desktop'),RESONANCE_PORT:'0',RESONANCE_DESKTOP_IPC:'1',RESONANCE_RELAY:destinations[0],
   RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS:[entries[0],...destinations].join(','),RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS:entries.join(','),
   RESONANCE_EXPERIMENTAL_PUBLICATION_CONTACT_REUSE:'1',RESONANCE_EXPERIMENTAL_PUBLICATION_VECTOR:'1',RESONANCE_CLIENT_HELD_DIAGNOSTICS:'1',RESONANCE_DIAGNOSTIC_DIGEST_KEY:randomBytes(32).toString('base64url')}});
  child.stderr!.on('data',data=>{stderr+=String(data);});
  await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Desktop startup timeout '+stderr)),20000);child!.stdout!.on('data',chunk=>{const match=/RESONANCE_READY:(\d+)/.exec(String(chunk));if(match){base='http://127.0.0.1:'+match[1];clearTimeout(timer);resolve();}});child!.once('error',reject);child!.once('exit',()=>{clearTimeout(timer);reject(new Error('Desktop exited '+stderr));});});
  const api=async(path:string,body?:unknown,signal?:AbortSignal)=>{const response=await fetch(base+path,{signal,method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json() as any};};
  let id=0;const ipc=(command:string,extra={})=>new Promise<any>((resolve,reject)=>{const next=++id;const listener=(message:any)=>{if(message.id!==next)return;clearTimeout(timer);child!.off('message',listener);message.error?reject(new Error(message.error)):resolve(message.result);};const timer=setTimeout(()=>{child!.off('message',listener);reject(new Error('IPC timeout '+command));},15000);child!.on('message',listener);child!.send!({id:next,command,...extra});});
  expect((await api('/api/init',{password:'publication vector fixture password'})).status).toBe(200);
  const unlocked=await api('/api/unlock',{password:'publication vector fixture password'});expect(unlocked.status,JSON.stringify(unlocked)).toBe(200);token=unlocked.body.token;
  const observers=mode==='policy-query'?{version:1,kind:'admission-policy-observers',authority,genesis:admissionPolicyHead(policy),quorum:4,members:Array.from({length:5},(_,i)=>({publicKey:Buffer.from(generateSigningKeyPair().publicKey).toString('base64url'),endpoint:`wss://127.0.0.1:${33000+i}/`}))}:undefined;
  expect((await api('/api/admission-wallet/policy',{policy,authority,...(observers?{observers}:{})})).status).toBe(200);
  const issuer=new IntegratedNativeFixtureIssuer(scope.issuer,keys),tokens:string[]=[];
  for(let i=0;i<20;i++){const request=await createBlindAdmissionRequestV2(scope,keys.publicKey);tokens.push(await request.finalize(await issueBlindAdmissionRequestV2(issuer,request.request)));}
  expect((await api('/api/admission-wallet/import',{tokens})).status).toBe(200);
  const input={text:'Fresh vector publication ordinary desktop boundary',type:'offer',privacy:'medium'};
  await ipc('set-publication-vector-client-held',{enabled:false});
  await expect(ipc('prepare-publication-vector',{input})).rejects.toThrow('disabled');
  await ipc('set-publication-vector-client-held',{enabled:true});
  const vector=await ipc('prepare-publication-vector',{input});
  expect(vector.filter((row:any)=>destinations.includes(row.endpoint)).map((row:any)=>row.units)).toEqual([6,6,6,6,6]);
  expect(vector.filter((row:any)=>entries.includes(row.endpoint)).reduce((sum:number,row:any)=>sum+row.units,0)).toBe(45);
  const scheduler=new FixedWindowOfferScheduler({limit:10});
  const discovery=new IntegratedDiscoveryScheduler(2,7,()=>[],undefined,true,true);
  const offered=await scheduleIntegratedOffer(scheduler,destinations,()=>discovery.schedulePublicationVector(vector,[...destinations,...entries]));
  await ipc('arm-publication-vector');
  const applicationBefore=[...applicationFrames];
  const before=[...entryEndpoints,...destinationEndpoints].map(e=>e.traffic());
  const counters=()=>nativeLimiters.slice(limiterStart).map(limiter=>[...limiter.accepted.values()].reduce((sum:number,value:any)=>sum+value,0));
  expect(counters()).toHaveLength(7);const chargeBefore=counters();
  // A different local HTTP subject cannot consume the prepared owner's route vector.
  const foreign=await api('/api/items',{...input,text:'Unplanned different publication'});
  expect(foreign.status).not.toBe(200);
  expect([...entryEndpoints,...destinationEndpoints].map(e=>e.traffic())).toEqual(before);
  if(mode==='no-transport-key'){
   const original=core.createRelayPeerResponseV1;
   vi.spyOn(core,'createRelayPeerResponseV1').mockImplementation((request,descriptors,identity,now)=>original(request,descriptors,identity,now,undefined));
  }
  if(mode==='nonabsent'){
   const foreignIndex=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'need',derivationId:'foreign-absent-fuse',fingerprintEpoch:'epoch',fingerprint:new Uint8Array(64),originalCommitment:createOriginalCommitmentV1(new Uint8Array(8),generateOriginalCommitmentKeyV1()),createdAt:Date.now(),expiresAt:Date.now()+86400000},generateLeasedIndexKeyMaterialV1());
   // A real authenticated/encrypted lookup response, but with resident bytes instead of absence.
   vi.spyOn(LeasedIndexStore.prototype,'getExactBytes').mockReturnValue(serializeLeasedIndexOperationV1(foreignIndex));
  }
  const started=performance.now();
  if(mode==='bootstrap-change'){
   await ipc('hold-publication-vector-embedding');const pending=api('/api/items',input);void pending.catch(()=>{});
   await expect.poll(()=>ipc('publication-vector-embedding-status')).toBe(true);
   await ipc('invalidate-publication-vector-bootstrap');await ipc('release-publication-vector-embedding');
   expect((await pending).status).not.toBe(200);
   expect([...entryEndpoints,...destinationEndpoints].map(e=>e.traffic())).toEqual(before);
   expect(await ipc('publication-vector-status')).toMatchObject({begun:0,completed:0,unused:15,complete:false,closed:true});
   offered.complete();
   const exit=once(child,'exit');child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');await exit;nativeChildrenClosed=true;return;
  }
  if(mode==='abort'){
   const controller=new AbortController();const pending=api('/api/items',input,controller.signal);void pending.catch(()=>{});
   await lookupEntered;controller.abort();await expect(pending).rejects.toThrow();
   await expect.poll(async()=> (await ipc('publication-vector-status'))?.closed).toBe(true);
   releaseLookup();
   await expect.poll(async()=> (await ipc('publication-vector-status'))?.unknown).toBeGreaterThan(0);
   expect((await ipc('publication-vector-status')).completed).toBeLessThan(5);
   for(const relay of relays.slice(2))expect(relay.getStats().leased_active_publications).toBe(0);
   expect(decisions.every(row=>!row['publication-write:accepted'])).toBe(true);
   const first=[...entryEndpoints,...destinationEndpoints].map(e=>e.traffic().connections);
   // Flush server handlers after the held genuine verifier completes, without permitting a fresh phase.
   await api('/api/status');
   expect([...entryEndpoints,...destinationEndpoints].map(e=>e.traffic().connections)).toEqual(first);
   offered.complete();
   const exit=once(child,'exit');child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');await exit;nativeChildrenClosed=true;
   return;
  }
  const published=await api('/api/items',input);const elapsedMs=performance.now()-started;offered.complete();
  const status=await ipc('publication-vector-status');
  expect(published.status,JSON.stringify(published)).toBe(200);
  if(mode==='fresh'){
   expect(published.body.status,JSON.stringify({published,status,stderr})).toBe('published');
   expect(status).toMatchObject({requested:15,begun:15,completed:15,unknown:0,unused:0,complete:true,closed:true});
   for(const row of decisions)expect(row).toEqual({'search:accepted':2,'publication-write:accepted':1});
   for(const relay of relays.slice(2))expect(relay.getStats().leased_active_publications).toBe(1);
  }else{
   expect(published.body.status).toBe('pending');expect(status).toMatchObject({begun:5,completed:0,unknown:5,unused:10,complete:false});
   for(const row of decisions)expect(row).toEqual(['no-transport-key','policy-query'].includes(mode)?{}:{'search:accepted':1});
   for(const relay of relays.slice(2))expect(relay.getStats().leased_active_publications).toBe(0);
  }
  expect(elapsedMs).toBeLessThan(10000);
  if(mode==='policy-query')expect(applicationFrames).toEqual(applicationBefore);
  const actualDiscoveryUnits=counters().map((value,index)=>value-chargeBefore[index]);
  for(const [index,endpoint] of [...entries,...destinations].entries()){
   const units=vector.find((row:any)=>row.endpoint===endpoint)?.units??0;
   expect(actualDiscoveryUnits[index],`source ${index} actual discovery exceeds frozen vector`).toBeLessThanOrEqual(units);
  }
  const traffic=[...entryEndpoints,...destinationEndpoints].map((e,i)=>{const after=e.traffic();return {connections:after.connections-before[i].connections,streamBytes:after.clientToServerBytes+after.serverToClientBytes-before[i].clientToServerBytes-before[i].serverToClientBytes};});
  expect(traffic.slice(0,2).reduce((sum,row)=>sum+row.connections,0)).toBeGreaterThanOrEqual(mode==='fresh'?15:5);
  if(mode==='no-transport-key'){
   expect(traffic.slice(0,2).reduce((sum,row)=>sum+row.connections,0)).toBe(5);
   expect(traffic.slice(2).every(row=>row.connections===0&&row.streamBytes===0)).toBe(true);
  }else for(const row of traffic.slice(2)){expect(row.connections).toBeGreaterThanOrEqual(mode==='fresh'?3:1);expect(row.streamBytes).toBeGreaterThan(0);}
  // Frozen plan is consumed exactly once; a stale arm cannot silently start another send.
  await expect(ipc('arm-publication-vector')).rejects.toThrow('No publication vector');
  if(process.env.DEC026_PUBLICATION_VECTOR_RECEIPT)writeFileSync(process.env.DEC026_PUBLICATION_VECTOR_RECEIPT+'.'+mode,JSON.stringify({mode,scope:'one fresh ordinary HTTP publication; actual configured blind admission and two-hop WSS; fixed embedding only; no packet or campaign qualification',elapsedMs,status,actualDiscoveryUnits,vector:vector.map((row:any)=>({role:entries.includes(row.endpoint)?'entry':'destination',source:entries.includes(row.endpoint)?entries.indexOf(row.endpoint):destinations.indexOf(row.endpoint),units:row.units})),decisions,traffic},null,2)+'\n');
  const exit=once(child,'exit');child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');await exit;nativeChildrenClosed=true;
 } finally {
  releaseLookup();vi.restoreAllMocks();core.setClientHeldDiagnosticObserver(undefined);
  if(child&&!nativeChildrenClosed&&child.exitCode===null&&child.signalCode===null){const exit=once(child,'exit');child.kill('SIGKILL');await exit;}
  await Promise.allSettled(relays.map(relay=>relay.stop({graceful:false})));
  for(const verifier of verifiers){await verifier.drainPolicyObservations();verifier.close();}
  await Promise.allSettled([...entryEndpoints,...destinationEndpoints].map(e=>e.close()));setDefaultCACertificates(rootCertificates);rmSync(directory,{recursive:true,force:true});
 }
},60000);

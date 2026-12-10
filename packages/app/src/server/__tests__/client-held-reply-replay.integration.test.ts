import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach,expect,it,vi } from 'vitest';
import { EmbeddingEngine,generateIdentity,generateRelationshipKeyMaterial,parseOfflineDiscoveryDepositV1 } from '@resonance/core';
import { ClientHeldRuntime,deriveStoreKey } from '@resonance/node';
import { MemoryClientHeldNetwork,TEST_ADMISSION } from '../../../../node/src/__tests__/fixtures/client-held-runtime-transport.js';
import { closeSession,getSession,initSession,unlockSession,initiateChannel,refreshClientHeldMailboxes,closeClientHeldChannel,requestClientHeldOffline,listClientHeldMatches,listClientHeldChannels } from '../session.js';
import { CLIENT_HELD_DESKTOP_REPLY_KIND,encodeDesktopReply,CLIENT_HELD_DESKTOP_REQUEST_KIND,encodeDesktopOriginal,encodeDesktopRequest,publicRelationship,newDesktopMatchId,openClientHeldSessionState,desktopReplyReplayGuard,desktopReplyIntent,desktopReplyCapability } from '../client-held-session.js';
import { createAppServer } from '../server.js';
import { issueSessionToken } from '../local-session-auth.js';
const NOW=1_800_000_000_000;
let root:string|undefined,requester:ClientHeldRuntime|undefined;
afterEach(async()=>{await closeSession();await requester?.stop();requester=undefined;vi.restoreAllMocks();vi.unstubAllEnvs();if(root)rmSync(root,{recursive:true,force:true});});
const wallet=()=>({provider:()=>Object.assign(()=>structuredClone(TEST_ADMISSION),{assertMaintenanceDestination:()=>undefined})});

async function setup(){
 root=mkdtempSync(join(tmpdir(),'reply-replay-'));let now=NOW;const mode:{allowed:number;fetches:number;hold?:Promise<void>;entered?:()=>void}={allowed:5,fetches:0};
 vi.stubEnv('RESONANCE_DATA_DIR',root);vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS',undefined);vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS',undefined);
 vi.spyOn(EmbeddingEngine.prototype,'initialize').mockResolvedValue();vi.spyOn(Date,'now').mockImplementation(()=>now);
 await initSession('reply-replay-control');await unlockSession('reply-replay-control','ws://127.0.0.1:1/');
 const s=getSession()!;await s.clientHeldRuntime.stop();
 const network=new MemoryClientHeldNetwork(join(root,'relays'),()=>now,5);
 const ownerDirectory=join(root,'actual-owner-runtime');
 const startOwner=(guard=true)=>ClientHeldRuntime.start({directory:ownerDirectory,identity:s.identity,now:()=>now,autoSchedule:false,admissionWallet:wallet(),
  offlineReplayGuard:guard?desktopReplyReplayGuard(s.clientHeldState):undefined,
  transportFactory:(destination,provider)=>{const client=network.transportFactory(destination,provider);return {...client,fetchOfflineDiscovery:async request=>{mode.fetches++;return client.fetchOfflineDiscovery(request);},depositOfflineDiscoveryReserved:async(bytes,reservation,valid)=>{
   if(mode.hold){mode.entered?.();await mode.hold;}
   valid?.();
   if(network.destinations.findIndex(x=>x.relayId===destination.relayId)>=mode.allowed)throw new Error('injected unavailable replica');
   return client.depositOfflineDiscoveryReserved(bytes,reservation,valid);
  }};}});
 s.clientHeldRuntime=await startOwner();s.remoteRelayUrls=network.destinations.map(x=>x.relayUrl);s.clientHeldState.setDestinations(network.destinations);
 s.clientHeldDiscovery={refreshRequired:false,failures:0,nextAttemptAt:0};
 requester=await ClientHeldRuntime.start({directory:join(root,'actual-requester-runtime'),identity:generateIdentity(),now:()=>now,autoSchedule:false,admissionWallet:wallet(),transportFactory:network.transportFactory});
 const pub=(itemType:'need'|'offer',expiresAt:number)=>({originalBytes:encodeDesktopOriginal({text:'reply control original',itemType,privacyLevel:'medium',epsilon:1,fingerprint:Buffer.from(new Uint8Array(64).fill(3)).toString('base64')}),groupId:'public',itemType,derivationId:'reply-control',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(3),selectedRelays:network.destinations,createdAt:NOW,expiresAt});
 const own=await s.clientHeldRuntime.publish(pub('offer',NOW+120000)),peer=await requester.publish(pub('need',NOW+60000));
 const ours=s.clientHeldRuntime.currentIndex(own.publicationId)!,theirs=requester.currentIndex(peer.publicationId)!;
 const keys=generateRelationshipKeyMaterial(),matchId=newDesktopMatchId();
 const payload=encodeDesktopRequest({version:1,kind:CLIENT_HELD_DESKTOP_REQUEST_KIND,matchId,requesterIndex:theirs,relationship:publicRelationship(keys),similarity:1});
 await requester.requestOfflineDiscovery({index:ours,destinations:network.destinations,payload,replyCapability:desktopReplyCapability(matchId),createdAt:NOW,expiresAt:NOW+60000});
 await s.clientHeldRuntime.refreshMailboxes();
 const crashBeforeOutbox=async()=>{const send=vi.spyOn(s.clientHeldRuntime,'requestOfflineDiscovery').mockRejectedValueOnce(new Error('crash before reply outbox'));await expect(initiateChannel(matchId)).rejects.toThrow('crash before reply outbox');send.mockRestore();expect(s.clientHeldRuntime.listOfflineRequests()).toHaveLength(0);};
 const reopen=async(guard=true)=>{await s.clientHeldRuntime.stop();s.clientHeldState.close();s.clientHeldState=openClientHeldSessionState({path:join(root!,'client-held-session.json'),encryptionKey:deriveStoreKey(s.identity)});s.clientHeldRuntime=await startOwner(guard);};
 const replies=()=>s.clientHeldRuntime.listOfflineRequests();
 const depositBytes=(id:string)=>network.deposits.filter(x=>parseOfflineDiscoveryDepositV1(x.bytes).requestId===id).map(x=>x.bytes);
 return {s,network,mode,matchId,ours,theirs,reopen,crashBeforeOutbox,replies,depositBytes,advance:()=>{now=NOW+61000;},tick:()=>{now++;}};
}

it('public mailbox maintenance after channel-save restart encrypts to the original requester with min expiry',async()=>{
 const f=await setup();await f.crashBeforeOutbox();await f.reopen();
 await refreshClientHeldMailboxes();
 const entry=f.replies()[0],identity=f.s.clientHeldRuntime.offlineRequestIdentity(entry.requestId);
 expect(identity.index).toEqual(f.theirs);expect(identity.index).not.toEqual(f.ours);expect(identity.expiresAt).toBe(NOW+60000);
 expect(entry.generations[0].receiptCount).toBe(5);expect(f.s.clientHeldState.channelByMatch(f.matchId)).toMatchObject({replySent:true,replyRequestId:entry.requestId});
 expect(new Set(f.depositBytes(entry.requestId)).size).toBe(1);
});

it('public repeated initiation resumes one exact partial outbox and never calls stored two replicas sent',async()=>{
 const f=await setup();f.mode.allowed=2;
 await expect(initiateChannel(f.matchId)).rejects.toThrow();const first=f.replies()[0];
 expect(first.generations[0].receiptCount).toBe(2);expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(false);
 // Reproduce the historical incorrectly-promoted local flag; ordinary initiation distrusts it.
 f.s.clientHeldState.markReplySent(f.matchId);await expect(initiateChannel(f.matchId)).rejects.toThrow();
 expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(false);
 f.mode.allowed=5;await initiateChannel(f.matchId);
 expect(f.replies()).toHaveLength(1);expect(f.replies()[0].requestId).toBe(first.requestId);expect(f.replies()[0].generations[0].receiptCount).toBe(5);
 expect(new Set(f.depositBytes(first.requestId)).size).toBe(1);expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(true);
});

it('a verified receiver ACK with only two queue receipts never supplies a third durability receipt',async()=>{
 const f=await setup();f.mode.allowed=2;await expect(initiateChannel(f.matchId)).rejects.toThrow();
 const id=f.replies()[0].requestId;await requester!.refreshMailboxes();
 await expect(initiateChannel(f.matchId)).rejects.toThrow(/three replica receipts/);
 expect(f.replies()[0]).toMatchObject({requestId:id,state:'acknowledged'});expect(f.replies()[0].generations[0].receiptCount).toBe(2);
 expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(false);
});

it.each(['self','expiry','ambiguous'] as const)('public replay blocks historical %s outboxes without retargeting any reservation',async kind=>{
 const f=await setup();await f.crashBeforeOutbox();await f.reopen(false);
 const channel=f.s.clientHeldState.channelByMatch(f.matchId)!,intent=desktopReplyIntent(channel);
 const send=()=>f.s.clientHeldRuntime.requestOfflineDiscovery({index:kind==='self'?f.ours:intent.index,destinations:f.network.destinations,payload:intent.payload,replyCapability:desktopReplyCapability(f.matchId),createdAt:NOW,expiresAt:kind==='self'?f.ours.expiresAt:kind==='expiry'?NOW+30000:intent.expiresAt});
 await send();if(kind==='ambiguous')await send();
 f.s.clientHeldState.markReplySent(f.matchId);
 const ids=f.replies().map(x=>x.requestId),bytes=f.network.deposits.map(x=>x.bytes);await f.reopen();
 await expect(initiateChannel(f.matchId)).rejects.toThrow(/different signed target|Ambiguous/);
 expect(f.replies().map(x=>x.requestId)).toEqual(ids);expect(f.network.deposits.map(x=>x.bytes)).toEqual(bytes);
 expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(false);
});

it('closed channel cannot create a fresh reply after the save-before-outbox boundary',async()=>{
 const f=await setup();await f.crashBeforeOutbox();await closeClientHeldChannel(f.s.clientHeldState.channelByMatch(f.matchId)!.channelId);
 await expect(initiateChannel(f.matchId)).rejects.toThrow('consent');await refreshClientHeldMailboxes();expect(f.replies()).toHaveLength(0);
});

it('persisted runtime consent fences exact retry even if the historical app active flag remains true',async()=>{
 const f=await setup();f.mode.allowed=2;await expect(initiateChannel(f.matchId)).rejects.toThrow();const id=f.replies()[0].requestId;
 await f.s.clientHeldRuntime.setContentConsent(f.s.clientHeldState.channelByMatch(f.matchId)!.channelId,false);
 const bytes=f.network.deposits.map(x=>x.bytes);f.mode.allowed=5;await f.reopen();
 await expect(initiateChannel(f.matchId)).rejects.toThrow('consent');expect(f.network.deposits.map(x=>x.bytes)).toEqual(bytes);
 expect(f.replies()[0].requestId).toBe(id);expect(f.replies()[0].generations[0].receiptCount).toBe(2);
});

it('expired original signed target cannot create a newly encrypted replacement reply',async()=>{
 const f=await setup();await f.crashBeforeOutbox();f.advance();await expect(initiateChannel(f.matchId)).rejects.toThrow('expired');expect(f.replies()).toHaveLength(0);
});

it('durably queued exact reply survives lost local sent marker without another logical request',async()=>{
 const f=await setup();const mark=vi.spyOn(f.s.clientHeldState,'markReplySent').mockImplementationOnce(()=>{throw new Error('crash after queue before marker');});
 await expect(initiateChannel(f.matchId)).rejects.toThrow('crash after queue before marker');mark.mockRestore();
 const id=f.replies()[0].requestId,bytes=f.network.deposits.map(x=>x.bytes);await f.reopen();f.advance();
 await initiateChannel(f.matchId);expect(f.replies()).toHaveLength(1);expect(f.replies()[0].requestId).toBe(id);expect(f.network.deposits.map(x=>x.bytes)).toEqual(bytes);
 expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(true);
});


it('public consent withdrawal during held transport setup prevents every queued reply deposit',async()=>{
 const f=await setup();let release!:()=>void,entered!:()=>void;
 f.mode.hold=new Promise<void>(r=>{release=r;});const waiting=new Promise<void>(r=>{entered=r;});f.mode.entered=entered;
 const before=f.network.deposits.map(x=>x.bytes);const reply=initiateChannel(f.matchId);const rejected=expect(reply).rejects.toThrow('consent');
 await waiting;await closeClientHeldChannel(f.s.clientHeldState.channelByMatch(f.matchId)!.channelId);release();await rejected;
 expect(f.network.deposits.map(x=>x.bytes)).toEqual(before);expect(f.replies()).toHaveLength(1);
 expect(f.replies()[0].generations[0].receiptCount).toBe(0);expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replySent).toBe(false);
});

it('concurrent public reply retries join the same exact outbox creation',async()=>{
 const f=await setup();await f.crashBeforeOutbox();const create=vi.spyOn(f.s.clientHeldRuntime,'requestOfflineDiscovery');
 const [a,b]=await Promise.all([initiateChannel(f.matchId),initiateChannel(f.matchId)]);
 expect(a).toEqual(b);expect(create).toHaveBeenCalledTimes(1);expect(f.replies()).toHaveLength(1);
});

it('the initial requester public API still returns its declared stored two-replica request',async()=>{
 const f=await setup();const two=f.network.destinations.slice(0,2);f.s.remoteRelayUrls=two.map(x=>x.relayUrl);f.s.clientHeldState.setDestinations(two);
 const result=await requestClientHeldOffline(f.ours.publicationId,f.theirs.publicationId);
 expect(f.replies().find(x=>x.requestId===result.requestId)).toMatchObject({state:'stored'});
 expect(f.replies().find(x=>x.requestId===result.requestId)!.generations[0].receiptCount).toBe(2);
});

it('new channel records cannot replace a bound reply request identity or original signed target',async()=>{
 const f=await setup();await initiateChannel(f.matchId);const channel=f.s.clientHeldState.channelByMatch(f.matchId)!;
 expect(()=>f.s.clientHeldState.saveChannel({...channel,replyRequestId:'oreq_'+ 'X'.repeat(43)})).toThrow('identity changed');
 expect(()=>f.s.clientHeldState.saveChannel({...channel,partnerIndex:f.ours})).toThrow('intent');
 expect(f.s.clientHeldState.channelByMatch(f.matchId)!.replyRequestId).toBe(f.replies()[0].requestId);
});


it('public maintenance preserves a genuinely queued past delivery fact after expiry without new reply traffic',async()=>{
 const f=await setup();await initiateChannel(f.matchId);const id=f.replies()[0].requestId;
 const bytes=f.network.deposits.map(x=>x.bytes);f.advance();await f.reopen();
 expect(f.replies()[0].state).toBe('expired');
 await refreshClientHeldMailboxes();
 expect(f.network.deposits.map(x=>x.bytes)).toEqual(bytes);expect(f.replies()).toHaveLength(1);
 expect(f.s.clientHeldState.channelByMatch(f.matchId)).toMatchObject({replySent:true,replyRequestId:id});
});

it('a refreshed requester generation never silently changes an already-created responder reservation',async()=>{
 const f=await setup();f.mode.allowed=2;await expect(initiateChannel(f.matchId)).rejects.toThrow();
 const entry=f.replies()[0],generation=entry.generations[0].generationId,bytes=f.depositBytes(entry.requestId)[0];f.tick();
 await requester!.revise(f.theirs.publicationId,{originalBytes:encodeDesktopOriginal({text:'new requester revision',itemType:'need',privacyLevel:'medium',epsilon:1,fingerprint:Buffer.from(new Uint8Array(64).fill(3)).toString('base64')}),createdAt:NOW+1});
 f.mode.allowed=5;await expect(initiateChannel(f.matchId)).rejects.toThrow('exact deposit receipt');
 expect(f.replies()).toHaveLength(1);expect(f.replies()[0].generations).toHaveLength(1);
 expect(f.replies()[0].generations[0].generationId).toBe(generation);expect(new Set(f.depositBytes(entry.requestId))).toEqual(new Set([bytes]));
});


it('historical sent flag without retained outbox proof cannot mint a replacement request',async()=>{
 const f=await setup();await f.crashBeforeOutbox();f.s.clientHeldState.markReplySent(f.matchId);await f.reopen();
 const before=f.network.deposits.map(x=>x.bytes);await expect(initiateChannel(f.matchId)).rejects.toThrow('outbox is unavailable');
 expect(f.replies()).toHaveLength(0);expect(f.network.deposits.map(x=>x.bytes)).toEqual(before);
});

it('historical responder successor redeposits are retained but cannot be silently adopted as the original reply',async()=>{
 const f=await setup();await f.crashBeforeOutbox();await f.reopen(false);
 const intent=desktopReplyIntent(f.s.clientHeldState.channelByMatch(f.matchId)!);
 const first=await f.s.clientHeldRuntime.requestOfflineDiscovery({index:intent.index,destinations:f.network.destinations,payload:intent.payload,replyCapability:desktopReplyCapability(f.matchId),createdAt:NOW,expiresAt:intent.expiresAt});
 f.tick();await requester!.revise(f.theirs.publicationId,{originalBytes:encodeDesktopOriginal({text:'legacy requester successor',itemType:'need',privacyLevel:'medium',epsilon:1,fingerprint:Buffer.from(new Uint8Array(64).fill(3)).toString('base64')}),createdAt:NOW+1});
 await f.s.clientHeldRuntime.retryOfflineDiscovery(first.requestId);expect(f.replies()[0].generations).toHaveLength(2);
 const before=f.network.deposits.map(x=>x.bytes);await f.reopen();await expect(initiateChannel(f.matchId)).rejects.toThrow('different signed target');
 expect(f.network.deposits.map(x=>x.bytes)).toEqual(before);expect(f.replies()[0].requestId).toBe(first.requestId);expect(f.replies()[0].generations).toHaveLength(2);
});


it('reuses durable owner matches and channel replies without a paid scan, while explicit status refresh still scans all five', async()=>{
 const f=await setup();const received=f.mode.fetches;expect(received).toBe(5);
 const run=vi.spyOn(f.s.clientHeldRuntime,'runOnce'),scan=vi.spyOn(f.s.clientHeldRuntime,'refreshMailboxes');
 expect(listClientHeldMatches().some(row=>row.id===f.matchId)).toBe(true);
 const channel=await initiateChannel(f.matchId);expect(listClientHeldChannels().some(row=>row.id===channel.channelId)).toBe(true);
 expect(f.mode.fetches).toBe(received);expect(run).not.toHaveBeenCalled();expect(scan).not.toHaveBeenCalled();
 const deposits=f.network.deposits.length,lookups=f.network.lookupCalls;
 await initiateChannel(f.matchId);await initiateChannel(f.matchId);
 expect(f.mode.fetches).toBe(received);expect(f.network.deposits).toHaveLength(deposits);expect(f.network.lookupCalls).toBe(lookups);
 // The public refresh wrapper is forceful even at the exact same clock tick.
 // Do not call these three scans necessary for an already durable channel.
 for(let i=0;i<3;i++)await refreshClientHeldMailboxes();
 expect(f.mode.fetches-received).toBe(15);
 await f.reopen();const reopened=f.mode.fetches;await initiateChannel(f.matchId);
 expect(f.mode.fetches).toBe(reopened);expect(f.network.deposits).toHaveLength(deposits);
 await closeClientHeldChannel(channel.channelId);await expect(initiateChannel(f.matchId)).rejects.toThrow('consent');
 expect(f.mode.fetches).toBe(reopened);expect(f.network.deposits).toHaveLength(deposits);
});

it('surfaces an opt-in protected-budget inbox failure instead of claiming a complete fresh refresh',async()=>{
 const f=await setup();f.s.experimentalOwnerReplyBudget=true;
 const refresh=vi.spyOn(f.s.clientHeldRuntime,'refreshMailboxes');
 refresh.mockResolvedValueOnce({errors:['Owner receive/reply budget unavailable; inbox coverage incomplete']});
 await expect(refreshClientHeldMailboxes()).rejects.toThrow('refresh is incomplete');
 refresh.mockResolvedValueOnce({errors:[]});await expect(refreshClientHeldMailboxes()).resolves.toBeUndefined();
 f.s.experimentalOwnerReplyBudget=false;
 refresh.mockResolvedValueOnce({errors:['Owner receive/reply budget unavailable; inbox coverage incomplete']});
 await expect(refreshClientHeldMailboxes()).resolves.toBeUndefined();
});


it('public requester maintenance binds the exact accepted reply and retires only that introduction', async () => {
 const f = await setup();
 const introduction = await requestClientHeldOffline(f.ours.publicationId, f.theirs.publicationId);
 await requester!.refreshMailboxes();
 const peerKeys = generateRelationshipKeyMaterial();
 const reply = await requester!.requestOfflineDiscovery({ index: f.ours, destinations: f.network.destinations,
  payload: encodeDesktopReply({ version: 1, kind: CLIENT_HELD_DESKTOP_REPLY_KIND,
   matchId: introduction.matchId, responderIndex: f.theirs, relationship: publicRelationship(peerKeys) }),
  replyCapability: desktopReplyCapability(introduction.matchId), createdAt: NOW, expiresAt: NOW + 60000 });
 await refreshClientHeldMailboxes();
 const channel = f.s.clientHeldState.channelByMatch(introduction.matchId)!;
 expect(channel.completedIntroduction?.request.requestId).toBe(introduction.requestId);
 expect(channel.completedIntroduction?.reply.requestId).toBe(reply.requestId);
 expect(f.s.clientHeldState.pending(introduction.matchId)).toBeUndefined();
 expect(f.s.clientHeldRuntime.listContentChannels().some(row => row.channelId === channel.channelId && row.consentActive)).toBe(true);
 expect(f.s.clientHeldRuntime.listOfflineRequests().find(row => row.requestId === introduction.requestId)!.generations.every(row => row.acknowledged)).toBe(true);
 const lookups = vi.spyOn(f.s.clientHeldRuntime as any, 'currentTargetIndex');
 await f.s.clientHeldRuntime.runOnce();
 expect(lookups).not.toHaveBeenCalled();
});


it('channel API refreshes every unresolved introduction across restart without accepting inbound offers', async () => {
 const f = await setup();
 const app = createAppServer({ port: 0, relayUrl: 'ws://127.0.0.1:1/' });
 const port = await app.start(), token = issueSessionToken();
 const channels = async () => {
  const response = await fetch(`http://127.0.0.1:${port}/api/channels`, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200); return response.json() as Promise<any[]>;
 };
 try {
  const inbound = f.mode.fetches;
  expect(await channels()).toEqual([]);
  expect(f.mode.fetches).toBe(inbound);
  expect(f.s.clientHeldState.channelByMatch(f.matchId)).toBeUndefined();
  expect(listClientHeldMatches().some(row => row.id === f.matchId)).toBe(true);

  f.mode.allowed = 0;
  await expect(requestClientHeldOffline(f.ours.publicationId, f.theirs.publicationId)).rejects.toThrow();
  const pending = f.s.clientHeldState.listPending()[0];
  expect(pending).toBeDefined();
  let before = f.mode.fetches;
  expect(await channels()).toEqual([]);
  expect(f.mode.fetches - before).toBe(5);
  await f.reopen();
  before = f.mode.fetches;
  expect(await channels()).toEqual([]);
  expect(f.mode.fetches - before).toBe(5);
  expect(f.s.clientHeldState.pending(pending.matchId)).toBeDefined();

  f.mode.allowed = 5;
  expect(await channels()).toEqual([]);
  await requester!.refreshMailboxes();
  const keys = generateRelationshipKeyMaterial();
  await requester!.requestOfflineDiscovery({ index: f.ours, destinations: f.network.destinations,
   payload: encodeDesktopReply({ version: 1, kind: CLIENT_HELD_DESKTOP_REPLY_KIND,
    matchId: pending.matchId, responderIndex: f.theirs, relationship: publicRelationship(keys) }),
   replyCapability: desktopReplyCapability(pending.matchId), createdAt: NOW, expiresAt: NOW + 60000 });
  expect((await channels()).map(row => row.matchId)).toEqual([pending.matchId]);
  expect(f.s.clientHeldState.pending(pending.matchId)).toBeUndefined();
  before = f.mode.fetches;
  expect((await channels()).map(row => row.matchId)).toEqual([pending.matchId]);
  expect(f.mode.fetches).toBe(before);
  await f.reopen();
  before = f.mode.fetches;
  expect((await channels()).map(row => row.matchId)).toEqual([pending.matchId]);
  expect(f.mode.fetches).toBe(before);
  expect(f.s.clientHeldState.channelByMatch(f.matchId)).toBeUndefined();
  before = f.mode.fetches;
  f.advance();
  expect((await channels()).map(row => row.matchId)).toEqual([pending.matchId]);
  expect(f.mode.fetches - before).toBe(5); // Due inbox maintenance still runs.
 } finally { await app.stop(); }
});

// Run with NODE_EXTRA_CA_CERTS pointing at the disposable pilot test CA.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createRelayServer } from '@resonance/relay';
import { createRelayContactHintV1 } from '@resonance/core';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.ts';
import { recentBridgeInvitation } from '../../../mobile/src/bridge-client.ts';
import { makePost, recover, connect, stopMatching } from '../../../mobile/src/exchange.ts';
const root = await mkdtemp(join(tmpdir(), 'resonance-app-bridges-'));
const directoryKey = randomBytes(32).toString('hex');
const pass = 'disposable-fixture-only';
const tlsDir = process.env.RESONANCE_EVAL_CERT_DIR;
const tls = {cert: await readFile(join(tlsDir, 'localhost.crt')), key: await readFile(join(tlsDir, 'localhost.key'))};
async function port() {
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket,'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}
const split = process.env.RESONANCE_EVAL_SPLIT_443 === '1';
const aPort = split ? 443 : await port(), bPort = split ? 443 : await port();
const bHost = split ? '127.0.0.2' : '127.0.0.1';
const a = new URL('wss://127.0.0.1:' + aPort).href, b = new URL('wss://' + bHost + ':' + bPort).href;
const servingId = loadOrCreateRelayIdentity(join(root,'storage')).did;
const bId = loadOrCreateRelayIdentity(join(root,'b'),pass).did;
const aId = loadOrCreateRelayIdentity(join(root,'a'),pass).did;
const state = new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>state.get(k)??null,setItem:(k,v)=>state.set(k,v)}});
function bridge(name, port, endpoint, contacts) {
  return createRelayServer({host:new URL(endpoint).hostname, port, tls, persistDir:join(root,name), identityPassphrase:pass,
    bridge:{targetIds:[servingId],directoryKey},
    relayDiscovery:{endpoints:[endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1e7,availableBytes:1e7}},
    relayLinks:contacts?.length ? {targets:contacts} : undefined,
  });
}
const first = bridge('a',aPort,a,[]);
const second = bridge('b',bPort,b,[createRelayContactHintV1('configured',a,aId)]);
const startStorage = () => createRelayServer({host:'127.0.0.1',port:0,persistDir:join(root,'storage'),bridgeSeeds:[a]});
let storage = startStorage();
const disk = new Map();
const save = p => disk.set(p.record.publicationId,structuredClone(p));
try {
  await first.start();
  await second.start();
  const {readBridgeCatalog} = await import('@resonance/core');
  const query = (url,raw) => new Promise((resolve,reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () => ws.send(raw);
    ws.onmessage = e => {resolve(e.data); ws.close();};
    ws.onerror = ws.onclose = () => reject(new Error('bridge closed'));
  });
  let announced = false;
  for (let i=0; i<20; i++) {
    const catalog = await readBridgeCatalog({endpoint:a, relayId:aId},query);
    if (catalog.peers.some(p => p.relayId === bId)) { announced=true; break; }
    await delay(250);
  }
  assert.ok(announced, 'New bridge did not automatically appear in the signed directory');
  await storage.start();
  const fixed = new Uint8Array(64).fill(42);
  const need = makePost('Bike pump needed','need',fixed,a+'#bridges');
  save(need);
  // Startup includes asynchronous registration on both bridges.
  let ready = false;
  for (let i=0; i<35; i++) {
    const c = await readBridgeCatalog({endpoint:b,relayId:bId},query);
    if (c.targets.some(k => k.relayId === servingId)) {ready=true;break;}
    await delay(700);
  }
  assert.ok(ready, 'Volunteer did not discover and register with the second bridge');
  const wrongPin = makePost('Wrong identity', 'need', fixed, b + '#bridges=' + aId);
  await assert.rejects(recover(wrongPin,save), /Unverified bridge directory/);
  assert.equal(wrongPin.published,false);
  assert.equal(wrongPin.bridgeTarget,undefined);
  await recover(need,save);
  assert.equal(need.bridgeTarget,servingId);
  assert.equal(need.published,true);
  assert.equal(need.bridgeRotation.relayId, aId);
  // Age only the saved selection. Both bridges, TLS and signed relay keys
  // remain live. Observe the actual client sockets across the day boundary.
  const originalSocket = globalThis.WebSocket;
  const contacts = [];
  globalThis.WebSocket = class extends originalSocket {
    constructor(url, ...args) {
      super(url, ...args);
      contacts.push(url);
    }
  };
  try {
    const reopened = structuredClone(disk.get(need.record.publicationId));
    reopened.bridgeRotation.day--;
    // A local failure must not be interpreted as a reason to poll replicas.
    reopened.replicaRelayIds = [aId];
    const before = structuredClone(reopened.bridgeRotation);
    await assert.rejects(recover(reopened, () => { throw new Error('device full'); }), /device full/);
    assert.deepEqual(reopened.bridgeRotation, before);
    assert.deepEqual(contacts, [b, b]); // one challenge and one request, no replay through A
    delete reopened.replicaRelayIds;
    contacts.length = 0;
    await recover(reopened, save);
    assert.deepEqual(contacts, [b]); // hot catalog
    assert.equal(reopened.bridgeRotation.relayId, bId);
    assert.deepEqual(reopened.bridgeRotation.seed, before.seed);
    assert.equal(reopened.bridgeTarget, servingId);
    assert.equal(recentBridgeInvitation(need.relay), b + '#bridges=' + bId);
    assert.ok([...state.values()].every(value => !value.includes('bridgeRotation') && !value.includes('"seed"')));
    // Rotate back while B is still healthy, then lose the selected entry.
    reopened.bridgeRotation.day--;
    contacts.length = 0;
    await recover(reopened, save);
    assert.deepEqual(contacts, [a, a]);
    assert.equal(reopened.bridgeRotation.relayId, aId);
    assert.equal(reopened.bridgeTarget, servingId);
    Object.assign(need, reopened);
  } finally {
    globalThis.WebSocket = originalSocket;
  }
  await first.stop();
  await storage.stop();
  storage = startStorage();
  await storage.start();
  let registeredAgain = false;
  for (let i=0; i<10; i++) {
    await delay(500);
    const c = await readBridgeCatalog({endpoint:b,relayId:bId},query);
    if (c.targets.some(k => k.relayId === servingId)) {registeredAgain=true;break;}
  }
  assert.ok(registeredAgain, 'Volunteer did not restore its bridge contacts after restart');
  await recover(need,save);
  const invitation = recentBridgeInvitation(need.relay);
  assert.equal(invitation, b + '#bridges=' + bId);
  // New phone joins using an independent invitation, with no first-phone cache.
  const firstPhone = new Map(state);
  state.clear();
  const offer = makePost('Bike pump available','offer',fixed,invitation);
  save(offer);
  await recover(offer,save);
  assert.equal(offer.bridgeTarget, servingId);
  for (const [k,v] of firstPhone) state.set(k,v);
  const restored = disk.get(need.record.publicationId);
  await recover(restored,save);
  assert.equal(restored.matches[0].notice.partnerPublicationId,offer.record.publicationId);
  await connect(restored,restored.matches[0],save);
  await recover(offer,save);
  await connect(offer,offer.matches[0],save);
  await recover(restored,save);
  assert.equal(restored.matches[0].connected,true);
  // The original bridge is offline. Resume a queued withdrawal through
  // the surviving entry and require the original store to retain it.
  await assert.rejects(stopMatching(restored, () => { throw new Error('device full'); }), /device full/);
  assert.ok(restored.withdrawal);
  save(restored);
  const pending = structuredClone(disk.get(restored.record.publicationId));
  const beforeWithdrawal = storage.getStats().retained_tombstones;
  await recover(pending,save);
  assert.equal(pending.withdrawn,true);
  assert.equal(pending.bridgeTarget,servingId);
  assert.equal(pending.bridgeRotation.relayId,bId);
  assert.equal(storage.getStats().retained_tombstones,beforeWithdrawal+1);
  const unavailable = makePost('Pinned unavailable', 'need', fixed, invitation);
  unavailable.bridgeTarget = aId;
  await assert.rejects(recover(unavailable,save));
  assert.equal(unavailable.published,false);
  assert.equal(unavailable.bridgeTarget,aId);
  console.log('PASS: rotated between live WSS bridges, handled vault failure and founder loss, recovered match, consent and withdrawal with original storage identity');
} finally {
  await storage.stop(); await second.stop(); await first.stop();
  await rm(root,{recursive:true,force:true});
}

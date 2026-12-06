/** Offline header/geometry control for a common public feed. No resolver, sockets or product authorization. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { secretboxDecrypt, secretboxEncrypt } from '../packages/core/src/index.js';

const cellBytes = 64, cap = 16, scopes = 17 * 5 + 16 * 5;
type Watch = { key: Uint8Array; expires: number; last: number };
const makeWatch = (): Watch => ({ key: randomBytes(32), expires: 100, last: 0 });
const alice = Array.from({length: scopes},makeWatch);
const bob = Array.from({length: scopes},makeWatch);
function wake(w: Watch, seq: number): Buffer {
  const payload = randomBytes(24);
  payload.writeUInt32BE(seq);
  const sealed = secretboxEncrypt(payload,w.key);
  const cell = Buffer.concat([sealed.nonce,sealed.ciphertext]);
  assert.equal(cell.length,cellBytes);
  return cell;
}
let attempts = 0;
function filter(cell: Buffer, watched: Watch[], now: number) {
  assert.equal(cell.length,cellBytes);
  let dispatch = 0;
  // Try every local scope even on a hit. No identifier or per-device routing label is on the feed.
  for (const w of watched) {
    attempts++;
    const clear = secretboxDecrypt(cell.subarray(24),cell.subarray(0,24),w.key);
    if (!clear || now >= w.expires) continue;
    const seq = Buffer.from(clear).readUInt32BE();
    if (seq <= w.last || seq > cap) continue;
    w.last = seq;
    dispatch++;
  }
  return dispatch;
}
const checks: string[] = [];
function check(ok: unknown, name: string) { assert(ok,name); checks.push(name); }
const last = alice[scopes-1], target = wake(last,1), damaged = Buffer.from(target);
damaged[45] ^= 1;
check(!filter(randomBytes(cellBytes),alice,0) && !filter(damaged,alice,0),'padding and altered ciphertext trigger no dispatch');
check(!filter(target,bob,0) && filter(target,alice,0)===1,'same broadcast cell dispatches only at the holder of its scope key');
check(!filter(target,alice,0) && !filter(wake(last,cap+1),alice,0),'duplicate and over-budget wake rejected');
check(!filter(wake(last,2),alice,100),'owner rejects expired watch even when relay has correct key');
// A returning desktop requests a public batch interval, without telling the
// entry which mailbox it owns. The caller treats an evicted interval as a gap.
const batches: {epoch:number; cells:Buffer[]}[] = [];
function publish(epoch: number, cells: Buffer[]) {
  assert(cells.length === 5 && cells.every(c => c.length === cellBytes));
  assert(!batches.length || epoch === batches.at(-1)!.epoch+1);
  batches.push({epoch,cells});
  if (batches.length > 4) batches.shift();
}
function replay(after: number) {
  if (!batches.length || after < batches[0].epoch-1 || after > batches.at(-1)!.epoch)
    return { gap:true, batches:[] };
  return { gap:false, batches:batches.filter(b=>b.epoch>after) };
}
for (let epoch=1;epoch<=5;epoch++) {
  const cells: Buffer[] = Array.from({length:5},()=>randomBytes(cellBytes));
  if (epoch===3) cells[2] = wake(last,2);
  publish(epoch,cells);
}
const recovery = replay(2);
check(!recovery.gap && recovery.batches.length===3,'reconnect obtains a retained contiguous public interval');
const restored = recovery.batches.flatMap(b=>b.cells);
check(restored.reduce((n,c)=>n+filter(c,alice,1),0)===1 && restored.every(c=>!filter(c,bob,1)),
  'same retained interval recovers only the addressed wake without per-mailbox registration');
check(restored.every(c=>!filter(c,alice,1)) && replay(0).gap && replay(6).gap,
  'replay is idempotent and a pruned or future cursor explicitly reports missing coverage');
const before = attempts;
const padding = Array.from({length:100},()=>randomBytes(cellBytes));
const start = performance.now();
for (const cell of padding) assert.equal(filter(cell,alice,1),0);
const wallMsFor100Cells = performance.now()-start;
assert.equal(attempts-before,100*scopes);
const model = [];
// Five independent destinations feed each of three public entries. Each of sixteen
// desktops hears one entry's identical aggregate. Price each direction's WS/TLS DATA.
const recordBytes = (payload: number) => payload + (payload<=125?2:4) + 22;
for (const perDestination of [1,2,4,8]) {
  const destinationPayload = perDestination * cellBytes;
  const entryPayload = 5 * destinationPayload;
  const bytesPerTick = 15*recordBytes(destinationPayload) + 16*recordBytes(entryPayload);
  for (const intervalMs of [500,1000,2000]) {
    const ticks = Math.ceil(4.5*3600*1000/intervalMs);
    model.push({perDestination,intervalMs,bytesPerTick,referenceBytesIn4_5h:ticks*bytesPerTick,
      perClientLocalDecryptionsPerTick:5*perDestination*scopes,
      lastOfEightAtOneDestinationDelayMs:Math.ceil(8/perDestination)*intervalMs,
      lastOfSixteenAtOneDestinationDelayMs:Math.ceil(16/perDestination)*intervalMs});
  }
}
const referencePath = 'docs/handover/2026-12-06/dec026-joint-preflight/nested-wire.json';
const measured = JSON.parse(readFileSync(referencePath,'utf8')) as {wireRows:{format:string;frames:number[]}[]};
const sampledRequestBytes = Math.min(...measured.wireRows.filter(row=>row.format==='compact').map(row=>row.frames[0]));
assert(Number.isSafeInteger(sampledRequestBytes) && sampledRequestBytes>0);
const bytesPerSecondPerDesktop = 10*sampledRequestBytes/10;
const uniformReturnReference = {referencePath, sampledRequestBytes, bytesPerSecondPerDesktop,
  offeredDesktopHours:16*4.5, firstLegDataBytes:bytesPerSecondPerDesktop*16*4.5*3600, completeBudgetBytes:997*1.5*1024**2,
  assumptions:'All 16 desktops continuously reserve identical response bandwidth for 4.5 hours. Each can transmit five fetches and five original ACKs in a single 10 s interval with the sampled per-operation format. No transport header, second leg, feed, or other work charged. This prices one optional cover design; it is not a new privacy requirement or a general protocol lower bound.'};
console.log(JSON.stringify({ kind:'offline-common-feed-header-control', qualified:false, checks,cellBytes,
  scopedKeysPerFullRequester:scopes,wallMsFor100Cells,opensFor100Cells:100*scopes,model,uniformReturnReference,
  semantics:'one dedicated random key per modeled front, generation and route; inbox or ACK fetch still needs separate admission; authorized malicious relay can force bounded work',
  assumptions:'anonymous 64-byte cells in server-originated binary WS frames, one TLS record per batch, no compression, 3 entries, 5 destinations, 16 desktops, one entry per desktop; resident healthy keys and no reconnects',
  omissions:'registration, clock/order padding, sparse and offline recipients, mix anonymity, original ACK wire, historical replay traffic and persistence, TLS setup, receipt completion, power and packet audit; queue delay is a synchronized single-stage burst sensitivity' },null,2));

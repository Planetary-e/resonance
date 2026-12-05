import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { CONTENT_POLL_FRAME_TYPE, createContentPollRequestV1, createPairwiseChannelId, generateRelationshipKeyMaterial,
  type AdmissionCapabilityV2 } from '@resonance/core';
import { createRelayServer } from '../server.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks(); });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const capability: AdmissionCapabilityV2 = { version: 2, kind: 'admission-capability', scheme: 'test-v1',
  issuer: 'community:test', token: 'A'.repeat(43), requestProof: 'B'.repeat(43) };

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dec026-poll-deadline-'));
  const admission = deferred<{ status: 'accepted' | 'rejected' }>(), entered = deferred<void>();
  const verify = vi.fn(async () => { entered.resolve(); return admission.promise; });
  const relay = createRelayServer({ port: 0, host: '127.0.0.1', persistDir: directory,
    admissionVerifier: { verifyAndSpend: verify } });
  await relay.start();
  const socket = new WebSocket(`ws://127.0.0.1:${relay.getListeningPort()}`);
  await once(socket, 'open');
  cleanup.push(async () => { admission.resolve({ status: 'accepted' }); socket.terminate();
    await relay.stop({ graceful: false }); rmSync(directory, { recursive: true, force: true }); });
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const request = createContentPollRequestV1({ channelId: createPairwiseChannelId(`match_${'C'.repeat(43)}`, 'rel_one', 'rel_two'),
    createdAt: now, expiresAt: now + 1_000 }, generateRelationshipKeyMaterial());
  const timers = new Map<unknown, { callback: () => void; delay: number }>();
  const originalTimer = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay: number, ...args: unknown[]) => {
    const handle = originalTimer(callback, delay, ...args);
    timers.set(handle, { callback, delay }); return handle;
  }) as typeof setTimeout);
  const registered = deferred<{ timer: ReturnType<typeof setTimeout>; expiresAt: number }>();
  let registrations = 0;
  const originalSet = Map.prototype.set;
  vi.spyOn(Map.prototype, 'set').mockImplementation(function(this: Map<unknown, unknown>, key: unknown, value: any) {
    const result = originalSet.call(this, key, value);
    if (key === request.pollId && typeof value?.deliver === 'function') { registrations++; registered.resolve(value); }
    return result;
  });
  const response = once(socket, 'message').then(([raw]) => JSON.parse(raw.toString()));
  const send = () => socket.send(JSON.stringify({ type: CONTENT_POLL_FRAME_TYPE, request, admission: capability }));
  return { socket, request, verify, entered, admission, registered, timers, response, send,
    advance(ms: number) { now += ms; }, registrations: () => registrations };
}

it('subtracts the awaited admission duration from the original signed poll deadline', async () => {
  const f = await fixture(); f.send(); await f.entered.promise;
  f.advance(600); f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise;
  expect(registration.expiresAt).toBe(f.request.expiresAt);
  const timer = f.timers.get(registration.timer)!;
  expect(timer.delay).toBe(400);
  clearTimeout(registration.timer); f.advance(400); timer.callback();
  expect((await f.response).payload.message).toBe('poll_expired');
  expect(f.verify).toHaveBeenCalledTimes(1);
});

it.each([1_000, 1_001])('does not register or deliver a poll whose admission resolves after %ims', async elapsed => {
  const f = await fixture(); f.send(); await f.entered.promise;
  f.advance(elapsed); f.admission.resolve({ status: 'accepted' });
  expect((await f.response).payload.message).toBe('expired');
  expect(f.registrations()).toBe(0);
});

it('keeps admission refusal authoritative even when its decision is late', async () => {
  const f = await fixture(); f.send(); await f.entered.promise;
  f.advance(1_001); f.admission.resolve({ status: 'rejected' });
  expect((await f.response).payload.message).toBe('admission_rejected');
  expect(f.registrations()).toBe(0);
});

it('does not retain an orphan poll when its socket closes during admission', async () => {
  const f = await fixture(); f.send(); await f.entered.promise;
  f.socket.close(); await once(f.socket, 'close');
  f.admission.resolve({ status: 'accepted' });
  await new Promise(resolve => setImmediate(resolve));
  expect(f.registrations()).toBe(0);
});

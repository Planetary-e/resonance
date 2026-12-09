import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { CONTENT_POLL_FRAME_TYPE, CONTENT_SEND_FRAME_TYPE, createContentPollRequestV1, createPairwiseChannelId, generateRelationshipKeyMaterial,
  createChannelMessageOperationV2, serializeContentChannelOperationV2,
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
  const sendAdmission = deferred<{ status: 'accepted' | 'rejected' }>(), sendEntered = deferred<void>();
  let holdSend = false;
  const verify = vi.fn(async (_capability: AdmissionCapabilityV2, context: { action: string }) => {
    if (context.action === 'mailbox-deposit' && holdSend) { sendEntered.resolve(); return sendAdmission.promise; }
    entered.resolve(); return admission.promise;
  });
  const relay = createRelayServer({ port: 0, host: '127.0.0.1', persistDir: directory,
    admissionVerifier: { verifyAndSpend: verify } });
  await relay.start();
  const socket = new WebSocket(`ws://127.0.0.1:${relay.getListeningPort()}`);
  await once(socket, 'open');
  cleanup.push(async () => { admission.resolve({ status: 'accepted' }); socket.terminate();
    await relay.stop({ graceful: false }); rmSync(directory, { recursive: true, force: true }); });
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const recipient = generateRelationshipKeyMaterial();
  const request = createContentPollRequestV1({ channelId: createPairwiseChannelId(`match_${'C'.repeat(43)}`, 'rel_one', 'rel_two'),
    createdAt: now, expiresAt: now + 1_000 }, recipient);
  const timers = new Map<unknown, { callback: () => void; delay: number }>();
  const originalTimer = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay: number, ...args: unknown[]) => {
    const handle = originalTimer(callback, delay, ...args);
    timers.set(handle, { callback, delay }); return handle;
  }) as typeof setTimeout);
  const registered = deferred<{ timer: ReturnType<typeof setTimeout>; expiresAt: number }>();
  let registrations = 0;
  let registrationObserver: ((value: any) => void) | undefined;
  const originalSet = Map.prototype.set;
  vi.spyOn(Map.prototype, 'set').mockImplementation(function(this: Map<unknown, unknown>, key: unknown, value: any) {
    const result = originalSet.call(this, key, value);
    if (typeof value?.deliver === 'function' && value.channelId === request.channelId) {
      registrationObserver?.(value);
      if (key === request.pollId) { registrations++; registered.resolve(value); }
    }
    return result;
  });
  const response = once(socket, 'message').then(([raw]) => JSON.parse(raw.toString()));
  const send = () => socket.send(JSON.stringify({ type: CONTENT_POLL_FRAME_TYPE, request, admission: capability }));
  return { socket, request, recipient, verify, entered, admission, registered, timers, response, send, sendAdmission, sendEntered,
    holdSend() { holdSend = true; },
    now: () => now,
    observeRegistration(observer: (value: any) => void) { registrationObserver = observer; },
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


async function sendSocket(f: Awaited<ReturnType<typeof fixture>>, expiryOffset = 2_000) {
  const socket = new WebSocket(f.socket.url); await once(socket, 'open');
  cleanup.push(async () => { f.sendAdmission.resolve({ status: 'accepted' }); socket.terminate(); });
  const operationBytes = serializeContentChannelOperationV2(createChannelMessageOperationV2(
    f.request.channelId, f.request.relationshipId, 1,
    { kind: 'disclosure', text: 'controlled deadline payload', level: 'specific', createdAt: f.request.createdAt },
    new Uint8Array(32).fill(4), generateRelationshipKeyMaterial(), f.request.createdAt,
    f.request.createdAt + expiryOffset,
  ));
  const response = once(socket, 'message').then(([raw]) => JSON.parse(raw.toString()));
  return { socket, operationBytes, response, send() {
    socket.send(JSON.stringify({ type: CONTENT_SEND_FRAME_TYPE, operationBytes, admission: capability }));
  } };
}

it.each([1_000, 1_001])('refuses an expired pending poll at %ims even before its timer callback executes', async elapsed => {
  const f = await fixture(); f.send(); await f.entered.promise; f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise;
  clearTimeout(registration.timer); // retain actual pending record; independently delay timer cleanup
  const sender = await sendSocket(f);
  f.advance(elapsed); sender.send();
  expect((await sender.response).payload.message).toBe('counterparty_offline');
  expect(f.verify).toHaveBeenCalledTimes(2);
});

it('tests poll expiry after sender admission, rather than at its pre-await arrival time', async () => {
  const f = await fixture(); f.send(); await f.entered.promise; f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise; clearTimeout(registration.timer);
  const sender = await sendSocket(f); f.holdSend(); f.advance(500); sender.send(); await f.sendEntered.promise;
  f.advance(500); f.sendAdmission.resolve({ status: 'accepted' });
  expect((await sender.response).payload.message).toBe('counterparty_offline');
});

it('still delivers the exact signed operation to a genuinely unexpired pending poll', async () => {
  const f = await fixture(); f.send(); await f.entered.promise; f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise; clearTimeout(registration.timer);
  const sender = await sendSocket(f); f.advance(999); sender.send();
  expect((await f.response).payload).toMatchObject({ kind: 'content', operationBytes: sender.operationBytes });
  expect(f.verify).toHaveBeenCalledTimes(2);
});

it('does not deliver an operation whose own expiry passed during sender admission', async () => {
  const f = await fixture(); f.send(); await f.entered.promise; f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise; clearTimeout(registration.timer);
  const sender = await sendSocket(f, 1_000); f.holdSend(); sender.send(); await f.sendEntered.promise;
  f.advance(1_000); f.sendAdmission.resolve({ status: 'accepted' });
  expect((await sender.response).payload.message).toBe('expired');
});

it('does not release expired retained content when its cleanup callback is delayed', async () => {
  const f = await fixture(); f.send(); await f.entered.promise; f.admission.resolve({ status: 'accepted' });
  const registration = await f.registered.promise; clearTimeout(registration.timer);
  const sender = await sendSocket(f, 1_000); sender.send();
  expect((await f.response).payload.operationBytes).toBe(sender.operationBytes);
  // Hold the real delivery record beyond its expiry without executing its cleanup callback.
  for (const [handle, timer] of f.timers) if (timer.delay === 1_000) clearTimeout(handle as ReturnType<typeof setTimeout>);
  f.advance(1_001);
  const next = new WebSocket(f.socket.url); await once(next, 'open');
  cleanup.push(async () => { next.terminate(); });
  const fresh = createContentPollRequestV1({ channelId: f.request.channelId,
    createdAt: f.now(), expiresAt: f.now() + 1_000 }, f.recipient);
  const newRegistration = deferred<any>();
  f.observeRegistration(value => { if (value.pollId === fresh.pollId) newRegistration.resolve(value); });
  const reply = once(next, 'message').then(([raw]) => ({ reply: JSON.parse(raw.toString()) }));
  next.send(JSON.stringify({ type: CONTENT_POLL_FRAME_TYPE, request: fresh, admission: capability }));
  const first = await Promise.race([newRegistration.promise.then(value => ({ registered: value })), reply]);
  expect(first).toHaveProperty('registered.pollId', fresh.pollId);
});

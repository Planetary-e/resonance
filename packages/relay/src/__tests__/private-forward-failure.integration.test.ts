import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createPrivateRequestV1, createPublicationOperationFrame, createPublicationRecord,
  createRelayContactHintV1, decodeUTF8, generatePublicationKeyMaterial,
  parsePrivateResponseV1, serializePrivateRequestLayerV1, serializePublicationOperationFrame,
  setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent,
} from '@resonance/core';
import { discoverRelayContactV1 } from '../relay-discovery-client.js';
import { createRelayServer, type RelayServer, type PrivateForwardDiagnosticEvent, type PrivateDestinationDiagnosticEvent } from '../server.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.restoreAllMocks();
  setClientHeldDiagnosticObserver(undefined);
});

async function pair(diagnostic: 'enabled' | 'disabled' | 'throws' = 'enabled', observe?: () => void, observeGate?: () => void, semantic = false) {
  const directory = mkdtempSync(join(tmpdir(), 'private-forward-failure-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const servers: RelayServer[] = [];
  const events: PrivateForwardDiagnosticEvent[] = [];
  const gateEvents: PrivateDestinationDiagnosticEvent[] = [];
  const semanticEvents: Array<{ role: string; event: ClientHeldSemanticEvent }> = [];
  if (semantic) setClientHeldDiagnosticObserver(() => {}, { digestKey: new Uint8Array(32).fill(23) });
  for (const role of ['entry', 'destination']) {
    const relay = createRelayServer({
      port: 0, host: '127.0.0.1', persistDir: join(directory, role),
      privateEntryMix: false, privateReplyMix: false,
      ...(semantic ? { diagnosticObserver: (event: ClientHeldSemanticEvent) => semanticEvents.push({ role, event }) } : {}),
      privateForwardDiagnostic: diagnostic === 'disabled' ? undefined : event => {
        events.push(event);
        observe?.();
        if (diagnostic === 'throws') throw new Error('Disposable observer failed');
      },
      privateDestinationDiagnostic: diagnostic === 'disabled' ? undefined : event => {
        gateEvents.push(event);
        observeGate?.();
        if (diagnostic === 'throws') throw new Error('Disposable gate observer failed');
      },
      relayDiscovery: {
        endpoints: ['ws://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'],
        storage: { capacityBytes: 1_000_000, availableBytes: 900_000 },
      },
    });
    servers.push(relay);
    cleanup.push(() => relay.stop({ graceful: false }));
    await relay.start();
  }
  const [entry, destination] = servers;
  const endpoints = servers.map(server => `ws://127.0.0.1:${server.getListeningPort()}/`);
  const [entryContact, destinationContact] = await Promise.all(endpoints.map(endpoint =>
    discoverRelayContactV1(createRelayContactHintV1('configured', endpoint))));
  expect(entry.observeRelayDescriptor(destinationContact.responder)).toBe('accepted');
  const failures = () => events;
  async function request(payload: string) {
    const outer = await createPrivateRequestV1(decodeUTF8(payload), entryContact.transportKey!, destinationContact.transportKey!);
    return new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(endpoints[0]);
      const timer = setTimeout(() => { socket.terminate(); reject(new Error('Control timed out')); }, 10_000);
      socket.on('open', () => socket.send(serializePrivateRequestLayerV1(outer.request)));
      socket.on('message', data => { clearTimeout(timer); socket.close(); resolve(data.toString()); });
      socket.on('error', error => { clearTimeout(timer); reject(error); });
      socket.on('close', (code, reason) => {
        clearTimeout(timer);
        reject(new Error(`${code} ${reason}`));
      });
    });
  }
  return { entry, destination, endpoints, entryContact, destinationContact, request, failures, gateEvents, semanticEvents };
}

function publication() {
  const now = Date.now();
  return serializePublicationOperationFrame(createPublicationOperationFrame(createPublicationRecord({
    groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(7),
    itemType: 'offer', createdAt: now, expiresAt: now + 60_000,
  }, generatePublicationKeyMaterial())));
}

it('distinguishes downstream discovery exhaustion while keeping the private wire refusal generic', async () => {
  const control = await pair();
  expect(parsePrivateResponseV1(await control.request(publication())).type).toBe('private_response');
  expect(control.destination.getStats().stored_publications).toBe(1);
  expect(control.failures()).toEqual([]);
  // One contact and one successful forward have used two of the default sixty
  // discovery units. Direct contacts share the entry's source IP at destination.
  for (let index = 2; index < 60; index++) {
    await discoverRelayContactV1(createRelayContactHintV1('configured', control.endpoints[1]));
  }
  await expect(discoverRelayContactV1(createRelayContactHintV1('configured', control.endpoints[1])))
    .rejects.toThrow('4008');
  await expect(control.request(publication())).rejects.toThrow('1011 private_forward_failed');
  expect(control.destination.getStats().stored_publications).toBe(1);
  expect(control.entry.getStats().stored_publications).toBe(0);
  expect(control.failures()).toEqual([{
    cause: 'downstream-closed', peerClose: 'forward-refused', stage: 'request', elapsedMs: expect.any(Number),
  }]);
  expect(control.gateEvents).toEqual([{
    gate: 'private-forward-discovery', outcome: 'refused', cause: 'discovery-capacity', retryAfterMs: expect.any(Number),
  }]);
  expect(control.gateEvents[0].retryAfterMs).toBeGreaterThan(0);
  expect(control.gateEvents[0].retryAfterMs).toBeLessThanOrEqual(60_001);
  const evidence = JSON.stringify([...control.failures(), ...control.gateEvents]);
  for (const privateValue of [...control.endpoints, control.entryContact.responder.relayId,
    control.destinationContact.responder.relayId, 'private_forward_rejected']) {
    expect(evidence).not.toContain(privateValue);
  }
}, 15_000);

it('keeps invalid destination input distinct from discovery exhaustion', async () => {
  const control = await pair();
  await expect(control.request('private-payload-must-not-be-logged')).rejects.toThrow('1011 private_forward_failed');
  expect(control.failures()).toEqual([{
    cause: 'downstream-closed', peerClose: 'invalid-destination', stage: 'request', elapsedMs: expect.any(Number),
  }]);
  expect(JSON.stringify(control.failures())).not.toContain('private-payload-must-not-be-logged');
  expect(control.destination.getStats().stored_publications).toBe(0);
});

it('records a connection failure without transport exception details', async () => {
  const control = await pair();
  await control.destination.stop({ graceful: false });
  await expect(control.request(publication())).rejects.toThrow('1011 private_forward_failed');
  expect(control.failures()).toEqual([{
    cause: 'transport', stage: 'connect', elapsedMs: expect.any(Number),
  }]);
  expect(JSON.stringify(control.failures())).not.toContain(control.endpoints[1]);
});

it('does not emit forwarding evidence unless explicitly configured', async () => {
  const control = await pair('disabled');
  await expect(control.request('invalid-inner-data')).rejects.toThrow('1011 private_forward_failed');
  expect(control.failures()).toEqual([]);
});

it('preserves generic failure and cleanup when the opt-in observer throws', async () => {
  const ordering: string[] = [];
  const original = WebSocket.prototype.close;
  vi.spyOn(WebSocket.prototype, 'close').mockImplementation(function (this: WebSocket, code, reason) {
    if (code === 1011 && reason === 'private_forward_failed') ordering.push('close');
    return original.call(this, code, reason);
  });
  const control = await pair('throws', () => ordering.push('observer'));
  await expect(control.request('invalid-inner-data')).rejects.toThrow('1011 private_forward_failed');
  expect(control.failures()).toHaveLength(1);
  expect(ordering).toEqual(['close', 'observer']);
});

it('reduces arbitrary downstream close codes and reasons to a fixed other marker', async () => {
  const control = await pair();
  const original = WebSocket.prototype.close;
  vi.spyOn(WebSocket.prototype, 'close').mockImplementation(function (this: WebSocket, code, reason) {
    if (code === 4000 && reason === 'invalid_private_destination') {
      return original.call(this, 4987, 'sensitive-peer-controlled-destination-details');
    }
    return original.call(this, code, reason);
  });
  await expect(control.request('invalid-inner-data')).rejects.toThrow('1011 private_forward_failed');
  expect(control.failures()).toEqual([{
    cause: 'downstream-closed', peerClose: 'other', stage: 'request', elapsedMs: expect.any(Number),
  }]);
});

it.each(['disabled', 'throws'] as const)('preserves destination refusal with the %s gate observer', async mode => {
  const ordering: string[] = [];
  const original = WebSocket.prototype.close;
  vi.spyOn(WebSocket.prototype, 'close').mockImplementation(function (this: WebSocket, code, reason) {
    if (code === 4008 && reason === 'private_forward_rejected') ordering.push('close');
    return original.call(this, code, reason);
  });
  const control = await pair(mode, undefined, () => ordering.push('observer'));
  for (let index = 1; index < 60; index++) {
    await discoverRelayContactV1(createRelayContactHintV1('configured', control.endpoints[1]));
  }
  await expect(control.request(publication())).rejects.toThrow('1011 private_forward_failed');
  expect(control.destination.getStats().stored_publications).toBe(0);
  expect(control.gateEvents).toHaveLength(mode === 'disabled' ? 0 : 1);
  expect(ordering).toEqual(mode === 'disabled' ? ['close'] : ['close', 'observer']);
});

it('binds the real destination gate and entry failure to identical forwarded bytes on their observed sockets', async () => {
  const control = await pair('enabled', undefined, undefined, true);
  for (let index = 1; index < 60; index++) {
    await discoverRelayContactV1(createRelayContactHintV1('configured', control.endpoints[1]));
  }
  await expect(control.request(publication())).rejects.toThrow('1011 private_forward_failed');
  const gate = control.gateEvents[0];
  const failure = control.failures()[0];
  const incoming = control.semanticEvents.filter(row => row.role === 'destination'
    && row.event.observerId === gate.localSocketId && row.event.frameKind === 'raw'
    && row.event.phase === 'destination-forward');
  const outgoing = control.semanticEvents.filter(row => row.role === 'entry'
    && row.event.observerId === failure.localSocketId && row.event.frameKind === 'raw'
    && row.event.phase === 'destination-forward');
  expect(incoming).toHaveLength(1);
  expect(outgoing).toHaveLength(1);
  expect(incoming[0].event.frameDigest).toBe(outgoing[0].event.frameDigest);
  expect(incoming[0].event.exchangeDigest).toBe(outgoing[0].event.exchangeDigest);
  expect(gate.cause).toBe('discovery-capacity');
});

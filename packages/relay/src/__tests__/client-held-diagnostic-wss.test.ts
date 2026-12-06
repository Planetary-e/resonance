import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPrivateRequestV1,
  createPublicationOperationFrame,
  createPublicationRecord,
  createRelayContactHintV1,
  createRelayDescriptorV1,
  decodeUTF8,
  diagnosticObserverOverheadMicros,
  generateIdentity,
  generatePublicationKeyMaterial,
  serializePrivateRequestLayerV1,
  serializePublicationOperationFrame,
  setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
  type DiagnosticEncryptionMeasurement,
} from '@resonance/core';
import { discoverRelayContactV1 } from '../relay-discovery-client.js';
import { connectRelayLinkV1 } from '../relay-link-client.js';
import { createRelayServer } from '../server.js';

const directories: string[] = [];
afterEach(() => {
  setClientHeldDiagnosticObserver(undefined);
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('client-held diagnostic WSS lifecycle', () => {
  it('observes discovery, link, and private forward sockets only after real upgrades', async () => {
    const events: ClientHeldSemanticEvent[] = [];
    const errors: unknown[] = [];
    setClientHeldDiagnosticObserver(event => { events.push(event); }, {
      digestKey: new Uint8Array(32).fill(23),
      onError: error => { errors.push(error); },
    });
    const diagnostics = { diagnosticObserver: (event: ClientHeldSemanticEvent) => { events.push(event); },
      diagnosticObserverError: (error: unknown) => { errors.push(error); } };
    const entry = wssRelay('entry', diagnostics);
    const destination = wssRelay('destination', diagnostics);
    let link: Awaited<ReturnType<typeof connectRelayLinkV1>> | undefined;
    let client: WebSocket | undefined;
    try {
      await destination.start();
      await entry.start();
      const destinationEndpoint = endpoint(destination);
      const entryEndpoint = endpoint(entry);
      const destinationContact = await discoverRelayContactV1(createRelayContactHintV1('configured', destinationEndpoint));
      const entryContact = await discoverRelayContactV1(createRelayContactHintV1('configured', entryEndpoint));
      expect(entry.observeRelayDescriptor(destinationContact.responder)).toBe('accepted');

      const identity = generateIdentity();
      const descriptor = createRelayDescriptorV1({
        sequence: 1,
        endpoints: [],
        reachability: 'outbound-only',
        capabilities: {
          storesPublications: true,
          storesMailboxes: true,
          answersQueries: true,
          forwardsQueries: false,
          replicaExchange: false,
        },
        supportedGroups: ['public'],
        storage: { capacityBytes: 1_000_000, availableBytes: 900_000 },
        issuedAt: Date.now(),
        expiresAt: Date.now() + 30_000,
      }, identity);
      link = await connectRelayLinkV1(createRelayContactHintV1('configured', destinationEndpoint), descriptor, identity);

      const publication = createPublicationRecord({
        groupId: 'public',
        fingerprintEpoch: 'pilot-static-v1',
        fingerprint: new Uint8Array(64).fill(19),
        itemType: 'offer',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      }, generatePublicationKeyMaterial());
      const encryption: DiagnosticEncryptionMeasurement[] = [];
      const outer = await createPrivateRequestV1(
        decodeUTF8(serializePublicationOperationFrame(createPublicationOperationFrame(publication))),
        entryContact.transportKey!,
        destinationContact.transportKey!,
        Date.now(),
        value => { encryption.push(value); },
      );
      expect(encryption).toHaveLength(2);
      expect(encryption[0].paddedPlaintextBytes).toBeGreaterThan(encryption[0].plaintextBytes);
      await privateExchange(entryEndpoint, serializePrivateRequestLayerV1(outer.request));

      expect(errors).toEqual([]);
      expect(events.length).toBeGreaterThan(0);
      expect(events.every(event => event.socket.localPort > 0 && event.socket.remotePort > 0)).toBe(true);
      expect(events.some(event => event.phase === 'contact-discovery')).toBe(true);
      expect(events.some(event => event.phase === 'session-control')).toBe(true);
      expect(
        events.some(event => event.phase === 'destination-forward'),
        JSON.stringify(events.map(event => ({ phase: event.phase, role: event.observerRole, kind: event.operationKind }))),
      ).toBe(true);
      expect(
        events.some(event => event.operationKind === 'unknown' || event.phase === 'unknown'),
        JSON.stringify(events.filter(event => event.operationKind === 'unknown' || event.phase === 'unknown')
          .map(event => ({ frameKind: event.frameKind, phase: event.phase, role: event.observerRole, kind: event.operationKind }))),
      ).toBe(false);
      expect(events.some(event => event.frameKind === 'inner'
        && event.operationKind === 'publish'
        && event.phase === 'application-request'
        && event.frameBytes === 0
        && event.costs.signedApplicationRequestBytes > 0)).toBe(true);
      const innerEvents = events.filter(event => event.frameKind === 'inner');
      expect(innerEvents.every(event => event.frameBytes === 0)).toBe(true);
      expect(new Set(innerEvents.map(event => event.exchangeDigest)).size).toBe(1);
      expect(diagnosticObserverOverheadMicros()).toBeGreaterThan(0);
    } finally {
      client?.terminate();
      link?.close();
      await entry.stop({ graceful: false });
      await destination.stop({ graceful: false });
    }
  });
});

function wssRelay(role: string, diagnostics: {
  diagnosticObserver: (event: ClientHeldSemanticEvent) => void;
  diagnosticObserverError: (error: unknown) => void;
}) {
  const directory = `/tmp/resonance-diagnostic-wss-${Date.now()}-${process.pid}-${role}`;
  directories.push(directory);
  return createRelayServer({
    ...diagnostics,
    port: 0,
    host: '127.0.0.1',
    persistDir: directory,
    identityPassphrase: 'diagnostic WSS test identity',
    tls: {
      cert: readFileSync(join(__dirname, 'fixtures/tls/localhost.crt')),
      key: readFileSync(join(__dirname, 'fixtures/tls/localhost.key')),
    },
    relayDiscovery: {
      endpoints: [`wss://127.0.0.1:0/`],
      reachability: 'direct',
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 900_000 },
    },
  });
}

function endpoint(relay: ReturnType<typeof createRelayServer>): string {
  return `wss://127.0.0.1:${relay.getListeningPort()!}/`;
}

function privateExchange(endpointValue: string, raw: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpointValue);
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Private diagnostic exchange timed out'));
    }, 10_000);
    socket.on('open', () => socket.send(raw));
    socket.on('message', () => {
      clearTimeout(timer);
      socket.close();
      resolve();
    });
    socket.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

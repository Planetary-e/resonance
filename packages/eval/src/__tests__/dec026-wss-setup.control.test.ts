/** Bounded measurement control: original private protocol, no session/reuse implementation. */
import { expect, it } from 'vitest';
import WebSocket from 'ws';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRelayServer } from '@resonance/relay';
import { createRelayClient } from '@resonance/node';
import { diagnosticPhase, setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent } from '@resonance/core';
import { IntegratedEdgeProxy, reconcileIntegratedSemanticLedger } from '../client-held-integrated-network.js';

it('measures trusted WSS negotiation before first DATA on both actual private hops', async () => {
  expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0');
  const events: ClientHeldSemanticEvent[] = [], errors: string[] = [];
  setClientHeldDiagnosticObserver(event => events.push(event), {
    digestKey: new Uint8Array(32).fill(29), onError: error => errors.push(String(error)),
  });
  const relays: ReturnType<typeof createRelayServer>[] = [], proxies: IntegratedEdgeProxy[] = [], directories: string[] = [];
  const gates = new Map<string, { relayIndex: number; connectionId: number; phase: string; setupBytes: number; setupRead: number; setupWritten: number; plateauSamples: number }>();
  const gated = new WeakSet<WebSocket>();
  const gateWork: Promise<void>[] = [];
  const originalSend = WebSocket.prototype.send;
  let rejectGate!: (error: Error) => void;
  const gateFailure = new Promise<never>((_resolve, reject) => { rejectGate = reject; });
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  // Hold the first client DATA at the existing send boundary. TLS validation and
  // HTTP upgrade already completed; the server cannot respond to unsent DATA.
  WebSocket.prototype.send = function (this: WebSocket, data: unknown, ...args: unknown[]): void {
    const socket = (this as any)._socket;
    const proxy = proxies.find(candidate => Number(new URL(candidate.endpoint).port) === socket?.remotePort);
    if (!proxy || (this as any)._isServer || gated.has(this)) return Reflect.apply(originalSend, this, [data, ...args]);
    expect(socket.encrypted).toBe(true);
    expect(socket.authorized).toBe(true);
    gated.add(this);
    let forwarded = false;
    const task = (async () => {
      let previous = '', stable = 0;
      for (let attempt = 0; attempt < 100; attempt++) {
        await wait(10);
        if (this.readyState !== WebSocket.OPEN) throw new Error('Socket closed before gated DATA was sent');
        // Test-only read of the existing proxy's live sockets; no production API change.
        const candidates = [...(proxy as any).connections.values()].filter((value: any) =>
          value.front.remotePort === socket.localPort && value.front.localPort === socket.remotePort) as any[];
        expect(candidates).toHaveLength(1);
        const connection = candidates[0];
        const vector = [connection.front.bytesRead, connection.front.bytesWritten, connection.back.bytesRead, connection.back.bytesWritten];
        const current = JSON.stringify(vector);
        stable = current === previous ? stable + 1 : 0; previous = current;
        if (stable < 3) continue;
        expect(vector[0]).toBe(vector[3]); expect(vector[1]).toBe(vector[2]);
        expect(vector[0] + vector[1]).toBeGreaterThan(0);
        const key = `${proxy.relayIndex}:${connection.record.connectionId}`;
        expect(gates.has(key)).toBe(false);
        gates.set(key, { relayIndex: proxy.relayIndex, connectionId: connection.record.connectionId,
          phase: diagnosticPhase(String(data)), setupRead: vector[0], setupWritten: vector[1],
          setupBytes: vector[0] + vector[1], plateauSamples: stable + 1 });
        forwarded = true;
        Reflect.apply(originalSend, this, [data, ...args]);
        return;
      }
      throw new Error('Negotiation counters did not settle before bounded DATA gate');
    })().catch(error => {
      const failure = error instanceof Error ? error : new Error(String(error));
      errors.push(String(failure));
      rejectGate(failure); // Do not wait for a protocol timeout to report a broken gate.
      const callback = args.at(-1);
      try {
        if (!forwarded && typeof callback === 'function') callback(failure);
      } catch (callbackError) { errors.push(String(callbackError)); }
      finally { this.terminate(); }
    });
    gateWork.push(task);
  } as typeof WebSocket.prototype.send;
  let client: ReturnType<typeof createRelayClient> | undefined;
  try {
    for (const [index, host] of ['127.0.0.1', '::1'].entries()) {
      const reservation = createServer(); reservation.listen(0, host); await once(reservation, 'listening');
      const address = reservation.address(); if (!address || typeof address === 'string') throw new Error('No address');
      const port = address.port; await new Promise<void>(resolve => reservation.close(() => resolve()));
      const proxy = await IntegratedEdgeProxy.start(index, port, host); proxies.push(proxy);
      const directory = mkdtempSync(join(tmpdir(), 'dec026-wss-setup-')); directories.push(directory);
      const relay = createRelayServer({ port, host, persistDir: directory, identityPassphrase: 'local measurement fixture',
        diagnosticObserver: event => events.push(event), diagnosticObserverError: error => errors.push(String(error)),
        tls: { cert: readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.crt'), key: readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.key') },
        relayDiscovery: { endpoints: [proxy.endpoint], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
      });
      await relay.start(); relays.push(relay);
    }
    expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
    client = createRelayClient({ relayUrl: proxies[1].endpoint, privateEntryUrls: [proxies[0].endpoint], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    await Promise.race([gateFailure, client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 })]);
    client.disconnect();
    await Promise.all(gateWork);
    await expect.poll(() => proxies.every(proxy => proxy.snapshot().complete)).toBe(true);
    const edges = proxies.map((proxy, relayIndex) => ({ relayIndex, ...proxy.snapshot() }));
    const ledger = reconcileIntegratedSemanticLedger(edges, events);
    expect(errors).toEqual([]); expect(ledger.failures, JSON.stringify(ledger.failures)).toEqual([]);
    const rows = ledger.connections.map(row => {
      const gate = gates.get(`${row.relayIndex}:${row.connectionId}`);
      expect(gate).toBeDefined();
      const final = row.physicalBytes as number, data = row.semanticBytes as number;
      expect(final - gate!.setupBytes - data).toBeGreaterThanOrEqual(0);
      return { ...gate!, hop: row.relayIndex === 0 ? 'entry' : 'destination',
        finalEncryptedStreamBytes: final, matchedDataPayloadBytes: data,
        postSetupNonDataBytes: final - gate!.setupBytes - data };
    });
    expect(rows.filter(row => row.hop === 'entry')).toHaveLength(3);
    expect(rows.filter(row => row.hop === 'destination')).toHaveLength(2);
    expect(gates.size).toBe(rows.length);
    const hops = ['entry', 'destination'].map(hop => {
      const subset = rows.filter(row => row.hop === hop);
      const sum = (field: keyof typeof subset[number]) => subset.reduce((value, row) => value + Number(row[field]), 0);
      return { hop, connections: subset.length, setupBytes: sum('setupBytes'), matchedDataPayloadBytes: sum('matchedDataPayloadBytes'),
        postSetupNonDataBytes: sum('postSetupNonDataBytes'), finalEncryptedStreamBytes: sum('finalEncryptedStreamBytes') };
    });
    const source = ['packages/core/src/private-envelope.ts', 'packages/node/src/private-relay-client.ts', 'packages/relay/src/server.ts',
      'packages/eval/src/client-held-integrated-network.ts', 'packages/eval/src/__tests__/dec026-wss-setup.control.test.ts', 'scripts/dec026-wss-setup.config.ts', 'package-lock.json']
      .map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }));
    const result = { status: 'bounded-control-pass', node: process.version, source, applicationSearches: 1, TLSCertificateValidation: 'enabled; trusted local test CA',
      boundary: 'Encrypted TCP stream bytes at proxy front, once per physical hop; not IP/TCP packet bytes.',
      setupDefinition: 'Bytes settled after trusted TLS + HTTP upgrade, before first client application DATA send. Includes negotiation tickets arriving before gate; excludes late tickets.',
      residualDefinition: 'After-setup bytes minus matched DATA; includes TLS record overhead, WS framing/control/close, late tickets and TLS shutdown, not individually allocated.',
      semanticValid: ledger.valid, semanticFailures: ledger.failures, observerErrors: errors, completeConnections: rows.length, rows, hops,
      limits: ['No packet capture or performance claim.', 'No private sessions or connection reuse implemented.', 'One empty-result protocol search, not configured client-held admission or desktop workload.', 'Do not scale these setup costs onto historical unknown bytes.', 'No keys, payloads, stable identities or message digests exported; only source-file hashes.'] };
    if (process.env.DEC026_SETUP_OUTPUT) writeFileSync(process.env.DEC026_SETUP_OUTPUT, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    else console.log(JSON.stringify(result, null, 2));
  } finally {
    client?.disconnect();
    await Promise.all(gateWork);
    WebSocket.prototype.send = originalSend;
    for (const proxy of proxies) await proxy.stop();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    setClientHeldDiagnosticObserver(undefined);
    for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  }
});

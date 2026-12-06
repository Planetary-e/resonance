import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent } from '@resonance/core';
import { IntegratedLocalHttpTelemetry } from '../../../node/src/client-held-local-http-telemetry.js';
import { IntegratedSemanticEventSink } from '../../../node/src/client-held-semantic-event-sink.js';
import { reconcileIntegratedSemanticLedger } from '../client-held-integrated-network.js';

// Pure HTTP event controls: no sockets/listeners/processes or application requests.
afterEach(() => { setClientHeldDiagnosticObserver(undefined); vi.restoreAllMocks(); });
function fixture() {
  const sink = new IntegratedSemanticEventSink();
  setClientHeldDiagnosticObserver(sink.record, { digestKey: new Uint8Array(32).fill(83), onError: sink.recordError });
  const telemetry = new IntegratedLocalHttpTelemetry(sink);
  const server = new EventEmitter() as Server;
  telemetry.instrument(server);
  let ordinal = 0;
  const sockets: any[] = [];
  function socket() {
    const value = Object.assign(new EventEmitter(), { localAddress: '127.0.0.1', localPort: 12000,
      remoteAddress: '127.0.0.1', remotePort: 13000 + ++ordinal, bytesRead: 0, bytesWritten: 0 });
    sockets.push(value); server.emit('connection', value); return value;
  }
  function request(connection: any, status: number, body = '{"requestId":"fixed-control","value":"private-test-body"}') {
    const incoming = Object.assign(new EventEmitter(), { socket: connection, method: 'POST', url: '/api/content-requests' });
    const writes: unknown[] = [];
    const response = Object.assign(new EventEmitter(), { statusCode: status,
      write(chunk: unknown) { writes.push(chunk); connection.bytesWritten += Buffer.byteLength(String(chunk)); return true; },
      end(chunk?: unknown) { if (chunk !== undefined) { writes.push(chunk); connection.bytesWritten += Buffer.byteLength(String(chunk)); } return response; },
    });
    server.emit('request', incoming, response);
    return {
      writes,
      body() { connection.bytesRead += Buffer.byteLength(body); incoming.emit('data', Buffer.from(body)); incoming.emit('end'); },
      finish() { response.write('{"ok":'); response.end(status < 300 ? 'true}' : 'false}'); response.emit('finish'); },
    };
  }
  function close() { for (const connection of sockets) connection.emit('close'); }
  function ledger(events = sink.snapshot().events) {
    const snapshot = telemetry.snapshot();
    return reconcileIntegratedSemanticLedger([{ relayIndex: 0, complete: snapshot.complete,
      coverageMismatches: [], connections: snapshot.localConnections }], events);
  }
  return { sink, socket, request, close, ledger, telemetry };
}
function groups(events: ClientHeldSemanticEvent[]) {
  const result = new Map<string, ClientHeldSemanticEvent[]>();
  for (const event of events.filter(event => event.frameKind !== 'lifecycle')) {
    result.set(event.exchangeDigest, [...(result.get(event.exchangeDigest) ?? []), event]);
  }
  return [...result.values()];
}

it('separates identical HTTP bodies and application IDs on distinct connections', () => {
  const f = fixture();
  for (const status of [200, 503]) { const request = f.request(f.socket(), status); request.body(); request.finish(); }
  f.close();
  const events = f.sink.snapshot().events;
  expect(groups(events)).toHaveLength(2);
  expect(groups(events).every(group => group.length === 3 && group.filter(e => e.frameKind === 'terminal').length === 1)).toBe(true);
  const requestDigests = events.filter(e => e.frameKind === 'raw' && e.direction === 'local_request').map(e => e.frameDigest);
  expect(new Set(requestDigests).size).toBe(1); // Equal bodies remain equal; occurrence is separate.
  expect(f.ledger().valid).toBe(true);
  expect(f.sink.snapshot().evidenceFailed).toBe(false);
  expect(JSON.stringify(events)).not.toContain('private-test-body');
});

it('separates repeated keepalive requests with accepted and rejected outcomes', () => {
  const f = fixture(), connection = f.socket();
  const first = f.request(connection, 200), second = f.request(connection, 503);
  first.body(); second.body(); first.finish(); second.finish(); f.close();
  expect(groups(f.sink.snapshot().events)).toHaveLength(2);
  expect(f.ledger().valid).toBe(true);
  expect(f.telemetry.snapshot().localConnections).toHaveLength(1);
  expect(f.telemetry.snapshot().physicalBytes).toBeGreaterThan(0);
  expect(f.ledger().semanticBytes).toBe(f.telemetry.snapshot().physicalBytes);
});

it('binds an early response to its actual request before the body-end callback', () => {
  const f = fixture(), request = f.request(f.socket(), 403);
  request.finish(); request.body(); f.close();
  expect(groups(f.sink.snapshot().events)).toHaveLength(1);
  expect(groups(f.sink.snapshot().events)[0]).toHaveLength(3);
  expect(f.ledger().valid).toBe(true);
  expect(request.writes).toEqual(['{"ok":', 'false}']);
});

it('retains a real contradictory terminal outcome within one HTTP request', () => {
  const f = fixture(), request = f.request(f.socket(), 200);
  request.body(); request.finish(); f.close();
  const events = structuredClone(f.sink.snapshot().events);
  const terminal = events.find(e => e.frameKind === 'terminal')!;
  const lifecycle = events.find(e => e.frameKind === 'lifecycle')!;
  lifecycle.sequence++;
  events.push({ ...terminal, sequence: terminal.sequence + 1, outcome: 'rejected' });
  const ledger = f.ledger(events);
  expect(ledger.valid).toBe(false);
  expect(ledger.failures.map(e => e.reason)).toEqual(['conflicting_terminal_outcome']);
});

it('isolates missing diagnostic-key failure from unchanged response writes', () => {
  const f = fixture(); setClientHeldDiagnosticObserver(undefined);
  const request = f.request(f.socket(), 200);
  expect(() => { request.body(); request.finish(); f.close(); }).not.toThrow();
  expect(request.writes).toEqual(['{"ok":', 'true}']);
  expect(f.sink.snapshot().evidenceFailed).toBe(true);
});

it('anchors a zero-request lifecycle to actual close, not later event emission', () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => ++now);
  const f = fixture(); f.socket(); f.close();
  const snapshot = f.telemetry.snapshot();
  const events = f.sink.snapshot().events;
  expect(events).toHaveLength(1);
  expect(snapshot.localConnections[0].requestSequence).toBe(0);
  expect(snapshot.physicalBytes).toBe(0);
  expect(events[0].observedAtMicros).toBe(snapshot.localConnections[0].closedAtMicros);
  expect(f.ledger().valid).toBe(true);
  // Retaining the historical emission-time error must still fail; no widened join.
  const late = structuredClone(events); late[0].observedAtMicros += 7;
  expect(f.ledger(late).failures.map(failure => failure.reason)).toContain('missing_connection');
});

it('does not forgive a lost HTTP DATA occurrence when its close timestamp is correct', () => {
  const f = fixture(), request = f.request(f.socket(), 200);
  request.body(); request.finish(); f.close();
  const events = f.sink.snapshot().events.filter(event => event.frameKind !== 'raw');
  const ledger = f.ledger(events);
  expect(ledger.valid).toBe(false);
  expect(ledger.failures.map(failure => failure.reason)).toContain('missing_semantic_events');
});

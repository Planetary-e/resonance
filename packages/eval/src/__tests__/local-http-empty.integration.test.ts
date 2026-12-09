import { once } from 'node:events';
import { createServer, get } from 'node:http';
import { createConnection } from 'node:net';
import { expect, it } from 'vitest';
import { setClientHeldDiagnosticObserver } from '@resonance/core';
import { IntegratedLocalHttpTelemetry } from '../../../node/src/client-held-local-http-telemetry.js';
import { IntegratedSemanticEventSink } from '../../../node/src/client-held-semantic-event-sink.js';
import { reconcileIntegratedSemanticLedger } from '../client-held-integrated-network.js';

it('reconciles an actual empty TCP accept beside an ordinary local HTTP exchange', async () => {
  const sink = new IntegratedSemanticEventSink();
  setClientHeldDiagnosticObserver(sink.record, { digestKey: new Uint8Array(32).fill(83), onError: sink.recordError });
  const telemetry = new IntegratedLocalHttpTelemetry(sink);
  const server = createServer((_request, response) => response.end('{"ok":true}'));
  telemetry.instrument(server);
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    const accepted = once(server, 'connection');
    const empty = createConnection({ port, host: '127.0.0.1' });
    await once(empty, 'connect');
    const [peer] = await accepted;
    const closed = once(peer, 'close'); empty.end(); await closed;
    await new Promise<void>((resolve, reject) => {
      const request = get({ host: '127.0.0.1', port, path: '/api/status', agent: false }, response => {
        response.resume(); response.once('end', resolve); response.once('error', reject);
      });
      request.once('error', reject);
    });
    await telemetry.close();
    const snapshot = telemetry.snapshot(), evidence = sink.snapshot();
    expect(snapshot.localConnections).toHaveLength(2);
    const emptyRow = snapshot.localConnections.find(row => row.requestSequence === 0)!;
    expect(emptyRow.authoritativeBytes).toBe(0);
    expect(emptyRow.transportFrames).toBe(0);
    for (const row of snapshot.localConnections) {
      const lifecycle = evidence.events.find(event => event.frameKind === 'lifecycle'
        && event.observerId === `desktop-local-${process.pid}-${row.connectionId}`)!;
      expect(lifecycle.observedAtMicros).toBe(row.closedAtMicros);
    }
    expect(evidence.evidenceFailed).toBe(false);
    const ledger = reconcileIntegratedSemanticLedger([{ relayIndex: 0, complete: snapshot.complete,
      coverageMismatches: [], connections: snapshot.localConnections }], evidence.events);
    expect(ledger.failures).toEqual([]);
    expect(ledger.valid).toBe(true);
    expect(ledger.physicalBytes).toBeGreaterThan(0);
  } finally {
    await telemetry.close();
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    setClientHeldDiagnosticObserver(undefined);
  }
});

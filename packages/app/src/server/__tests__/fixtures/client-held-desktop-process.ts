import { channel } from 'node:diagnostics_channel';
import type { Socket } from 'node:net';
import { EmbeddingEngine } from '@resonance/core';

const routePorts = (process.env.RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS ?? '').split(',')
  .filter(Boolean).map(url => Number(new URL(url).port));
const routeConnections = { entry: 0, destination: 0 };
const destinationPorts = new Set([...routePorts.slice(1), ...(process.env.RESONANCE_TEST_DESTINATION_PORTS ?? '')
  .split(',').filter(Boolean).map(Number)]);
if (routePorts.length || destinationPorts.size) channel('net.client.socket').subscribe(message => {
  const { socket } = message as { socket: Socket };
  socket.once('connect', () => {
    if (socket.remotePort === routePorts[0]) routeConnections.entry++;
    else if (destinationPorts.has(socket.remotePort ?? 0)) routeConnections.destination++;
  });
});

let clockOffset = Number(process.env.RESONANCE_TEST_CLOCK_OFFSET) || 0;
const systemNow = Date.now;
Date.now = () => systemNow() + clockOffset;

EmbeddingEngine.prototype.initialize = async function () {};
EmbeddingEngine.prototype.embedForMatching = async function () {
  return new Float32Array(768).fill(1 / Math.sqrt(768));
};

process.on('message', (message: unknown) => {
  if (!message || typeof message !== 'object') return;
  const value = message as { type?: string; offset?: number; id?: number };
  if (value.type === 'advance-clock') {
    clockOffset += Number(value.offset) || 0;
    process.send?.({ type: 'clock-advanced', id: value.id, offset: clockOffset });
    return;
  }
  if (value.type === 'diagnostic-quiesce') {
    void (async () => {
      const session = await import('../../session.js');
      await session.closeSession();
      const { waitForDiagnosticSocketCloses } = await import('@resonance/node');
      const socketDrain = await waitForDiagnosticSocketCloses();
      process.send?.({ type: 'diagnostic-quiesced', id: value.id, socketDrain });
    })().catch(() => process.send?.({ type: 'diagnostic-quiesced', id: value.id, failed: true }));
    return;
  }
  if (value.type !== 'snapshot') return;
  void import('../../session.js').then(session => {
    const current = session.getSession();
    process.send?.({
      type: 'snapshot',
      routeConnections,
      id: value.id,
      publications: current?.clientHeldRuntime.listPublications() ?? [],
      indexes: current?.clientHeldRuntime.listPublications().map(publication => ({
        publicationId: publication.publicationId,
        operation: current.clientHeldRuntime.currentIndex(publication.publicationId),
      })) ?? [],
      offline: current?.clientHeldRuntime.listOfflineRequests() ?? [],
      content: current?.clientHeldRuntime.listContentRequests() ?? [],
      grants: current?.clientHeldRuntime.listContentGrants() ?? [],
      pendingOperations: current?.clientHeldRuntime.listContentPendingOperations() ?? [],
      channels: current?.clientHeldState.listChannels() ?? [],
      wallet: current?.admissionWallet.status() ?? null,
      unlocked: current !== null,
    });
  });
});

if (process.env.RESONANCE_TEST_ATTRIBUTION_KEY) {
  const { installDesktopPrivateAttribution } = await import('./private-forward-attribution.js');
  installDesktopPrivateAttribution();
}
void import('../../start.js');

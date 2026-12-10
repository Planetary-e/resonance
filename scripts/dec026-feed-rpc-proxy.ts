/** Stream counters for a bounded set of fresh RPC sockets, sampled after proxy close. */
import assert from 'node:assert/strict';
import { connect, createServer as tcpServer, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { assertClosedStream, type ClosedStream } from './dec026-closed-stream-proxy.js';

export async function openFixtureRpcProxy(host: '127.0.0.1' | '::1') {
  let target = 0, phase = 'setup', forced = false;
  const sockets = new Set<Socket>();
  const records: { phase: string; state: ClosedStream; acceptedAtMonotonicMs: number; closedAtMonotonicMs: number | null }[] = [];
  const listener = tcpServer({ allowHalfOpen: true }, front => {
    assert(target > 0);
    const back = connect({ host, port: target, allowHalfOpen: true });
    const side = () => ({ dataBytes: 0, endObserved: false, closed: false, closeHadError: false,
      apiRead: 0, apiWritten: 0, readableResidue: -1, writableResidue: -1 });
    const state: ClosedStream = { connections: 1, forcedCleanup: false, errors: 0, frontend: side(), backend: side() };
    const record = { phase, state, acceptedAtMonotonicMs: performance.now(), closedAtMonotonicMs: null as number | null }; records.push(record);
    for (const [socket, other, stats] of [[front, back, state.frontend], [back, front, state.backend]] as const) {
      sockets.add(socket); socket.setNoDelay(true);
      socket.on('data', bytes => { stats.dataBytes += bytes.length; });
      socket.on('end', () => { stats.endObserved = true; });
      socket.on('error', () => { state.errors++; other.destroy(); });
      socket.once('close', hadError => {
        Object.assign(stats, { closed: true, closeHadError: hadError, apiRead: socket.bytesRead,
          apiWritten: socket.bytesWritten, readableResidue: socket.readableLength, writableResidue: socket.writableLength });
        sockets.delete(socket);
        if (state.frontend.closed && state.backend.closed) record.closedAtMonotonicMs = performance.now();
      });
    }
    front.pipe(back); back.pipe(front);
  });
  await new Promise<void>(resolve => listener.listen(0, host, resolve));
  return {
    endpoint: `wss://${host === '::1' ? '[::1]' : host}:${(listener.address() as AddressInfo).port}/`,
    forward(port: number) { target = port; }, phase(value: string) { phase = value; },
    async audit(requireNatural: boolean) {
      const deadline = performance.now() + 3000;
      while (sockets.size && performance.now() < deadline) await delay(5);
      assert.equal(sockets.size, 0, 'all proxy endpoints joined before sampling');
      assert(!forced, 'no forced proxy cleanup before measurement');
      return records.map(row => {
        let naturalClosePass = true;
        try { assertClosedStream(row.state); } catch { naturalClosePass = false; }
        if (requireNatural) assert(naturalClosePass, 'held feed must pass strict natural-close accounting');
        assert(row.closedAtMonotonicMs !== null && row.closedAtMonotonicMs >= row.acceptedAtMonotonicMs);
        return { phase: row.phase, acceptedAtMonotonicMs: row.acceptedAtMonotonicMs, closedAtMonotonicMs: row.closedAtMonotonicMs, connectionDurationMs: row.closedAtMonotonicMs - row.acceptedAtMonotonicMs, naturalClosePass, state: structuredClone(row.state), up: row.state.frontend.dataBytes, down: row.state.backend.dataBytes,
          independentlyClosed: row.state.frontend.closed && row.state.backend.closed, errorCount: row.state.errors };
      });
    },
    async close() {
      for (const socket of sockets) { forced = true; socket.destroy(); }
      await new Promise<void>(resolve => listener.close(() => resolve()));
    },
  };
}

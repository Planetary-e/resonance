/** Scoped preflight TCP payload measurement. Never a packet/native audit. */
import assert from 'node:assert/strict';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

interface Side {
  dataBytes: number;
  endObserved: boolean;
  closed: boolean;
  closeHadError: boolean;
  apiRead: number;
  apiWritten: number;
  readableResidue: number;
  writableResidue: number;
}
export interface ClosedStream {
  connections: number;
  forcedCleanup: boolean;
  errors: number;
  frontend: Side;
  backend: Side;
}
export function assertClosedStream(value: ClosedStream): void {
  assert(value.connections === 1 && !value.forcedCleanup && value.errors === 0, 'Exactly one natural error-free connection');
  for (const side of [value.frontend, value.backend]) {
    assert(side.closed && side.endObserved && !side.closeHadError, 'Both endpoints must receive FIN and close');
    assert(side.readableResidue === 0 && side.writableResidue === 0, 'No buffered residue');
    assert(side.dataBytes > 0 && side.apiRead === side.dataBytes, 'Independent read counter agrees');
  }
  assert(value.frontend.apiRead === value.backend.apiWritten, 'All client bytes relayed');
  assert(value.backend.apiRead === value.frontend.apiWritten, 'All server bytes relayed');
}

/** No destroy-on-first-close: both pipe directions independently drain to FIN. */
export async function closedStreamProxy(targetPort: number) {
  let connections = 0, forcedCleanup = false, errors = 0;
  const sockets = new Set<Socket>();
  const sides: Side[] = [];
  let resolveClosed!: (value: ClosedStream) => void;
  const closed = new Promise<ClosedStream>(resolve => { resolveClosed = resolve; });
  const server = createServer({ allowHalfOpen: true }, frontend => {
    connections++;
    if (connections !== 1) { errors++; frontend.destroy(); return; }
    const backend = connect({ host: '127.0.0.1', port: targetPort, allowHalfOpen: true });
    for (const socket of [frontend, backend]) {
      sockets.add(socket);
      socket.setNoDelay(true);
      const side: Side = { dataBytes: 0, endObserved: false, closed: false, closeHadError: false,
        apiRead: 0, apiWritten: 0, readableResidue: -1, writableResidue: -1 };
      sides.push(side);
      socket.on('data', data => { side.dataBytes += data.length; });
      socket.on('end', () => { side.endObserved = true; });
      socket.on('error', () => { errors++; frontend.destroy(); backend.destroy(); });
      socket.once('close', hadError => {
        side.closed = true;
        side.closeHadError = hadError;
        side.apiRead = socket.bytesRead;
        side.apiWritten = socket.bytesWritten;
        side.readableResidue = socket.readableLength;
        side.writableResidue = socket.writableLength;
        if (sides.length === 2 && sides.every(value => value.closed)) {
          resolveClosed({ connections, forcedCleanup, errors, frontend: { ...sides[0] }, backend: { ...sides[1] } });
        }
      });
    }
    frontend.pipe(backend);
    backend.pipe(frontend);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    clientToServerBytes: () => sides[0]?.dataBytes ?? 0,
    transferred() {
      return (sides[0]?.dataBytes ?? 0) + (sides[1]?.dataBytes ?? 0);
    },
    async finished(): Promise<ClosedStream> {
      let timer: ReturnType<typeof setTimeout>;
      try {
        return await Promise.race([closed, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Proxy natural teardown timed out')), 2000);
        })]);
      } finally { clearTimeout(timer!); }
    },
    async close(): Promise<void> {
      for (const socket of sockets) if (!socket.closed) { forcedCleanup = true; socket.destroy(); }
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

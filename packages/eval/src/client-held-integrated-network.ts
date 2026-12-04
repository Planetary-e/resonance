import { createServer, connect, type Server, type Socket } from 'node:net';

export interface IntegratedEdgeConnection {
  connectionId: number;
  observedAtMicros: number;
  closedAtMicros: number | null;
  clientBytesRead: number;
  clientBytesWritten: number;
  authoritativeBytes: number;
  backendConnected: boolean;
  complete: boolean;
}

interface IntegratedNetworkSummaryRun {
  evaluation: { networkCoveragePass?: unknown };
  network: { coverageMismatches?: unknown; totalPhysicalBytes?: unknown };
  operations: { good?: unknown };
}

export function summarizeIntegratedNetwork(runs: IntegratedNetworkSummaryRun[], maximumBytesPerGoodOperation: number) {
  const individuallyValid = runs.every(run => run.evaluation.networkCoveragePass === true
    && Array.isArray(run.network.coverageMismatches) && run.network.coverageMismatches.length === 0
    && isNonnegativeSafeInteger(run.network.totalPhysicalBytes)
    && isPositiveSafeInteger(run.operations.good));
  const bytes = individuallyValid
    ? runs.reduce((sum, run) => sum + (run.network.totalPhysicalBytes as number), 0)
    : null;
  const good = individuallyValid
    ? runs.reduce((sum, run) => sum + (run.operations.good as number), 0)
    : null;
  const valid = individuallyValid && isNonnegativeSafeInteger(bytes) && isPositiveSafeInteger(good);
  const bytesPerGoodOperation = valid && bytes !== null && good !== null ? bytes / good : null;
  return {
    valid,
    physicalNetworkBytes: valid ? bytes : null,
    bytesPerGoodOperation,
    networkPass: bytesPerGoodOperation !== null && bytesPerGoodOperation <= maximumBytesPerGoodOperation,
  };
}

function isNonnegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return isNonnegativeSafeInteger(value) && value > 0;
}

export class IntegratedEdgeProxy {
  readonly endpoint: string;
  readonly baselineBytes = 0;
  private readonly server: Server;
  private readonly connections = new Map<number, {
    front: Socket;
    back: Socket;
    record: IntegratedEdgeConnection;
  }>();
  private nextConnectionId = 0;
  private stopped = false;

  private constructor(readonly relayIndex: number, readonly backendPort: number, host: string) {
    this.endpoint = '';
    this.server = createServer(front => this.accept(front));
    this.server.listen(0, host);
  }

  static async start(relayIndex: number, backendPort: number, host: string): Promise<IntegratedEdgeProxy> {
    const proxy = new IntegratedEdgeProxy(relayIndex, backendPort, host);
    await new Promise<void>((accept, reject) => {
      proxy.server.once('error', reject);
      proxy.server.once('listening', accept);
    });
    const address = proxy.server.address();
    if (!address || typeof address === 'string') throw new Error('Integrated edge proxy listener failed');
    (proxy as { endpoint: string }).endpoint = host.includes(':')
      ? `wss://[${host}]:${address.port}/`
      : `wss://${host}:${address.port}/`;
    return proxy;
  }

  snapshot() {
    const connections = [...this.connections.values()].map(({ record }) => ({ ...record }));
    const incomplete = connections.filter(connection => !connection.complete);
    return {
      baselineBytes: this.baselineBytes,
      totalBytes: connections.reduce((sum, connection) => sum + connection.authoritativeBytes, 0),
      connections,
      complete: incomplete.length === 0,
      coverageMismatches: incomplete.map(connection => ({
        connectionId: connection.connectionId,
        reason: 'connection_lifecycle_incomplete',
      })),
    };
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const { front, back } of this.connections.values()) {
      front.destroy();
      back.destroy();
    }
    if (this.server.listening) await new Promise<void>(accept => this.server.close(() => accept()));
  }

  private accept(front: Socket): void {
    const connectionId = ++this.nextConnectionId;
    const record: IntegratedEdgeConnection = {
      connectionId,
      observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
      closedAtMicros: null,
      clientBytesRead: 0,
      clientBytesWritten: 0,
      authoritativeBytes: 0,
      backendConnected: false,
      complete: false,
    };
    const back = connect({ port: this.backendPort, host: hostFor(this.endpoint) });
    this.connections.set(connectionId, { front, back, record });
    back.once('connect', () => { record.backendConnected = true; });
    front.on('error', () => back.destroy());
    back.on('error', () => front.destroy());
    front.pipe(back).pipe(front);
    const close = () => {
      if (!front.destroyed) front.destroy();
      if (!back.destroyed) back.destroy();
      if (front.closed || back.closed) this.finish(connectionId);
    };
    front.once('close', close);
    back.once('close', close);
  }

  private finish(connectionId: number): void {
    const connection = this.connections.get(connectionId);
    if (!connection) return;
    const { front, back, record } = connection;
    if (!front.closed || !back.closed) return;
    record.clientBytesRead = front.bytesRead;
    record.clientBytesWritten = front.bytesWritten;
    record.authoritativeBytes = front.bytesRead + front.bytesWritten;
    record.closedAtMicros = Math.floor((performance.timeOrigin + performance.now()) * 1000);
    record.complete = true;
  }
}

function hostFor(endpoint: string): string {
  return new URL(endpoint).hostname.replace(/^\[|\]$/g, '');
}

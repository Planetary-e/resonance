import type http from 'node:http';
import type { Socket } from 'node:net';
import {
  diagnosticDigest,
  recordDiagnosticObserverOverhead,
  semanticCosts,
  type ClientHeldSemanticEvent,
  type DiagnosticDirection,
  type DiagnosticOutcome,
  type DiagnosticSocketTuple,
} from '@resonance/core';
import type { IntegratedSemanticEventSink } from './client-held-semantic-event-sink.js';

interface LocalHttpConnection {
  connectionId: number;
  observedAtMicros: number;
  closedAtMicros: number | null;
  clientBytesRead: number;
  clientBytesWritten: number;
  authoritativeBytes: number;
  backendConnected: boolean;
  complete: boolean;
  clientTuple: DiagnosticSocketTuple;
  relayTuple: null;
  lifecycle: {
    acceptedBytes: number;
    backendConnectedBytes: null;
    closedBytes: number | null;
  };
  eventSequence: number;
  requestSequence: number;
  transportFrames: number;
}

export class IntegratedLocalHttpTelemetry {
  private readonly connections: LocalHttpConnection[] = [];
  private readonly bySocket = new Map<Socket, LocalHttpConnection>();
  private readonly sockets = new Set<Socket>();
  private sequence = 0;

  constructor(private readonly sink: IntegratedSemanticEventSink) {}

  instrument(server: http.Server): void {
    server.on('connection', (socket: Socket) => { this.instrumentConnection(socket); });
    server.on('request', (request: http.IncomingMessage, response: http.ServerResponse) => {
      this.observeMessage(request, response);
    });
  }

  async close(): Promise<void> {
    await Promise.all([...this.sockets].map(socket => {
      if (socket.closed) return Promise.resolve();
      return new Promise<void>(resolve => {
        socket.once('close', () => resolve());
        socket.destroy();
      });
    }));
  }

  snapshot() {
    return {
      localConnections: this.connections.map(connection => ({ ...connection, lifecycle: { ...connection.lifecycle } })),
      physicalBytes: this.connections.reduce((sum, connection) => sum + connection.authoritativeBytes, 0),
      complete: this.connections.every(connection => connection.complete),
    };
  }

  private instrumentConnection(socket: Socket): void {
    const connection: LocalHttpConnection = {
      connectionId: ++this.sequence,
      observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
      closedAtMicros: null,
      clientBytesRead: 0,
      clientBytesWritten: 0,
      authoritativeBytes: 0,
      backendConnected: true,
      complete: false,
      clientTuple: socketTuple(socket),
      relayTuple: null,
      lifecycle: {
        acceptedBytes: socket.bytesRead + socket.bytesWritten,
        backendConnectedBytes: null,
        closedBytes: null,
      },
      eventSequence: 0,
      requestSequence: 0,
      transportFrames: 0,
    };
    this.connections.push(connection);
    this.bySocket.set(socket, connection);
    this.sockets.add(socket);
    socket.once('close', () => {
      connection.closedAtMicros = Math.floor((performance.timeOrigin + performance.now()) * 1000);
      connection.clientBytesRead = socket.bytesRead;
      connection.clientBytesWritten = socket.bytesWritten;
      connection.authoritativeBytes = socket.bytesRead + socket.bytesWritten;
      connection.lifecycle.closedBytes = connection.authoritativeBytes;
      connection.complete = true;
      this.emitLifecycle(connection);
      this.bySocket.delete(socket);
      this.sockets.delete(socket);
    });
  }

  private observeMessage(request: http.IncomingMessage, response: http.ServerResponse): void {
    const connection = this.bySocket.get(request.socket);
    if (!connection) {
      this.sink.recordError(new Error('Local HTTP message has no immutable connection'));
      return;
    }
    const operationKind = localOperationKind(request.method, request.url);
    let exchangeDigest: string | undefined;
    const started = performance.now();
    try {
      const occurrence = ++connection.requestSequence;
      if (!Number.isSafeInteger(occurrence)) throw new Error('Local HTTP request sequence exhausted');
      // Logical application IDs and equal bodies may recur on separate HTTP
      // requests, including keepalive. Only this actual request owns its terminal.
      // The process-local label is keyed per run and never sent on the wire.
      exchangeDigest = diagnosticDigest(`resonance:local-http-occurrence:v1:${process.pid}:${connection.connectionId}:${occurrence}`);
    } catch (error) { this.sink.recordError(error); }
    finally { recordDiagnosticObserverOverhead((performance.now() - started) * 1000); }
    const requestChunks: Buffer[] = [];
    request.on('data', chunk => { requestChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); });
    request.once('end', () => {
      connection.transportFrames++; // Node HTTP parser completed a request body.
      try {
        const body = Buffer.concat(requestChunks);
        this.emit(connection, body, 'local_request', operationKind, exchangeDigest);
      } catch (error) {
        this.sink.recordError(error);
      }
    });
    const responseChunks: Buffer[] = [];
    const write = response.write.bind(response);
    response.write = ((chunk: any, ...args: any[]) => {
      if (chunk !== undefined && chunk !== null) responseChunks.push(Buffer.from(chunk));
      return write(chunk, ...args);
    }) as typeof response.write;
    const end = response.end.bind(response);
    response.end = ((chunk: any, ...args: any[]) => {
      if (chunk !== undefined && chunk !== null) responseChunks.push(Buffer.from(chunk));
      return end(chunk, ...args);
    }) as typeof response.end;
    response.once('finish', () => {
      connection.transportFrames++; // Node completed the response stream.
      this.emit(connection, Buffer.concat(responseChunks), 'local_response', operationKind, exchangeDigest);
      this.emit(connection, Buffer.alloc(0), 'local_response', operationKind, exchangeDigest, true,
        response.statusCode >= 200 && response.statusCode < 300 ? 'accepted' : 'rejected');
    });
  }

  private emit(
    connection: LocalHttpConnection,
    body: Buffer,
    direction: DiagnosticDirection,
    operationKind: ClientHeldSemanticEvent['operationKind'],
    exchangeDigest?: string,
    terminal = false,
    terminalOutcome?: DiagnosticOutcome,
  ): void {
    const started = performance.now();
    try {
      this.sink.record({
        schemaVersion: 1,
        frameKind: terminal ? 'terminal' : 'raw',
        ...(terminal ? { terminal: true } : {}),
        observerId: `desktop-local-${process.pid}-${connection.connectionId}`,
        observerRole: 'desktop-local-api',
        sequence: ++connection.eventSequence,
        observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
        operationKind,
        exchangeDigest: exchangeDigest ?? diagnosticDigest(body),
        frameDigest: diagnosticDigest(body),
        phase: 'desktop-local-api',
        destinationDigest: null,
        outcome: terminalOutcome ?? (direction === 'local_request' ? 'received' : 'sent'),
        trafficClass: 'cold',
        direction,
        socket: connection.clientTuple,
        frameBytes: terminal ? 0 : body.byteLength,
        costs: semanticCosts({ raw: terminal ? '' : body.toString('utf8'), direction }),
      });
    } catch (error) {
      this.sink.recordError(error);
    } finally {
      recordDiagnosticObserverOverhead((performance.now() - started) * 1000);
    }
  }

  private emitLifecycle(connection: LocalHttpConnection): void {
    try {
      if (connection.closedAtMicros === null) throw new Error('Local HTTP lifecycle has no close observation');
      const observerId = `desktop-local-${process.pid}-${connection.connectionId}`;
      this.sink.record({
        schemaVersion: 1,
        frameKind: 'lifecycle',
        transportLifecycle: {
          byteBoundary: 'socket-stream',
          upgradeBytes: null,
          openBytes: null,
          closeBytes: connection.authoritativeBytes,
          frames: connection.transportFrames,
        },
        observerId,
        observerRole: 'desktop-local-api',
        sequence: ++connection.eventSequence,
        // This event describes the captured socket close, not later serialization.
        // Empty accepted connections have no earlier raw frame to anchor their lifetime.
        observedAtMicros: connection.closedAtMicros,
        operationKind: 'control',
        exchangeDigest: diagnosticDigest(observerId),
        frameDigest: diagnosticDigest(`${observerId}:lifecycle`),
        phase: 'shutdown',
        destinationDigest: null,
        outcome: 'received',
        trafficClass: 'cold',
        direction: 'local_only',
        socket: connection.clientTuple,
        frameBytes: 0,
        costs: semanticCosts({ raw: '', direction: 'local_only' }),
      });
    } catch (error) {
      this.sink.recordError(error);
    }
  }
}

function localOperationKind(method: string | undefined, url: string | undefined): ClientHeldSemanticEvent['operationKind'] {
  const path = url?.split('?', 1)[0];
  if (path === '/api/items') return 'publish';
  if (path === '/api/search') return 'search';
  if (path === '/api/admission-wallet/policy') return 'admission';
  if (path === '/api/client-held/requests' || path === '/api/matches') return 'mailbox';
  if (path === '/api/channels' || path === '/api/content-requests'
    || (path?.startsWith('/api/content-requests/') ?? false)) return 'content';
  if (path === '/api/admission-wallet/import') return 'issuance';
  if (path === '/api/admission-wallet') return 'admission';
  if (path === '/api/init' || path === '/api/unlock' || path === '/api/lock' || path === '/api/status') return 'control';
  return 'unknown';
}

function socketTuple(socket: Socket): DiagnosticSocketTuple {
  return {
    localAddress: socket.localAddress ?? '',
    localPort: socket.localPort ?? 0,
    remoteAddress: socket.remoteAddress ?? '',
    remotePort: socket.remotePort ?? 0,
  };
}

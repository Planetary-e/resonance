import type { Socket } from 'node:net';
import type { WebSocket } from 'ws';
import {
  clientHeldDiagnosticDigestKey,
  observeClientProtocol,
  prepareDiagnosticWire,
  diagnosticDestinationDigest,
  diagnosticDigest,
  diagnosticExchangeDigest,
  diagnosticOperationKind,
  diagnosticPhase,
  failDiagnosticObserver,
  recordDiagnosticObserverOverhead,
  semanticCosts,
  type ClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
  type DiagnosticDirection,
  type DiagnosticOutcome,
  type DiagnosticPhase,
  type DiagnosticSocketTuple,
  type LinkedServerProtocolEvidence,
} from '@resonance/core';

let socketSequence = 0;

export function observeRelaySocket(
  socket: WebSocket,
  connection: Socket | undefined,
  observer: ClientHeldDiagnosticObserver | undefined,
  outbound = false,
  onError: ((error: unknown) => void) | undefined = failDiagnosticObserver,
  digestKey = clientHeldDiagnosticDigestKey(),
  serverProtocol?: LinkedServerProtocolEvidence,
): { observerId: string; inner(raw: string | Uint8Array, phase: DiagnosticPhase, outcome: DiagnosticOutcome, exchangeId: string): void } | undefined {
  if (!observer) return undefined;
  const observerId = `relay-${process.pid}-${++socketSequence}`;
  const innerOperations = new Map<string, ClientHeldSemanticEvent['operationKind']>();
  let tuple = connection ? socketTuple(connection) : undefined;
  let activeSocket = connection;
  let upgradeBytes: number | null = null;
  let openBytes: number | null = null;
  const wire = prepareDiagnosticWire(socket, digestKey);
  const protocol = outbound ? observeClientProtocol(socket, (connection, observedTuple) => { activeSocket = connection; tuple = observedTuple; }) : serverProtocol?.snapshot;
  let sequence = 0;
  socket.once('upgrade', response => {
    activeSocket = response.socket;
    tuple = socketTuple(response.socket);
    upgradeBytes = socketBytes(response.socket);
  });
  socket.once('open', () => {
    if (activeSocket) openBytes = socketBytes(activeSocket);
  });

  const emit = (
    raw: string | Uint8Array | undefined,
    frameKind: ClientHeldSemanticEvent['frameKind'],
    direction: DiagnosticDirection,
    outcome: DiagnosticOutcome,
    forcedPhase?: DiagnosticPhase,
    exchangeId?: string,
  ) => {
    const started = performance.now();
    try {
      if (!tuple) throw new Error('Diagnostic socket tuple unavailable before upgrade');
      const text = typeof raw === 'string' ? raw
        : frameKind === 'inner' && raw ? Buffer.from(raw).toString('utf8') : undefined;
      const currentSequence = ++sequence;
      const selectedDigest = diagnosticDigest(`${observerId}:${currentSequence}`, digestKey);
      let operationKind = frameKind === 'lifecycle' || forcedPhase === 'heartbeat' || forcedPhase === 'shutdown'
        ? 'control' as const : text ? diagnosticOperationKind(text) : 'unknown' as const;
      if (frameKind === 'inner' && exchangeId) {
        if (forcedPhase === 'application-request') innerOperations.set(exchangeId, operationKind);
        if (forcedPhase === 'application-response' && operationKind === 'unknown') {
          operationKind = innerOperations.get(exchangeId) ?? 'unknown';
        }
      }
      observer({
        schemaVersion: 1,
        frameKind,
        ...(frameKind === 'inner' ? { innerLayer: 'signed-application' as const } : {}),
        observerId,
        observerRole: outbound ? 'relay-outbound' : 'relay-inbound',
        sequence: currentSequence,
        observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
        operationKind,
        exchangeDigest: exchangeId ? diagnosticDigest(exchangeId, digestKey) : text
          ? diagnosticExchangeDigest(text, digestKey) ?? diagnosticDigest(text, digestKey)
          : raw ? diagnosticDigest(raw, digestKey) : selectedDigest,
        frameDigest: raw ? diagnosticDigest(raw, digestKey) : selectedDigest,
        phase: forcedPhase ?? (text ? diagnosticPhase(text) : 'unknown'),
        destinationDigest: text ? diagnosticDestinationDigest(text, digestKey) : null,
        outcome,
        trafficClass: 'cold',
        direction,
        socket: tuple,
        frameBytes: frameKind === 'inner' ? 0 : raw ? typeof raw === 'string' ? Buffer.byteLength(raw) : raw.byteLength : 0,
        costs: semanticCosts({
          raw: frameKind === 'inner' ? text ?? raw ?? new Uint8Array() : raw ?? new Uint8Array(),
          direction: frameKind === 'inner'
            ? forcedPhase === 'application-request' ? 'client_to_relay' : 'relay_to_client'
            : direction,
          ...(frameKind === 'inner' ? { plaintextBytes: raw ? typeof raw === 'string' ? Buffer.byteLength(raw) : raw.byteLength : 0 } : {}),
        }),
      });
    } catch (error) {
      try { onError?.(error); } catch {}
    } finally {
      recordDiagnosticObserverOverhead((performance.now() - started) * 1000);
    }
  };
  const raw = (value: string | Uint8Array, direction: DiagnosticDirection, phase?: DiagnosticPhase) => {
    emit(value, 'raw', direction, diagnosticOutcome(value, direction, outbound), phase);
  };
  socket.on('message', (data, binary) => {
    raw(binary ? new Uint8Array(data as Buffer) : data.toString(), outbound ? 'relay_to_client' : 'client_to_relay');
  });
  const send = socket.send.bind(socket);
  (socket as any).send = (data: unknown, ...args: unknown[]) => {
    raw(diagnosticBytes(data), outbound ? 'client_to_relay' : 'relay_to_client');
    return send(data as any, ...args as []);
  };
  const closed = (code: number) => {
    const state = socket as unknown as { _closeFrameSent?: boolean; _closeFrameReceived?: boolean };
    const lifecycle = {
      protocol: protocol?.(),
      byteBoundary: (activeSocket as Socket & { encrypted?: boolean })?.encrypted ? 'tls-plaintext-stream' as const : 'socket-stream' as const,
      upgradeBytes,
      openBytes,
      closeBytes: activeSocket ? socketBytes(activeSocket) : 0,
      termination: { webSocketCloseCode: Number.isInteger(code) ? code : null,
        closeFrameSent: typeof state._closeFrameSent === 'boolean' ? state._closeFrameSent : null,
        closeFrameReceived: typeof state._closeFrameReceived === 'boolean' ? state._closeFrameReceived : null,
        transportDestroyed: activeSocket?.destroyed ?? null },
      frames: wire ? wire().sent.messages + wire().received.messages : 0,
      wire: wire?.(),
    };
    const started = performance.now();
    try {
      if (!tuple) throw new Error('Diagnostic socket tuple unavailable before upgrade');
      observer({
        schemaVersion: 1,
        frameKind: 'lifecycle',
        transportLifecycle: lifecycle,
        observerId,
        observerRole: outbound ? 'relay-outbound' : 'relay-inbound',
        sequence: ++sequence,
        observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
        operationKind: 'control',
        exchangeDigest: diagnosticDigest(observerId, digestKey),
        frameDigest: diagnosticDigest(`${observerId}:lifecycle`, digestKey),
        phase: 'shutdown',
        destinationDigest: null,
        outcome: 'received',
        trafficClass: 'cold',
        direction: 'local_only',
        socket: tuple,
        frameBytes: 0,
        costs: semanticCosts({ raw: new Uint8Array(), direction: 'local_only' }),
      });
    } catch (error) {
      try { onError?.(error); } catch {}
    } finally {
      recordDiagnosticObserverOverhead((performance.now() - started) * 1000);
    }
  };
  socket.once('close', code => {
    queueMicrotask(() => {
      try {
        if (!outbound && serverProtocol) serverProtocol.afterClosed(() => closed(code));
        else if (activeSocket && protocol?.().monotonicClosedMicros === null) activeSocket.once('close', () => closed(code));
        else closed(code);
      } catch (error) { try { onError?.(error); } catch {} }
    });
  });
  return {
    observerId,
    inner(value, phase, outcome, exchangeId) {
      emit(value, 'inner', 'local_only', outcome, phase, exchangeId);
    },
  };
}

function diagnosticOutcome(raw: string | Uint8Array, direction: DiagnosticDirection, outbound: boolean): DiagnosticOutcome {
  if (typeof raw !== 'string') return direction === 'client_to_relay' ? (outbound ? 'sent' : 'received') : (outbound ? 'received' : 'sent');
  let value: any;
  try { value = JSON.parse(raw); } catch { value = undefined; }
  const status = value?.status ?? value?.payload?.status;
  if (status === 'error' || value?.error) return 'error';
  if (status === 'rejected') return 'rejected';
  if (['accepted', 'ok', 'stored', 'duplicate', 'acknowledged'].includes(status)) return 'accepted';
  return direction === 'client_to_relay' ? (outbound ? 'sent' : 'received') : (outbound ? 'received' : 'sent');
}

function diagnosticBytes(value: unknown): string | Uint8Array {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return new Uint8Array(Buffer.concat(value));
  return String(value);
}

function socketBytes(socket: Socket): number {
  return socket.bytesRead + socket.bytesWritten;
}

function socketTuple(connection: Socket): DiagnosticSocketTuple {
  return {
    localAddress: connection.localAddress ?? '',
    localPort: connection.localPort ?? 0,
    remoteAddress: connection.remoteAddress ?? '',
    remotePort: connection.remotePort ?? 0,
  };
}

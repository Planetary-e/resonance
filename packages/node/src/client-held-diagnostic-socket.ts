import { AsyncLocalStorage } from 'node:async_hooks';
import type { Socket } from 'node:net';
import type WebSocket from 'ws';
import {
  clientHeldDiagnosticObserver,
  observeClientProtocol,
  prepareDiagnosticWire,
  diagnosticDigest,
  diagnosticExchangeDigest,
  failDiagnosticObserver,
  invokeDiagnosticObserver,
  recordDiagnosticObserverOverhead,
  semanticCosts,
  type ClientHeldSemanticEvent,
  type DiagnosticDirection,
  type DiagnosticEncryptionMeasurement,
  type DiagnosticOperationKind,
  type DiagnosticOutcome,
  type DiagnosticPhase,
  type DiagnosticSocketTuple,
  type DiagnosticTrafficClass,
} from '@resonance/core';

const traffic = new AsyncLocalStorage<DiagnosticTrafficClass>();
let socketSequence = 0;

export function runWithDiagnosticTrafficClass<T>(trafficClass: DiagnosticTrafficClass, work: () => T): T {
  return clientHeldDiagnosticObserver() ? traffic.run(trafficClass, work) : work();
}

// A diagnostic collector may outlive the operation that terminated its socket.
// Only actual WebSocket close callbacks remove a socket from this count.
type CloseGroup = { pending: number; waiters: Set<() => void> };
const closeGroups = new WeakMap<NonNullable<ReturnType<typeof clientHeldDiagnosticObserver>>, CloseGroup>();

export async function waitForDiagnosticSocketCloses(timeoutMs = 2_000): Promise<{ started: number; remaining: number }> {
  const observer = clientHeldDiagnosticObserver();
  const group = observer && closeGroups.get(observer);
  const started = group?.pending ?? 0;
  if (!group || !started) return { started, remaining: 0 };
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      group.waiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    group.waiters.add(finish);
  });
  return { started, remaining: group.pending };
}

export class ClientSocketDiagnostics {
  private readonly observer = clientHeldDiagnosticObserver();
  private readonly observerId = `desktop-${process.pid}-${++socketSequence}`;
  private sequence = 0;
  private tuple?: DiagnosticSocketTuple;
  private socket?: Socket;
  private upgradeBytes: number | null = null;
  private openBytes: number | null = null;
  private readonly trafficClass = traffic.getStore() ?? 'cold';
  private wire?: ReturnType<typeof prepareDiagnosticWire>;
  private terminalized = false;
  private protocol?: ReturnType<typeof observeClientProtocol>;

  constructor(
    socket: WebSocket,
    private readonly phase: DiagnosticPhase,
    private readonly operationKind: DiagnosticOperationKind = 'unknown',
    private readonly exchangeId?: string,
    private readonly destinationId?: string,
  ) {
    if (!this.observer) return;
    this.wire = prepareDiagnosticWire(socket);
    this.protocol = observeClientProtocol(socket, (connection, tuple) => { this.socket = connection; this.tuple = tuple; });
    socket.once('upgrade', (response: { socket: Socket }) => {
      this.socket = response.socket;
      this.tuple = socketTuple(response.socket);
      this.upgradeBytes = socketBytes(response.socket);
    });
    socket.once('open', () => {
      if (this.socket) this.openBytes = socketBytes(this.socket);
    });
    const group = closeGroups.get(this.observer) ?? { pending: 0, waiters: new Set<() => void>() };
    closeGroups.set(this.observer, group);
    group.pending++;
    socket.once('close', code => {
      const finish = () => {
        try { this.emitLifecycle(code, socket); }
        finally { if (--group.pending === 0) for (const waiter of group.waiters) waiter(); }
      };
      // ws may emit close before the underlying HTTP/TLS socket closes.
      // Wait for that real event; never synthesize its timestamp from ws state.
      queueMicrotask(() => {
        if (this.socket && this.protocol?.().closedAtMicros === null) this.socket.once('close', finish);
        else finish();
      });
    });
    const existing = (socket as unknown as { _socket?: Socket })._socket;
    if (existing) {
      this.socket = existing;
      this.tuple = socketTuple(existing);
    }
  }

  sent(
    raw: string | Uint8Array,
    plaintextBytes?: number,
    encryption?: readonly DiagnosticEncryptionMeasurement[],
    innerCosts?: ClientHeldSemanticEvent['costs'],
  ): void {
    this.emitRaw(raw, 'client_to_relay', 'sent', innerCosts ? undefined : plaintextBytes, encryption);
    if (innerCosts) this.inner(innerCosts, 'sent');
  }

  received(
    raw: string | Uint8Array,
    plaintextBytes?: number,
    outcome: 'received' | 'accepted' = 'received',
    innerCosts?: ClientHeldSemanticEvent['costs'],
  ): void {
    this.emitRaw(raw, 'relay_to_client', outcome, plaintextBytes);
    if (innerCosts) this.inner(innerCosts, outcome);
  }

  terminal(outcome: DiagnosticOutcome): void {
    if (this.terminalized) return;
    this.terminalized = true;
    this.emitSpecial('terminal', 'local_only', outcome, zeroCosts(), true);
  }

  private emitRaw(
    raw: string | Uint8Array,
    direction: DiagnosticDirection,
    outcome: DiagnosticOutcome,
    plaintextBytes?: number,
    encryption?: readonly DiagnosticEncryptionMeasurement[],
  ): void {
    this.emitSpecial('raw', direction, outcome, semanticCosts({ raw, direction, plaintextBytes, encryption }), false, raw);
  }

  inner(costs: ClientHeldSemanticEvent['costs'], outcome: DiagnosticOutcome, layer: ClientHeldSemanticEvent['innerLayer'] = 'signed-application'): void {
    this.emitSpecial('inner', 'local_only', outcome, costs, false, undefined, layer);
  }

  private emitLifecycle(code: number, socket: WebSocket): void {
    const state = socket as unknown as { _closeFrameSent?: boolean; _closeFrameReceived?: boolean };
    const closeBytes = this.socket ? socketBytes(this.socket) : 0;
    this.emitSpecial('lifecycle', 'local_only', 'received', zeroCosts(), false, undefined, undefined, {
      protocol: this.protocol?.(),
      byteBoundary: (this.socket as Socket & { encrypted?: boolean })?.encrypted ? 'tls-plaintext-stream' : 'socket-stream',
      upgradeBytes: this.upgradeBytes,
      openBytes: this.openBytes,
      closeBytes,
      termination: { webSocketCloseCode: Number.isInteger(code) ? code : null,
        closeFrameSent: typeof state._closeFrameSent === 'boolean' ? state._closeFrameSent : null,
        closeFrameReceived: typeof state._closeFrameReceived === 'boolean' ? state._closeFrameReceived : null,
        transportDestroyed: this.socket?.destroyed ?? null },
      frames: this.wire ? this.wire().sent.messages + this.wire().received.messages : 0,
      wire: this.wire?.(),
    });
  }

  private emitSpecial(
    frameKind: ClientHeldSemanticEvent['frameKind'],
    direction: DiagnosticDirection,
    outcome: DiagnosticOutcome,
    costs: ClientHeldSemanticEvent['costs'],
    terminal = false,
    raw?: string | Uint8Array,
    innerLayer?: ClientHeldSemanticEvent['innerLayer'],
    transportLifecycle?: ClientHeldSemanticEvent['transportLifecycle'],
  ): void {
    if (!this.observer) return;
    const started = performance.now();
    try {
      if (!this.tuple) throw new Error('Diagnostic socket tuple unavailable before upgrade');
      const text = typeof raw === 'string' ? raw : undefined;
      const sequence = ++this.sequence;
      const selectedDigest = diagnosticDigest(`${this.observerId}:${this.phase}:${sequence}`);
      invokeDiagnosticObserver({
        schemaVersion: 1,
        frameKind,
        ...(innerLayer ? { innerLayer } : {}),
        ...(terminal ? { terminal: true } : {}),
        ...(transportLifecycle ? { transportLifecycle } : {}),
        observerId: this.observerId,
        observerRole: 'desktop-client',
        sequence,
        observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
        operationKind: frameKind === 'lifecycle' ? 'control' : this.operationKind,
        exchangeDigest: this.exchangeId
          ? diagnosticDigest(this.exchangeId)
          : text ? diagnosticExchangeDigest(text) ?? diagnosticDigest(text) : raw ? diagnosticDigest(raw) : selectedDigest,
        frameDigest: raw ? diagnosticDigest(raw) : selectedDigest,
        phase: frameKind === 'lifecycle' ? 'shutdown' : frameKind === 'inner'
          ? innerLayer === 'signed-application' && costs.signedApplicationRequestBytes > 0 ? 'application-request' : 'application-response'
          : this.phase,
        destinationDigest: this.destinationId ? diagnosticDigest(this.destinationId) : null,
        outcome,
        trafficClass: this.trafficClass,
        direction,
        socket: this.tuple,
        frameBytes: raw ? typeof raw === 'string' ? Buffer.byteLength(raw) : raw.byteLength : 0,
        costs,
      });
    } catch (error) {
      failDiagnosticObserver(error);
    } finally {
      recordDiagnosticObserverOverhead((performance.now() - started) * 1000);
    }
  }
}

function zeroCosts() {
  return semanticCosts({ raw: new Uint8Array(), direction: 'local_only' });
}

function socketBytes(socket: Socket): number {
  return socket.bytesRead + socket.bytesWritten;
}

function socketTuple(socket: Socket): DiagnosticSocketTuple {
  return {
    localAddress: socket.localAddress ?? '',
    localPort: socket.localPort ?? 0,
    remoteAddress: socket.remoteAddress ?? '',
    remotePort: socket.remotePort ?? 0,
  };
}

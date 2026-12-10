import { createHash, timingSafeEqual } from 'node:crypto';
import {
  EmbeddingEngine,
  parseContentChannelOperationV2,
  parseOfflineDiscoveryAckV1,
} from '@resonance/core';
import { ClientHeldRuntime, ContentGrantStore, OfflineRequestStore } from '@resonance/node';
import { parseDesktopPayload } from '../../client-held-session.js';

type SendBarrier = 'publication-submit' | 'offline-deposit-submit';
type Barrier = SendBarrier | 'inbox-commit' | 'offline-ack-commit' | 'content-request-receipt' | 'content-response-receipt';
interface ArmedBarrier {
  barrier: Barrier;
  binding?: string;
  requestId?: string;
  operationId?: string;
}

const controlToken = Buffer.from(process.env.RESONANCE_TEST_CONTROL_TOKEN!, 'base64url');
let armed: ArmedBarrier | undefined = process.env.RESONANCE_TEST_DESKTOP_CRASH_ARM
  ? JSON.parse(process.env.RESONANCE_TEST_DESKTOP_CRASH_ARM)
  : undefined;
let pendingConfirmation: {
  barrier: SendBarrier | 'content-request-receipt' | 'content-response-receipt';
  binding: string;
  operationId?: string;
  confirm: () => void;
} | undefined;
let activeOffline: { binding: string; requestId: string } | undefined;
const wrappedClients = new WeakSet<object>();

const startRuntime = ClientHeldRuntime.start;
ClientHeldRuntime.start = options => startRuntime({
  ...options,
  autoSchedule: process.env.RESONANCE_TEST_DESKTOP_AUTO_SCHEDULE === '1',
});

function digest(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

function authenticated(message: any): boolean {
  if (typeof message?.token !== 'string') return false;
  const supplied = Buffer.from(message.token, 'base64url');
  return supplied.length === controlToken.length && timingSafeEqual(supplied, controlToken);
}

function crash(barrier: Barrier, binding: string, extra: Record<string, unknown> = {}): void {
  armed = undefined;
  pendingConfirmation = undefined;
  process.send?.({ event: 'barrier', barrier, binding, ...extra });
  process.kill(process.pid, 'SIGKILL');
}

const originalTransport = (ClientHeldRuntime.prototype as any).transport;
(ClientHeldRuntime.prototype as any).transport = function (...args: any[]) {
  const client = originalTransport.apply(this, args);
  if (wrappedClients.has(client)) return client;
  wrappedClients.add(client);
  // Pause one exact, already persisted send before any relay traffic. The
  // parent can arm the durable relay hook without racing startup backoff.
  for (const [method, barrier] of [
    ['submitLeasedIndexOperation', 'publication-submit'],
    ['submitLeasedIndexOperationObserved', 'publication-submit'],
    ['depositOfflineDiscoveryReserved', 'offline-deposit-submit'],
  ] as const) {
    const send = client[method];
    if (!send) continue;
    (client as any)[method] = async function (raw: string, ...args: any[]) {
      if (armed?.barrier === barrier) {
        const binding = digest(raw);
        process.send?.({ event: 'operation-bound', barrier, binding });
        await new Promise<void>(confirm => {
          pendingConfirmation = { barrier, binding, confirm };
        });
      }
      return (send as any).call(this, raw, ...args);
    };
  }
  const poll = client.pollContent;
  client.pollContent = async function (...args: any[]) {
    const barrier = armed?.barrier === 'content-request-receipt' || armed?.barrier === 'content-response-receipt'
      ? armed.barrier
      : undefined;
    if (barrier) process.send?.({ event: 'content-poll-started', barrier });
    const raw = await poll.apply(this, args);
    if (!barrier) return raw;
    const operation = parseContentChannelOperationV2(raw);
    const binding = digest(raw);
    if (!armed?.binding) {
      if (pendingConfirmation) throw new Error('A content operation is already awaiting confirmation');
      process.send?.({ event: 'operation-bound', barrier, binding, operationId: operation.messageId });
      await new Promise<void>(resolve => {
        pendingConfirmation = { barrier, binding, operationId: operation.messageId, confirm: resolve };
      });
    }
    if (armed?.barrier === barrier && armed.binding === binding && armed.operationId === operation.messageId) {
      crash(barrier, binding, { operationId: operation.messageId });
    }
    return raw;
  };
  return client;
};

const openOffline = OfflineRequestStore.open;
OfflineRequestStore.open = function (options) {
  const store = openOffline(options);
  const snapshot = (store as any).snapshot;
  const write = snapshot.write;
  snapshot.write = function (next: any) {
    const before = snapshot.read();
    const result = write.call(this, next);
    const current = armed;
    if (!current?.binding || !activeOffline || activeOffline.binding !== current.binding) return result;
    if (current.barrier === 'inbox-commit') {
      const added = next.inbox.some((item: any) => item.requestId === current.requestId
        && !before.inbox.some((prior: any) => prior.clientLeaseId === item.clientLeaseId && prior.requestId === item.requestId));
      if (added) crash(current.barrier, current.binding, { requestId: current.requestId });
    }
    if (current.barrier === 'offline-ack-commit') {
      const added = next.pendingAcks.find((bytes: string) => !before.pendingAcks.includes(bytes));
      if (added && parseOfflineDiscoveryAckV1(added).requestId === current.requestId) {
        crash(current.barrier, current.binding, { requestId: current.requestId });
      }
    }
    return result;
  };
  const receive = store.receive;
  store.receive = function (raw, ...args) {
    const previous = activeOffline;
    if (armed?.binding === digest(raw) && ['inbox-commit', 'offline-ack-commit'].includes(armed.barrier)) {
      activeOffline = { binding: armed.binding, requestId: armed.requestId! };
    }
    try { return receive.call(this, raw, ...args); }
    finally { activeOffline = previous; }
  };
  return store;
};

function contentOperation(raw: string): { binding: string; operationId: string } {
  return { binding: digest(raw), operationId: parseContentChannelOperationV2(raw).messageId };
}

async function snapshot(): Promise<Record<string, unknown>> {
  const session = await import('../../session.js');
  const current = session.getSession();
  if (!current) return { unlocked: false };
  const runtime = current.clientHeldRuntime as any;
  const offline = runtime.offlineStore();
  const content = runtime.contentStore();
  const contentState = content.snapshot.read();
  return {
    unlocked: true,
    errors: Object.fromEntries(runtime.errors),
    publications: runtime.listPublications(),
    indexes: runtime.listPublications().map((publication: any) => {
      const operation = runtime.currentIndex(publication.publicationId);
      return {
        publicationId: publication.publicationId,
        ...(operation ? { binding: digest(JSON.stringify(operation)), generationId: publication.generationId } : {}),
      };
    }),
    offline: offline.listOutbox().map((entry: any) => ({
      requestId: entry.requestId,
      state: entry.state,
      generations: entry.generations.map((generation: any) => ({
        generationId: generation.generationId,
        binding: digest(generation.depositBytes),
        receiptCount: generation.receipts.length,
        acknowledged: generation.ackBytes !== null,
        ...(generation.ackBytes ? { ackBinding: digest(generation.ackBytes) } : {}),
      })),
    })),
    inbox: offline.listInbox().map((entry: any) => {
      const request = JSON.parse(entry.requestBytes);
      let matchId: string | undefined;
      try { matchId = parseDesktopPayload(request.payload).matchId; } catch {}
      return { requestId: entry.requestId, publicationId: request.publicationId, matchId };
    }),
    pendingAcks: offline.pendingAcks().map((bytes: string) => ({
      binding: digest(bytes),
      ackId: parseOfflineDiscoveryAckV1(bytes).ackId,
      requestId: parseOfflineDiscoveryAckV1(bytes).requestId,
    })),
    content: runtime.listContentRequests(),
    grants: runtime.listContentGrants(),
    contentOperations: [
      ...contentState.requests.filter((request: any) => request.pendingOperationBytes).map((request: any) => ({
        requestId: JSON.parse(request.requestBytes).requestId,
        direction: request.direction,
        ...contentOperation(request.pendingOperationBytes),
      })),
      ...contentState.grants.filter((grant: any) => grant.pendingOperationBytes).map((grant: any) => ({
        grantId: JSON.parse(grant.grantBytes).grantId,
        requestId: JSON.parse(grant.requestBytes).requestId,
        ...contentOperation(grant.pendingOperationBytes),
      })),
    ],
    receivedOperations: contentState.receivedOperations.map((operation: any) => operation.operationId),
    channels: current.clientHeldState.listChannels(),
    wallet: current.admissionWallet.status(),
  };
}

process.on('message', (message: any) => {
  void (async () => {
    if (!authenticated(message)) {
      process.send?.({ id: message?.id, error: 'Fixture control authentication failed' });
      return;
    }
    try {
      let result: unknown;
      if (message.command === 'snapshot') result = await snapshot();
      else if (message.command === 'prepare'
        && ['publication-submit', 'offline-deposit-submit', 'content-request-receipt', 'content-response-receipt'].includes(message.barrier)) {
        if (armed || pendingConfirmation) throw new Error('A desktop crash barrier is already armed');
        armed = { barrier: message.barrier };
        result = true;
      } else if (message.command === 'confirm' && typeof message.binding === 'string') {
        if (!pendingConfirmation || pendingConfirmation.binding !== message.binding || !armed
          || armed.barrier !== pendingConfirmation.barrier) throw new Error('Unexpected desktop operation binding');
        armed = ['publication-submit', 'offline-deposit-submit'].includes(pendingConfirmation.barrier) ? undefined : {
          barrier: pendingConfirmation.barrier,
          binding: pendingConfirmation.binding,
          operationId: pendingConfirmation.operationId,
        };
        const pending = pendingConfirmation;
        pendingConfirmation = undefined;
        pending.confirm();
        result = true;
      } else if (message.command === 'arm'
        && ['inbox-commit', 'offline-ack-commit', 'content-request-receipt', 'content-response-receipt'].includes(message.barrier)
        && typeof message.binding === 'string' && /^[A-Za-z0-9_-]{43}$/.test(message.binding)) {
        if (armed || pendingConfirmation) throw new Error('A desktop crash barrier is already armed');
        if (['inbox-commit', 'offline-ack-commit'].includes(message.barrier)
          && (typeof message.requestId !== 'string' || !message.requestId)) throw new Error('An inbox barrier requires a request ID');
        if (['content-request-receipt', 'content-response-receipt'].includes(message.barrier)
          && (typeof message.operationId !== 'string' || !message.operationId)) throw new Error('A content barrier requires an operation ID');
        armed = {
          barrier: message.barrier,
          binding: message.binding,
          ...(message.requestId ? { requestId: message.requestId } : {}),
          ...(message.operationId ? { operationId: message.operationId } : {}),
        };
        result = true;
      } else throw new Error('Unknown or invalid fixture command');
      process.send?.({ id: message.id, result });
    } catch (error) {
      process.send?.({ id: message.id, error: String(error) });
    }
  })();
});

EmbeddingEngine.prototype.initialize = async function () {};
EmbeddingEngine.prototype.embedForMatching = async function () {
  return new Float32Array(768).fill(1 / Math.sqrt(768));
};

void import('../../start.js');

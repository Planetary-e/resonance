import { createHash, timingSafeEqual } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serializeOfflineDiscoveryAckV1 } from '@resonance/core';
import {
  createConfiguredAdmissionVerifier,
  createRelayServer,
  LeasedIndexStore,
  MailboxGenerationStore,
} from '@resonance/relay';

const config = JSON.parse(process.env.RESONANCE_TEST_DESKTOP_CRASH_RELAY!);
const controlToken = Buffer.from(process.env.RESONANCE_TEST_CONTROL_TOKEN!, 'base64url');
let armed: { barrier: 'index-save' | 'deposit-append' | 'ack-append'; binding: string } | undefined;
let lastIndexBinding = '';
const decisions = {
  accepted: 0,
  replayed: 0,
  rejected: 0,
  byAction: {} as Record<string, { accepted: number; replayed: number; rejected: number }>,
  operations: [] as Array<{ action: string; binding: string; capability: string; status: string }>,
  fetches: [] as Array<{ mailboxId: string; bindings: string[] }>,
  ackFetches: [] as Array<{ requestId: string; generationId: string; status: string }>,
};

function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('base64url');
}

function authenticated(message: any): boolean {
  if (typeof message?.token !== 'string') return false;
  const supplied = Buffer.from(message.token, 'base64url');
  return supplied.length === controlToken.length && timingSafeEqual(supplied, controlToken);
}

function crashAt(barrier: 'index-save' | 'deposit-append' | 'ack-append', binding: string): void {
  if (armed?.barrier !== barrier || armed.binding !== binding) return;
  armed = undefined;
  writeFileSync(join(config.persistDir, `fixture-${barrier}-decisions.json`), JSON.stringify({
    barrier,
    binding,
    operations: decisions.operations,
  }), { mode: 0o600 });
  process.kill(process.pid, 'SIGKILL');
}

const applyIndex = LeasedIndexStore.prototype.apply;
LeasedIndexStore.prototype.apply = function (raw, ...args) {
  const result = applyIndex.call(this, raw, ...args);
  lastIndexBinding = digest(raw);
  return result;
};
const saveIndexes = LeasedIndexStore.prototype.save;
LeasedIndexStore.prototype.save = function (...args) {
  const result = saveIndexes.apply(this, args);
  crashAt('index-save', lastIndexBinding);
  return result;
};

const appendMailbox = (MailboxGenerationStore.prototype as any).append;
(MailboxGenerationStore.prototype as any).append = function (entry: any) {
  const result = appendMailbox.call(this, entry);
  if (entry.kind === 'deposit') crashAt('deposit-append', digest(entry.record.depositBytes));
  if (entry.kind === 'ack') crashAt('ack-append', digest(serializeOfflineDiscoveryAckV1(entry.ack)));
  return result;
};
const fetchMailbox = MailboxGenerationStore.prototype.fetch;
MailboxGenerationStore.prototype.fetch = function (...args) {
  const result = fetchMailbox.apply(this, args);
  decisions.fetches.push({ mailboxId: args[0], bindings: result.map(digest) });
  return result;
};
const fetchAck = MailboxGenerationStore.prototype.fetchAck;
MailboxGenerationStore.prototype.fetchAck = function (...args) {
  const result = fetchAck.apply(this, args);
  decisions.ackFetches.push({
    requestId: args[0].offlineRequestId,
    generationId: args[0].generationId,
    status: result.status,
  });
  return result;
};

const verifier = config.admission
  ? await createConfiguredAdmissionVerifier({
    directory: config.persistDir,
    authority: config.admission.authority,
    policy: config.admission.policy,
    encryptionKey: Buffer.from(config.admission.encryptionKey, 'base64url'),
    initialize: config.initialize,
  })
  : undefined;
if (verifier) {
  const verify = verifier.verifyAndSpend;
  (verifier as any).verifyAndSpend = async function (...args: Parameters<typeof verify>) {
    const result = await verify.apply(this, args);
    if (result.status === 'accepted') decisions.accepted++;
    else if (result.status === 'replay') decisions.replayed++;
    else decisions.rejected++;
    const action = args[1].action;
    const aggregate = decisions.byAction[action] ??= { accepted: 0, replayed: 0, rejected: 0 };
    if (result.status === 'accepted') aggregate.accepted++;
    else if (result.status === 'replay') aggregate.replayed++;
    else aggregate.rejected++;
    decisions.operations.push({
      action,
      binding: digest(args[1].requestBinding),
      capability: digest(args[0].token),
      status: result.status,
    });
    return result;
  };
}

const relay = createRelayServer({
  port: config.port,
  host: config.host,
  persistDir: config.persistDir,
  admissionVerifier: verifier,
  privateEntryMix: false,
  privateReplyMix: false,
  relayDiscovery: {
    endpoints: [config.endpoint],
    reachability: 'direct',
    supportedGroups: ['public'],
    storage: { capacityBytes: 64 * 1024 * 1024, availableBytes: 32 * 1024 * 1024 },
  },
});

process.on('message', (message: any) => {
  void (async () => {
    if (!authenticated(message)) {
      process.send?.({ id: message?.id, error: 'Fixture control authentication failed' });
      return;
    }
    try {
      let result: unknown;
      if (message.command === 'arm'
        && ['index-save', 'deposit-append', 'ack-append'].includes(message.barrier)
        && typeof message.binding === 'string' && /^[A-Za-z0-9_-]{43}$/.test(message.binding)) {
        if (armed) throw new Error('A relay crash barrier is already armed');
        armed = { barrier: message.barrier, binding: message.binding };
        result = true;
      } else if (message.command === 'observe') {
        relay.observeRelayDescriptor(message.descriptor);
        result = true;
      } else if (message.command === 'stats') {
        result = { ...decisions };
      } else if (message.command === 'stop') {
        await relay.stop({ graceful: false });
        verifier?.close();
        result = true;
      } else throw new Error('Unknown or invalid fixture command');
      process.send?.({ id: message.id, result });
      if (message.command === 'stop') process.exit(0);
    } catch (error) {
      process.send?.({ id: message.id, error: String(error) });
    }
  })();
});

try {
  await relay.start();
  process.send?.({ event: 'ready', descriptor: relay.getRelayDescriptor() });
} catch (error) {
  verifier?.close();
  process.send?.({ event: 'failed', error: String(error) });
  process.exit(1);
}

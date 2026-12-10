import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { IntegratedEdgeProxy } from '../../client-held-integrated-network.js';
import { FixedWindowOfferScheduler } from '../../client-held-retry-capacity.js';
import { IntegratedInterruptionEvidence, installInterruptionCheckpoint } from '../../client-held-interruption-evidence.js';

const path = process.argv[2];
const backend = createServer(socket => socket.pipe(socket));
backend.listen(0, '127.0.0.1'); await once(backend, 'listening');
const bound = backend.address(); if (!bound || typeof bound === 'string') throw new Error('Expected TCP address');
const proxy = await IntegratedEdgeProxy.start(0, bound.port, '127.0.0.1');
const proxyPort = Number(new URL(proxy.endpoint).port);
const closed = connect(proxyPort, '127.0.0.1'); await once(closed, 'connect');
closed.write('closed-stream-fixture'); await once(closed, 'data');
closed.end(); await once(closed, 'close');
while (!proxy.snapshot().complete) await new Promise(resolve => setImmediate(resolve));
const open = connect(proxyPort, '127.0.0.1'); await once(open, 'connect');
open.write('open-stream-fixture'); await once(open, 'data');
const controller = new AbortController();
const scheduler = new FixedWindowOfferScheduler({ limit: 1, windowMs: 60000, releaseReservationsOnComplete: true,
  knownAttempts: () => [], signal: controller.signal, diagnostics: true });
const first = await scheduler.schedule(['private-bucket-not-exported']); first.complete();
const granted = await scheduler.schedule(['private-bucket-not-exported']);
const pending = scheduler.schedule(['private-bucket-not-exported']).catch(() => undefined);
const queued = scheduler.schedule(['private-bucket-not-exported']).catch(() => undefined);
const quiet = scheduler.quiet(['private-bucket-not-exported']).catch(() => undefined);
const evidence = new IntegratedInterruptionEvidence(path, 'nominal', 1,
  () => ({ schedulers: { discovery: scheduler.diagnosticSnapshot() }, edges: [proxy.interruptionSnapshot()] }));
evidence.phase('discovery-quiet', 'waiting-for-offered-completion-quiet');
evidence.begin(2, 'mailbox', 1); evidence.advance(1, 'waiting-for-schedulers');
const dispose = installInterruptionCheckpoint(controller, evidence);
controller.signal.addEventListener('abort', () => {
  // Synchronous abort effects must observe an already complete, immutable record.
  const before = readFileSync(path, 'utf8');
  evidence.phase('cleanup-overwrite-canary'); evidence.finish(1);
  process.emit('SIGINT');
  evidence.capture({ kind: 'run-failure', signal: null });
  writeFileSync(`${path}.abort-observation`, JSON.stringify({ availableBeforeAbortEffects: true,
    unchanged: before === readFileSync(path, 'utf8'), cause: String(controller.signal.reason) }));
  granted.complete(); open.destroy();
  void Promise.all([pending, queued, quiet]).then(async () => {
    await proxy.stop(); await new Promise<void>(resolve => backend.close(() => resolve())); dispose();
  });
}, { once: true });
while (scheduler.diagnosticSnapshot().completionWaiters < 2) await new Promise(resolve => setImmediate(resolve));
process.send?.({ ready: true });

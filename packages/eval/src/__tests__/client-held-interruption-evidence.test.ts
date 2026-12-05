import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { IntegratedInterruptionEvidence, installInterruptionCheckpoint } from '../client-held-interruption-evidence.js';
const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function output() { const directory = mkdtempSync(join(tmpdir(), 'dec026-interruption-')); directories.push(directory); return join(directory, 'checkpoint.json'); }

it('preserves immutable pre-abort SIGTERM evidence with pending scheduler work and open/closed real proxy streams', async () => {
  const path = output();
  const child = fork(fileURLToPath(new URL('./fixtures/interruption-checkpoint.ts', import.meta.url)), [path], {
    execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = ''; child.stderr?.on('data', chunk => { stderr += chunk.toString(); });
  try {
    const ready = await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw new Error(`Fixture exited before ready: ${stderr}`); })]);
    expect(ready[0]).toEqual({ ready: true });
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
    expect(child.exitCode, stderr).toBe(0);
    const text = readFileSync(path, 'utf8'), record = JSON.parse(text);
    expect(record.cause).toEqual({ kind: 'signal', signal: 'SIGTERM' });
    expect(record.stage).toBe('discovery-quiet'); expect(record.substage).toBe('waiting-for-offered-completion-quiet');
    expect(record.capturedBeforeAbort).toBe(true); expect(record.capturedBeforeCleanup).toBe(true);
    expect(record.operations).toEqual({ started: 1, completed: 0, failed: 0, good: 0,
      recent: [], current: [{ sequence: 2, kind: 'mailbox', worker: 1, substage: 'waiting-for-schedulers' }] });
    expect(record.schedulers.discovery).toMatchObject({ queuedRequests: 1, reservingRequests: 1, quietRequests: 1,
      grantedPendingOperations: 1, reservationUnits: 1, completedRequests: 1, completionWaiters: 2,
      cachedKnownAttempts: 0, cachedKnownBuckets: 0, refreshingKnown: 0 });
    expect(record.schedulers.discovery.cachedKnownUpdatedAt).toBeGreaterThan(0);
    expect(record.edges[0]).toMatchObject({ connections: 2, closedConnections: 1, openConnections: 1, complete: false,
      status: 'partial-unreconciled', packetCoverage: 'not-established' });
    expect(record.edges[0].socketStreamBytes.frontRead).toBe(Buffer.byteLength('closed-stream-fixtureopen-stream-fixture'));
    expect(record.edges[0].socketStreamBytes.frontWritten).toBe(record.edges[0].socketStreamBytes.frontRead);
    expect(record.complete).toBe(false); expect(record.pass).toBe(false); expect(record.qualificationEligible).toBe(false);
    expect(text).not.toMatch(/127\.0\.0\.1|private-bucket|stream-fixture|cleanup-overwrite|token|key|endpoint/);
    expect(JSON.parse(readFileSync(`${path}.abort-observation`, 'utf8'))).toMatchObject({ availableBeforeAbortEffects: true, unchanged: true });
  } finally { if (child.exitCode === null) child.kill('SIGKILL'); }
}, 10000);

it('never overwrites an earlier artifact and still aborts when publication is refused', () => {
  const controller = new AbortController(), path = output(); writeFileSync(path, 'immutable-existing');
  const evidence = new IntegratedInterruptionEvidence(path, 'nominal', 1, () => ({ schedulers: {}, edges: [] }));
  const dispose = installInterruptionCheckpoint(controller, evidence);
  try { process.emit('SIGTERM'); expect(controller.signal.aborted).toBe(true); expect(readFileSync(path, 'utf8')).toBe('immutable-existing'); }
  finally { dispose(); }
});

it('retains the active content wait and bounded safe outcomes after operations finish', () => {
  const path = output();
  const evidence = new IntegratedInterruptionEvidence(path, 'nominal', 1, () => ({ schedulers: {}, edges: [] }));
  for (let sequence = 0; sequence < 9; sequence++) {
    evidence.begin(sequence, 'mailbox', 0);
    evidence.finish(0, sequence === 8 ? 'sensitive-response' : 'good', 10);
  }
  evidence.phase('content', 'attempt-2-owner-grant');
  evidence.capture({ kind: 'signal', signal: 'SIGTERM' });
  const raw = readFileSync(path, 'utf8');
  const checkpoint = JSON.parse(raw);
  expect(checkpoint.substage).toBe('attempt-2-owner-grant');
  expect(checkpoint.operations.recent.map((row: any) => row.sequence)).toEqual([1,2,3,4,5,6,7,8]);
  expect(checkpoint.operations.recent.at(-1)).toMatchObject({ outcome: 'other', latencyMs: 10 });
  expect(raw).not.toContain('sensitive-response');
});

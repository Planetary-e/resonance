import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { resolve } from 'node:path';
import {
  assertEmbeddingText,
  getSharedProjectionMatrix,
  hashEmbedding,
  type ItemType,
  type LeasedIndexV1,
} from '@resonance/core';

export const INTEGRATED_REPLICAS = 5;
export const INTEGRATED_ENTRIES = 3;
export const INTEGRATED_PUBLICATIONS = 10_000;
export const INTEGRATED_OPERATIONS = 1_002;
export const INTEGRATED_IDLE_SECONDS = 1_800;
export const INTEGRATED_PAIR_OPERATIONS = 48;
export const INTEGRATED_FIXTURE_EPOCH = 'pilot-static-v1';
export const INTEGRATED_FIXTURE_DERIVATION = 'dec025-fixed-derivation-v1';

export const INTEGRATED_TARGETS = Object.freeze({
  minimumNominalSuccess: 0.995,
  warmP95Ms: 6_000,
  p99Ms: 10_000,
  protectedDecisionMs: 3_000,
  privateOperationMs: 10_000,
  maximumBytesPerGoodOperation: 1024 ** 2,
  maximumRelayRssBytes: 512 * 1024 ** 2,
  maximumApplicationRssBytes: 2 * 1024 ** 3,
  maximumStartupRssBytes: 2 * 1024 ** 3,
  maximumIdleCpuPercentOfOneCore: 1,
});

export const INTEGRATED_SOURCE_FILES = [
  'packages/eval/src/client-held-integrated-resources.ts',
  'packages/eval/src/client-held-integrated-evidence.ts',
  'packages/eval/src/client-held-worker-lifetime.ts',
  'packages/eval/src/client-held-integrated-fixtures.ts',
  'packages/eval/src/client-held-integrated-scheduler.ts',
  'packages/eval/src/client-held-identity-lane.ts',
  'packages/app/src/server/client-held-poll-budget.ts',
  'scripts/run-dec026-native-preflight.sh',
  'packages/eval/src/client-held-integrated-issuance.ts',
  'packages/eval/src/client-held-fixture-issuer.ts',
  'scripts/dec026-stage-native-fixtures.mjs',
  'scripts/dec026-stage-compiled.mjs',
  'scripts/dec026-stage-bundled.mjs',
  'packages/node/src/local-store-database.ts',
  'packages/node/src/store.ts',
  'packages/node/src/identity.ts',
  'packages/eval/src/client-held-interruption-evidence.ts',
  'packages/eval/src/client-held-integrated-network.ts',
  'packages/eval/src/native-socket-disposition.ts',
  'packages/eval/native/socket-disposition.c',
  'packages/eval/scripts/native_edge_reconciliation.py',
  'packages/eval/scripts/native_edge_capture.py',
  'packages/eval/scripts/run_native_preflight.py',
  'packages/eval/src/fixtures/client-held-integrated-process-telemetry.ts',
  'packages/eval/src/fixtures/client-held-integrated-relay.ts',
  'packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts',
  'packages/eval/src/client-held-search-validation.ts',
  'packages/eval/src/client-held-retry-capacity.ts',
  'packages/eval/src/client-held-disk-accounting.ts',
  'packages/eval/src/client-held-runtime-telemetry.ts',
  'packages/app/src/server/start.ts',
  'packages/app/src/server/server.ts',
  'packages/app/src/server/api.ts',
  'packages/app/src/server/session.ts',
  'packages/app/src/server/client-held-session.ts',
  'packages/core/src/index.ts',
  'packages/core/src/crypto.ts',
  'packages/core/src/client-held-diagnostics.ts',
  'packages/core/src/client-held-protocol-diagnostics.ts',
  'packages/core/src/client-held-wire-diagnostics.ts',
  'packages/eval/scripts/preupgrade_capture_bounds.py',
  'packages/eval/scripts/native_namespace_census.py',
  'packages/eval/scripts/native_tree_memory.py',
  'packages/eval/scripts/native_memory_attribution.py',
  'packages/eval/src/client-held-memory-phases.ts',
  'packages/eval/scripts/run_native_preflight.py',
  'packages/core/src/private-envelope.ts',
  'packages/core/src/private-forward.ts',
  'packages/core/src/private-discovery.ts',
  'packages/core/src/relay-discovery.ts',
  'packages/core/src/relay-link.ts',
  'packages/core/src/admission-policy-query.ts',
  'packages/core/src/admission-policy-transfer.ts',
  'packages/core/src/client-held-rpc-v1.ts',
  'packages/core/src/protocol-v2.ts',
  'packages/core/src/search-v2.ts',
  'packages/node/src/client-held-diagnostic-socket.ts',
  'packages/node/src/client-held-semantic-event-sink.ts',
  'packages/node/src/client-held-local-http-telemetry.ts',
  'packages/node/src/index.ts',
  'packages/node/src/relay-discovery-client.ts',
  'packages/node/src/client-held-runtime.ts',
  'packages/node/src/relay-client.ts',
  'packages/node/src/private-relay-client.ts',
  'packages/node/src/managed-admission-wallet.ts',
  'packages/node/src/offline-request-store.ts',
  'packages/relay/src/server.ts',
  'packages/relay/src/client-held-diagnostic-socket.ts',
  'packages/relay/src/relay-link-client.ts',
  'packages/relay/src/relay-discovery-client.ts',
  'packages/relay/src/rate-limiter.ts',
  'packages/relay/src/leased-index-store.ts',
  'packages/relay/src/matching-engine.ts',
  'packages/relay/src/mailbox-generation-store.ts',
  'packages/relay/src/configured-admission-verifier.ts',
];

export interface IntegratedSeedRecord {
  text: string;
  keys: unknown;
  index: LeasedIndexV1;
  operationBytes: string;
}

export interface IntegratedSeedManifest {
  schemaVersion: 1;
  publicationCount: number;
  createdAt: number;
  expiresAt: number;
  fixture: string;
  fingerprintSha256: string[];
}

export type IntegratedOperationKind = 'publish' | 'search' | 'mailbox';
export type IntegratedOutcome = 'good' | 'refused' | 'retry' | 'uncertain' | 'deadline_exceeded' | 'inconclusive';

export interface IntegratedOperationRecord {
  sequence: number;
  kind: IntegratedOperationKind;
  worker: number;
  pair: number;
  outcome: IntegratedOutcome;
  latencyMs: number;
  offeredWaitMs: number;
  pairReadinessWaitMs?: number;
  errorClass?: string;
  publicationId?: string;
  expectedPublicationId?: string;
  requestId?: string;
  relayEvidence?: unknown[];
  evidenceWindow?: unknown;
  validationFailures?: unknown[];
  details?: unknown;
}

export function fixtureText(index: number): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error('Invalid fixed fixture index');
  return `DEC-025 integrated fixed publication ${index}`;
}

export function fixedEmbedding(text: string): Float32Array {
  assertEmbeddingText(text);
  const value = new Float32Array(768);
  let offset = 0;
  for (let block = 0; block < 24; block++) {
    const digest = createHash('sha256').update(`DEC-025-fixed-embedding-v1\0${text}\0${block}`).digest();
    for (let index = 0; index < digest.length; index += 4) {
      value[offset++] = digest.readInt32LE(index) / 2_147_483_648;
    }
  }
  let norm = 0;
  for (const component of value) norm += component * component;
  norm = Math.sqrt(norm);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('Invalid fixed embedding norm');
  for (let index = 0; index < value.length; index++) value[index] /= norm;
  return value;
}

export function fixedFingerprint(text: string): Uint8Array {
  return hashEmbedding(fixedEmbedding(text), getSharedProjectionMatrix());
}

export function operationKind(sequence: number): IntegratedOperationKind {
  return (['publish', 'search', 'mailbox'] as const)[sequence % 3];
}

/** The intentional exact replay is recorded after the six offers and graded separately. */
export function sixBoundedOffersGood(records: readonly IntegratedOperationRecord[]): boolean {
  const offers = records.filter(record => record.outcome !== 'retry');
  const retries = records.filter(record => record.outcome === 'retry');
  if (offers.length !== 6 || new Set(offers.map(record => record.sequence)).size !== 6) return false;
  if (!offers.every(record => Number.isInteger(record.sequence) && record.sequence >= 0 && record.sequence < 6
    && record.worker === record.sequence % 2 && record.kind === operationKind(record.sequence)
    && record.outcome === 'good')) return false;
  const pairByWorker = [0, 1].map(worker => new Set(offers.filter(row => row.worker === worker).map(row => row.pair)));
  if (pairByWorker.some(pairs => pairs.size !== 1) || new Set(offers.map(row => row.pair)).size !== 2) return false;
  return retries.length <= 1 && retries.every(retry => retry.sequence === 6 && retry.kind === 'publish'
    && !!retry.publicationId && offers.some(original => original.kind === 'publish'
      && original.worker === retry.worker && original.pair === retry.pair && original.publicationId === retry.publicationId));
}

export function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('base64url');
}

export function errorClass(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/rate[-_]limited/i.test(message)) return 'rate_limited';
  if (/timeout|timed out|deadline|aborted|cancelled/i.test(message)) return 'timeout';
  if (/closed|disconnect|socket|ECONNRESET|ECONNREFUSED/i.test(message)) return 'connection_closed';
  if (/admission|token|capability|access/i.test(message)) return 'admission_refused';
  return message.slice(0, 160);
}

export function transportErrorClass(value: unknown): boolean {
  return ['timeout', 'connection_closed'].includes(errorClass(value));
}

export function percentile(values: number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

export function latencySummary(values: number[]) {
  return {
    count: values.length,
    p50Ms: percentile(values, 0.50),
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
    maximumMs: values.length ? Math.max(...values) : null,
  };
}

export function summarizeIntegratedOperations(records: IntegratedOperationRecord[]) {
  const submittedRecords = records.filter(record => record.outcome !== 'retry');
  const good = submittedRecords.filter(record => record.outcome === 'good');
  const byKind: Record<string, unknown> = {};
  for (const kind of ['publish', 'search', 'mailbox'] as const) {
    const selected = submittedRecords.filter(record => record.kind === kind);
    const selectedGood = selected.filter(record => record.outcome === 'good');
    byKind[kind] = {
      submitted: selected.length,
      good: selectedGood.length,
      refused: selected.filter(record => record.outcome === 'refused').length,
      uncertain: selected.filter(record => record.outcome === 'uncertain').length,
      inconclusive: selected.filter(record => record.outcome === 'inconclusive').length,
      deadlineExceeded: selected.filter(record => record.outcome === 'deadline_exceeded').length,
      latency: latencySummary(selectedGood.map(record => record.latencyMs)),
      offeredWaitMs: latencySummary(selected.map(record => record.offeredWaitMs)),
    };
  }
  return {
    submitted: submittedRecords.length,
    good: good.length,
    refused: submittedRecords.filter(record => record.outcome === 'refused').length,
    retries: records.filter(record => record.outcome === 'retry').length,
    uncertain: submittedRecords.filter(record => record.outcome === 'uncertain').length,
    inconclusive: submittedRecords.filter(record => record.outcome === 'inconclusive').length,
    deadlineExceeded: submittedRecords.filter(record => record.outcome === 'deadline_exceeded').length,
    successFraction: submittedRecords.length ? good.length / submittedRecords.length : 0,
    errorClasses: Object.fromEntries([...new Set(submittedRecords.map(record => record.errorClass).filter(Boolean))].map(category => [
      category,
      submittedRecords.filter(record => record.errorClass === category).length,
    ])),
    latency: latencySummary(good.map(record => record.latencyMs)),
    byKind,
    partialFailureEvidence: submittedRecords.filter(record => record.outcome !== 'good').map(record => ({
      sequence: record.sequence,
      kind: record.kind,
      outcome: record.outcome,
      errorClass: record.errorClass,
      publicationId: record.publicationId,
      requestId: record.requestId,
      relayEvidence: record.relayEvidence,
      validationFailures: record.validationFailures,
    })),
  };
}

export function integratedEnvironment() {
  return {
    platform: process.platform,
    architecture: process.arch,
    node: process.version,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    logicalCpuCount: cpus().length,
    totalMemoryBytes: totalmem(),
    freeMemoryAtStartBytes: freemem(),
    tls: 'real loopback WSS with fixture CA and normal certificate verification; no external network',
    modelRuntime: 'none for quantitative measurement; deterministic fixed 768-component embedding and real LSH derivation',
  };
}

export function integratedSourceIdentity() {
  return INTEGRATED_SOURCE_FILES.map(path => ({
    path,
    sha256: createHash('sha256').update(readFileSync(resolve(path))).digest('hex'),
  }));
}

export function integratedCandidateIdentity() {
  const git = (args: string[]) => execFileSync('git', args, { cwd: resolve('.'), encoding: 'utf8' }).trim();
  const relevantStatus = git(['status', '--porcelain', '--', ...INTEGRATED_SOURCE_FILES]);
  return {
    head: git(['rev-parse', 'HEAD']),
    tree: git(['rev-parse', 'HEAD^{tree}']),
    integratedImplementationBase: 'fea6617',
    relevantStatus,
    relevantDiffSha256: createHash('sha256').update(execFileSync('git', ['diff', '--', ...INTEGRATED_SOURCE_FILES], {
      cwd: resolve('.'), encoding: 'utf8',
    })).digest('hex'),
    source: integratedSourceIdentity(),
  };
}

export function writeIntegratedArtifact(outputDirectory: string, name: string, value: unknown): string {
  if (!/^(?:client-held-integrated|client-held-session-preflight)-[a-z0-9-]+\.json$/.test(name)) throw new Error('Invalid integrated artifact name');
  mkdirSync(outputDirectory, { recursive: true });
  const path = resolve(outputDirectory, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  return path;
}

export function runVariation(values: number[]) {
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.length > 1
    ? values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1)
    : 0;
  const halfWidth = values.length > 1 ? 4.302653 * Math.sqrt(variance / values.length) : null;
  return {
    runs: values,
    mean: average,
    minimum: Math.min(...values),
    maximum: Math.max(...values),
    range: Math.max(...values) - Math.min(...values),
    studentT95HalfWidth: halfWidth,
    studentT95Interval: halfWidth === null ? null : [average - halfWidth, average + halfWidth] as [number, number],
  };
}

export function intervalStraddles(interval: [number, number] | null, target: number): boolean {
  return interval !== null && interval[0] <= target && interval[1] >= target;
}

export function expectedPairTokenCount(operations: number): number {
  const counts = { publish: 0, search: 0, mailbox: 0 };
  for (let index = 0; index < operations; index++) counts[operationKind(index)]++;
  const estimated = counts.publish * 15 + counts.search * 5 + counts.mailbox * 30 + 64;
  return Math.min(4096, Math.max(64, Math.ceil(estimated / 256) * 256));
}

interface WalletCapacity {
  available: number;
  availableCapacity: number;
  total: number;
  capacity: number;
}

/** Fixture-only inventory. Tokens are issued once under the original per-pair
 * allowance, and enter the real managed wallet through its authenticated API. */
export class IntegratedWalletInventory {
  private inFlight?: Promise<void>;
  private retryCount = 0;
  private imported = 0;
  private batches = 0;
  private readonly tokens: string[];

  constructor(tokens: string[]) {
    this.tokens = [...tokens];
  }

  summary() {
    return {
      issued: this.imported + this.tokens.length,
      confirmedImports: this.imported,
      unimported: this.tokens.length,
      confirmedBatches: this.batches,
    };
  }

  refill(status: () => Promise<WalletCapacity>, send: (batch: string[]) => Promise<number>): Promise<void> {
    this.inFlight ??= this.importNextBatch(status, send).finally(() => { this.inFlight = undefined; });
    return this.inFlight;
  }

  private async importNextBatch(status: () => Promise<WalletCapacity>, send: (batch: string[]) => Promise<number>) {
    if (!this.tokens.length) return;
    let count = this.retryCount;
    if (!count) {
      const wallet = await status();
      if (![wallet.available, wallet.total, wallet.capacity, wallet.availableCapacity].every(n => Number.isSafeInteger(n) && n >= 0)
        || wallet.available > wallet.availableCapacity || wallet.total < wallet.available || wallet.total > wallet.capacity) {
        throw new Error('Invalid integrated wallet capacity');
      }
      if (wallet.available > Math.floor(wallet.availableCapacity / 2)) return;
      count = Math.min(this.tokens.length, wallet.availableCapacity - wallet.available, wallet.capacity - wallet.total);
      if (!count) return;
    }
    const retry = this.retryCount !== 0;
    this.retryCount = count;
    const added = await send(this.tokens.slice(0, count));
    // The managed wallet's import is atomic and deduplicates exact token bytes.
    if (added !== count && !(retry && added === 0)) throw new Error('Unexpected integrated wallet import count');
    this.tokens.splice(0, count);
    this.imported += count;
    this.batches++;
    this.retryCount = 0;
  }
}

export function isIntegratedQualificationShape(publications: number, operations: number): boolean {
  return publications === INTEGRATED_PUBLICATIONS && operations === INTEGRATED_OPERATIONS;
}

export function isSessionPreflightModeAllowed(mode: string): boolean {
  return mode === 'smoke';
}

export function itemTypeForSequence(sequence: number): ItemType {
  return sequence % 2 === 0 ? 'need' : 'offer';
}

export function integratedHttpSignal(lifetime?: AbortSignal, deadline?: number): AbortSignal {
  lifetime?.throwIfAborted();
  const remaining = deadline === undefined ? 15_000 : Math.min(15_000, deadline - Date.now());
  if (remaining <= 0) throw new Error('private_operation_deadline');
  const timeout = AbortSignal.timeout(Math.ceil(remaining));
  return lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
}

export function contentRequestNeedsDrive(response: { status: number; body: any }): boolean {
  return response.status === 503 || response.status !== 200 || typeof response.body?.requestId !== 'string';
}

interface ContentPeer {
  api(path: string, body?: unknown, deadline?: number): Promise<{ status: number; body: any }>;
  request(command: string): Promise<any>;
}

export interface IntegratedGrantObservation {
  status: number;
  disposition: 'accepted' | 'counterparty_offline' | 'empty_wallet' | 'refused';
}

export async function exchangeIntegratedContent(
  requester: ContentPeer, owner: ContentPeer, channelId: string, expectedText: string,
  deadline: number, trace: (phase: string) => void,
  observeGrant?: (result: IntegratedGrantObservation) => void,
  recoverGrant?: (context: { requestId: string; channelId: string; observation: IntegratedGrantObservation }) => Promise<{ grantId: string } | undefined>,
) {
  function checkTime() {
    if (Date.now() >= deadline) throw new Error('private_operation_deadline');
  }
  async function together<A, B>(receive: () => Promise<A>, send: () => Promise<B>) {
    checkTime();
    const [received, sent] = await Promise.allSettled([
      Promise.resolve().then(() => { checkTime(); return receive(); }),
      Promise.resolve().then(() => { checkTime(); return send(); }),
    ]);
    if (sent.status === 'rejected') throw sent.reason;
    if (received.status === 'rejected') throw received.reason;
    checkTime();
    return { sent: sent.value, received: received.value };
  }
  const route = '/api/content-requests';
  const outboundIds = (rows: any[]) => rows.filter(row => row.direction === 'outbound'
    && row.channelId === channelId).map(row => row.requestId as string);
  trace('outbound-baseline');
  checkTime();
  const prior = new Set(outboundIds((await requester.request('content')).requests));
  let requestId: string | undefined;
  let recoveredGrantId: string | undefined;
  let recovery: Promise<{ ok: true; response: Awaited<ReturnType<ContentPeer['api']>> }
    | { ok: false; error: unknown }> | undefined;
  try {
    trace('request-and-owner-receive');
    const request = await together(
      () => waitForIntegratedApi(() => { checkTime(); return owner.api(route); }, response =>
        response.status === 200 && response.body.some((row: any) =>
          row.direction === 'inbound' && row.channelId === channelId && !prior.has(row.requestId)), deadline),
      async () => {
        const result = await requester.api(route, { channelId });
        if (![200, 503].includes(result.status)) throw new Error('Content request refused');
        if (result.status === 503) {
          const message = result.body?.error;
          trace(typeof message === 'string' && message.includes('counterparty_offline')
            ? 'post-counterparty-offline' : 'post-unavailable');
        }
        const drive = contentRequestNeedsDrive(result);
        trace('outbound-snapshot-and-owner-receive');
        checkTime();
        const rows = (await requester.request('content')).requests;
        const fresh = outboundIds(rows).filter(id => !prior.has(id));
        if (fresh.length !== 1 || typeof fresh[0] !== 'string'
          || (result.body?.requestId !== undefined && result.body.requestId !== fresh[0])) {
          throw new Error('Content request could not be correlated');
        }
        requestId = fresh[0];
        if (drive) {
          checkTime();
          trace('request-recovery-and-owner-receive');
          checkTime();
          recovery = requester.api(route).then(
            response => ({ ok: true as const, response }),
            error => ({ ok: false as const, error }),
          );
        }
        return result;
      },
    );
    if (!request.received.body.some((row: any) => row.direction === 'inbound'
      && row.channelId === channelId && row.requestId === requestId)) throw new Error('Owner receipt mismatch');
    trace('grant-and-requester-receive');
    const { sent: granted } = await together(
      async () => {
        const completed = (response: Awaited<ReturnType<ContentPeer['api']>>) =>
          response.status === 200 && response.body.some((row: any) => row.requestId === requestId
            && row.direction === 'outbound' && row.channelId === channelId
            && row.responseReceived && row.receivedText === expectedText);
        if (recovery) {
          const first = await recovery;
          if (!first.ok) throw first.error;
          if (completed(first.response)) return first.response;
        }
        return waitForIntegratedApi(() => { checkTime(); return requester.api(route); }, completed, deadline);
      },
      async () => {
        const response = await owner.api(`${route}/${requestId}/grant`, {});
        if (observeGrant || recoverGrant) {
          const message = typeof response.body?.error === 'string' ? response.body.error : '';
          let disposition: IntegratedGrantObservation['disposition'] = 'refused';
          if (response.status === 200) disposition = 'accepted';
          else if (message.includes('counterparty_offline')) disposition = 'counterparty_offline';
          else if (message.includes('Admission wallet has no unreserved tokens')) disposition = 'empty_wallet';
          const observation = { status: response.status, disposition };
          observeGrant?.(observation);
          if (recoverGrant && requestId) {
            const recovered = await recoverGrant({ requestId, channelId, observation });
            recoveredGrantId = recovered?.grantId;
          }
        }
        return response;
      },
    );
    if (![200, 409].includes(granted.status)) throw new Error('Content grant refused');
    trace('verify-grant-ack');
    checkTime();
    const state = await owner.request('content');
    if (!state.grants.some((grant: any) => grant.requestId === requestId
      && (recoveredGrantId === undefined || (grant.grantId === recoveredGrantId && grant.channelId === channelId)) && grant.state === 'used')) {
      throw new Error('Content grant lacks durable acknowledgement');
    }
    checkTime();
    return { requestId, requested: request.sent, granted };
  } finally {
    await recovery;
  }
}

export function integratedSearchDetails(response: any, relaySearchCount: number, expectedGenerationId: string) {
  return {
    apiStatus: response.status,
    relaySearchCount,
    expectedGenerationId,
    rejectedRoutes: Array.isArray(response.body?.rejectedRoutes) ? response.body.rejectedRoutes : null,
  };
}

export function integratedOperationErrorDetails(details: unknown, error: unknown) {
  const prior = details && typeof details === 'object' && !Array.isArray(details) ? details : {};
  return { ...prior, error: error instanceof Error ? error.stack : String(error) };
}

export async function createIntegratedClientHeldChannel(
  owner: { api(path: string, body?: unknown): Promise<{ status: number; body: any }> },
  matchId: string,
  deadline: number,
  trace?: (substage: string) => void,
) {
  trace?.('owner-match-visible');
  await waitForIntegratedApi(
    () => owner.api('/api/matches'),
    response => response.status === 200 && Array.isArray(response.body)
      && response.body.some((value: any) => value.id === matchId && value.clientHeld === true),
    deadline,
  );
  trace?.('owner-channel-post');
  assertIntegratedApiDeadline(deadline);
  const channel = await owner.api('/api/channels', { matchId });
  assertIntegratedApiDeadline(deadline);
  if (channel.status !== 200 || typeof channel.body.channelId !== 'string') {
    throw new Error(`Channel setup failed: ${JSON.stringify(channel)}`);
  }
  return channel;
}

function assertIntegratedApiDeadline(deadline: number): void {
  if (!Number.isFinite(deadline) || Date.now() >= deadline) throw new Error('Desktop API condition timed out');
}

export interface IntegratedChannelSetupWindow {
  phase: 'owner-match-and-channel' | 'requester-channel-visible'; budgetMs: number; elapsedMs: number; completed: boolean;
  apiCalls: number; lastApiStatus: number | null; lastResponseAfterDeadline: boolean;
}
/** Preserve the original two sequential setup windows; neither is an exchange retry. */
export async function createVisibleIntegratedClientHeldChannel(
  owner: { api(path: string, body?: unknown, deadline?: number): Promise<{ status: number; body: any }> },
  requester: { api(path: string, body?: unknown, deadline?: number): Promise<{ status: number; body: any }> },
  matchId: string, trace?: (substage: string) => void,
  observeWindow?: (window: IntegratedChannelSetupWindow) => void,
) {
  const budgetMs = INTEGRATED_TARGETS.privateOperationMs;
  async function window<T>(phase: IntegratedChannelSetupWindow['phase'], peer: typeof owner, work: (timedPeer: typeof owner, deadline: number) => Promise<T>): Promise<T> {
    const started = performance.now(), deadline = Date.now() + budgetMs;
    let completed = false, apiCalls = 0, lastApiStatus: number | null = null, lastResponseAfterDeadline = false;
    const timedPeer = { async api(path: string, body?: unknown) {
      assertIntegratedApiDeadline(deadline); apiCalls++;
      const response = await peer.api(path, body, deadline);
      lastApiStatus = response.status; lastResponseAfterDeadline = Date.now() >= deadline;
      return response;
    } };
    try { const result = await work(timedPeer, deadline); assertIntegratedApiDeadline(deadline); completed = true; return result; }
    finally { observeWindow?.({ phase, budgetMs, elapsedMs: performance.now() - started, completed, apiCalls, lastApiStatus, lastResponseAfterDeadline }); }
  }
  const channel = await window('owner-match-and-channel', owner, (timedPeer, deadline) => createIntegratedClientHeldChannel(timedPeer, matchId, deadline, trace));
  await window('requester-channel-visible', requester, (timedPeer, deadline) => {
    trace?.('requester-channel-visible');
    return waitForIntegratedApi(() => timedPeer.api('/api/channels'), response => response.status === 200
      && Array.isArray(response.body) && response.body.some((value: any) => value.id === channel.body.channelId && value.clientHeld), deadline);
  });
  return channel;
}

export async function waitForIntegratedApi<T>(
  operation: () => Promise<T>,
  predicate: (response: T) => boolean,
  deadline: number,
  intervalMs = 100,
): Promise<T> {
  while (true) {
    assertIntegratedApiDeadline(deadline);
    const response = await operation();
    assertIntegratedApiDeadline(deadline);
    const complete = predicate(response);
    assertIntegratedApiDeadline(deadline);
    if (complete) return response;
    await new Promise(accept => setTimeout(accept, Math.min(intervalMs, Math.max(0, deadline - Date.now()))));
  }
}

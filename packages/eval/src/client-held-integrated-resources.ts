import { singleGrantRecovery, type SingleGrantRecoveryReceipt } from './client-held-single-grant-recovery.js';
import { requirePublicationVectorSix, sixPublicationVectorsComplete, publicationVectorBuckets, UnschedulablePublicationOfferError, type PublicationVectorRow } from './client-held-publication-vector-control.js';
import { IntegratedIdentityLane } from './client-held-identity-lane.js';
import { IntegratedMemoryPhases } from './client-held-memory-phases.js';
import { IntegratedWorkerLifetime, interrupted, interruptibleDelay, killOwnedProcessGroup } from './client-held-worker-lifetime.js';
import { fork, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2,
  createLeasedIndexSearchRequestV1,
  createLeasedIndexV1,
  createOriginalCommitmentV1,
  decodeBase64,
  encodeBase64,
  generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,
  generateSigningKeyPair,
  issueBlindAdmissionRequestV2,
  parseLeasedIndexOperationV1,
  serializeLeasedIndexOperationV1,
  createLeasedIndexGenerationIdV1,
  type LeasedIndexKeyMaterialV1,
  type LeasedIndexV1,
} from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { LeasedIndexStore } from '@resonance/relay';
import { HarnessDiskAccounting, realDirectoryBytes } from './client-held-disk-accounting.js';
import {
  ActiveFixtureState,
  SearchValidationError,
  validateSearchResults,
} from './client-held-search-validation.js';
import {
  FixedWindowOfferScheduler,
  waitForFixedWindowRetryCapacity,
  waitForQuietWindowRetryCapacity,
  type FixedWindowAttempt,
} from './client-held-retry-capacity.js';
import { IntegratedInterruptionEvidence, installInterruptionCheckpoint } from './client-held-interruption-evidence.js';
import { IntegratedEvidenceAttributionError, IntegratedEvidenceJournal, EVIDENCE_CLOCK, evidenceMicros, integratedSearchScope, publicationEvidence, searchEvidence, exactSearchRequestId, mailboxEvidence, type IntegratedEvidenceWindow } from './client-held-integrated-evidence.js';
import { IntegratedNativeFixtureIssuer } from './client-held-fixture-issuer.js';
import { IntegratedIssuanceQueue } from './client-held-integrated-issuance.js';
import { IntegratedDiscoveryScheduler, runBoundedPreflightWorker, scheduleIntegratedOffer } from './client-held-integrated-scheduler.js';
import { IntegratedEdgeProxy, measureIntegratedFrontendDemand, reconcileIntegratedSemanticLedger, summarizeIntegratedNetwork } from './client-held-integrated-network.js';
import { RuntimeTelemetry, memorySample } from './client-held-runtime-telemetry.js';
import {
  INTEGRATED_IDLE_SECONDS,
  INTEGRATED_OPERATIONS,
  INTEGRATED_PAIR_OPERATIONS,
  INTEGRATED_PUBLICATIONS,
  INTEGRATED_ENTRIES,
  INTEGRATED_REPLICAS,
  INTEGRATED_TARGETS,
  exchangeIntegratedContent,
  integratedHttpSignal,
  createVisibleIntegratedClientHeldChannel,
  type IntegratedChannelSetupWindow,
  digest,
  errorClass,
  type IntegratedGrantObservation,
  expectedPairTokenCount,
  IntegratedWalletInventory,
  fixedFingerprint,
  fixtureText,
  integratedCandidateIdentity,
  integratedEnvironment,
  integratedOperationErrorDetails,
  integratedSearchDetails,
  integratedSourceIdentity,
  intervalStraddles,
  isIntegratedQualificationShape,
  isSessionPreflightModeAllowed,
  latencySummary,
  operationKind,
  sixBoundedOffersGood,
  runVariation,
  summarizeIntegratedOperations,
  transportErrorClass,
  waitForIntegratedApi,
  writeIntegratedArtifact,
  type IntegratedOperationRecord,
  type IntegratedSeedManifest,
  type IntegratedSeedRecord,
} from './client-held-integrated-fixtures.js';

const DAY = 86_400_000;
const PASSWORD = 'dec025-integrated-desktop-fixture-password';
const SOURCE_BUCKET = 'loopback:127.0.0.1';
const { values: args } = parseArgs({
  options: {
    mode: { type: 'string', default: 'smoke' },
    profile: { type: 'string', default: 'nominal' },
    run: { type: 'string', default: '1' },
    root: { type: 'string', default: join(tmpdir(), 'resonance-client-held-integrated-dec025') },
    output: { type: 'string' },
    publications: { type: 'string' },
    operations: { type: 'string' },
    'session-preflight': { type: 'boolean', default: false },
    'publication-vector-six': { type: 'boolean', default: false },
    'guarded-budget-six': { type: 'boolean', default: false },
    'revised-budget-six': { type: 'boolean', default: false },
    'single-grant-recovery-six': { type: 'boolean', default: false },
    'publication-contacts': { type: 'boolean', default: false },
    'bundled-native': { type: 'boolean', default: false },
    'jitless-workers': { type: 'boolean', default: false },
    'identity-kdf-lane': { type: 'boolean', default: false },
    'pair-startup-only': { type: 'boolean', default: false },
    'scoped-content-status': { type: 'boolean', default: false },
    'content-handoff': { type: 'boolean', default: false },
    'idle-seconds': { type: 'string', default: String(INTEGRATED_IDLE_SECONDS) },
  },
});
const mode = args.mode!;
const root = resolve(args.root!);
const output = resolve(args.output ?? join(root, 'artifacts'));
const publicationCount = Number(args.publications ?? (mode === 'smoke' ? 12 : INTEGRATED_PUBLICATIONS));
const operationCount = Number(args.operations ?? (mode === 'smoke' ? 6 : INTEGRATED_OPERATIONS));
const runNumber = Number(args.run);
const idleSeconds = Number(args['idle-seconds']);
const sessionPreflight = args['session-preflight'] === true;
const designControls = {
  jitlessWorkers: args['jitless-workers'] === true,
  identityKdfLane: args['identity-kdf-lane'] === true,
  publicationContacts: args['publication-contacts'] === true,
  scopedContentStatus: args['scoped-content-status'] === true,
  contentHandoff: args['content-handoff'] === true,
};
if (Object.values(designControls).some(Boolean) && (!sessionPreflight || mode !== 'smoke')) {
  throw new Error('Experimental design controls require a DEC-026 development smoke');
}
const bundledNative = args['bundled-native'] === true;
if (bundledNative && (!sessionPreflight || mode !== 'smoke' || !fileURLToPath(import.meta.url).endsWith('.js')
  || process.env.RESONANCE_EXPERIMENTAL_NATIVE_IDENTITY_KDF !== '1' || process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE !== '1')) {
  throw new Error('Bundled native diagnostics require the staged evaluator, original-size native identity and in-memory native LocalStore');
}
const pairStartupOnly = args['pair-startup-only'] === true;
const boundedPollHeadroom = bundledNative && !pairStartupOnly && mode === 'smoke'
  && publicationCount === 12 && operationCount === 6;
if (pairStartupOnly && (!sessionPreflight || mode !== 'smoke' || publicationCount !== 12 || operationCount !== 6
  || !designControls.publicationContacts || !designControls.contentHandoff)) {
  throw new Error('Pair startup control requires the fixed DEC-026 nominal development fixture and both controls');
}
if ((designControls.jitlessWorkers || designControls.identityKdfLane) && (!bundledNative || pairStartupOnly || args.profile !== 'nominal' || publicationCount !== 12 || operationCount !== 6)) {
  throw new Error('Memory controls require the fixed bundled native nominal six');
}
const publicationVectorSix = args['publication-vector-six'] === true;
const singleGrantRecoverySix = args['single-grant-recovery-six'] === true;
if (singleGrantRecoverySix && !publicationVectorSix) throw new Error('Single grant recovery requires the publication-vector six comparator');
const revisedBudgetSix = args['revised-budget-six'] === true;
if (revisedBudgetSix && !(singleGrantRecoverySix && designControls.scopedContentStatus && designControls.jitlessWorkers && designControls.identityKdfLane)) {
  throw new Error('Revised budget requires the complete single-grant native comparator');
}
const revisedBudget = { ownerAuthorizations: 128, maximumBytesPerGoodOperation: 1_572_864 } as const;
const guardedBudgetSix = args['guarded-budget-six'] === true;
if (guardedBudgetSix && !revisedBudgetSix) throw new Error('Guarded budget requires the revised-budget comparator');
const boundedControlName = guardedBudgetSix ? 'revised-budget-guarded-six'
  : revisedBudgetSix ? 'revised-budget-six'
  : singleGrantRecoverySix ? 'single-grant-recovery-six'
  : publicationVectorSix ? 'publication-vector-six' : 'bundled-six';
const preflightDesignControls = {
  ...designControls,
  ...(publicationVectorSix ? { publicationVectorSix: true } : {}),
  ...(singleGrantRecoverySix ? { singleGrantRecoverySix: true } : {}),
  ...(revisedBudgetSix ? { revisedBudget, guardedBudgetSix } : {}),
  contentPollHoldMs: boundedPollHeadroom ? 8_000 : 10_000,
  privateOperationMs: INTEGRATED_TARGETS.privateOperationMs,
};
requirePublicationVectorSix(publicationVectorSix, { sessionPreflight, bundledNative, pairStartupOnly, mode, profile: args.profile!, publications: publicationCount, operations: operationCount, publicationContacts: designControls.publicationContacts, contentHandoff: designControls.contentHandoff });
const identityLane = designControls.identityKdfLane ? new IntegratedIdentityLane() : undefined;
const nativeEdgeExport = process.env.RESONANCE_EVAL_NATIVE_EDGE_EXPORT;
const nativeObserverPath = process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER;
if ((nativeEdgeExport || nativeObserverPath) && (!sessionPreflight || mode !== 'smoke' || !nativeEdgeExport || !nativeObserverPath)) {
  throw new Error('Native edge capture requires an explicit observer and export in session-preflight smoke only');
}
const memoryJournalPath = process.env.RESONANCE_EVAL_NATIVE_MEMORY_JOURNAL;
if (memoryJournalPath && (!sessionPreflight || mode !== 'smoke' || !nativeEdgeExport || process.platform !== 'linux')) {
  throw new Error('Memory phase journal requires native Linux session-preflight smoke');
}
const diagnosticDigestKey = sessionPreflight ? randomBytes(32).toString('base64url') : undefined;
let measurementStage = 'initialization';
let candidate: ReturnType<typeof integratedCandidateIdentity> | undefined;

if (!Number.isSafeInteger(publicationCount) || publicationCount < 3
  || !Number.isSafeInteger(operationCount) || operationCount < 3
  || !Number.isSafeInteger(runNumber) || runNumber < 1
  || !Number.isSafeInteger(idleSeconds) || idleSeconds < 1) throw new Error('Invalid integrated measurement arguments');
if (!process.env.NODE_EXTRA_CA_CERTS || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
  throw new Error('Integrated WSS measurement requires NODE_EXTRA_CA_CERTS and normal certificate verification');
}
if (mode === 'run' && !isIntegratedQualificationShape(publicationCount, operationCount)) {
  throw new Error('Qualification run requires exactly 10000 seed publications and 1002 operations; use --mode smoke for development');
}
if (!['seed', 'smoke', 'run', 'idle', 'summarize'].includes(mode)) throw new Error(`Unknown mode: ${mode}`);
if (sessionPreflight && !isSessionPreflightModeAllowed(mode)) {
  throw new Error('Session preflight is restricted to the authorized development smoke');
}

function command() {
  return [process.execPath, ...process.execArgv, process.argv[1], ...process.argv.slice(2)];
}

function identity() {
  candidate ??= integratedCandidateIdentity();
  return candidate;
}

function seedPaths() {
  return {
    manifest: join(root, 'seed-manifest.json'),
    records: join(root, 'seed-records.json'),
    reference: join(root, 'reference', 'client-held'),
  };
}

function serializeKeys(keys: LeasedIndexKeyMaterialV1) {
  return {
    ...keys,
    signingKeyPair: {
      publicKey: encodeBase64(keys.signingKeyPair.publicKey),
      secretKey: encodeBase64(keys.signingKeyPair.secretKey),
    },
    mailboxKeyPair: {
      publicKey: encodeBase64(keys.mailboxKeyPair.publicKey),
      secretKey: encodeBase64(keys.mailboxKeyPair.secretKey),
    },
  };
}

function deserializeKeys(value: any): LeasedIndexKeyMaterialV1 {
  return {
    ...value,
    signingKeyPair: {
      publicKey: decodeBase64(value.signingKeyPair.publicKey),
      secretKey: decodeBase64(value.signingKeyPair.secretKey),
    },
    mailboxKeyPair: {
      publicKey: decodeBase64(value.mailboxKeyPair.publicKey),
      secretKey: decodeBase64(value.mailboxKeyPair.secretKey),
    },
  };
}

function loadSeed(): { manifest: IntegratedSeedManifest; records: IntegratedSeedRecord[] } {
  const paths = seedPaths();
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8')) as IntegratedSeedManifest;
  if (manifest.publicationCount !== publicationCount) {
    throw new Error(`Integrated seed cardinality ${manifest.publicationCount} does not match ${publicationCount}`);
  }
  const records = (JSON.parse(readFileSync(paths.records, 'utf8')) as any[]).map(record => ({
    ...record,
    keys: deserializeKeys(record.keys),
  })) as IntegratedSeedRecord[];
  if (records.length !== publicationCount) throw new Error('Integrated seed record count mismatch');
  const fingerprints = records.map(record => record.index.fingerprint.value);
  if (new Set(fingerprints).size !== publicationCount
    || fingerprints.some((value, index) => value !== encodeBase64(fixedFingerprint(fixtureText(index))))) {
    throw new Error('Integrated seed is not the unique fixed embedding fixture');
  }
  return { manifest, records };
}

function seedDataIdentity() {
  return ['seed-manifest.json', 'seed-records.json'].map(name => ({
    name,
    sha256: createHash('sha256').update(readFileSync(join(root, name))).digest('hex'),
  }));
}

function seed(): boolean {
  const paths = seedPaths();
  if (existsSync(paths.manifest)) {
    loadSeed();
    console.log(JSON.stringify({ retainedSeed: root, publicationCount }, null, 2));
    return false;
  }
  if (existsSync(paths.records) || existsSync(paths.reference)) {
    throw new Error('Partial integrated seed exists; select a new root instead of overwriting it');
  }
  mkdirSync(root, { recursive: true });
  const disk = new HarnessDiskAccounting(root);
  const started = performance.now();
  try {
    const createdAt = Date.now() - DAY;
    const expiresAt = createdAt + 7 * DAY;
    const store = new LeasedIndexStore();
    const records: IntegratedSeedRecord[] = [];
    const fingerprints = new Set<string>();
    for (let index = 0; index < publicationCount; index++) {
      const text = fixtureText(index);
      const fingerprint = fixedFingerprint(text);
      const encodedFingerprint = encodeBase64(fingerprint);
      if (fingerprints.has(encodedFingerprint)) throw new Error(`Fixed fingerprint collision at ${index}`);
      fingerprints.add(encodedFingerprint);
      const keys = generateLeasedIndexKeyMaterialV1();
      const operation = createLeasedIndexV1({
        leaseSequence: 0,
        semanticRevision: 0,
        groupId: 'public',
        itemType: 'offer',
        derivationId: 'dec025-fixed-derivation-v1',
        fingerprintEpoch: 'pilot-static-v1',
        fingerprint,
        originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
        createdAt,
        expiresAt,
      }, keys);
      const operationBytes = JSON.stringify(operation);
      const result = store.apply(operationBytes, createdAt);
      if (result.status !== 'accepted') throw new Error(`Integrated seed ${index} failed: ${result.status}`);
      records.push({ text, keys: serializeKeys(keys), index: operation, operationBytes });
      if ((index + 1) % 1000 === 0) console.error(`Integrated seeded ${index + 1}/${publicationCount}`);
    }
    store.save(paths.reference);
    const manifest: IntegratedSeedManifest = {
      schemaVersion: 1,
      publicationCount,
      createdAt,
      expiresAt,
      fixture: 'DEC-025 SHA-256-seeded normalized 768-component vectors; real desktop LSH; unique 512-bit fingerprints',
      fingerprintSha256: records.map(record => digest(record.index.fingerprint.value)),
    };
    writeFileSync(paths.manifest, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    writeFileSync(paths.records, JSON.stringify(records), { flag: 'wx' });
    const reconciled = disk.reconcile();
    if (!reconciled.matchesActualFinalBytes) throw new Error('Integrated seed disk reconciliation failed');
    const qualification = isIntegratedQualificationShape(publicationCount, operationCount);
    const artifact = {
      schema_version: 1,
      authorization_id: sessionPreflight ? 'DEC-026' : 'DEC-025',
      ...(sessionPreflight ? { designControls: preflightDesignControls } : {}),
      qualification: qualification ? 'integrated-reference-seed' : 'development-smoke-not-qualification',
      command: command(),
      candidate: identity(),
      seedData: seedDataIdentity(),
      environment: integratedEnvironment(),
      requestedPublications: publicationCount,
      acceptedPublications: records.length,
      activeRecords: store.activeRecords(createdAt).length,
      elapsedMs: performance.now() - started,
      referenceBytes: realDirectoryBytes(paths.reference),
      initializationNetworkBytes: 0,
      disk: reconciled,
      modelFixtureLimitations: modelLimitations(),
      method: 'Real LeasedIndexStore persisted once. Each run copies exact signed state into five configured WSS relay directories before listener startup.',
    };
    const path = writeIntegratedArtifact(output, sessionPreflight
      ? 'client-held-session-preflight-development-smoke-seed.json'
      : qualification
        ? 'client-held-integrated-seed.json'
        : 'client-held-integrated-development-smoke-seed.json', artifact);
    console.log(JSON.stringify({ path, publicationCount, elapsedMs: artifact.elapsedMs }, null, 2));
    return true;
  } finally { disk.restore(); }
}

function modelLimitations() {
  return [
    'Quantitative processes replace only EmbeddingEngine initialize/embedForMatching with deterministic SHA-256-seeded normalized 768-component vectors; real desktop LSH, perturbation, signing, persistence, admission, private routing, relay storage and API orchestration remain active.',
    'The fixture has no learned semantic quality and does not measure model load, inference latency, model RSS, tokenizer behavior, or model download. No model arm or model-KPI result is implied.',
    'Reference seed derivationId is fixed as dec025-fixed-derivation-v1; live desktop publications retain their actual desktop-UUID derivation IDs.',
    'DEC-025 separately requires a real cached-model desktop API exercise without downloads; this quantitative path does not satisfy that separate exercise.',
  ];
}

async function reservePort(host = '127.0.0.1'): Promise<number> {
  const server = createServer();
  await new Promise<void>((accept, reject) => {
    server.once('error', reject);
    server.listen(0, host, accept);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Integrated port reservation failed');
  const port = address.port;
  await new Promise<void>(accept => server.close(() => accept()));
  return port;
}

class Issuer {
  readonly scope = { issuer: 'dec025-integrated-configured', community: 'public', epoch: '2026-12' };
  readonly authority: string;
  readonly policy: unknown;
  private readonly issuer: InstanceType<typeof publicVerif.Issuer>;

  private constructor(
    readonly rsa: CryptoKeyPair,
    authorityKeys: ReturnType<typeof generateSigningKeyPair>,
    relayUrls: string[],
  ) {
    this.authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
    this.issuer = bundledNative
      ? new IntegratedNativeFixtureIssuer(this.scope.issuer, rsa)
      : new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, this.scope.issuer, rsa.privateKey, rsa.publicKey);
    this.policy = undefined;
    void authorityKeys;
    void relayUrls;
  }

  static async create(relayUrls: string[]): Promise<Issuer> {
    const rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    });
    const authorityKeys = generateSigningKeyPair();
    const result = new Issuer(rsa, authorityKeys, relayUrls);
    const der = Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64');
    const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
    const now = Date.now();
    (result as any).policy = await signAdmissionPolicy({
      version: 1,
      kind: 'admission-policy',
      revision: 1,
      issuedAt: now - 1_000,
      expiresAt: now + 29 * DAY,
      activeKey: admissionKeyFingerprint(issuerPublicKey),
      keys: [{
        profile: { version: 1, scope: result.scope, issuerPublicKey, relayUrls },
        notBefore: now - 1_000,
        issueUntil: now + DAY,
        spendUntil: now + 14 * DAY,
        retryUntil: now + 29 * DAY,
      }],
    }, result.authority, authorityKeys.secretKey);
    return result;
  }

  private readonly issuance = new IntegratedIssuanceQueue();

  tokens(count: number, signal?: AbortSignal): Promise<string[]> {
    return this.issuance.issue(count, async () => {
      const blinded = await createBlindAdmissionRequestV2(this.scope, this.rsa.publicKey);
      signal?.throwIfAborted();
      const issued = await issueBlindAdmissionRequestV2(this.issuer, blinded.request);
      signal?.throwIfAborted();
      return blinded.finalize(issued);
    }, signal);
  }
}

interface PendingRequest {
  accept: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class ForkedProcess {
  readonly child: ChildProcess;
  readonly ready: Promise<void>;
  readonly token = randomBytes(32).toString('base64url');
  protected nextId = 0;
  protected readonly pending = new Map<number, PendingRequest>();
  protected readonly exited: Promise<void>;
  stderr = '';
  protected operationSignal?: AbortSignal;
  private terminationFlight?: Promise<void>;
  private groupTerminated = false;
  private readonly detached = process.platform !== 'win32';
  readySample: any;

  constructor(readonly name: string, fixture: string, env: NodeJS.ProcessEnv) {
    this.child = fork(bundledNative ? fixture.replace(/\.ts$/, '.js') : fixture, [], {
      cwd: process.cwd(),
      execArgv: bundledNative ? ['--max-old-space-size=64', '--max-semi-space-size=1', '--optimize-for-size', ...(designControls.jitlessWorkers ? ['--jitless'] : [])] : ['--import', 'tsx'],
      env: {
        ...process.env,
        ...env,
        RESONANCE_INTEGRATED_TOKEN: this.token,
        NODE_TLS_REJECT_UNAUTHORIZED: undefined,
      },
      detached: this.detached,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    this.child.stderr?.on('data', chunk => {
      this.stderr = `${this.stderr}${String(chunk)}`.slice(-32_768);
    });
    this.exited = new Promise<void>((accept, reject) => {
      this.child.once('error', reject);
      this.child.once('exit', (code, signal) => {
        this.terminateGroup();
        const error = this.exitError(code, signal);
        for (const request of this.pending.values()) {
          clearTimeout(request.timer);
          request.reject(error);
        }
        this.pending.clear();
        if (code === 0 && signal === null) accept();
        else reject(error);
      });
    });
    this.exited.catch(() => {});
    this.ready = new Promise<void>((accept, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name} startup timeout: ${this.stderr}`)), 60_000);
      this.child.on('message', (message: any) => {
        if (message.event === 'ready') {
          clearTimeout(timer);
          this.readySample = message.sample;
          accept();
        } else if (message.event === 'failed') {
          clearTimeout(timer);
          reject(new Error(message.error));
        } else if (typeof message.id === 'number') {
          const request = this.pending.get(message.id);
          if (!request) return;
          this.pending.delete(message.id);
          clearTimeout(request.timer);
          if (message.error) request.reject(new Error(message.error));
          else request.accept(message.result);
        }
      });
      this.child.once('error', error => { clearTimeout(timer); reject(error); });
      this.child.once('exit', () => {
        clearTimeout(timer);
        reject(new Error(`${name} exited before ready: ${this.stderr}`));
      });
    });
    this.ready.catch(() => {});
  }

  request<T = any>(command: string, extra: Record<string, unknown> = {}, cleanup = false): Promise<T> {
    if (!cleanup && this.operationSignal?.aborted) return Promise.reject(this.operationSignal.reason);
    if (this.child.exitCode !== null || this.child.signalCode) {
      return Promise.reject(new Error(`${this.name} is not running`));
    }
    const id = ++this.nextId;
    const work = new Promise<T>((accept, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name} IPC ${command} timed out`));
      }, 90_000);
      this.pending.set(id, { accept, reject, timer });
      this.child.send({ id, command, token: this.token, ...extra }, error => {
        if (!error) return;
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        clearTimeout(pending.timer);
        reject(error);
      });
    });
    return cleanup ? work : interrupted(work, this.operationSignal);
  }

  alive(): boolean {
    return this.child.exitCode === null && !this.child.signalCode;
  }

  private terminateGroup(): void {
    if (this.groupTerminated) return;
    this.groupTerminated = true;
    // Do this on first root exit too, before its PID/group could be reused.
    killOwnedProcessGroup(this.child, this.detached);
  }
  killAndWait(): Promise<void> {
    return this.terminationFlight ??= (async () => {
      this.terminateGroup();
      await this.exited.catch(() => undefined);
    })();
  }

  protected exitError(code: number | null, signal: NodeJS.Signals | null): Error {
    return new Error(`${this.name} exited (code=${code}, signal=${signal}): ${this.stderr}`);
  }
}

class RelayProcess extends ForkedProcess {
  descriptor: any;
  endpoint: string;
  private stopResult: any;
  private stopFlight?: Promise<any>;
  get cleanupEvidence() { return this.stopResult; }

  constructor(readonly index: number, config: any) {
    super(`integrated-relay-${index}`, fileURLToPath(new URL('./fixtures/client-held-integrated-relay.ts', import.meta.url)), {
      RESONANCE_INTEGRATED_RELAY: JSON.stringify(config),
      RESONANCE_DIAGNOSTIC_DIGEST_KEY: diagnosticDigestKey,
    });
    this.endpoint = config.endpoint;
    this.child.on('message', (message: any) => {
      if (message.event === 'ready') this.descriptor = message.descriptor;
    });
  }

  static async start(index: number, config: any): Promise<RelayProcess> {
    const relay = new RelayProcess(index, config);
    try {
      await relay.ready;
      if (!relay.descriptor) throw new Error('Missing relay descriptor');
      return relay;
    } catch (error) {
      await relay.killAndWait();
      throw error;
    }
  }

  async stop(holdForNetworkBarrier = false) {
    try {
      if (!this.stopResult && this.alive()) {
        this.stopFlight ??= this.request('stop');
        this.stopResult = await this.stopFlight;
      }
      return this.stopResult;
    } finally {
      if (!holdForNetworkBarrier) await this.exit();
    }
  }

  async exit(): Promise<void> {
    try {
      if (this.alive()) await this.request('exit').catch(() => undefined);
    } finally {
      await this.killAndWait();
    }
  }
}

class DesktopProcess extends ForkedProcess {
  private base = '';
  private sessionToken = '';
  private stdout = '';
  initialHttpBytes = 0;
  walletInventory?: IntegratedWalletInventory;
  stoppedResult: any;
  private stopFlight?: Promise<any>;
  private quiesceFlight?: Promise<any>;
  cleanupFailure?: string;

  constructor(readonly dataDir: string, route: string[], entryUrl: string, scope: unknown, readonly protectReplyBudget: boolean) {
    super(`integrated-desktop-${dataDir.split('/').pop()}`, fileURLToPath(new URL('../../app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts', import.meta.url)), {
      RESONANCE_DATA_DIR: dataDir,
      RESONANCE_EXPERIMENTAL_OWNER_REPLY_BUDGET: protectReplyBudget ? '1' : '0',
      RESONANCE_EXPERIMENTAL_SINGLE_GRANT_RECOVERY: singleGrantRecoverySix ? '1' : '0',
      RESONANCE_BOUNDED_MAINTENANCE_EVIDENCE: boundedPollHeadroom && args.profile === 'nominal' ? '1' : '0',
      RESONANCE_PORT: '0',
      RESONANCE_RELAY: route[0],
      RESONANCE_DESKTOP_IPC: '1',
      RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS: entryUrl,
      RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: route.join(','),
      RESONANCE_INTEGRATED_SCOPE: JSON.stringify(scope),
      RESONANCE_EXPERIMENTAL_SCOPED_CONTENT_STATUS: designControls.scopedContentStatus ? '1' : '0',
      RESONANCE_EXPERIMENTAL_CONTENT_HANDOFF: designControls.contentHandoff ? '1' : '0',
      RESONANCE_EXPERIMENTAL_CONTENT_POLL_HEADROOM: boundedPollHeadroom ? '1' : '0',
      RESONANCE_EXPERIMENTAL_PUBLICATION_VECTOR: publicationVectorSix ? '1' : undefined,
      RESONANCE_EXPERIMENTAL_PUBLICATION_CONTACT_REUSE: designControls.publicationContacts ? '1' : '0',
      RESONANCE_CLIENT_HELD_DIAGNOSTICS: sessionPreflight ? '1' : undefined,
      RESONANCE_DIAGNOSTIC_DIGEST_KEY: diagnosticDigestKey,
      RESONANCE_CLIENT_HELD: undefined,
    });
    this.child.stdout?.on('data', chunk => {
      this.stdout = `${this.stdout}${String(chunk)}`.slice(-8192);
      const match = /RESONANCE_READY:(\d+)/.exec(this.stdout);
      if (match) this.base = `http://127.0.0.1:${match[1]}`;
    });
  }

  static async start(dataDir: string, route: string[], entryUrl: string, scope: unknown, lifetime?: IntegratedWorkerLifetime<DesktopProcess>, protectReplyBudget = false): Promise<DesktopProcess> {
    lifetime?.signal.throwIfAborted();
    const desktop = new DesktopProcess(dataDir, route, entryUrl, scope, protectReplyBudget);
    desktop.operationSignal = lifetime?.signal;
    lifetime?.register(desktop);
    try {
      const deadline = Date.now() + 60_000;
      while (!desktop.base && Date.now() < deadline) {
        lifetime?.signal.throwIfAborted();
        if (!desktop.alive()) throw new Error(`Desktop failed to start: ${desktop.stderr}`);
        await interruptibleDelay(10, lifetime?.signal);
      }
      if (!desktop.base) throw new Error('Desktop HTTP readiness timeout');
      desktop.readySample = await desktop.request('sample');
      desktop.initialHttpBytes = desktop.readySample.httpBytes ?? 0;
      return desktop;
    } catch (error) {
      lifetime?.fail(error);
      await desktop.stop();
      throw error;
    }
  }

  async api(path: string, body?: unknown, authenticated = true, method?: string, deadline?: number) {
    const startedMicros = evidenceMicros();
    const response = await fetch(this.base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        'content-type': 'application/json',
        ...(authenticated && this.sessionToken ? { authorization: `Bearer ${this.sessionToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: integratedHttpSignal(this.operationSignal, deadline),
    });
    const respondedMicros = evidenceMicros();
    const text = await response.text();
    const completedMicros = evidenceMicros();
    let parsed: any;
    try { parsed = JSON.parse(text); } catch { parsed = { error: text.slice(0, 512) }; }
    return { status: response.status, body: parsed, evidenceTiming: { clock: EVIDENCE_CLOCK, startedMicros, respondedMicros, completedMicros } };
  }

  async initialize(issuer: Issuer, tokenCount: number, discovery?: IntegratedDiscoveryScheduler): Promise<void> {
    const initializeIdentity = async () => {
      const initialized = await this.api('/api/init', { password: PASSWORD });
      if (initialized.status !== 200) throw new Error(`Desktop init failed: ${JSON.stringify(initialized)}`);
      const permit = await discovery?.scheduleStartup('unlock', INTEGRATED_REPLICAS);
      const unlocked = await this.api('/api/unlock', { password: PASSWORD }, false).finally(() => permit?.complete());
      if (unlocked.status !== 200) {
        throw new Error(`Desktop unlock failed: ${JSON.stringify({ unlocked, stderr: this.stderr })}`);
      }
      this.sessionToken = unlocked.body.token;
    };
    if (identityLane) await identityLane.run(initializeIdentity, this.operationSignal);
    else await initializeIdentity();
    const policy = await this.api('/api/admission-wallet/policy', { policy: issuer.policy, authority: issuer.authority });
    if (policy.status !== 200) throw new Error(`Desktop policy failed: ${JSON.stringify(policy)}`);
    const inventory: string[] = [];
    for (let offset = 0; offset < tokenCount; offset += 256) {
      this.operationSignal?.throwIfAborted();
      inventory.push(...await issuer.tokens(Math.min(256, tokenCount - offset), this.operationSignal));
      this.operationSignal?.throwIfAborted();
    }
    this.walletInventory = new IntegratedWalletInventory(inventory);
    await this.refillWallet();
    const sample = await this.request('sample');
    if (!sample.clientHeldDefaultOn || !sample.unlocked || !sample.wallet?.configured) {
      throw new Error('Desktop did not start with default-on runtime and configured managed wallet');
    }
    if (this.protectReplyBudget && sample.ownerReplyBudgetSelected !== true) throw new Error('Owner reply budget was not activated');
    this.readySample = sample;
  }

  async refillWallet(deadline?: number): Promise<void> {
    await this.walletInventory?.refill(async () => {
      const response = await this.api('/api/admission-wallet', undefined, true, undefined, deadline);
      if (response.status !== 200 || !response.body.configured) throw new Error('Integrated wallet status unavailable');
      return response.body;
    }, async tokens => {
      const response = await this.api('/api/admission-wallet/import', { tokens }, true, undefined, deadline);
      if (response.status !== 200) throw new Error(`Integrated wallet import failed (HTTP ${response.status})`);
      return response.body.imported;
    });
  }

  quiesce(): Promise<any> {
    return this.quiesceFlight ??= (async () => {
      if (!this.alive()) return this.stoppedResult;
      return this.stoppedResult ??= await this.request('quiesce', {}, true);
    })();
  }

  stop(): Promise<any> {
    return this.stopFlight ??= this.stopOnce();
  }
  private async stopOnce(): Promise<any> {
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 12_000);
    try {
      if (!this.alive()) return this.stoppedResult;
      if (this.operationSignal?.aborted) {
        // Bypass a blocked normal fixture IPC queue without requiring readiness.
        this.stoppedResult = await this.request('diagnostic-stop', {}, true).catch(error => {
          this.cleanupFailure = errorClass(error); return undefined;
        });
      } else await this.quiesce();
      this.child.stdin?.write('{"type":"resonance-shutdown","version":1}\n');
      await this.exited.catch(() => undefined);
      return this.stoppedResult;
    } finally {
      clearTimeout(timer);
      await this.killAndWait();
      if (!this.stoppedResult) this.cleanupFailure ??= 'desktop_evidence_unavailable';
    }
  }
}

interface RuntimeContext {
  evidence: IntegratedEvidenceJournal;
  directory: string;
  relays: RelayProcess[];
  proxies: IntegratedEdgeProxy[];
  destinations: RelayProcess[];
  entries: RelayProcess[];
  entryUrls: string;
  issuer: Issuer;
  route: string[];
}

async function startRuntime(directory: string): Promise<RuntimeContext> {
  mkdirSync(directory, { recursive: true });
  const ports = Array.from({ length: INTEGRATED_REPLICAS + INTEGRATED_ENTRIES }, () => 0);
  for (let index = 0; index < ports.length; index++) {
    ports[index] = await reservePort(index < INTEGRATED_REPLICAS ? '::1' : '127.0.0.1');
  }
  const proxies: IntegratedEdgeProxy[] = [];
  const relays: RelayProcess[] = [];
  try {
    for (let index = 0; index < ports.length; index++) {
      proxies.push(await IntegratedEdgeProxy.start(index, ports[index], index < INTEGRATED_REPLICAS ? '::1' : '127.0.0.1'));
    }
    const endpoints = proxies.map(proxy => proxy.endpoint);
    const issuer = await Issuer.create(endpoints.slice(0, INTEGRATED_REPLICAS));
    for (let index = 0; index < endpoints.length; index++) {
      const persistDir = join(directory, `relay-${index}`);
      if (index < INTEGRATED_REPLICAS) {
        cpSync(seedPaths().reference, join(persistDir, 'client-held'), { recursive: true });
      }
      const config = {
        persistDir,
        port: ports[index],
        host: index < INTEGRATED_REPLICAS ? '::1' : '127.0.0.1',
        endpoint: endpoints[index],
        role: index < INTEGRATED_REPLICAS ? 'destination' : 'entry',
        authority: issuer.authority,
        policy: issuer.policy,
        diagnostics: sessionPreflight,
        experimentalContentHandoff: designControls.contentHandoff,
        encryptionKey: randomBytes(32).toString('base64'),
      };
      relays.push(await RelayProcess.start(index, config));
    }
    const entries = relays.slice(INTEGRATED_REPLICAS);
    for (const entry of entries) {
      for (const relay of relays.slice(0, INTEGRATED_REPLICAS)) {
        const observed = await entry.request('observe', { descriptor: relay.descriptor });
        if (!['accepted', 'updated', 'unchanged'].includes(observed)) throw new Error(`Entry rejected destination: ${observed}`);
      }
    }
    const initial = await Promise.all(relays.map(relay => relay.request('stats')));
    for (const stats of initial.slice(0, INTEGRATED_REPLICAS)) {
      if (stats.relay.leased_active_publications !== publicationCount
        || stats.relay.admission_ready !== true) throw new Error('Integrated relay seed/admission startup mismatch');
    }
    return {
      directory,
      relays,
      proxies,
      destinations: relays.slice(0, INTEGRATED_REPLICAS),
      evidence: new IntegratedEvidenceJournal(relays.slice(0, INTEGRATED_REPLICAS).map(relay => cursor => relay.request('evidence', { cursor }))),
      entries,
      entryUrls: entries.map(entry => entry.endpoint).join(','),
      issuer,
      route: [entries[0].endpoint, ...endpoints.slice(0, INTEGRATED_REPLICAS)],
    };
  } catch (error) {
    await Promise.allSettled(relays.map(relay => relay.stop()));
    await Promise.allSettled(proxies.map(proxy => proxy.stop()));
    throw error;
  }
}

interface DesktopPair {
  index: number;
  worker: number;
  requester: DesktopProcess;
  owner: DesktopProcess;
  sourcePublicationId: string;
  targetPublicationId: string;
  text: string;
  used: number;
  active: boolean;
  lastMatchId?: string;
}

interface ActiveMeasurement {
  lifetime: IntegratedWorkerLifetime<DesktopProcess>;
  memoryPhases?: IntegratedMemoryPhases;
  pairs: DesktopPair[];
  stoppedPairs: DesktopPair[];
  canonical: Map<string, LeasedIndexV1>;
  nextPair: number;
  pairLimit: number;
  runRoot: string;
  profile: string;
  publicationVectorAttempts: PublicationVectorAttempt[];
  warmups: Array<{
    pair: number; worker: number; role: 'need' | 'offer'; waitMs: number; elapsedMs: number; httpStatus: number;
    selected: number; exactCommits: number; ready: boolean;
  }>;
}

interface PublicationVectorAttempt {
  stage: 'warmup' | 'operation'; pair: number; worker: number; role: 'need' | 'offer'; sequence?: number;
  phase: 'preparing' | 'prepared' | 'offered' | 'armed' | 'responded' | 'failed';
  sourceUnits?: Array<{ source: number; units: number }>;
  admission?: Awaited<ReturnType<IntegratedDiscoveryScheduler['schedulePublicationVector']>>['admission'];
  supportedMaintenanceRounds?: 0 | 1 | 2;
  overCapacitySources?: UnschedulablePublicationOfferError['sources'];
  status?: unknown; errorClass?: string;
}

async function preparePublicationOffer(desktop: DesktopProcess, input: { text: string; type: 'need' | 'offer'; privacy: 'medium'; delivery: 'send' },
  runtime: RuntimeContext, admission: StartupAdmission, measurement: ActiveMeasurement,
  identity: Pick<PublicationVectorAttempt, 'stage' | 'pair' | 'worker' | 'role' | 'sequence'>) {
  const attempt: PublicationVectorAttempt = { ...identity, phase: 'preparing' };
  measurement.publicationVectorAttempts.push(attempt);
  try {
    const vector = await desktop.request<PublicationVectorRow[]>('prepare-publication-vector', { input });
    attempt.sourceUnits = publicationVectorBuckets(vector, runtime.relays.map(relay => relay.endpoint), runtime.entries.length)
      .map(row => ({ source: row.source, units: row.weight }));
    const rounds = guardedBudgetSix ? (identity.stage === 'warmup' ? 1 : 2) : 0;
    if (guardedBudgetSix) attempt.supportedMaintenanceRounds = rounds;
    attempt.phase = 'prepared';
    const permit = await scheduleIntegratedOffer(admission.publish, publicationBuckets, async () => {
      const offer = await admission.discovery.schedulePublicationVector(vector, runtime.relays.map(relay => relay.endpoint),
        { supportedConcurrentMaintenanceRounds: rounds });
      if (guardedBudgetSix) attempt.admission = offer.admission;
      return offer;
    });
    attempt.phase = 'offered';
    return { permit, attempt };
  } catch (error) {
    attempt.phase = 'failed';
    attempt.errorClass = error instanceof UnschedulablePublicationOfferError ? error.code : errorClass(error);
    if (error instanceof UnschedulablePublicationOfferError) attempt.overCapacitySources = error.sources;
    throw error;
  }
}
async function finishPublicationOffer(desktop: DesktopProcess, attempt: PublicationVectorAttempt | undefined) {
  if (!attempt) return;
  try { attempt.status = await desktop.request('publication-vector-status'); }
  catch (error) { attempt.errorClass ??= errorClass(error); }
}

interface StartupAdmission {
  discovery: IntegratedDiscoveryScheduler;
  publish: FixedWindowOfferScheduler;
}

const publicationBuckets = Array.from({ length: INTEGRATED_REPLICAS }, (_, i) => `${SOURCE_BUCKET}:relay-${i}`);

async function warmupPublication(
  desktop: DesktopProcess, type: 'need' | 'offer', text: string, runtime: RuntimeContext, admission: StartupAdmission,
  measurement: ActiveMeasurement, pair: number, worker: number,
) {
  const queued = performance.now();
  const input = { text, type, privacy: 'medium' as const, delivery: 'send' as const };
  const planned = publicationVectorSix ? await preparePublicationOffer(desktop, input, runtime, admission, measurement,
    { stage: 'warmup', pair, worker, role: type }) : undefined;
  const permit = planned?.permit ?? await scheduleIntegratedOffer(admission.publish, publicationBuckets,
    () => admission.discovery.scheduleStartup('first-publication', INTEGRATED_REPLICAS));
  try {
    const waitMs = performance.now() - queued;
    const window = runtime.evidence.begin('publish', `warmup:${type}:${desktop.child.pid}`);
    const activeStartedMicros = evidenceMicros();
    const deadline = publicationVectorSix ? Date.now() + INTEGRATED_TARGETS.privateOperationMs : undefined;
    if (planned) { await desktop.request('arm-publication-vector'); planned.attempt.phase = 'armed'; }
    const response = await desktop.api('/api/items', input, true, undefined, deadline);
    if (planned) planned.attempt.phase = 'responded';
    const timing = response.evidenceTiming;
    runtime.evidence.close(window, timing.respondedMicros, timing.startedMicros);
    const id = response.body?.id;
    const state = typeof id === 'string' ? await desktop.request('publication', { publicationId: id }) : null;
    await collectEvidence(runtime);
    const evidence = publicationEvidence(runtime.evidence, window, id);
    const exact = exactPublicationRelays(state?.index, evidence);
    const elapsedMs = (timing.completedMicros - (planned ? activeStartedMicros : timing.startedMicros)) / 1000;
    const ready = response.status === 200 && response.body?.status === 'published'
      && state?.publication?.state === 'ready' && state.publication.selectedRelays?.length === INTEGRATED_REPLICAS
      && exact.size === INTEGRATED_REPLICAS && elapsedMs <= INTEGRATED_TARGETS.privateOperationMs;
    measurement.warmups.push({ pair, worker, role: type, waitMs, elapsedMs, httpStatus: response.status,
      selected: state?.publication?.selectedRelays?.length ?? 0, exactCommits: exact.size, ready });
    return { response, state, elapsedMs, committedRelays: [...exact], ready };
  } catch (error) { if (planned) { planned.attempt.phase = 'failed'; planned.attempt.errorClass = errorClass(error); } throw error; }
  finally { if (planned) await finishPublicationOffer(desktop, planned.attempt); permit.complete(); }
}

async function createPair(measurement: ActiveMeasurement, runtime: RuntimeContext, worker: number, admission: StartupAdmission): Promise<DesktopPair> {
  const index = measurement.nextPair++;
  const directory = join(measurement.runRoot, `pair-${index}`);
  const operations = Math.min(measurement.pairLimit, Math.max(1, Math.ceil(operationCount / (measurement.profile === 'burst8' ? 8 : 2))));
  const started = await Promise.allSettled([
    DesktopProcess.start(join(directory, 'requester'), runtime.route, runtime.entryUrls, runtime.issuer.scope, measurement.lifetime),
    DesktopProcess.start(join(directory, 'owner'), runtime.route, runtime.entryUrls, runtime.issuer.scope, measurement.lifetime, guardedBudgetSix),
  ]);
  const [requesterStart, ownerStart] = started;
  if (requesterStart.status === 'rejected' || ownerStart.status === 'rejected') {
    await Promise.allSettled(started.flatMap(result => result.status === 'fulfilled' ? [result.value.stop()] : []));
    const failure = requesterStart.status === 'rejected' ? requesterStart.reason
      : ownerStart.status === 'rejected' ? ownerStart.reason : new Error('Desktop pair startup failed');
    throw failure;
  }
  const requester = requesterStart.value;
  const owner = ownerStart.value;
  try {
    await Promise.all([
      requester.initialize(runtime.issuer, expectedPairTokenCount(operations), admission.discovery),
      owner.initialize(runtime.issuer, revisedBudgetSix ? revisedBudget.ownerAuthorizations : 64, admission.discovery),
    ]);
    const text = `DEC-025 live ${measurement.profile} run ${runNumber} pair ${index}`;
    const [sourceWarmup, targetWarmup] = await Promise.all([
      warmupPublication(requester, 'need', text, runtime, admission, measurement, index, worker),
      warmupPublication(owner, 'offer', text, runtime, admission, measurement, index, worker),
    ]);
    const { response: source, state: sourceState } = sourceWarmup;
    const { response: target, state: targetState } = targetWarmup;
    if (!sourceWarmup.ready || !targetWarmup.ready) {
      throw new Error(`Desktop pair warm-up failed: ${JSON.stringify({ sourceWarmup, targetWarmup })}`);
    }
    if (!sourceState.index || !targetState.index) throw new Error('Desktop pair warm-up index unavailable');
    measurement.canonical.set(createLeasedIndexGenerationIdV1(sourceState.index), sourceState.index);
    measurement.canonical.set(createLeasedIndexGenerationIdV1(targetState.index), targetState.index);
    await admission.discovery.afterWarmup(measurement.lifetime.signal);
    measurement.lifetime.signal.throwIfAborted();
    return {
      index,
      worker,
      requester,
      owner,
      sourcePublicationId: source.body.id,
      targetPublicationId: target.body.id,
      text,
      used: 0,
      active: true,
    };
  } catch (error) {
    measurement.lifetime.fail(error);
    await Promise.allSettled([requester.stop(), owner.stop()]);
    throw error;
  }
}

async function pairFor(measurement: ActiveMeasurement, runtime: RuntimeContext, worker: number, admission: StartupAdmission): Promise<DesktopPair> {
  measurement.lifetime.signal.throwIfAborted();
  let pair = measurement.pairs[worker];
  if (pair && pair.used < measurement.pairLimit) return pair;
  measurement.memoryPhases?.activity(worker, 'startup');
  try {
    if (pair) {
      await stopPair(pair);
      measurement.stoppedPairs.push(pair);
    }
    pair = await createPair(measurement, runtime, worker, admission);
    measurement.lifetime.signal.throwIfAborted();
    measurement.pairs[worker] = pair;
    return pair;
  } finally { measurement.memoryPhases?.activity(worker, null); }
}

async function stopPair(pair: DesktopPair): Promise<void> {
  if (!pair.active) return;
  pair.active = false;
  await Promise.all([pair.requester.stop(), pair.owner.stop()]);
}

async function collectEvidence(runtime: RuntimeContext): Promise<void> {
  return runtime.evidence.collect();
}

function closeApiEvidence(runtime: RuntimeContext, record: IntegratedOperationRecord, window: IntegratedEvidenceWindow, response: any): void {
  const timing = response?.evidenceTiming;
  if (timing?.clock !== EVIDENCE_CLOCK) throw new Error('Missing API evidence response clock');
  runtime.evidence.close(window, timing.respondedMicros, timing.startedMicros);
  record.evidenceWindow = runtime.evidence.describe(window);
}

async function knownRelayAttempts(
  runtime: RuntimeContext,
  action: 'publish' | 'search' | 'discovery',
  bucketFor: (relayIndex: number) => string,
): Promise<FixedWindowAttempt[]> {
  const batches = await Promise.all(runtime.relays.map(relay => relay.request<any[]>('rate-limits')));
  return batches.flatMap((attempts, relayIndex) => attempts.flatMap(value => (
    value.accepted === true && value.action === action
      ? Array.from({ length: value.count }, () => ({
        bucket: bucketFor(relayIndex), timestamp: value.timestamp, windowExpiresAt: value.windowExpiresAt,
      }))
      : []
  )));
}

function exactPublicationRelays(index: LeasedIndexV1 | null, evidence: any[]): Set<number> {
  if (!index) return new Set();
  const sha256 = createHash('sha256').update(JSON.stringify(index)).digest('hex');
  return new Set(evidence.filter(value => value.kind === 'publication' && value.publicationId === index.publicationId
    && ['accepted', 'duplicate'].includes(value.status) && value.operationSha256 === sha256).map(value => value.relayIndex));
}

function publishOutcome(record: IntegratedOperationRecord, response: any, state: any, evidence: any[]): void {
  const publicationId = response?.body?.id;
  if (typeof publicationId !== 'string') throw new Error(`Desktop publish returned no publication ID: ${JSON.stringify(response)}`);
  record.publicationId = publicationId;
  const index = state?.index as LeasedIndexV1 | null;
  const operationBytes = index ? JSON.stringify(index) : '';
  const operationSha256 = operationBytes ? createHash('sha256').update(operationBytes).digest('hex') : '';
  const committedRelays = exactPublicationRelays(index, evidence);
  const errors = state?.publication?.errors ?? [];
  const complete = response.status === 200 && response.body.status === 'published'
    && state?.publication?.state === 'ready' && committedRelays.size === INTEGRATED_REPLICAS;
  record.details = {
    apiStatus: response.status,
    publicationState: state?.publication?.state,
    publicationErrors: errors,
    operationSha256,
    committedRelayIndices: [...committedRelays],
  };
  if (record.latencyMs > INTEGRATED_TARGETS.privateOperationMs) record.outcome = 'deadline_exceeded';
  else if (complete) record.outcome = 'good';
  else if (committedRelays.size > 0 || transportErrorClass(errors.join(';')) || transportErrorClass(response?.body?.error)) {
    record.outcome = 'uncertain';
  } else record.outcome = 'refused';
  if (!complete) record.errorClass = errorClass(errors.join(';') || response?.body?.error || 'partial_publication');
}

function searchOutcome(
  record: IntegratedOperationRecord,
  response: any,
  expected: IntegratedSeedRecord,
  evidence: any[],
  canonical: Map<string, LeasedIndexV1>,
): void {
  record.expectedPublicationId = expected.index.publicationId;
  const expectedGenerationId = createLeasedIndexGenerationIdV1(expected.index);
  const fingerprint = expected.index.fingerprint.value;
  const matching = evidence.filter(value => value.kind === 'search'
    && value.fingerprint === fingerprint && value.itemType === 'need');
  const failures: unknown[] = [];
  const request = createLeasedIndexSearchRequestV1({
    groupId: 'public',
    itemType: 'need',
    fingerprintEpoch: 'pilot-static-v1',
    fingerprint: decodeBase64(fingerprint),
    limit: 10,
    createdAt: Date.now() - 1000,
    expiresAt: Date.now() + 10_000,
  }, generateSigningKeyPair());
  for (let relayIndex = 0; relayIndex < INTEGRATED_REPLICAS; relayIndex++) {
    const events = matching.filter(value => value.relayIndex === relayIndex);
    if (events.length !== 1) {
      failures.push({ relayIndex, predicate: 'missing_or_duplicate_relay_search', events: events.length });
      continue;
    }
    try {
      const raw = events[0].matches.map((match: any) => {
        const operation = canonical.get(match.generationId);
        if (!operation) throw new Error(`Unknown relay generation ${match.generationId}`);
        return serializeLeasedIndexOperationV1(operation);
      });
      validateSearchResults({
        request,
        results: raw,
        state: new ActiveFixtureState([expected.index]),
        expectedPublicationId: expected.index.publicationId,
        expectedGenerationId,
        now: Date.now(),
      });
    } catch (error) {
      failures.push({
        relayIndex,
        predicate: error instanceof SearchValidationError ? error.failure : errorClass(error),
      });
    }
  }
  const results = Array.isArray(response?.body?.results) ? response.body.results : [];
  const expectedResult = results.find((value: any) => value.publicationId === expected.index.publicationId);
  if (response.status !== 200 || !expectedResult || expectedResult.similarity !== 1 || expectedResult.itemType !== 'offer'
    || results.length > 10) failures.push({ predicate: 'desktop_api_search_mismatch', response });
  record.validationFailures = failures;
  record.details = integratedSearchDetails(response, matching.length, expectedGenerationId);
  if (record.latencyMs > INTEGRATED_TARGETS.privateOperationMs) record.outcome = 'deadline_exceeded';
  else if (!failures.length) record.outcome = 'good';
  else if (transportErrorClass(response?.body?.error)) record.outcome = 'uncertain';
  else if (response.status === 200 && matching.length < INTEGRATED_REPLICAS) record.outcome = 'inconclusive';
  else record.outcome = 'refused';
  if (failures.length) record.errorClass = failures.some((value: any) => value.predicate === 'missing_or_duplicate_relay_search')
    ? 'partial_search_response' : 'search_validation_failed';
}

async function mailboxOutcome(
  record: IntegratedOperationRecord,
  pair: DesktopPair,
  runtime: RuntimeContext,
  deadline: number,
  activeStartedMicros: number,
): Promise<void> {
  const window = runtime.evidence.begin('mailbox', `${pair.sourcePublicationId}:${pair.targetPublicationId}`);
  let phaseStarted = performance.now();
  const response = await pair.requester.api('/api/client-held/requests', {
    sourcePublicationId: pair.sourcePublicationId,
    targetPublicationId: pair.targetPublicationId,
  }, true, undefined, publicationVectorSix ? deadline : undefined);
  const phases: { requestMs: number; ownerReceiveMs?: number; senderAckMs?: number } = {
    requestMs: performance.now() - phaseStarted,
  };
  if (response.status !== 200 || typeof response.body.requestId !== 'string') {
    record.latencyMs = (response.evidenceTiming.completedMicros - activeStartedMicros) / 1000;
    closeApiEvidence(runtime, record, window, response);
    await collectEvidence(runtime);
    record.relayEvidence = []; // No request ID was returned: keep evidence only in the complete run journal.
    record.details = { request: response, phases };
    record.outcome = transportErrorClass(response.body?.error) ? 'uncertain' : 'refused';
    record.errorClass = errorClass(response.body?.error || 'mailbox_request_refused');
    return;
  }
  const requestId = response.body.requestId as string;
  record.requestId = requestId;
  pair.lastMatchId = response.body.matchId;
  record.details = { request: response, phases };
  phaseStarted = performance.now();
  let ownerMatches: any;
  try {
    ownerMatches = await waitForApi(
      () => pair.owner.api('/api/matches', undefined, true, undefined, publicationVectorSix ? deadline : undefined),
      result => result.status === 200 && result.body.some((match: any) => match.id === response.body.matchId),
      deadline,
    );
  } finally {
    phases.ownerReceiveMs = performance.now() - phaseStarted;
  }
  phaseStarted = performance.now();
  let requesterMatches: any;
  let requesterMatchesStatus: number | undefined;
  let offline: any;
  try {
    while (true) {
      requesterMatches = await pair.requester.api('/api/matches', undefined, true, undefined, publicationVectorSix ? deadline : undefined);
      requesterMatchesStatus = requesterMatches.status;
      offline = await pair.requester.request('offline', { requestId });
      if (offline?.state === 'acknowledged' && offline.generations?.at(-1)?.acknowledged === true) break;
      if (Date.now() >= deadline) break;
      await new Promise(accept => setTimeout(accept, 250));
    }
  } finally {
    phases.senderAckMs = performance.now() - phaseStarted;
    record.details = {
      request: response,
      ownerMatchesStatus: ownerMatches.status,
      requesterMatchesStatus,
      offline,
      phases,
    };
  }
  runtime.evidence.close(window, requesterMatches.evidenceTiming.respondedMicros, response.evidenceTiming.startedMicros);
  record.evidenceWindow = runtime.evidence.describe(window);
  record.latencyMs = (requesterMatches.evidenceTiming.completedMicros - activeStartedMicros) / 1000;
  await collectEvidence(runtime);
  const generationId = offline?.generations?.at(-1)?.generationId;
  const { events: evidence, deposits, acknowledged, fetched, committed } = mailboxEvidence(runtime.evidence, window,
    requestId, generationId, ownerMatches.evidenceTiming.respondedMicros, offline);
  record.relayEvidence = evidence;
  const complete = ownerMatches.status === 200 && requesterMatches.status === 200
    && offline?.state === 'acknowledged'
    && offline?.generations?.at(-1)?.acknowledged === true
    && new Set(deposits.map(value => value.relayIndex)).size >= 3
    && acknowledged.length >= 1 && fetched.length >= 1 && committed === true;
  record.details = {
    request: response,
    ownerMatchesStatus: ownerMatches.status,
    requesterMatchesStatus: requesterMatches.status,
    offline,
    phases,
    depositRelayIndices: [...new Set(deposits.map(value => value.relayIndex))],
    acknowledgementCount: acknowledged.length, senderAckFetchCount: fetched.length, senderAckCommittedBeforeResponse: committed,
  };
  if (complete) record.outcome = 'good';
  else if (deposits.length > 0 || offline?.state === 'outcome-unknown'
    || [ownerMatches, requesterMatches].some(value => transportErrorClass(value.body?.error))) record.outcome = 'uncertain';
  else record.outcome = 'refused';
  if (!complete) record.errorClass = errorClass(offline?.state || 'mailbox_partial_failure');
}

async function executeOperation(
  sequence: number,
  worker: number,
  measurement: ActiveMeasurement,
  runtime: RuntimeContext,
  records: IntegratedSeedRecord[],
  publishScheduler: FixedWindowOfferScheduler,
  searchScheduler: FixedWindowOfferScheduler,
  discoveryScheduler: IntegratedDiscoveryScheduler,
  progress?: (substage: string) => void,
): Promise<IntegratedOperationRecord> {
  const pacingStarted = performance.now();
  const pair = await pairFor(measurement, runtime, worker, { publish: publishScheduler, discovery: discoveryScheduler });
  const pairReadinessWaitMs = performance.now() - pacingStarted;
  const kind = operationKind(sequence);
  progress?.('waiting-for-schedulers');
  const scheduler = kind === 'publish' ? publishScheduler : searchScheduler;
  const publicationInput = { text: `DEC-025 measured ${measurement.profile} run ${runNumber} operation ${sequence}`,
    type: 'need' as const, privacy: 'medium' as const, delivery: 'send' as const };
  const planned = publicationVectorSix && kind === 'publish' ? await preparePublicationOffer(pair.requester, publicationInput, runtime,
    { publish: publishScheduler, discovery: discoveryScheduler }, measurement,
    { stage: 'operation', pair: pair.index, worker, role: 'need', sequence }) : undefined;
  const scheduled = planned?.permit ?? await scheduleIntegratedOffer(scheduler, publicationBuckets, () => discoveryScheduler.schedule(kind));
  progress?.('executing-operation');
  const record: IntegratedOperationRecord = {
    sequence,
    kind,
    worker,
    pair: pair.index,
    outcome: 'refused',
    latencyMs: 0,
    offeredWaitMs: performance.now() - pacingStarted,
    pairReadinessWaitMs,
  };
  const started = performance.now();
  const deadline = Date.now() + INTEGRATED_TARGETS.privateOperationMs;
  const activeStartedMicros = evidenceMicros();
  let window: IntegratedEvidenceWindow | undefined;
  try {
    // Include staged funding in active operation latency and the physical HTTP ledger.
    await pair.requester.refillWallet(publicationVectorSix ? deadline : undefined);
    if (Date.now() >= deadline) throw new Error('private_operation_deadline');
    if (kind === 'publish') {
      window = runtime.evidence.begin('publish', `operation:${sequence}`);
    } else if (kind === 'search') {
      const expected = records[(sequence + (runNumber - 1) * operationCount) % records.length];
      window = runtime.evidence.begin('search', JSON.stringify([expected.index.fingerprint.value, 'need', integratedSearchScope(expected.index.groupId, expected.index.fingerprint.epoch)]));
    }
    if (kind === 'publish') {
      if (planned) { await pair.requester.request('arm-publication-vector'); planned.attempt.phase = 'armed'; }
      const response = await pair.requester.api('/api/items', publicationInput, true, undefined, publicationVectorSix ? deadline : undefined);
      if (planned) planned.attempt.phase = 'responded';
      record.latencyMs = performance.now() - started;
      closeApiEvidence(runtime, record, window!, response);
      if (typeof response.body?.id === 'string') record.publicationId = response.body.id;
      const state = response.body?.id
        ? await pair.requester.request('publication', { publicationId: response.body.id })
        : null;
      await collectEvidence(runtime);
      const evidence = publicationEvidence(runtime.evidence, window!, response.body?.id);
      record.relayEvidence = evidence;
      publishOutcome(record, response, state, evidence);
      if (state?.index) measurement.canonical.set(createLeasedIndexGenerationIdV1(state.index), state.index);
    } else if (kind === 'search') {
      const expected = records[(sequence + (runNumber - 1) * operationCount) % records.length];
      const response = await pair.requester.api('/api/search', { text: expected.text, type: 'need', delivery: 'send' }, true, undefined, publicationVectorSix ? deadline : undefined);
      record.latencyMs = performance.now() - started;
      closeApiEvidence(runtime, record, window!, response);
      const observedSearches = await pair.requester.request<any[]>('search-evidence');
      const searchRequestId = exactSearchRequestId(observedSearches, window!, expected.index.fingerprint.value, expected.index.groupId, expected.index.fingerprint.epoch, INTEGRATED_REPLICAS);
      record.requestId = searchRequestId;
      runtime.evidence.identify(window!, searchRequestId);
      record.evidenceWindow = runtime.evidence.describe(window!);
      await collectEvidence(runtime);
      const evidence = searchEvidence(runtime.evidence, window!, expected.index.fingerprint.value, expected.index.groupId, expected.index.fingerprint.epoch, searchRequestId);
      record.relayEvidence = evidence;
      searchOutcome(record, response, expected, evidence, measurement.canonical);
    } else {
      await mailboxOutcome(record, pair, runtime, deadline, activeStartedMicros);
    }
  } catch (error) {
    // Attribution/IPC after a completed API cannot change application latency.
    if (record.latencyMs <= 0) record.latencyMs = performance.now() - started;
    record.errorClass = errorClass(error);
    if (planned) { planned.attempt.phase = 'failed'; planned.attempt.errorClass = record.errorClass; }
    record.outcome = error instanceof IntegratedEvidenceAttributionError ? 'inconclusive' : transportErrorClass(error) ? 'uncertain' : 'refused';
    record.details = integratedOperationErrorDetails(record.details, error);
    try {
      await collectEvidence(runtime);
      record.relayEvidence = [];
      if (window && window.respondedMicros !== null) {
        if (kind === 'publish' && record.publicationId) record.relayEvidence = publicationEvidence(runtime.evidence, window, record.publicationId);
        if (kind === 'search') {
          const expected = records[(sequence + (runNumber - 1) * operationCount) % records.length];
          if (record.requestId) record.relayEvidence = searchEvidence(runtime.evidence, window, expected.index.fingerprint.value, expected.index.groupId, expected.index.fingerprint.epoch, record.requestId);
        }
      }
    } catch (evidenceError) { record.validationFailures = [{ evidence: errorClass(evidenceError) }]; }
  } finally {
    if (planned) await finishPublicationOffer(pair.requester, planned.attempt);
    scheduled.complete();
    pair.used++;
    if (record.latencyMs <= 0) record.latencyMs = performance.now() - started;
    if (record.latencyMs > INTEGRATED_TARGETS.privateOperationMs) record.outcome = 'deadline_exceeded';
  }
  return record;
}

async function exactReplay(
  measurement: ActiveMeasurement,
  runtime: RuntimeContext,
  records: IntegratedOperationRecord[],
  qualification: boolean,
  publishAttempts: FixedWindowOfferScheduler,
) {
  const original = [...records].reverse().find(record => record.kind === 'publish' && record.outcome === 'good'
    && measurement.pairs.some(pair => pair.active && pair.index === record.pair));
  if (!original?.publicationId) {
    return { intentionalExactRetries: 0, exactRetryFailures: 1, evidence: { status: 'not_run', reason: 'no_active_good_publication' } };
  }
  const pair = measurement.pairs.find(value => value.index === original.pair)!;
  const capacityWaitMs = qualification
    ? (await Promise.all(Array.from({ length: INTEGRATED_REPLICAS }, (_, index) => (
      waitForQuietWindowRetryCapacity(publishAttempts.snapshot(), `${SOURCE_BUCKET}:relay-${index}`)
    )))).reduce((sum, value) => sum + value, 0)
    : (await Promise.all(Array.from({ length: INTEGRATED_REPLICAS }, (_, index) => (
      waitForFixedWindowRetryCapacity(publishAttempts.snapshot(), `${SOURCE_BUCKET}:relay-${index}`)
    )))).reduce((sum, value) => sum + value, 0);
  const started = performance.now();
  let replay: any;
  const replayWindow = runtime.evidence.begin('exact-replay', original.publicationId);
  let failure = 0;
  try { replay = await pair.requester.request('replay', { publicationId: original.publicationId }); }
  catch (error) { failure = 1; replay = { error: errorClass(error) }; }
  const latencyMs = performance.now() - started;
  runtime.evidence.close(replayWindow, evidenceMicros());
  await collectEvidence(runtime);
  const evidence = runtime.evidence.select(replayWindow, value => value.kind === 'publication' && value.publicationId === original.publicationId);
  const duplicateCommits = evidence.filter((value: any) => value.kind === 'publication'
    && value.publicationId === original.publicationId && value.status === 'duplicate'
    && value.operationSha256 === replay.operationSha256);
  const walletKeys = ['available', 'reserved', 'total'];
  const walletUnchanged = replay.walletBefore && replay.walletAfter
    && walletKeys.every(key => replay.walletBefore[key] === replay.walletAfter[key]);
  const acknowledged = replay.acknowledgments?.length === INTEGRATED_REPLICAS
    && replay.acknowledgments.every((value: any) => value.acknowledgment?.status === 'ok');
  if (!acknowledged || !walletUnchanged || new Set(duplicateCommits.map((value: any) => value.relayIndex)).size !== INTEGRATED_REPLICAS) failure = 1;
  records.push({
    sequence: operationCount,
    kind: 'publish',
    worker: original.worker,
    pair: original.pair,
    outcome: 'retry',
    latencyMs,
    offeredWaitMs: capacityWaitMs,
    publicationId: original.publicationId,
    relayEvidence: evidence,
    ...(failure ? { errorClass: 'exact_retry_failed' } : {}),
  });
  return {
    intentionalExactRetries: 1,
    exactRetryFailures: failure,
    evidence: {
      status: failure ? 'failed' : 'acknowledged',
      originalSequence: original.sequence,
      publicationId: original.publicationId,
      capacityWaitMs,
      replay,
      duplicateRelayIndices: [...new Set(duplicateCommits.map((value: any) => value.relayIndex))],
      walletUnchanged,
    },
  };
}

async function waitForApi(
  operation: () => Promise<{ status: number; body: any }>,
  predicate: (response: { status: number; body: any }) => boolean,
  deadline: number,
) {
  return waitForIntegratedApi(operation, predicate, deadline);
}

async function contentWalletCounts(pair: DesktopPair) {
  const [requester, owner] = await Promise.all([pair.requester, pair.owner].map(desktop =>
    desktop.request('wallet-counts').catch(() => null)));
  return { requester, owner };
}

interface BoundedContentAttempt {
  iteration: number;
  status: 'waiting-for-capacity' | 'active' | 'good' | 'failed';
  latencyMs?: number;
  grantHttp?: IntegratedGrantObservation;
  ownerRecovery?: SingleGrantRecoveryReceipt;
  walletBefore?: Awaited<ReturnType<typeof contentWalletCounts>>;
  walletAfter?: Awaited<ReturnType<typeof contentWalletCounts>>;
}

function deadlineContentPeer(desktop: DesktopProcess, deadline?: number) {
  return {
    api: (path: string, body?: unknown, operationDeadline = deadline) => desktop.api(path, body, true, undefined, operationDeadline),
    request: (command: string) => desktop.request(command),
  };
}

async function contentMeasurements(pair: DesktopPair | undefined, discoveryScheduler: IntegratedDiscoveryScheduler,
  trace?: (substage: string) => void, checkpoints?: BoundedContentAttempt[]) {
  const latencies: number[] = [];
  const errors: string[] = [];
  const attempts: unknown[] = [];
  let setup: unknown = { status: 'not_run' };
  let setupOfferedWaitMs = 0;
  const setupWindows: IntegratedChannelSetupWindow[] = [];
  if (!pair?.lastMatchId) return { submitted: 4, good: 0, failures: 4, errors: ['no_good_mailbox_match'], latency: latencySummary([]), setup, attempts };
  let channelId = '';
  let setupStep = 'setup-capacity';
  const markSetup = (step: string) => { setupStep = step; trace?.(step); };
  try {
    markSetup('setup-capacity');
    const offered = await discoveryScheduler.schedule('content');
    setupOfferedWaitMs = offered.waitedMs;
    try {
      const channel = await createVisibleIntegratedClientHeldChannel(deadlineContentPeer(pair.owner), deadlineContentPeer(pair.requester), pair.lastMatchId, markSetup,
        window => setupWindows.push(window));
      channelId = channel.body.channelId as string;
      setup = { status: 'ready', channelId, offeredWaitMs: setupOfferedWaitMs, windows: setupWindows };
    } finally {
      offered.complete();
    }
    for (let iteration = 0; iteration < 4; iteration++) {
      const checkpoint: BoundedContentAttempt = { iteration, status: 'waiting-for-capacity' };
      checkpoints?.push(checkpoint);
      trace?.(`attempt-${iteration + 1}-capacity`);
      const offered = await discoveryScheduler.schedule('content');
      const started = performance.now();
      checkpoint.status = 'active';
      const deadline = Date.now() + INTEGRATED_TARGETS.privateOperationMs;
      let phaseStarted = started;
      const phases: Record<string, number> = {};
      const attempt: any = { iteration, phases, good: false, offeredWaitMs: offered.waitedMs };
      attempts.push(attempt);
      const recovery = singleGrantRecoverySix ? singleGrantRecovery(deadlineContentPeer(pair.owner, deadline), deadline) : undefined;
      if (recovery) checkpoint.ownerRecovery = attempt.ownerRecovery = recovery.receipt;
      const mark = (name: string) => {
        phases[name] = performance.now() - phaseStarted;
        phaseStarted = performance.now();
      };
      try {
        if (checkpoints) checkpoint.walletBefore = attempt.walletBefore = await contentWalletCounts(pair);
        let phase = 'start';
        const exchange = await exchangeIntegratedContent(deadlineContentPeer(pair.requester, deadline), deadlineContentPeer(pair.owner, deadline), channelId, pair.text,
          deadline, next => {
            mark(phase);
            phase = next;
            trace?.(`attempt-${iteration + 1}-${next}`);
          }, checkpoints ? result => { checkpoint.grantHttp = attempt.grantHttp = result; } : undefined, recovery?.recover);
        mark(phase);
        Object.assign(attempt, exchange);
        const latencyMs = performance.now() - started;
        attempt.latencyMs = latencyMs;
        if (latencyMs > INTEGRATED_TARGETS.privateOperationMs) throw new Error('private_operation_deadline');
        checkpoint.status = 'good';
        checkpoint.latencyMs = latencyMs;
        attempt.good = true;
        latencies.push(latencyMs);
      } catch (error) {
        attempt.error = error instanceof Error ? error.stack : String(error);
        attempt.latencyMs = performance.now() - started;
        checkpoint.status = 'failed';
        checkpoint.latencyMs = attempt.latencyMs;
        trace?.(`attempt-${iteration + 1}-requester-failure-snapshot`);
        attempt.requester = await pair.requester.request('content');
        trace?.(`attempt-${iteration + 1}-owner-failure-snapshot`);
        attempt.owner = await pair.owner.request('content');
        errors.push(errorClass(error));
      } finally {
        offered.complete();
        if (checkpoints) checkpoint.walletAfter = attempt.walletAfter = await contentWalletCounts(pair);
      }
    }
  } catch (error) {
    errors.push(errorClass(error));
    setup = { status: 'failed', step: setupStep, error: errorClass(error), offeredWaitMs: setupOfferedWaitMs, windows: setupWindows };
  }
  return {
    submitted: 4,
    good: latencies.length,
    failures: 4 - latencies.length,
    errors,
    latency: latencySummary(latencies),
    setup,
    attempts,
  };
}

// The per-run occurrence key is destroyed at exit. Reconcile partial and setup-only
// evidence after every owned child has stopped, while that ephemeral key is available.
function partialSemanticSummary(runtime: RuntimeContext, workers: readonly DesktopProcess[]) {
  const sources = [...workers.map(worker => worker.stoppedResult), ...runtime.relays.map(relay => relay.cleanupEvidence)];
  const failuresByReason = (ledger: ReturnType<typeof reconcileIntegratedSemanticLedger>) => {
    const reasons: Record<string, number> = {};
    for (const { reason } of ledger.failures) reasons[String(reason)] = (reasons[String(reason)] ?? 0) + 1;
    return { valid: ledger.valid, physicalBytes: ledger.physicalBytes, semanticBytes: ledger.semanticBytes,
      residualBytes: ledger.transportResidualBytes, reasons };
  };
  const events = sources.flatMap(source => source?.semanticEvents ?? []);
  const relay = failuresByReason(reconcileIntegratedSemanticLedger(
    runtime.proxies.map((proxy, relayIndex) => ({ relayIndex, ...proxy.snapshot() })),
    events.filter(event => ['desktop-client', 'relay-inbound', 'relay-outbound'].includes(event.observerRole)),
    Buffer.from(diagnosticDigestKey!, 'base64url')));
  const local = workers.map(worker => {
    const source = worker.stoppedResult;
    const connections = source?.localConnections ?? [];
    const ledger = reconcileIntegratedSemanticLedger([{ relayIndex: worker.child.pid!, connections,
      complete: connections.every((c: any) => c.complete), coverageMismatches: [] }],
      (source?.semanticEvents ?? []).filter((e: any) => e.observerRole === 'desktop-local-api'));
    return { ...failuresByReason(ledger), byteCoverage: !!source && ledger.physicalBytes === source.sample?.httpBytes };
  });
  const completeObservers = workers.length > 0 && sources.every(Boolean)
    && workers.every(worker => worker.stoppedResult?.evidenceFailed === false)
    && runtime.relays.every(relay => relay.cleanupEvidence?.semanticEvidence?.evidenceFailed === false);
  return { completeObservers, valid: completeObservers && relay.valid && local.every(row => row.valid && row.byteCoverage), relay, local };
}

async function runLoad(profile: string) {
  if (profile !== 'nominal' && profile !== 'burst8') throw new Error('Integrated profile must be nominal or burst8');
  const concurrency = profile === 'nominal' ? 2 : 8;
  const boundedSix = bundledNative && !pairStartupOnly && profile === 'nominal' && operationCount === 6 && publicationCount === 12;
  const qualification = isIntegratedQualificationShape(publicationCount, operationCount);
  const { manifest, records } = loadSeed();
  if (manifest.expiresAt <= Date.now()) throw new Error('Integrated seed has expired');
  const runRoot = join(root, 'runs', `${profile}-run-${runNumber}-${process.pid}`);
  mkdirSync(runRoot, { recursive: true });
  const disk = new HarnessDiskAccounting(runRoot);
  const parentRuntime = new RuntimeTelemetry();
  const parentStartedCpu = process.cpuUsage();
  const startupStarted = performance.now();
  const memoryPhases = memoryJournalPath ? new IntegratedMemoryPhases(memoryJournalPath) : undefined;
  const startup: unknown[] = [];
  const parentSamples: unknown[] = [];
  const interruption = new AbortController();
  const lifetime = new IntegratedWorkerLifetime<DesktopProcess>(interruption, () => progress?.capture({ kind: 'run-failure', signal: null }));
  const measurement: ActiveMeasurement = {
    lifetime, memoryPhases, warmups: [], publicationVectorAttempts: [], pairs: [], stoppedPairs: [], canonical: new Map(), nextPair: 0,
    pairLimit: Math.min(INTEGRATED_PAIR_OPERATIONS, Math.max(3, Math.ceil(operationCount / concurrency))),
    runRoot, profile,
  };
  for (const record of records) measurement.canonical.set(createLeasedIndexGenerationIdV1(record.index), record.index);
  let runtime: RuntimeContext | undefined;
  let monitor: ReturnType<typeof setInterval> | undefined;
  let peakApplicationRssBytes = process.memoryUsage().rss;
  let peakAggregateRssBytes = peakApplicationRssBytes;
  let startupPeakRssBytes = peakApplicationRssBytes;
  let monitoring = false;
  const allDesktops = () => lifetime.workers.filter(desktop => desktop.alive());
  const sample = async (stage: string) => {
    const [desktopSamples, relaySamples] = await Promise.all([
      interrupted(Promise.all(allDesktops().map(desktop => desktop.request('sample'))), lifetime.signal),
      interrupted(Promise.all(runtime?.relays.map(relay => relay.request('sample')) ?? []), lifetime.signal),
    ]);
    const parent = { stage, atMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000), ...memorySample(), ...parentRuntime.sample() };
    parentSamples.push(parent);
    if (parentSamples.length > 30) parentSamples.shift();
    const application = parent.rssBytes + desktopSamples.reduce((sum, value) => sum + value.rssBytes, 0);
    const aggregate = application + relaySamples.reduce((sum, value) => sum + value.rssBytes, 0);
    peakApplicationRssBytes = Math.max(peakApplicationRssBytes, application);
    peakAggregateRssBytes = Math.max(peakAggregateRssBytes, aggregate);
    startupPeakRssBytes = Math.max(startupPeakRssBytes, aggregate);
    return { parent, desktopSamples, relaySamples, application, aggregate };
  };
  const schedulers: { publish?: FixedWindowOfferScheduler; search?: FixedWindowOfferScheduler; discovery?: IntegratedDiscoveryScheduler } = {};
  const boundedResults = {
    exactReplayPass: null as boolean | null,
    invalidAdmissionPass: null as boolean | null,
    contentAttempts: [] as BoundedContentAttempt[],
  };
  const progress = sessionPreflight ? new IntegratedInterruptionEvidence(
    join(output, `client-held-session-preflight-${publicationVectorSix ? boundedControlName + '-' : ''}interruption-${profile}-run-${runNumber}.json`), profile, runNumber,
    () => ({ schedulers: Object.fromEntries(Object.entries(schedulers).map(([purpose, scheduler]) => [purpose, scheduler.diagnosticSnapshot()])),
      edges: runtime?.proxies.map(proxy => proxy.interruptionSnapshot()) ?? [],
      ...(boundedSix ? { boundedResults, warmups: measurement.warmups, ...(publicationVectorSix ? { publicationVectorAttempts: measurement.publicationVectorAttempts } : {}) } : {}) }),
  ) : undefined;
  const phase = (stage: string, substage = stage) => { measurementStage = stage; progress?.phase(stage, substage); memoryPhases?.phase(stage); };
  const onSigint = () => interruption.abort(new Error('Integrated run interrupted by SIGINT'));
  const onSigterm = () => interruption.abort(new Error('Integrated run interrupted by SIGTERM'));
  let removeSignalHandlers: () => void;
  if (sessionPreflight) removeSignalHandlers = installInterruptionCheckpoint(interruption, progress);
  else {
    process.once('SIGINT', onSigint); process.once('SIGTERM', onSigterm);
    removeSignalHandlers = () => { process.removeListener('SIGINT', onSigint); process.removeListener('SIGTERM', onSigterm); };
  }
  try {
    phase('relay-startup');
    runtime = await startRuntime(runRoot);
    startup.push({ stage: 'relays-ready', elapsedMs: performance.now() - startupStarted, samples: await sample('relays-ready') });
    const initialStats = await Promise.all(runtime.relays.map(relay => relay.request('stats')));
    const activeRuntime = runtime;
    const publishScheduler = new FixedWindowOfferScheduler({
      limit: 10,
      windowMs: 60_000,
      releaseReservationsOnComplete: true,
      knownAttempts: () => interrupted(knownRelayAttempts(activeRuntime, 'publish', index => `${SOURCE_BUCKET}:relay-${index}`), lifetime.signal),
      signal: interruption.signal,
      diagnostics: sessionPreflight,
    });
    const searchScheduler = new FixedWindowOfferScheduler({
      limit: 30,
      windowMs: 60_000,
      releaseReservationsOnComplete: true,
      knownAttempts: () => interrupted(knownRelayAttempts(activeRuntime, 'search', index => `${SOURCE_BUCKET}:relay-${index}`), lifetime.signal),
      signal: interruption.signal,
      diagnostics: sessionPreflight,
    });
    const discoveryScheduler = new IntegratedDiscoveryScheduler(
      INTEGRATED_ENTRIES,
      runtime.relays.length,
      () => interrupted(knownRelayAttempts(activeRuntime, 'discovery', index => `integrated-relay-${index}`), lifetime.signal),
      interruption.signal,
      sessionPreflight,
      boundedSix,
    );
    Object.assign(schedulers, { publish: publishScheduler, search: searchScheduler, discovery: discoveryScheduler });
    if (pairStartupOnly) {
      phase('pair-startup-control');
      const started = performance.now();
      try {
        await lifetime.group(Array.from({ length: concurrency }, (_, worker) => () =>
          pairFor(measurement, activeRuntime, worker, { publish: publishScheduler, discovery: discoveryScheduler })));
      } finally {
        const rateRows = await Promise.allSettled(activeRuntime.relays.map(relay => relay.request<any[]>('rate-limits')));
        const sourceWindows = rateRows.map((result, relayIndex) => {
          if (result.status !== 'fulfilled') return { relayIndex, observed: false };
          const windows = new Map<string, { action: string; expiresAt: number; accepted: number; rejected: number }>();
          for (const { action, windowExpiresAt, count, accepted } of result.value) {
            const key = `${action}/${windowExpiresAt}`;
            const row = windows.get(key) ?? { action, expiresAt: windowExpiresAt, accepted: 0, rejected: 0 };
            row[accepted ? 'accepted' : 'rejected'] += count;
            windows.set(key, row);
          }
          return { relayIndex, observed: true, windows: [...windows.values()] };
        });
        const allPairsReady = measurement.pairs.filter(Boolean).length === concurrency;
        const windowsObserved = sourceWindows.every(row => row.observed);
        const refusedUnits = sourceWindows.reduce((sum, row) => sum + (row.windows ?? []).reduce((n, win) => n + win.rejected, 0), 0);
        const startupChecksPassed = allPairsReady && measurement.warmups.length === 2 * concurrency
          && measurement.warmups.every(row => row.ready) && windowsObserved && refusedUnits === 0;
        if (!startupChecksPassed) process.exitCode = 1;
        writeIntegratedArtifact(output, 'client-held-session-preflight-pair-startup-control.json', {
          scope: 'four-desktop initial placement only', qualificationEligible: false, measuredOperations: 0,
          candidate: identity(), command: command(), environment: integratedEnvironment(), elapsedMs: performance.now() - started,
          pairCount: concurrency, allPairsReady, startupChecksPassed, windowsObserved, refusedUnits, warmups: measurement.warmups, sourceWindows,
          publishScheduler: publishScheduler.diagnosticSnapshot(), discoveryScheduler: discoveryScheduler.diagnosticSnapshot(),
        });
      }
      return;
    }
    const operations: IntegratedOperationRecord[] = [];
    let next = 0;
    phase('load');
    const execute = async (sequence: number, worker: number) => {
      progress?.begin(sequence, operationKind(sequence), worker);
      try {
        const record = await executeOperation(
          sequence, worker, measurement, runtime!, records, publishScheduler, searchScheduler, discoveryScheduler,
          substage => { progress?.advance(worker, substage); memoryPhases?.activity(worker, 'foreground'); },
        );
        operations.push(record); progress?.finish(worker, record.outcome, record.latencyMs);
      } catch (error) { lifetime.fail(error); progress?.finish(worker); throw error; }
      finally { memoryPhases?.activity(worker, null); }
    };
    const started = performance.now();
    monitor = setInterval(() => {
      if (monitoring) return;
      monitoring = true;
      void sample('load').catch(() => {}).finally(() => { monitoring = false; });
    }, 1000);
    monitor.unref();
    if (boundedSix) {
      await lifetime.group([0, 1].map(worker => () => runBoundedPreflightWorker(worker, lifetime.signal, execute)));
    } else if (profile === 'nominal') {
      await lifetime.group(Array.from({ length: concurrency }, (_, worker) => async () => {
        while (!lifetime.signal.aborted && next < operationCount) {
          const sequence = next++;
          if (sequence >= operationCount) break;
          await execute(sequence, worker);
        }
      }));
    } else {
      while (next < operationCount) {
        const batch = Array.from({ length: Math.min(concurrency, operationCount - next) }, () => next++);
        await lifetime.group(batch.map((sequence, worker) => () => execute(sequence, worker)));
      }
    }
    const elapsedMs = performance.now() - started;
    if (monitor) clearInterval(monitor);
    while (monitoring) await new Promise(accept => setTimeout(accept, 10));
    phase(sessionPreflight ? 'discovery-quiet' : 'exact-replay', 'waiting-for-offered-completion-quiet');
    const discoveryQuietMs = await discoveryScheduler.quiet();
    phase('exact-replay', 'replay-submission');
    const replay = await exactReplay(measurement, runtime, operations, qualification, publishScheduler);
    (replay.evidence as any).discoveryQuietMs = discoveryQuietMs;
    boundedResults.exactReplayPass = replay.intentionalExactRetries === 1 && replay.exactRetryFailures === 0;
    phase('failed-admission-probe');
    const probePair = measurement.pairs.find(pair => pair.active);
    const invalid = probePair ? await probePair.requester.request('invalid-admission') : { rejected: false, error: 'no_active_desktop' };
    boundedResults.invalidAdmissionPass = invalid.rejected === true && /admission/i.test(invalid.error ?? '')
      && !/rate[-_]limited/i.test(invalid.error ?? '');
    await collectEvidence(runtime);
    phase('content');
    const content = await contentMeasurements(
      measurement.pairs.find(pair => pair.active && pair.lastMatchId),
      discoveryScheduler,
      substage => progress?.phase('content', substage),
      boundedSix ? boundedResults.contentAttempts : undefined,
    );
    phase('content', 'collect-final-relay-evidence');
    await collectEvidence(runtime);
    phase('content', 'sample-before-stop');
    const finalBeforeStop = await sample('final-before-stop');
    const finalCpuBeforeStop = process.cpuUsage();
    const initialHttp = new Map<number, number>();
    for (const pair of [...measurement.pairs, ...measurement.stoppedPairs]) {
      for (const desktop of [pair.requester, pair.owner]) {
        if (desktop.child.pid) initialHttp.set(desktop.child.pid, desktop.initialHttpBytes);
      }
    }
    phase('shutdown');
    progress?.beginCleanup();
    for (const pair of measurement.pairs) if (pair?.active) {
      await stopPair(pair);
      measurement.stoppedPairs.push(pair);
    }
    const stoppedDesktops = measurement.stoppedPairs.flatMap(pair => [
      { pair: pair.index, role: 'requester', pid: pair.requester.child.pid, ...pair.requester.stoppedResult },
      { pair: pair.index, role: 'owner', pid: pair.owner.child.pid, ...pair.owner.stoppedResult },
    ]);
    const stoppedRelays = await Promise.all(runtime.relays.map(relay => relay.stop()));
    await runtime.evidence.finalize(stoppedRelays.slice(0, INTEGRATED_REPLICAS).map(value => value.evidence));
    await Promise.all(runtime.proxies.map(proxy => proxy.stop()));
    const proxySnapshots = runtime.proxies.map(proxy => proxy.snapshot());
    const finalStats = stoppedRelays.map(value => value.relay);
    const finalRelaySamples = stoppedRelays.map(value => value.sample);
    const relayTrafficDeltas = finalStats.map((stats, index) => (
      stats.transport_ingress_bytes + stats.transport_egress_bytes
      - initialStats[index].relay.transport_ingress_bytes - initialStats[index].relay.transport_egress_bytes
    ));
    const httpBytes = stoppedDesktops.reduce((sum, desktop) => sum + Math.max(0,
      (desktop.sample?.httpBytes ?? 0) - (initialHttp.get(desktop.pid) ?? 0)), 0);
    const relayNetwork = {
      totalBytes: proxySnapshots.reduce((sum, value) => sum + value.totalBytes, 0),
      edges: proxySnapshots.map((value, relayIndex) => ({
        relayIndex,
        ...value,
        rateLimits: stoppedRelays[relayIndex].rateLimits ?? [],
      })),
      coverageMismatches: proxySnapshots.flatMap((value, relayIndex) => value.coverageMismatches.map(mismatch => ({
        relayIndex,
        ...mismatch,
      }))),
    };
    const totalPhysicalBytes = relayNetwork.coverageMismatches.length === 0
      ? relayNetwork.totalBytes + httpBytes
      : null;
    const operationSummary = summarizeIntegratedOperations(operations);
    const bytesPerGoodOperation = operationSummary.good > 0 && totalPhysicalBytes !== null
      ? totalPhysicalBytes / operationSummary.good : null;
    const evidence = runtime.evidence.snapshot();
    const decisions = evidence.filter(value => value.kind === 'admission');
    const decisionLatencies = decisions.map(value => value.durationMs);
    const diskEvents = [
      ...stoppedDesktops.flatMap(desktop => desktop.diskEvents ?? []),
      ...stoppedRelays.flatMap(relay => relay.diskEvents ?? []),
    ];
    const reconciled = disk.reconcile(diskEvents);
    if (!reconciled.matchesActualFinalBytes) {
      throw new Error(`Integrated disk reconciliation mismatch: ${reconciled.finalBytes}/${reconciled.actualFinalBytes}`);
    }
    const semanticEvents = [
      ...stoppedDesktops.flatMap(desktop => desktop.semanticEvents ?? []),
      ...stoppedRelays.flatMap(relay => relay.semanticEvents ?? []),
    ];
    const relaySemantic = sessionPreflight ? reconcileIntegratedSemanticLedger(
      proxySnapshots.map((value, relayIndex) => ({ relayIndex, ...value })),
      semanticEvents.filter(event => ['desktop-client', 'relay-inbound', 'relay-outbound'].includes(event.observerRole)),
      Buffer.from(diagnosticDigestKey!, 'base64url'),
    ) : { status: 'not-run' };
    const localSemantic = sessionPreflight ? stoppedDesktops.map(desktop => {
      const connections = desktop.localConnections ?? [];
      const ledger = reconcileIntegratedSemanticLedger([{
        relayIndex: desktop.pid,
        complete: connections.every((connection: any) => connection.complete),
        coverageMismatches: [],
        connections,
      }], (desktop.semanticEvents ?? []).filter((event: any) => (
        event.observerRole === 'desktop-local-api'
      )));
      return {
        pid: desktop.pid,
        authoritativeBytes: desktop.sample?.httpBytes,
        physicalCoveragePass: ledger.physicalBytes === desktop.sample?.httpBytes,
        observerOverflow: desktop.observerOverflow === true,
        observerErrors: desktop.observerErrors ?? [],
        observerOverheadMicros: desktop.observerOverheadMicros ?? 0,
        ...ledger,
      };
    }) : [];
    const observerEvidenceFailed = stoppedDesktops.some(desktop => desktop.evidenceFailed === true)
      || stoppedRelays.some(relay => relay.semanticEvidence?.evidenceFailed === true);
    const semanticReconciliationPass = !sessionPreflight || (
      'valid' in relaySemantic && relaySemantic.valid === true
      && localSemantic.every(value => value.valid === true && value.physicalCoveragePass === true)
      && !observerEvidenceFailed
    );
    const evaluation = {
      ...(revisedBudgetSix ? { revisedBudgetNetworkPass: bytesPerGoodOperation !== null
        && bytesPerGoodOperation <= revisedBudget.maximumBytesPerGoodOperation } : {}),
      ...(publicationVectorSix ? { publicationVectorPlansPass: sixPublicationVectorsComplete(measurement.publicationVectorAttempts) } : {}),
      ...(boundedSix ? {
        fixedPairsPass: measurement.nextPair === 2 && lifetime.workers.length === 4
          && measurement.warmups.length === 4 && measurement.warmups.every(row => row.ready),
        sixGoodOffersPass: sixBoundedOffersGood(operations),
      } : {}),
      operationShapePass: operationSummary.submitted === operationCount
        && (!qualification || isIntegratedQualificationShape(publicationCount, operationCount)),
      exactReplayPass: replay.intentionalExactRetries === 1 && replay.exactRetryFailures === 0,
      failedAdmissionPass: invalid.rejected === true && /admission/i.test(invalid.error ?? '')
        && !/rate[-_]limited/i.test(invalid.error ?? ''),
      contentPass: content.good === content.submitted && content.failures === 0,
      protectedDecisionPass: decisions.length > 0 && decisionLatencies.every(value => value <= INTEGRATED_TARGETS.protectedDecisionMs),
      privateOperationPass: operations.filter(record => record.outcome === 'good')
        .every(record => record.latencyMs <= INTEGRATED_TARGETS.privateOperationMs),
      networkCoveragePass: relayTrafficDeltas.every(value => Number.isSafeInteger(value) && value >= 0)
        && relayNetwork.coverageMismatches.length === 0,
      semanticReconciliationPass,
      diskReconciliationPass: reconciled.matchesActualFinalBytes,
      applicationRssPass: peakApplicationRssBytes <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      aggregateRssPass: peakAggregateRssBytes <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      startupRssPass: startupPeakRssBytes <= INTEGRATED_TARGETS.maximumStartupRssBytes,
      relayRssPass: finalRelaySamples.every(value => value.rssPeakBytes <= INTEGRATED_TARGETS.maximumRelayRssBytes),
    };
    const artifact = {
      schema_version: 1,
      authorization_id: sessionPreflight ? 'DEC-026' : 'DEC-025',
      ...(sessionPreflight ? { designControls: preflightDesignControls } : {}),
      qualification: qualification ? 'integrated-local-quantitative-run' : 'development-smoke-not-qualification',
      profile,
      run: runNumber,
      command: command(),
      candidate: identity(),
      seedData: seedDataIdentity(),
      environment: integratedEnvironment(),
      configuration: {
        retainedActivePublicationsPerRelayAtStart: publicationCount,
        replicaCount: INTEGRATED_REPLICAS,
        privateEntryRelays: INTEGRATED_ENTRIES,
        requestedLogicalOperations: operationCount,
        balance: 'publish/search/mailbox assigned round-robin 334/334/334 at the frozen 1002 shape',
        concurrency,
        maximumLogicalOperationsPerDesktopPair: measurement.pairLimit,
        walletFunding: measurement.stoppedPairs.map(pair => ({
          pair: pair.index, requester: pair.requester.walletInventory?.summary(), owner: pair.owner.walletInventory?.summary(),
        })),
        runtime: 'actual forked app server/start.ts with RESONANCE_CLIENT_HELD unset and default-on ClientHeldRuntime',
        admission: 'real configured blind RSA verifier and actual desktop ManagedAdmissionWallet; no live-test-v1',
        transport: 'real WSS two-relay private route; fresh production RPC connections; normal TLS verification',
        rateLimits: 'unchanged relay defaults: publish 10/min, search/ACK-fetch 30/min, discovery 60/min, replica 120/min; accepted background/retry charges and outstanding weighted offers share each per-IP fixed window',
        protectedDecisionBudgetMs: INTEGRATED_TARGETS.protectedDecisionMs,
        privateOperationBudgetMs: INTEGRATED_TARGETS.privateOperationMs,
      },
      operations: operationSummary,
      operationRecords: operations,
      achieved: {
        elapsedMs,
        submittedOperationsPerSecond: operationSummary.submitted / (elapsedMs / 1000),
        goodOperationsPerSecond: operationSummary.good / (elapsedMs / 1000),
        desktopPairs: measurement.nextPair,
        offeredLoad: {
          scheduler: 'accepted FixedWindowOfferScheduler with weighted reservations and observed accepted relay demand',
          fixedWindowMs: 60_000,
          offeredWait: 'recorded separately as offeredWaitMs and excluded from active latencyMs; included in elapsed and all network/RSS evidence',
          activeWork: 'operation and content deadlines start only after capacity is reserved; no deadline is reset after active work starts',
          backgroundAndRetries: 'actual accepted checkMany counts are read from every relay before each reservation; completed offer reservations yield to those observed counts',
          ...(publicationVectorSix ? { publication: 'all four fresh warmups and two primary publications require a local frozen15-RPC vector; unsupported preparation refuses without fallback; every attempt/status retained; background remains independently charged' } : {}),
          content: singleGrantRecoverySix
            ? 'The same 105-unit offer reservation precedes each attempt. A single ordinary owner GET can incur additional work at the existing gates, including after the HTTP deadline. Its cost is measured and its upper bound is unverified.'
            : 'channel setup and each content attempt use the existing 105-unit mailbox-class upper bound; no content traffic is suppressed',
          quietWindows: 'full offered-work completion quiet windows are retained before replay; continuously observed background demand constrains reservations but cannot postpone quiet indefinitely',
        },
        ...replay,
        intentionalFailedAdmissionAttempts: invalid.rejected && /admission/i.test(invalid.error ?? '')
          && !/rate[-_]limited/i.test(invalid.error ?? '') ? 1 : 0,
        failedAdmissionEvidence: invalid,
        lateExactRetryPromotedToGood: 0,
      },
      admission: {
        configured: true,
        scheme: 'real blind RSA configured policy; no witness quorum enrolled in this resource path',
        decisions: decisions.length,
        latency: latencySummary(decisionLatencies),
        maximumMs: decisionLatencies.length ? Math.max(...decisionLatencies) : null,
        rejectedProbeIncluded: true,
      },
      content,
      network: {
        relayTrafficDeltas,
        relayEdgeBytes: relayNetwork.totalBytes,
        relayEdges: relayNetwork.edges,
        desktopLocalApiBytes: httpBytes,
        totalPhysicalBytes,
        bytesPerGoodOperation,
        coverage: 'Each physical relay edge is counted once in each direction by endpoint/socket reconciliation, including TLS, discovery, issuance-related HTTP, private forwarding, background work, retry, and failed admission. Desktop local HTTP API socket bytes from process start are included. Parent-child IPC is excluded.',
        initialization: 'Persisted reference copying before listener startup has no network traffic. Desktop init/unlock/policy/token import and pair warm-up are included in the full-lifecycle total.',
        coverageMismatches: relayNetwork.coverageMismatches,
      },
      semantic: {
        status: sessionPreflight ? 'measured' : 'not-run',
        labels: 'direct protocol fields only; no byte-size inference',
        physicalCountersAuthoritative: true,
        costModel: 'JSON syntax/content/base64 are partitioned; HPKE and padding use binary measurements; nested layers never add to physical frameBytes',
        ...(sessionPreflight ? { frontendDemand: measureIntegratedFrontendDemand(
          stoppedDesktops.map(desktop => desktop.semanticEvents ?? []),
          stoppedRelays.map((relay, relayIndex) => ({ relayIndex, isEntry: relayIndex >= INTEGRATED_REPLICAS,
            events: relay.semanticEvidence?.events ?? [] })),
        ) } : {}),
        observerDiagnostics: [
          ...stoppedDesktops.map(desktop => ({
            pid: desktop.pid,
            overflow: desktop.observerOverflow === true,
            errors: desktop.observerErrors ?? [],
            overheadMicros: desktop.observerOverheadMicros ?? 0,
          })),
          ...stoppedRelays.map((relay, relayIndex) => ({ relayIndex, ...relay.semanticEvidence })),
        ],
        relay: relaySemantic,
        desktopLocal: localSemantic,
      },
      processTree: {
        peakApplicationRssBytes,
        peakAggregateRssBytes,
        startupPeakRssBytes,
        preExecMeasurementAvailable: false,
        startup,
        warmups: measurement.warmups,
        ...(publicationVectorSix ? { publicationVectorAttempts: measurement.publicationVectorAttempts } : {}),
        parent: finalBeforeStop.parent,
        parentRecentSamples: parentSamples,
        desktops: stoppedDesktops.map(desktop => desktop.sample),
        relays: finalRelaySamples,
        parentCpuSeconds: (finalCpuBeforeStop.user + finalCpuBeforeStop.system - parentStartedCpu.user - parentStartedCpu.system) / 1e6,
        rssSampleIntervalMs: 250,
        aggregateSampleIntervalMs: 1000,
      },
      disk: {
        method: 'Synchronous filesystem-event deltas from instrumented parent, desktop, and relay processes through quiesce/stop with final real-walk reconciliation.',
        ...reconciled,
        processes: [
          ...stoppedDesktops.map(desktop => ({ pid: desktop.pid, sample: desktop.sample })),
          ...stoppedRelays.map((relay, index) => ({ pid: runtime!.relays[index].child.pid, sample: relay.sample })),
        ],
      },
      evaluation,
      pass: Object.values(evaluation).every(Boolean),
      limitations: [
        'One host and loopback WSS only; no external deployment, independent operators, packet impairment, production routing, or production/K/R acceptance.',
        'The 10000-record reference uses real store persistence and exact copies before relay startup, not desktop-API placement; measured operations and post-start pair warm-up use actual desktop APIs/runtime/admission.',
        'Configured blind admission is measured without a witness quorum or separate protected-history network. The 3000 ms decision gate is retained, but this artifact alone is not protected-quorum qualification.',
        'Latency percentiles are conditional on good operations; refused, uncertain, inconclusive, and deadline outcomes remain in the success denominator and are never relabeled by replay.',
        'Relay search evidence comes from actual matching-engine calls and exact signed-generation validation. A missing selected-relay call is inconclusive/refused rather than hidden by merged API success.',
        'RSS starts at fixture module entry; pre-exec and dynamic-loader peaks are unavailable. No forced GC is used.',
        'Disk instrumentation covers synchronous filesystem mutations in the measured processes and requires final real-walk equality; asynchronous external/uninstrumented changes are not attributed.',
        'No physical power samples were collected; CPU time is not watts.',
        ...modelLimitations(),
      ],
    };
    const name = sessionPreflight
      ? `client-held-session-preflight-${boundedSix ? boundedControlName : 'development-smoke'}-${profile}-run-${runNumber}.json`
      : qualification
        ? `client-held-integrated-${profile}-run-${runNumber}.json`
        : `client-held-integrated-development-smoke-${profile}-run-${runNumber}.json`;
    if (sessionPreflight) interruption.signal.throwIfAborted();
    const path = writeIntegratedArtifact(output, name, artifact);
    console.log(JSON.stringify({ path, profile, run: runNumber, operations: operationSummary, evaluation, elapsedMs }, null, 2));
    if (!artifact.pass) process.exitCode = 1;
  } catch (error) {
    lifetime.fail(error);
    throw lifetime.failure ?? error;
  } finally {
    memoryPhases?.phase('shutdown');
    progress?.beginCleanup();
    if (monitor) clearInterval(monitor);
    await lifetime.close();
    while (monitoring) await interruptibleDelay(10);
    for (const pair of measurement.pairs) if (pair) pair.active = false;
    if (runtime) {
      await Promise.allSettled(runtime.relays.map(relay => relay.stop()));
      await Promise.allSettled(runtime.proxies.map(proxy => proxy.stop()));
      if (nativeEdgeExport && nativeObserverPath) {
        writeFileSync(nativeEdgeExport, JSON.stringify({
          schemaVersion: 1, candidate: identity(),
          nativeModuleSha256: createHash('sha256').update(readFileSync(nativeObserverPath)).digest('hex'),
          ...(pairStartupOnly || lifetime.failure ? (() => {
            try { return { partialSemantic: partialSemanticSummary(runtime, lifetime.workers) }; }
            catch { return { partialSemantic: { valid: false, error: 'partial_reconciliation_failed' } }; }
          })() : {}),
          edges: runtime.proxies.map(proxy => proxy.snapshot().connections),
          locals: lifetime.workers.map(desktop => ({
            pid: desktop.child.pid, registeredAtCreation: true, stopped: !desktop.alive(),
            evidenceAvailable: !!desktop.stoppedResult, evidenceFailed: !desktop.stoppedResult || desktop.stoppedResult.evidenceFailed === true,
            ...(boundedSix ? { maintenance: desktop.stoppedResult?.maintenance ?? null,
              walletAtCleanupEntry: desktop.stoppedResult?.walletAtCleanupEntry ?? null } : {}),
            ...(guardedBudgetSix && desktop.protectReplyBudget ? { replyCapacityAtCleanup: desktop.stoppedResult?.replyCapacityAtCleanup ?? null } : {}),
            cleanupFailure: desktop.cleanupFailure ?? null, connections: desktop.stoppedResult?.localConnections ?? [],
            semanticEvidence: desktop.stoppedResult ? { events: desktop.stoppedResult.semanticEvents ?? [], observerErrors: desktop.stoppedResult.observerErrors ?? [], observerOverflow: desktop.stoppedResult.observerOverflow ?? 0 } : null,
          })),
          relays: runtime.relays.map(relay => ({ relayIndex: relay.index, pid: relay.child.pid, stopped: !relay.alive(), evidenceAvailable: !!relay.cleanupEvidence,
            rateLimits: (relay.cleanupEvidence?.rateLimits ?? []).filter((row: any) => row.did === `transport:${relay.index < INTEGRATED_REPLICAS ? '::1' : '127.0.0.1'}`).map(({ action, count, accepted, timestamp, windowExpiresAt }: any) => ({ action, count, accepted, timestamp, windowExpiresAt })), semanticEvidence: relay.cleanupEvidence?.semanticEvidence ?? null })),
          cleanup: { joinedBeforeExport: true, registeredDesktops: lifetime.workers.length, firstFailure: lifetime.failure ? errorClass(lifetime.failure) : null },
        }));
      }
    }
    parentRuntime.stop();
    disk.restore();
    removeSignalHandlers();
    memoryPhases?.phase('post-shutdown');
    memoryPhases?.finish();
  }
}

async function idle() {
  const { manifest } = loadSeed();
  const qualification = isIntegratedQualificationShape(publicationCount, operationCount) && idleSeconds === INTEGRATED_IDLE_SECONDS;
  const directory = join(root, `idle-${process.pid}`);
  const disk = new HarnessDiskAccounting(directory);
  const parentRuntime = new RuntimeTelemetry();
  let runtime: RuntimeContext | undefined;
  let requester: DesktopProcess | undefined;
  let owner: DesktopProcess | undefined;
  let monitor: ReturnType<typeof setInterval> | undefined;
  const samples: any[] = [];
  try {
    measurementStage = 'idle-startup';
    runtime = await startRuntime(directory);
    [requester, owner] = await Promise.all([
      DesktopProcess.start(join(directory, 'idle-requester'), runtime.route, runtime.entryUrls, runtime.issuer.scope),
      DesktopProcess.start(join(directory, 'idle-owner'), runtime.route, runtime.entryUrls, runtime.issuer.scope),
    ]);
    await Promise.all([requester.initialize(runtime.issuer, 64), owner.initialize(runtime.issuer, 64)]);
    const initialStats = await Promise.all(runtime.relays.map(relay => relay.request('stats')));
    if (initialStats.slice(0, INTEGRATED_REPLICAS).some(value => value.relay.leased_active_publications !== publicationCount)) {
      throw new Error('Idle reference cardinality mismatch');
    }
    if (manifest.expiresAt <= Date.now() + idleSeconds * 1000) throw new Error('Idle signed seed expires inside measurement window');
    const initialRelay = await Promise.all(runtime.relays.map(relay => relay.request('sample')));
    const initialDesktop = await Promise.all([requester.request('sample'), owner.request('sample')]);
    const initialParentCpu = process.cpuUsage();
    const started = performance.now();
    const startedAt = Date.now();
    let sampling = false;
    let samplingError: unknown;
    const sample = async () => {
      const [relays, desktops] = await Promise.all([
        Promise.all(runtime!.relays.map(relay => relay.request('sample'))),
        Promise.all([requester!.request('sample'), owner!.request('sample')]),
      ]);
      const parent = process.cpuUsage();
      const parentRss = process.memoryUsage().rss;
      samples.push({
        elapsedMs: performance.now() - started,
        parentCpuMicros: parent.user + parent.system,
        parentRssBytes: parentRss,
        relayCpuMicros: relays.map(value => value.cpuMicros),
        desktopCpuMicros: desktops.map(value => value.cpuMicros),
        relayRssBytes: relays.map(value => value.rssBytes),
        desktopRssBytes: desktops.map(value => value.rssBytes),
        aggregateRssBytes: parentRss + [...relays, ...desktops].reduce((sum, value) => sum + value.rssBytes, 0),
        applicationRssBytes: parentRss + desktops.reduce((sum, value) => sum + value.rssBytes, 0),
      });
    };
    await sample();
    monitor = setInterval(() => {
      if (sampling) return;
      sampling = true;
      void sample().catch(error => { samplingError = error; }).finally(() => { sampling = false; });
    }, 5000);
    monitor.unref();
    const remaining = idleSeconds * 1000 - (performance.now() - started);
    if (remaining > 0) await new Promise(accept => setTimeout(accept, remaining));
    clearInterval(monitor);
    monitor = undefined;
    while (sampling) await new Promise(accept => setTimeout(accept, 10));
    if (samplingError) throw samplingError;
    await sample();
    const elapsedMs = performance.now() - started;
    const endedAt = Date.now();
    const finalTimed = samples.at(-1);
    const parentCpuSeconds = (finalTimed.parentCpuMicros - initialParentCpu.user - initialParentCpu.system) / 1e6;
    const relayCpuSeconds = finalTimed.relayCpuMicros.map((value: number, index: number) => (value - initialRelay[index].cpuMicros) / 1e6);
    const desktopCpuSeconds = finalTimed.desktopCpuMicros.map((value: number, index: number) => (value - initialDesktop[index].cpuMicros) / 1e6);
    const cpuSeconds = parentCpuSeconds + [...relayCpuSeconds, ...desktopCpuSeconds].reduce((sum, value) => sum + value, 0);
    await Promise.all([requester.stop(), owner.stop()]);
    const stoppedRelays = await Promise.all(runtime.relays.map(relay => relay.stop()));
    await runtime.evidence.finalize(stoppedRelays.slice(0, INTEGRATED_REPLICAS).map(value => value.evidence));
    const diskEvents = [
      ...requester.stoppedResult.diskEvents,
      ...owner.stoppedResult.diskEvents,
      ...stoppedRelays.flatMap(relay => relay.diskEvents),
    ];
    const reconciled = disk.reconcile(diskEvents);
    const finalStats = stoppedRelays.map(value => value.relay);
    const cardinalityStability = finalStats.slice(0, INTEGRATED_REPLICAS)
      .every(value => value.leased_active_publications === publicationCount);
    const idleCpuPercentOfOneCore = cpuSeconds / (elapsedMs / 1000) * 100;
    const evaluation = {
      shapePass: qualification,
      cardinalityStabilityPass: cardinalityStability,
      signedSeedExpiryPass: manifest.expiresAt > endedAt,
      idleCpuPass: idleCpuPercentOfOneCore <= INTEGRATED_TARGETS.maximumIdleCpuPercentOfOneCore,
      applicationRssPass: Math.max(...samples.map(value => value.applicationRssBytes)) <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      aggregateRssPass: Math.max(...samples.map(value => value.aggregateRssBytes)) <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      relayRssPass: stoppedRelays.every(value => value.sample.rssPeakBytes <= INTEGRATED_TARGETS.maximumRelayRssBytes),
      diskReconciliationPass: reconciled.matchesActualFinalBytes,
    };
    const artifact = {
      schema_version: 1,
      authorization_id: sessionPreflight ? 'DEC-026' : 'DEC-025',
      ...(sessionPreflight ? { designControls: preflightDesignControls } : {}),
      qualification: qualification ? 'integrated-bounded-30-minute-idle' : 'development-idle-not-qualification',
      command: command(),
      candidate: identity(),
      seedData: seedDataIdentity(),
      environment: integratedEnvironment(),
      fixedActivePublicationsPerRelay: publicationCount,
      initialLeasedActivePublications: initialStats.slice(0, INTEGRATED_REPLICAS).map(value => value.relay.leased_active_publications),
      finalLeasedActivePublications: finalStats.slice(0, INTEGRATED_REPLICAS).map(value => value.leased_active_publications),
      cardinalityStability,
      signedSeedExpiry: { expiresAt: manifest.expiresAt, measurementStartedAt: startedAt, measurementEndedAt: endedAt, expiresAfterMeasurementWindow: manifest.expiresAt > endedAt },
      requestedIdleSeconds: idleSeconds,
      achievedIdleSeconds: elapsedMs / 1000,
      sampleCount: samples.length,
      sampleIntervalMs: 5000,
      cpuSeconds,
      cpuAttribution: { parentCpuSeconds, relayCpuSeconds, desktopCpuSeconds },
      idleCpuPercentOfOneCore,
      meanApplicationRssBytes: samples.reduce((sum, value) => sum + value.applicationRssBytes, 0) / samples.length,
      peakApplicationRssBytes: Math.max(...samples.map(value => value.applicationRssBytes)),
      peakAggregateRssBytes: Math.max(...samples.map(value => value.aggregateRssBytes)),
      peakPerRelayRssBytes: stoppedRelays.map(value => value.sample.rssPeakBytes),
      disk: reconciled,
      samples,
      evaluation,
      pass: Object.values(evaluation).every(Boolean),
      physicalPower: 'not measured; no power samples; CPU seconds are not watts',
      limitations: [
        'No new user work during the timed window; actual desktop runtime and relay timers remained active. No forced GC or lock was used to suppress work.',
        'One loopback host with fixed model fixtures; no physical power, independent network, production, deployment, or K/R acceptance.',
        ...modelLimitations(),
      ],
    };
    const path = writeIntegratedArtifact(output, sessionPreflight
      ? 'client-held-session-preflight-development-idle.json'
      : qualification
        ? 'client-held-integrated-idle-1800s.json'
        : 'client-held-integrated-development-idle.json', artifact);
    console.log(JSON.stringify({ path, elapsedMs, idleCpuPercentOfOneCore, evaluation }, null, 2));
    if (!artifact.pass) process.exitCode = 1;
  } finally {
    if (monitor) clearInterval(monitor);
    await Promise.allSettled([requester?.stop(), owner?.stop()].filter(Boolean) as Promise<unknown>[]);
    if (runtime) {
      await Promise.allSettled(runtime.relays.map(relay => relay.stop()));
      await Promise.allSettled(runtime.proxies.map(proxy => proxy.stop()));
    }
    parentRuntime.stop();
    disk.restore();
  }
}

function summarize() {
  const profiles: Record<string, any> = {};
  const artifactNames: string[] = [];
  const candidates: any[] = [];
  for (const profile of ['nominal', 'burst8']) {
    const runs = [1, 2, 3].map(run => {
      const name = `client-held-integrated-${profile}-run-${run}.json`;
      const path = join(output, name);
      if (!existsSync(path)) throw new Error(`Missing integrated run artifact: ${name}`);
      artifactNames.push(name);
      const value = JSON.parse(readFileSync(path, 'utf8'));
      if (value.qualification !== 'integrated-local-quantitative-run') throw new Error(`Non-qualification artifact: ${name}`);
      candidates.push(value.candidate);
      return value;
    });
    const submitted = runs.reduce((sum, run) => sum + run.operations.submitted, 0);
    const good = runs.reduce((sum, run) => sum + run.operations.good, 0);
    const p95 = runVariation(runs.map(run => run.operations.latency.p95Ms));
    const p99 = runVariation(runs.map(run => run.operations.latency.p99Ms));
    const network = summarizeIntegratedNetwork(runs, INTEGRATED_TARGETS.maximumBytesPerGoodOperation);
    const relayPeak = Math.max(...runs.flatMap(run => run.processTree.relays.map((relay: any) => relay.rssPeakBytes)));
    const evaluation = {
      operationCountPass: runs.every(run => run.operations.submitted === INTEGRATED_OPERATIONS),
      independentExecutionsPass: runs.length === 3,
      successPass: good / submitted >= INTEGRATED_TARGETS.minimumNominalSuccess,
      warmP95Pass: p95.maximum <= INTEGRATED_TARGETS.warmP95Ms && !intervalStraddles(p95.studentT95Interval, INTEGRATED_TARGETS.warmP95Ms),
      p99Pass: p99.maximum <= INTEGRATED_TARGETS.p99Ms && !intervalStraddles(p99.studentT95Interval, INTEGRATED_TARGETS.p99Ms),
      networkCoveragePass: network.valid,
      networkPass: network.networkPass,
      semanticReconciliationPass: runs.every(run => run.evaluation.semanticReconciliationPass === true),
      relayRssPass: relayPeak <= INTEGRATED_TARGETS.maximumRelayRssBytes,
      applicationRssPass: Math.max(...runs.map(run => run.processTree.peakApplicationRssBytes)) <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      aggregateRssPass: Math.max(...runs.map(run => run.processTree.peakAggregateRssBytes)) <= INTEGRATED_TARGETS.maximumApplicationRssBytes,
      startupRssPass: Math.max(...runs.map(run => run.processTree.startupPeakRssBytes)) <= INTEGRATED_TARGETS.maximumStartupRssBytes,
      protectedDecisionPass: runs.every(run => run.evaluation.protectedDecisionPass),
      privateOperationPass: runs.every(run => run.evaluation.privateOperationPass),
      diskPass: runs.every(run => run.evaluation.diskReconciliationPass),
      exactReplayPass: runs.every(run => run.achieved.intentionalExactRetries === 1 && run.achieved.exactRetryFailures === 0),
      failedAdmissionPass: runs.every(run => run.achieved.intentionalFailedAdmissionAttempts === 1),
      contentPass: runs.every(run => run.content.good === run.content.submitted && run.content.failures === 0),
      refusalFreePass: runs.every(run => run.operations.refused === 0 && run.operations.uncertain === 0 && run.operations.deadlineExceeded === 0),
    };
    profiles[profile] = {
      runs: runs.map(run => ({ run: run.run, operations: run.operations, achieved: run.achieved, network: run.network, processTree: run.processTree })),
      totals: {
        submitted,
        good,
        successFraction: good / submitted,
        physicalNetworkBytes: network.physicalNetworkBytes,
        bytesPerGoodOperation: network.bytesPerGoodOperation,
      },
      runVariation: { p95Ms: p95, p99Ms: p99, throughputGoodPerSecond: runVariation(runs.map(run => run.achieved.goodOperationsPerSecond)) },
      maximumPerRelayRssBytes: relayPeak,
      evaluation,
      pass: Object.values(evaluation).every(Boolean),
    };
  }
  const seedName = 'client-held-integrated-seed.json';
  const idleName = 'client-held-integrated-idle-1800s.json';
  if (!existsSync(join(output, seedName))) throw new Error('Missing integrated qualification seed');
  const seedArtifact = JSON.parse(readFileSync(join(output, seedName), 'utf8'));
  candidates.push(seedArtifact.candidate);
  artifactNames.push(seedName);
  const idleArtifact = existsSync(join(output, idleName)) ? JSON.parse(readFileSync(join(output, idleName), 'utf8')) : null;
  if (idleArtifact) {
    candidates.push(idleArtifact.candidate);
    artifactNames.push(idleName);
  }
  const candidateDigest = (value: any) => createHash('sha256').update(JSON.stringify(value.source)).digest('hex');
  const sourceConsistencyPass = candidates.every(value => candidateDigest(value) === candidateDigest(candidates[0]))
    && candidateDigest(identity()) === candidateDigest(candidates[0]);
  const idlePass = !!idleArtifact?.pass;
  const receipt = {
    schema_version: 1,
    authorization_id: sessionPreflight ? 'DEC-026' : 'DEC-025',
    recorded_at: new Date().toISOString(),
    candidate: identity(),
    commands: [
      'NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt node --import tsx packages/eval/src/client-held-integrated-resources.ts --mode seed',
      'NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt node --import tsx packages/eval/src/client-held-integrated-resources.ts --mode run --profile nominal --run 1|2|3',
      'NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt node --import tsx packages/eval/src/client-held-integrated-resources.ts --mode run --profile burst8 --run 1|2|3',
      'NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt node --import tsx packages/eval/src/client-held-integrated-resources.ts --mode idle --idle-seconds 1800',
    ],
    environment: integratedEnvironment(),
    targets: INTEGRATED_TARGETS,
    reference: seedArtifact,
    profiles,
    idle: idleArtifact ?? { status: 'not-run' },
    evaluation: {
      sourceConsistencyPass,
      idlePass,
      profilesPass: Object.values(profiles).every(profile => profile.pass),
    },
    complete: sourceConsistencyPass && idlePass,
    pass: sourceConsistencyPass && idlePass && Object.values(profiles).every(profile => profile.pass),
    packetImpairment: 'not qualified; deferred',
    productionAcceptance: false,
    krAcceptance: false,
    limitations: [
      'Local one-host loopback evidence only; no production, deployment, K/R, physical power, independent operator, or packet-impairment acceptance.',
      'The real cached-model desktop API exercise without downloads remains separate and is not supplied by these fixed-fixture quantitative artifacts.',
      'Independent review is required before any acceptance decision.',
    ],
  };
  const receiptName = 'client-held-integrated-qualification-receipt.json';
  const path = writeIntegratedArtifact(output, receiptName, receipt);
  const hashes = [...artifactNames, receiptName].map(name => ({
    path: join(output, name),
    sha256: createHash('sha256').update(readFileSync(join(output, name))).digest('hex'),
  }));
  console.log(JSON.stringify({ receipt: path, pass: receipt.pass, complete: receipt.complete, profiles, idle: receipt.idle, artifacts: hashes }, null, 2));
  if (!receipt.pass) process.exitCode = 1;
}

try {
  if (mode === 'seed') seed();
  else if (mode === 'smoke') {
    seed();
    await runLoad('nominal');
  } else if (mode === 'run') await runLoad(args.profile!);
  else if (mode === 'idle') await idle();
  else summarize();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const offeredWaitAborted = message.includes('Offered-load wait aborted');
  const failure = {
    schema_version: 1,
    authorization_id: sessionPreflight ? 'DEC-026' : 'DEC-025',
    qualification: 'failed-no-substitution',
    status: 'failed-incomplete',
    complete: false,
    pass: false,
    failureClass: offeredWaitAborted ? 'offered_wait_aborted' : 'run_incomplete',
    development: mode === 'smoke',
    mode,
    profile: args.profile,
    run: runNumber,
    command: command(),
    candidate: identity(),
    environment: integratedEnvironment(),
    requested: { publicationCount, operationCount, idleSeconds, replicas: INTEGRATED_REPLICAS },
    stage: measurementStage,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
    modelFixtureLimitations: modelLimitations(),
  };
  const failureName = sessionPreflight
    ? `client-held-session-preflight-failure-${mode}-${args.profile}-run-${runNumber}.json`
    : `client-held-integrated-failure-${mode}-${args.profile}-run-${runNumber}.json`;
  const path = writeIntegratedArtifact(output, failureName, failure);
  console.error(JSON.stringify({ failure: path, error: failure.error }, null, 2));
  process.exitCode = 1;
}

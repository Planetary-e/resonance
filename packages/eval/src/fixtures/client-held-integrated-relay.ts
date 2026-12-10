import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createLeasedIndexGenerationIdV1,
  parseLeasedIndexOperationV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  setClientHeldDiagnosticObserver,
} from '@resonance/core';
import { createConfiguredAdmissionVerifier, createRelayServer } from '@resonance/relay';
import { RateLimiter } from '../../../relay/src/rate-limiter.js';
import { LeasedIndexStore } from '../../../relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../../../relay/src/mailbox-generation-store.js';
import { MatchingEngine } from '../../../relay/src/matching-engine.js';
import { IntegratedEvidenceSource } from '../client-held-integrated-evidence.js';
import { IntegratedProcessTelemetry } from './client-held-integrated-process-telemetry.js';
import { IntegratedSemanticEventSink } from '@resonance/node';

const config = JSON.parse(process.env.RESONANCE_INTEGRATED_RELAY!);
const token = Buffer.from(process.env.RESONANCE_INTEGRATED_TOKEN!, 'base64url');
const telemetry = new IntegratedProcessTelemetry(config.persistDir);
const evidence = new IntegratedEvidenceSource();
const semanticSink = new IntegratedSemanticEventSink();
if (config.diagnostics === true) {
  setClientHeldDiagnosticObserver(semanticSink.record, {
    digestKey: Buffer.from(process.env.RESONANCE_DIAGNOSTIC_DIGEST_KEY ?? '', 'base64url'),
    onError: semanticSink.recordError,
  });
}

function authenticated(message: any): boolean {
  if (typeof message?.token !== 'string') return false;
  const supplied = Buffer.from(message.token, 'base64url');
  return supplied.length === token.length && timingSafeEqual(supplied, token);
}

function record(value: object): void { evidence.record(value); }

const rateAttempts: Array<{ timestamp: number; windowExpiresAt?: number; did: string; action: string; count: number; accepted: boolean }> = [];
const checkMany = RateLimiter.prototype.checkMany;
RateLimiter.prototype.checkMany = function (did, action, count) {
  const timestamp = Date.now();
  const accepted = checkMany.call(this, did, action, count);
  rateAttempts.push({ timestamp, windowExpiresAt: this.windowExpiresAt(did), did, action, count, accepted });
  return accepted;
};

const apply = LeasedIndexStore.prototype.apply;
LeasedIndexStore.prototype.apply = function (raw, ...args) {
  const bytes = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  const operation = parseLeasedIndexOperationV1(bytes);
  const result = apply.call(this, raw, ...args);
  record({
    kind: 'publication',
    publicationId: operation.publicationId,
    generationId: operation.kind === 'leased-discovery-index' ? createLeasedIndexGenerationIdV1(operation) : null,
    operationSha256: createHash('sha256').update(bytes).digest('hex'),
    status: result.status,
  });
  return result;
};

const search = MatchingEngine.prototype.search;
MatchingEngine.prototype.search = function (fingerprint, itemType, ...args) {
  try {
    const result = search.call(this, fingerprint, itemType, ...args);
    record({
      kind: 'search',
      fingerprint: Buffer.from(fingerprint).toString('base64'),
      itemType,
      scope: args[2], requestId: args[3],
      matches: result.map(match => ({
        publicationId: match.publicationId,
        generationId: match.generationId,
        similarity: match.similarity,
      })),
    });
    return result;
  } catch (error) {
    record({
      kind: 'search',
      fingerprint: Buffer.from(fingerprint).toString('base64'),
      itemType,
      scope: args[2], requestId: args[3],
      error: error instanceof Error ? error.stack : String(error),
    });
    throw error;
  }
};

const deposit = MailboxGenerationStore.prototype.depositPreauthorized;
MailboxGenerationStore.prototype.depositPreauthorized = function (raw, ...args) {
  const value = parseOfflineDiscoveryDepositV1(raw);
  const result = deposit.call(this, raw, ...args);
  record({
    kind: 'mailbox-deposit',
    requestId: value.requestId,
    generationId: value.generationId,
    status: result.status,
  });
  return result;
};

const acknowledge = MailboxGenerationStore.prototype.acknowledge;
MailboxGenerationStore.prototype.acknowledge = function (raw, ...args) {
  const value = parseOfflineDiscoveryAckV1(raw);
  const result = acknowledge.call(this, raw, ...args);
  record({ kind: 'mailbox-ack', requestId: value.requestId, generationId: value.generationId, status: result.status });
  return result;
};

const fetchAck = MailboxGenerationStore.prototype.fetchAck;
MailboxGenerationStore.prototype.fetchAck = function (request, ...args) {
  const result = fetchAck.call(this, request, ...args);
  record({
    kind: 'mailbox-ack-fetch',
    requestId: request.offlineRequestId,
    generationId: request.generationId,
    status: result.status,
  });
  return result;
};

const verifier = config.role === 'destination'
  ? await createConfiguredAdmissionVerifier({
    directory: config.persistDir,
    authority: config.authority,
    policy: config.policy,
    encryptionKey: Buffer.from(config.encryptionKey, 'base64'),
    initialize: true,
  })
  : undefined;
const guardedVerifier = verifier && {
  ...verifier,
  async verifyAndSpend(capability: any, context: any) {
    const started = performance.now();
    try {
      const result = await verifier.verifyAndSpend(capability, context);
      record({
        kind: 'admission',
        action: context.action,
        requestBinding: context.requestBinding,
        durationMs: performance.now() - started,
        status: result.status,
      });
      return result;
    } catch (error) {
      record({
        kind: 'admission',
        action: context.action,
        requestBinding: context.requestBinding,
        durationMs: performance.now() - started,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  },
};

const relay = createRelayServer({
  experimentalContentHandoff: config.experimentalContentHandoff === true,
  port: config.port,
  host: config.host,
  persistDir: config.persistDir,
  tls: {
    cert: readFileSync(new URL('../../../relay/src/__tests__/fixtures/tls/localhost.crt', import.meta.url)),
    key: readFileSync(new URL('../../../relay/src/__tests__/fixtures/tls/localhost.key', import.meta.url)),
  },
  identityPassphrase: 'DEC-025 integrated local measurement fixture',
  privateEntryMix: false,
  privateReplyMix: false,
  desiredReplicaCount: 5,
  minimumHealthyReplicaCount: 3,
  ...(guardedVerifier ? { admissionVerifier: guardedVerifier } : {}),
  ...(config.diagnostics === true ? {
    diagnosticObserver: semanticSink.record,
    diagnosticObserverError: semanticSink.recordError,
  } : {}),
  relayDiscovery: {
    endpoints: [config.endpoint],
    reachability: 'direct',
    supportedGroups: ['public'],
    storage: { capacityBytes: 2 * 1024 ** 3, availableBytes: 1024 ** 3 },
  },
});

process.on('message', async (message: any) => {
  if (!authenticated(message)) {
    process.send?.({ id: message?.id, error: 'Integrated relay fixture authentication failed' });
    return;
  }
  try {
    let result: unknown;
    if (message.command === 'sample') result = telemetry.sample();
    else if (message.command === 'evidence') result = evidence.read(message.cursor ?? 0);
    else if (message.command === 'stats') {
      result = { relay: relay.getStats(), sample: telemetry.sample() };
    } else if (message.command === 'rate-limits') {
      // Each isolated edge proxy connects from its configured loopback address.
      result = rateAttempts.filter(value => value.did === `transport:${config.host}`);
    } else if (message.command === 'observe') {
      result = relay.observeRelayDescriptor(message.descriptor);
    } else if (message.command === 'stop') {
      await relay.stop({ graceful: false });
      await verifier?.drainPolicyObservations();
      verifier?.close();
      result = {
        evidence: evidence.read(),
        relay: relay.getStats(),
        sample: telemetry.sample(),
        diskEvents: telemetry.diskEvents(),
        rateLimits: rateAttempts.map(value => ({ ...value })),
        semanticEvents: semanticSink.snapshot().events,
        semanticEvidence: semanticSink.snapshot(),
      };
    } else if (message.command === 'exit') {
      telemetry.stop();
      process.exit(0);
    } else throw new Error('Unknown integrated relay fixture command');
    process.send?.({ id: message.id, result });
  } catch (error) {
    process.send?.({ id: message.id, error: error instanceof Error ? error.stack : String(error) });
  }
});

try {
  await relay.start();
  process.send?.({
    event: 'ready',
    descriptor: relay.getRelayDescriptor(),
    port: relay.getListeningPort(),
    sample: telemetry.sample(),
  });
} catch (error) {
  process.send?.({ event: 'failed', error: error instanceof Error ? error.stack : String(error) });
  process.exit(1);
}

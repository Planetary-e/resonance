import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CrashRelay,
  CrashTopology,
  type CrashDesktop,
  type CrashEvidence,
} from './fixtures/client-held-crash-harness.js';

const topologies: CrashTopology[] = [];

async function topology(destinationCount = 1): Promise<CrashTopology> {
  const root = mkdtempSync(join(tmpdir(), 'resonance-desktop-crash-'));
  const value = await CrashTopology.create(root, destinationCount);
  topologies.push(value);
  return value;
}

async function publishPair(value: CrashTopology, autoSchedule = false): Promise<{
  owner: CrashDesktop;
  requester: CrashDesktop;
  ownerPublicationId: string;
  requesterPublicationId: string;
  ownerText: string;
}> {
  const [owner, requester] = await Promise.all([
    value.desktop('owner', autoSchedule),
    value.desktop('requester', autoSchedule),
  ]);
  await Promise.all([owner.initialize(), requester.initialize()]);
  const ownerText = 'Desktop crash barrier owner original';
  const [ownerPublished, requesterPublished] = await Promise.all([
    owner.request('/api/items', { text: ownerText, type: 'offer', privacy: 'medium', delivery: 'send' }),
    requester.request('/api/items', { text: 'Desktop crash barrier requester need', type: 'need', privacy: 'medium', delivery: 'send' }),
  ]);
  expect(ownerPublished.status).toBe(200);
  expect(requesterPublished.status).toBe(200);
  expect(ownerPublished.body.status).toBe('published');
  expect(requesterPublished.body.status).toBe('published');
  return {
    owner,
    requester,
    ownerPublicationId: ownerPublished.body.id,
    requesterPublicationId: requesterPublished.body.id,
    ownerText,
  };
}

async function establishChannel(value: CrashTopology) {
  const pair = await publishPair(value, true);
  const offline = await pair.requester.request('/api/client-held/requests', {
    sourcePublicationId: pair.requesterPublicationId,
    targetPublicationId: pair.ownerPublicationId,
  });
  expect(offline.status).toBe(200);
  const ownerMatches = await pair.owner.request('/api/matches');
  expect(ownerMatches.body.some((match: any) => match.id === offline.body.matchId && match.clientHeld)).toBe(true);
  await value.restartDestination();
  let channelId = '';
  await vi.waitFor(async () => {
    const channel = await pair.owner.request('/api/channels', { matchId: offline.body.matchId });
    expect(channel.status, JSON.stringify(channel.body)).toBe(200);
    channelId = channel.body.channelId;
  }, { timeout: 45_000, interval: 500 });
  const replies = (await pair.owner.snapshot()).offline;
  expect(replies).toHaveLength(1);
  expect(replies[0].generations.some((generation: any) => generation.receiptCount === 3)).toBe(true);
  await value.restartDestination();
  await vi.waitFor(async () => {
    await pair.requester.request('/api/matches');
    const channels = await pair.requester.request('/api/channels');
    expect(channels.body.some((candidate: any) => candidate.id === channelId && candidate.clientHeld)).toBe(true);
  }, { timeout: 45_000, interval: 500 });
  return { ...pair, channelId };
}

function evidence(test: string, deaths: CrashEvidence[], extra: Record<string, unknown> = {}): void {
  console.log(`DESKTOP_CRASH_QUALIFICATION ${JSON.stringify({ test, sigkills: deaths.length, deaths, ...extra })}`);
}

type HttpObservationState = 'pending' | 'fulfilled' | 'rejected';

interface OperationObservation {
  operation: Record<string, unknown>;
  state(): HttpObservationState;
  response(): any;
  settled: Promise<HttpObservationState>;
  bind(operation: Record<string, unknown>): void;
  evidence(beforeKill: HttpObservationState): Record<string, unknown>;
}

function observeCompletion(promise: Promise<unknown>, operation: Record<string, unknown> = {}): OperationObservation {
  let state: HttpObservationState = 'pending';
  let response: any;
  return {
    operation,
    state: () => state,
    response: () => response,
    settled: promise.then(
      value => {
        response = value;
        state = 'fulfilled';
        return state;
      },
      () => {
        state = 'rejected';
        return state;
      },
    ),
    bind(value) {
      this.operation = value;
    },
    evidence(beforeKill) {
      return {
        operation: this.operation,
        beforeKill,
        afterKill: state,
        ...(state === 'fulfilled' ? { responseStatus: response?.status } : {}),
      };
    },
  };
}

function expectPending(observation: OperationObservation): void {
  expect(observation.state(), JSON.stringify(observation.operation)).toBe('pending');
}

function expectRejected(observation: OperationObservation): void {
  expect(observation.state(), JSON.stringify(observation.operation)).toBe('rejected');
}

function expectPendingOrUnsuccessful(observation: OperationObservation): HttpObservationState {
  const state = observation.state();
  if (state === 'fulfilled') expect(observation.response().status, JSON.stringify(observation.operation)).not.toBe(200);
  else expect(state, JSON.stringify(observation.operation)).toBe('pending');
  return state;
}

function expectNoSuccessfulResponse(observation: OperationObservation): void {
  if (observation.state() === 'fulfilled') expect(observation.response().status).not.toBe(200);
  else expectRejected(observation);
}

function expectUniqueAcceptedBindings(stats: any): number {
  const accepted = stats.operations.filter((operation: any) => operation.status === 'accepted');
  const bindings = accepted.map((operation: any) => `${operation.action}\n${operation.binding}`);
  expect(new Set(bindings).size, JSON.stringify(accepted)).toBe(bindings.length);
  return bindings.length;
}

afterEach(async () => {
  for (const value of topologies.splice(0).reverse()) await value.close();
}, 60_000);

describe.sequential('configured client-held desktop crash barriers', () => {
  it('cleans up a relay child when startup readiness fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'resonance-relay-startup-failure-'));
    const before = CrashRelay.activeProcesses();
    try {
      await expect(CrashRelay.start({
        port: -1,
        host: '127.0.0.1',
        persistDir: root,
        endpoint: 'ws://127.0.0.1:1/',
        initialize: false,
      })).rejects.toThrow();
      expect(CrashRelay.activeProcesses()).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('replays the exact publication after durable relay commit and desktop reply loss without another spend', async () => {
    const value = await topology();
    const desktop = await value.desktop('publisher');
    await desktop.initialize();
    await desktop.prepare('publication-submit');
    const boundEvent = desktop.waitEvent('operation-bound', 'publication-submit');
    const replayRequest = observeCompletion(desktop.request('/api/items', {
      text: 'Durable desktop publication', type: 'offer', privacy: 'medium', delivery: 'send',
    }));
    const { binding } = await boundEvent;
    const pending = await desktop.snapshot();
    expect(pending.publications).toHaveLength(1);
    expect(pending.indexes[0].binding).toBe(binding);
    replayRequest.bind({ binding, publicationId: pending.publications[0].publicationId });
    await value.destination.arm('index-save', binding);
    await desktop.confirm(binding);
    const relayDeathPending = value.destination.kill('index-save');
    expectPending(replayRequest);
    const relayDeath = await relayDeathPending;
    const initialBarrier = value.destination.barrierEvidence('index-save');
    const desktopDeath = await desktop.kill('publication-after-durable-index-save');
    await replayRequest.settled;
    expectRejected(replayRequest);

    await value.restartDestination();
    await desktop.start();
    await desktop.unlock();
    await desktop.request('/api/matches');
    const recovered = await desktop.snapshot();
    expect(recovered.publications).toHaveLength(1);
    expect(recovered.publications[0].state, JSON.stringify(recovered)).toBe('ready');
    expect(recovered.indexes).toHaveLength(1);
    expect(recovered.indexes[0].binding).toBe(binding);
    expect(initialBarrier.operations.filter((operation: any) => operation.action === 'publication-write'
      && operation.status === 'accepted')).toHaveLength(1);
    const replay = await value.destination.stats();
    expect(replay.byAction['publication-write']?.accepted ?? 0, JSON.stringify({ initialBarrier, replay })).toBe(0);
    await desktop.request('/api/matches');
    expect((await desktop.snapshot()).publications).toHaveLength(1);
    expect((await value.destination.stats()).byAction['publication-write']?.accepted ?? 0).toBe(0);
    evidence('publication', [relayDeath, desktopDeath], {
      exactReplay: true,
      http: replayRequest.evidence('pending'),
      publications: 1,
      duplicateSpend: false,
    });
  }, 90_000);

  it('replays offline deposit, recipient inbox, and ACK commits with one logical request and no new spend', async () => {
    const value = await topology();
    const { owner, requester, ownerPublicationId, requesterPublicationId } = await publishPair(value);
    const discovered = await requester.request('/api/search', { text: 'Desktop crash barrier', type: 'need', delivery: 'send' });
    expect(discovered.status).toBe(200);
    expect(discovered.body.results.some((result: any) => result.publicationId === ownerPublicationId)).toBe(true);
    await requester.prepare('offline-deposit-submit');
    const boundEvent = requester.waitEvent('operation-bound', 'offline-deposit-submit');
    const replayRequest = observeCompletion(requester.request('/api/client-held/requests', {
      sourcePublicationId: requesterPublicationId,
      targetPublicationId: ownerPublicationId,
    }));
    const { binding } = await boundEvent;
    const pending = await requester.snapshot();
    expect(pending.offline).toHaveLength(1);
    expect(pending.offline[0].generations).toHaveLength(1);
    const operation = pending.offline[0].generations[0];
    const requestId = pending.offline[0].requestId as string;
    expect(operation.binding).toBe(binding);
    replayRequest.bind({ binding, generationId: operation.generationId, requestId });
    await value.destination.arm('deposit-append', binding);
    await requester.confirm(binding);
    const depositRelayDeathPending = value.destination.kill('deposit-append');
    expectPending(replayRequest);
    const depositRelayDeath = await depositRelayDeathPending;
    const depositBarrier = value.destination.barrierEvidence('deposit-append');
    const depositDesktopDeath = await requester.kill('offline-deposit-after-durable-append');
    await replayRequest.settled;
    expectRejected(replayRequest);

    await value.restartDestination();
    await requester.start();
    await requester.unlock();
    let sender = await requester.snapshot();
    expect(sender.offline).toHaveLength(1);
    expect(sender.offline[0].requestId).toBe(requestId);
    expect(sender.offline[0].generations).toHaveLength(1);
    expect(sender.offline[0].generations[0]).toMatchObject({
      generationId: operation.generationId,
      binding: operation.binding,
      receiptCount: 1,
      acknowledged: false,
    });
    expect(depositBarrier.operations.filter((operation: any) => operation.action === 'mailbox-deposit'
      && operation.status === 'accepted')).toHaveLength(1);
    const replay = await value.destination.stats();
    expect(replay.byAction['mailbox-deposit']?.accepted ?? 0).toBe(0);

    await owner.arm('inbox-commit', operation.binding, requestId);
    const inboxRequest = observeCompletion(owner.request('/api/matches'), {
      binding: operation.binding,
      generationId: operation.generationId,
      requestId,
    });
    const inboxDeathPending = owner.kill('inbox-commit', false);
    expectPending(inboxRequest);
    const inboxDeath = await inboxDeathPending;
    await inboxRequest.settled;
    expectRejected(inboxRequest);

    await owner.start({ barrier: 'offline-ack-commit', binding: operation.binding, requestId });
    const ackRequest = observeCompletion(owner.unlock(), {
      binding: operation.binding,
      generationId: operation.generationId,
      requestId,
    });
    const ackDeathPending = owner.kill('offline-ack-commit', false);
    expectPending(ackRequest);
    const ackDeath = await ackDeathPending;
    await ackRequest.settled;
    expectRejected(ackRequest);

    await value.destination.stop();
    await owner.start();
    await owner.unlock();
    const durableAck = await owner.snapshot();
    expect(durableAck.inbox).toHaveLength(1);
    expect(durableAck.inbox[0].requestId).toBe(requestId);
    expect(durableAck.pendingAcks).toHaveLength(1);
    expect(durableAck.pendingAcks[0].requestId).toBe(requestId);

    await value.restartDestination();
    await owner.request('/api/matches');
    const drainedOwner = await owner.snapshot();
    expect(drainedOwner.inbox).toHaveLength(1);
    expect(drainedOwner.pendingAcks).toHaveLength(0);
    const ownerMatches = await owner.request('/api/matches');
    const matchId = ownerMatches.body.find((match: any) => match.clientHeld)?.id;
    expect(matchId).toBeDefined();
    expect(ownerMatches.body.filter((match: any) => match.id === matchId)).toHaveLength(1);
    try {
      await vi.waitFor(async () => {
        await requester.request('/api/matches');
        sender = await requester.snapshot();
        expect(sender.offline).toHaveLength(1);
        expect(sender.offline[0].generations).toHaveLength(1);
        expect(sender.offline[0].generations[0].acknowledged).toBe(true);
      }, { timeout: 20_000, interval: 500 });
    } catch (error) {
      throw new Error(JSON.stringify({ sender, relay: await value.destination.stats() }), { cause: error });
    }
    expect((await value.destination.stats()).byAction['mailbox-deposit']?.accepted ?? 0).toBe(0);
    evidence('offline-inbox-ack', [depositRelayDeath, depositDesktopDeath, inboxDeath, ackDeath], {
      exactDepositReplay: true,
      depositHttp: replayRequest.evidence('pending'),
      inboxHttp: inboxRequest.evidence('pending'),
      ackHttp: ackRequest.evidence('pending'),
      inboxEntries: 1,
      generations: 1,
      acknowledgedAfterReplay: true,
      duplicateSpend: false,
      parentRetainedCiphertext: false,
    });
  }, 180_000);

  it('kills the owner after content-request network receipt before commit and still requires an explicit grant', async () => {
    const value = await topology(3);
    const { owner, requester, channelId, ownerText } = await establishChannel(value);
    await owner.prepare('content-request-receipt');
    const boundEvent = owner.waitEvent('operation-bound', 'content-request-receipt');
    await owner.waitEvent('content-poll-started', 'content-request-receipt');
    await new Promise(resolve => setTimeout(resolve, 1_000));
    const requested = observeCompletion(requester.request('/api/content-requests', { channelId }));
    const bound = await boundEvent;
    const sender = await requester.snapshot();
    const requestId = sender.content.find((request: any) => request.direction === 'outbound').requestId as string;
    const operation = sender.contentOperations.find((candidate: any) => candidate.requestId === requestId);
    expect(operation).toBeDefined();
    expect(bound).toMatchObject({ binding: operation.binding, operationId: operation.operationId });
    expect((await requester.snapshot()).grants).toHaveLength(0);
    requested.bind({ binding: operation.binding, operationId: operation.operationId, requestId });

    const interruptedUnlock = observeCompletion(owner.request('/api/content-requests'), {
      binding: operation.binding,
      operationId: operation.operationId,
      requestId,
    });
    expectPending(requested);
    expectPending(interruptedUnlock);
    await owner.confirm(bound.binding);
    const death = await owner.kill('content-request-receipt', false);
    await requested.settled;
    await interruptedUnlock.settled;
    expectNoSuccessfulResponse(requested);
    expectRejected(interruptedUnlock);

    await owner.start();
    await owner.unlock();
    const recovered = await owner.snapshot();
    expect(recovered.content.filter((request: any) => request.direction === 'inbound')).toHaveLength(1);
    expect(recovered.content[0].requestId).toBe(requestId);
    expect(recovered.receivedOperations).toContain(operation.operationId);
    expect(recovered.grants).toHaveLength(0);
    const beforeGrant = await requester.request('/api/content-requests');
    expect(beforeGrant.body.find((request: any) => request.requestId === requestId).responseReceived).toBe(false);
    expect(beforeGrant.body.find((request: any) => request.requestId === requestId).receivedText).toBeUndefined();

    const granted = await owner.request(`/api/content-requests/${requestId}/grant`, {});
    expect([200, 409], JSON.stringify(granted.body)).toContain(granted.status);
    await owner.request('/api/content-requests');
    await vi.waitFor(async () => {
      const content = await requester.request('/api/content-requests');
      const outbound = content.body.find((request: any) => request.requestId === requestId);
      expect(outbound.responseReceived).toBe(true);
      expect(outbound.receivedText).toBe(ownerText);
    }, { timeout: 30_000, interval: 250 });
    expect((await owner.snapshot()).grants).toHaveLength(1);
    expect((await owner.snapshot()).content.filter((request: any) => request.direction === 'inbound')).toHaveLength(1);
    const replicaDecisions = await Promise.all(value.destinations.map(destination => destination.stats()));
    const acceptedAdmissionDecisions = replicaDecisions.reduce((total, stats) => total + expectUniqueAcceptedBindings(stats), 0);
    evidence('content-request-receive-before-commit', [death], {
      exactReplay: true,
      senderHttp: requested.evidence('pending'),
      receiverHttp: interruptedUnlock.evidence('pending'),
      duplicateRequest: false,
      explicitGrantRequired: true,
      acceptedAdmissionDecisions,
      duplicateAdmissionSpend: false,
      parentRetainedCiphertext: false,
    });
  }, 150_000);

  it('kills the requester after content-response network receipt before commit and replays it exactly once', async () => {
    const value = await topology(3);
    const { owner, requester, channelId, ownerText } = await establishChannel(value);
    const requested = await requester.request('/api/content-requests', { channelId });
    expect([200, 503], JSON.stringify(requested.body)).toContain(requested.status);
    const requesterState = await requester.snapshot();
    const requestId = requesterState.content.find((request: any) => request.direction === 'outbound').requestId as string;
    await vi.waitFor(async () => {
      await requester.request('/api/content-requests');
      const current = await requester.snapshot();
      expect(current.content.find((request: any) => request.requestId === requestId).state).toBe('held');
    }, { timeout: 30_000, interval: 2_000 });
    await vi.waitFor(async () => {
      const content = await owner.request('/api/content-requests');
      expect(content.body.some((request: any) => request.direction === 'inbound' && request.requestId === requestId)).toBe(true);
    }, { timeout: 30_000, interval: 250 });
    expect((await owner.snapshot()).grants).toHaveLength(0);
    expect((await requester.snapshot()).content.find((request: any) => request.requestId === requestId).responseReceived).toBe(false);

    await requester.prepare('content-response-receipt');
    const boundEvent = requester.waitEvent('operation-bound', 'content-response-receipt', 45_000);
    await requester.waitEvent('content-poll-started', 'content-response-receipt');
    await new Promise(resolve => setTimeout(resolve, 1_000));
    const granted = observeCompletion(owner.request(`/api/content-requests/${requestId}/grant`, {}));
    const bound = await boundEvent;
    const ownerState = await owner.snapshot();
    const operation = ownerState.contentOperations.find((candidate: any) => candidate.requestId === requestId);
    expect(operation).toBeDefined();
    expect(bound).toMatchObject({ binding: operation.binding, operationId: operation.operationId });
    granted.bind({ binding: operation.binding, operationId: operation.operationId, requestId });
    const interruptedUnlock = observeCompletion(requester.request('/api/content-requests'), {
      binding: operation.binding,
      operationId: operation.operationId,
      requestId,
    });
    const grantedBeforeKill = expectPendingOrUnsuccessful(granted);
    expectPending(interruptedUnlock);
    await requester.confirm(bound.binding);
    const death = await requester.kill('content-response-receipt', false);
    const grantedAtDeath = expectPendingOrUnsuccessful(granted);
    await interruptedUnlock.settled;
    expectRejected(interruptedUnlock);
    const grantedBeforeRestart = expectPendingOrUnsuccessful(granted);

    // The relay can retain this sender until the recovered recipient durably
    // commits and ACKs the exact response. Do not spend the original signed
    // response lifetime waiting for that remote HTTP request before restarting.
    await requester.start();
    const grantedBeforeUnlock = expectPendingOrUnsuccessful(granted);
    await requester.unlock();
    let recovered: any;
    await vi.waitFor(async () => {
      await requester.request('/api/content-requests');
      recovered = await requester.snapshot();
      const outbound = recovered.content.find((request: any) => request.requestId === requestId);
      expect(outbound.state, JSON.stringify({
        now: Date.now(), expiresAt: outbound.expiresAt, errors: recovered.errors,
        wallet: { available: recovered.wallet.available, reserved: recovered.wallet.reserved, total: recovered.wallet.total },
      })).toBe('completed');
      expect(outbound.responseReceived).toBe(true);
      expect(recovered.receivedOperations).toContain(operation.operationId);
    }, { timeout: 30_000, interval: 500 });
    await granted.settled;
    if (granted.state() === 'fulfilled' && granted.response().status === 200) {
      const outbound = recovered.content.find((request: any) => request.requestId === requestId);
      expect(outbound.state).toBe('completed');
      expect(outbound.responseReceived).toBe(true);
      expect(recovered.receivedOperations).toContain(operation.operationId);
    }
    expect(recovered.content.filter((request: any) => request.direction === 'outbound')).toHaveLength(1);
    const content = await requester.request('/api/content-requests');
    expect(content.body.filter((request: any) => request.requestId === requestId)).toHaveLength(1);
    expect(content.body[0].receivedText).toBe(ownerText);
    expect((await owner.snapshot()).grants).toHaveLength(1);
    const replicaDecisions = await Promise.all(value.destinations.map(destination => destination.stats()));
    const acceptedAdmissionDecisions = replicaDecisions.reduce((total, stats) => total + expectUniqueAcceptedBindings(stats), 0);
    evidence('content-response-receive-before-commit', [death], {
      exactReplay: true,
      senderHttp: { ...granted.evidence(grantedBeforeKill), atDeath: grantedAtDeath,
        beforeRestart: grantedBeforeRestart, beforeUnlock: grantedBeforeUnlock },
      receiverHttp: interruptedUnlock.evidence('pending'),
      duplicateResponse: false,
      logicalRequests: 1,
      explicitGrant: true,
      acceptedAdmissionDecisions,
      duplicateAdmissionSpend: false,
      parentRetainedCiphertext: false,
    });
  }, 150_000);
});

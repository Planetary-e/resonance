import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});
import {
  createLeasedIndexGenerationIdV1,
  createLeasedIndexV1,
  createOfflineDiscoveryReceiptV1,
  createOriginalCommitmentV1,
  decodeUTF8,
  encodeBase64,
  generateIdentity,
  generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryAckV1,
  sign,
  type AdmissionCapabilityV2,
  type LeasedIndexV1,
} from '@resonance/core';
import { MailboxGenerationStore } from '@resonance/relay';
import {
  OfflineRequestStore,
  type OfflineRequestAdmissionReservationInputV1,
} from '../offline-request-store.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const directories: string[] = [];
const openStores: OfflineRequestStore[] = [];
const ADMISSION: AdmissionCapabilityV2 = {
  version: 2,
  kind: 'admission-capability',
  scheme: 'fixed-test-v1',
  issuer: 'community:test',
  token: 'A'.repeat(43),
  requestProof: 'B'.repeat(43),
};

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'resonance-offline-request-'));
  directories.push(directory);
  const keys = generateLeasedIndexKeyMaterialV1();
  const commitment = createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1());
  const makeIndex = (leaseSequence: number) => createLeasedIndexV1({
    leaseSequence,
    semanticRevision: 0,
    groupId: 'public',
    itemType: 'need',
    derivationId: 'fixed-v1',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(1),
    originalCommitment: commitment,
    createdAt: NOW + leaseSequence * 1_000,
    expiresAt: NOW + 7 * DAY + leaseSequence * 1_000,
  }, keys);
  const indexes = [makeIndex(0), makeIndex(1), makeIndex(2)];
  const historical = new Map(indexes.map(index => [createLeasedIndexGenerationIdV1(index), index]));
  let current = indexes[0];
  const relayIdentity = generateIdentity();
  const relay = new MailboxGenerationStore({
    directory: join(directory, 'relay'),
    relayIdentity,
    currentIndex: () => current,
    indexForGeneration: id => historical.get(id),
    verifyAdmission: () => true,
  });
  let now = NOW;
  const senderKey = randomBytes(32);
  const recipientKey = randomBytes(32);
  const sender = open(OfflineRequestStore.open({
    path: join(directory, 'sender.json'),
    encryptionKey: senderKey,
    now: () => now,
  }));
  const recipient = open(OfflineRequestStore.open({
    path: join(directory, 'recipient.json'),
    encryptionKey: recipientKey,
    now: () => now,
  }));
  for (const index of indexes) recipient.retainGeneration(index, keys);
  const selectedRelays = [relayIdentity, generateIdentity(), generateIdentity()];
  return {
    directory,
    senderKey,
    recipientKey,
    keys,
    indexes,
    relay,
    relayIdentity,
    sender,
    recipient,
    selectedRelays,
    setCurrent(index: LeasedIndexV1) { current = index; },
    setNow(value: number) { now = value; },
    now: () => now,
  };
}

function open<T extends OfflineRequestStore>(store: T): T {
  openStores.push(store);
  return store;
}

function create(fixtureValue: ReturnType<typeof fixture>, index = 0) {
  return fixtureValue.sender.createDeposit({
    index: fixtureValue.indexes[index],
    requestNonce: new Uint8Array(16).fill(11),
    payload: 'private fixed request',
    replyCapability: 'reply-capability',
    createdAt: NOW,
    expiresAt: NOW + DAY,
    admission: ADMISSION,
    selectedRelayIds: fixtureValue.selectedRelays.map(identity => identity.did),
  });
}

function createReserved(fixtureValue: ReturnType<typeof fixture>, index = 0) {
  const destinations = fixtureValue.selectedRelays.map((identity, destinationIndex) => ({
    relayId: identity.did,
    relayUrl: `ws://127.0.0.1:${41001 + destinationIndex}/`,
  }));
  const calls: OfflineRequestAdmissionReservationInputV1[] = [];
  const outboxLengths: number[] = [];
  let reservationStore = fixtureValue.sender;
  const reserveAdmission = (input: OfflineRequestAdmissionReservationInputV1) => {
    outboxLengths.push(reservationStore.listOutbox().length);
    calls.push(structuredClone(input));
    return {
      ...ADMISSION,
      token: Buffer.from(input.relayUrl).toString('base64url'),
      requestProof: input.requestBinding,
    };
  };
  const created = fixtureValue.sender.createDeposit({
    index: fixtureValue.indexes[index],
    requestNonce: new Uint8Array(16).fill(11),
    payload: 'private fixed request',
    replyCapability: 'reply-capability',
    createdAt: NOW,
    expiresAt: NOW + DAY,
    destinations,
    reserveAdmission,
  });
  return {
    created,
    destinations,
    reserveAdmission,
    calls,
    outboxLengths,
    useReservationStore(store: OfflineRequestStore) { reservationStore = store; },
  };
}

afterEach(() => {
  for (const store of openStores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('encrypted offline outbox durability', () => {
  it('persists exact encrypted deposit/admission and reopens an interrupted send as unknown', () => {
    const env = fixture();
    const created = create(env);
    const before = env.sender.retry(created.requestId, created.generationId);
    expect(before.depositBytes).toBe(created.depositBytes);
    expect(readFileSync(join(env.directory, 'sender.json'), 'utf8')).not.toContain('private fixed request');

    env.sender.beginSend(created.requestId, created.generationId);
    env.sender.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    expect(reopened.listOutbox()[0].state).toBe('outcome-unknown');
    const retried = reopened.retry(created.requestId, created.generationId);
    expect(retried.depositBytes).toBe(before.depositBytes);
    expect(retried.admission).toEqual(before.admission);
    expect(retried.transportId).not.toBe(before.transportId);
  });

  it('persists exact recovery plans before reservations and replays identical bytes after restart', () => {
    const env = fixture();
    const {
      created, destinations, reserveAdmission, calls, outboxLengths, useReservationStore,
    } = createReserved(env);
    expect(created.admission).toBeNull();
    expect(outboxLengths).toEqual([1, 1, 1]);
    expect(calls).toHaveLength(3);
    for (const [index, call] of calls.entries()) {
      expect(call.depositBytes).toBe(created.depositBytes);
      expect(parseOfflineDiscoveryDepositV1(call.depositBytes)).toEqual(call.deposit);
      expect(call.relayId).toBe(destinations[index].relayId);
      expect(call.relayUrl).toBe(destinations[index].relayUrl);
      expect(created.reservations[index].requestBinding).toBe(call.requestBinding);
    }
    expect(env.sender.listOutbox()[0].generations[0].admission).toBeNull();
    const reservationBytes = JSON.stringify(created.reservations);
    env.sender.beginSend(created.requestId, created.generationId);
    env.sender.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    const retried = reopened.retry(created.requestId, created.generationId);
    expect(JSON.stringify(retried.reservations)).toBe(reservationBytes);
    expect(retried.reservations).toEqual(created.reservations);
    expect(reopened.reservationFor(
      created.requestId,
      created.generationId,
      destinations[0].relayId,
      destinations[0].relayUrl,
    )).toEqual(created.reservations[0]);
    expect(() => reopened.reservationFor(
      created.requestId,
      created.generationId,
      destinations[1].relayId,
      destinations[0].relayUrl,
    )).toThrow('not found');
    expect(() => reopened.reservationFor(
      created.requestId,
      created.generationId,
      destinations[0].relayId,
      'ws://127.0.0.1:41999/',
    )).toThrow('not found');

    useReservationStore(reopened);
    env.setCurrent(env.indexes[1]);
    const refreshed = reopened.redeposit({
      requestId: created.requestId,
      index: env.indexes[1],
      reserveAdmission,
    });
    expect(refreshed.admission).toBeNull();
    expect(refreshed.reservations).toHaveLength(3);
    expect(refreshed.reservations[0].depositDigest).not.toBe(created.reservations[0].depositDigest);
    expect(outboxLengths.slice(3)).toEqual([1, 1, 1]);
    expect(reopened.retry(created.requestId, created.generationId).reservations).toEqual(created.reservations);
  });
  it('resumes destination failures and interrupted redeposit without recreating logical requests', () => {
    const env = fixture();
    const destinations = env.selectedRelays.map((identity, index) => ({
      relayId: identity.did,
      relayUrl: `ws://127.0.0.1:${41101 + index}/`,
    }));
    const allocations = new Map<string, AdmissionCapabilityV2>();
    const allocationCalls = new Map<string, number>();
    const attempts: string[] = [];
    let failB = true;
    const reserveAdmission = (input: OfflineRequestAdmissionReservationInputV1) => {
      attempts.push(`${input.relayUrl}\n${input.requestBinding}`);
      let capability = allocations.get(input.requestBinding);
      if (!capability) {
        allocationCalls.set(input.requestBinding, (allocationCalls.get(input.requestBinding) ?? 0) + 1);
        capability = {
          ...ADMISSION,
          token: Buffer.from(`${input.relayUrl}\n${input.requestBinding}`).toString('base64url'),
          requestProof: input.requestBinding,
        };
        allocations.set(input.requestBinding, capability);
      }
      if (failB && input.relayUrl === destinations[1].relayUrl) {
        failB = false;
        throw new Error('injected destination B failure');
      }
      return capability;
    };
    expect(() => env.sender.createDeposit({
      index: env.indexes[0],
      requestNonce: new Uint8Array(16).fill(11),
      payload: 'recover reservation progress',
      replyCapability: 'reply-capability',
      createdAt: NOW,
      expiresAt: NOW + DAY,
      destinations,
      reserveAdmission,
    })).toThrow('destination B failure');
    const interrupted = env.sender.listOutbox()[0];
    expect(interrupted.generations[0].reservations).toHaveLength(1);
    expect(interrupted.generations[0].destinations).toHaveLength(3);
    expect(() => env.sender.beginSend(interrupted.requestId, interrupted.generations[0].generationId))
      .toThrow('incomplete');
    env.sender.close();

    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    const generationId = interrupted.generations[0].generationId;
    const recovered = reopened.resumeReservations(interrupted.requestId, generationId, reserveAdmission);
    expect(recovered.reservations).toHaveLength(3);
    expect(recovered.depositBytes).toBe(interrupted.generations[0].depositBytes);
    expect(attempts.map(value => value.split('\n')[0])).toEqual([
      destinations[0].relayUrl,
      destinations[1].relayUrl,
      destinations[1].relayUrl,
      destinations[2].relayUrl,
    ]);
    expect(new Set(allocationCalls.values())).toEqual(new Set([1]));
    expect(reopened.listOutbox()).toHaveLength(1);

    failB = true;
    env.setCurrent(env.indexes[1]);
    expect(() => reopened.redeposit({
      requestId: interrupted.requestId,
      index: env.indexes[1],
      reserveAdmission,
    })).toThrow('destination B failure');
    const second = reopened.listOutbox()[0].generations[1];
    expect(second.reservations).toHaveLength(1);
    reopened.close();
    const refreshed = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    const resumedSecond = refreshed.resumeReservations(
      interrupted.requestId,
      second.generationId,
      reserveAdmission,
    );
    expect(resumedSecond.reservations).toHaveLength(3);
    expect(refreshed.listOutbox()).toHaveLength(1);
    expect(refreshed.listOutbox()[0].generations).toHaveLength(2);
    expect(resumedSecond.depositBytes).toBe(second.depositBytes);
    expect(new Set(allocationCalls.values())).toEqual(new Set([1]));
  });

  it('reuses a wallet reservation committed before an outbox persistence failure', () => {
    const env = fixture();
    const destinations = env.selectedRelays.map((identity, index) => ({
      relayId: identity.did,
      relayUrl: `ws://127.0.0.1:${41201 + index}/`,
    }));
    const allocations = new Map<string, AdmissionCapabilityV2>();
    const allocationCounts = new Map<string, number>();
    const attempts: string[] = [];
    let injected = false;
    const reserveAdmission = (input: OfflineRequestAdmissionReservationInputV1) => {
      attempts.push(input.relayUrl);
      let capability = allocations.get(input.requestBinding);
      if (!capability) {
        allocationCounts.set(input.requestBinding, (allocationCounts.get(input.requestBinding) ?? 0) + 1);
        capability = {
          ...ADMISSION,
          token: Buffer.from(input.requestBinding).toString('base64url'),
          requestProof: input.requestBinding,
        };
        allocations.set(input.requestBinding, capability);
      }
      if (!injected) {
        injected = true;
        vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('reservation snapshot failure'); });
      }
      return capability;
    };
    expect(() => env.sender.createDeposit({
      index: env.indexes[0],
      requestNonce: new Uint8Array(16).fill(11),
      payload: 'recover unwritten reservation',
      replyCapability: 'reply-capability',
      createdAt: NOW,
      expiresAt: NOW + DAY,
      destinations,
      reserveAdmission,
    })).toThrow('reservation snapshot failure');
    env.sender.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    const interrupted = reopened.listOutbox()[0];
    expect(interrupted.generations[0].reservations).toHaveLength(0);
    const recovered = reopened.resumeReservations(
      interrupted.requestId,
      interrupted.generations[0].generationId,
      reserveAdmission,
    );
    expect(recovered.reservations).toHaveLength(3);
    expect(attempts.slice(0, 2)).toEqual([destinations[0].relayUrl, destinations[0].relayUrl]);
    expect(new Set(allocationCounts.values())).toEqual(new Set([1]));
    expect(reopened.retry(interrupted.requestId, interrupted.generations[0].generationId).reservations)
      .toEqual(recovered.reservations);
  });

  it('refuses expired reservation recovery after restart without further allocation', () => {
    const env = fixture();
    const destinations = env.selectedRelays.map((identity, index) => ({
      relayId: identity.did,
      relayUrl: `ws://127.0.0.1:${41301 + index}/`,
    }));
    let allocations = 0;
    const reserveAdmission = vi.fn((input: OfflineRequestAdmissionReservationInputV1) => {
      if (input.relayUrl === destinations[1].relayUrl) throw new Error('interrupted before expiry');
      allocations++;
      return {
        ...ADMISSION,
        token: Buffer.from(input.requestBinding).toString('base64url'),
        requestProof: input.requestBinding,
      };
    });
    expect(() => env.sender.createDeposit({
      index: env.indexes[0],
      requestNonce: new Uint8Array(16).fill(11),
      payload: 'expires during recovery',
      replyCapability: 'reply-capability',
      createdAt: NOW,
      expiresAt: NOW + DAY,
      destinations,
      reserveAdmission,
    })).toThrow('interrupted before expiry');
    expect(allocations).toBe(1);
    expect(reserveAdmission).toHaveBeenCalledTimes(2);
    const interrupted = env.sender.listOutbox()[0];
    expect(interrupted.generations[0].reservations).toHaveLength(1);
    env.setNow(NOW + DAY);
    env.sender.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    expect(reopened.listOutbox()[0].state).toBe('expired');
    expect(() => reopened.resumeReservations(
      interrupted.requestId,
      interrupted.generations[0].generationId,
      reserveAdmission,
    )).toThrow('Offline request expired');
    expect(reserveAdmission).toHaveBeenCalledTimes(2);
    expect(allocations).toBe(1);
    expect(reopened.listOutbox()[0].state).toBe('expired');
    expect(reopened.listOutbox()[0].generations[0].reservations).toHaveLength(1);
    expect(reopened.listOutbox()[0].activeGenerationId).toBeNull();
  });
});

describe('stored and queued receipt evidence', () => {
  it('requires three distinct selected signed receipts for queued', () => {
    const env = fixture();
    const created = create(env);
    const deposit = env.relay.deposit(created.depositBytes, ADMISSION, NOW);
    expect(deposit.status).toBe('stored');
    expect(env.sender.recordReceipt(created.requestId, deposit.receipt!)).toBe('stored');

    for (const identity of env.selectedRelays.slice(0, 2)) {
      const receipt = createOfflineDiscoveryReceiptV1(
        parseDeposit(created.depositBytes),
        'stored',
        identity,
        NOW + 1,
      );
      expect(env.sender.recordReceipt(created.requestId, receipt)).toBe('stored');
    }
    const third = createOfflineDiscoveryReceiptV1(
      parseDeposit(created.depositBytes),
      'stored',
      env.selectedRelays[2],
      NOW + 1,
    );
    expect(env.sender.recordReceipt(created.requestId, third)).toBe('queued');
    expect(env.sender.listOutbox()[0].state).toBe('queued');
  });

  it('keeps outcome-unknown without evidence and validates receipt bindings', () => {
    const env = fixture();
    const created = create(env);
    env.sender.beginSend(created.requestId, created.generationId);
    env.sender.markOutcomeUnknown(created.requestId);
    expect(env.sender.listOutbox()[0].state).toBe('outcome-unknown');
    const receipt = createOfflineDiscoveryReceiptV1(
      parseDeposit(created.depositBytes),
      'stored',
      generateIdentity(),
      NOW + 1,
    );
    expect(() => env.sender.recordReceipt(created.requestId, receipt)).toThrow('not selected');
    expect(env.sender.listOutbox()[0].state).toBe('outcome-unknown');
  });
});

describe('recipient dedup and generation drain', () => {
  it('commits one inbox item across generations and ACKs each exact generation', () => {
    const env = fixture();
    const first = create(env);
    expect(env.relay.deposit(first.depositBytes, ADMISSION, NOW).status).toBe('stored');
    env.setCurrent(env.indexes[1]);
    const second = env.sender.redeposit({
      requestId: first.requestId,
      index: env.indexes[1],
      admission: ADMISSION,
    });
    expect(second.requestId).toBe(first.requestId);
    expect(env.relay.deposit(second.depositBytes, ADMISSION, NOW + 1_000).status).toBe('stored');

    const firstReceived = env.recipient.receive(first.depositBytes, NOW + 1_000);
    const secondReceived = env.recipient.receive(second.depositBytes, NOW + 1_000);
    expect(firstReceived.status).toBe('committed');
    expect(secondReceived.status).toBe('duplicate');
    expect(env.recipient.listInbox()).toHaveLength(1);
    expect(firstReceived.ackBytes).not.toBe(secondReceived.ackBytes);
    expect(env.recipient.receive(second.depositBytes, NOW + 1_000).ackBytes).toBe(secondReceived.ackBytes);
    expect(env.recipient.receiveMany([second.depositBytes, first.depositBytes], NOW + 1_000))
      .toHaveLength(2);
    expect(env.recipient.receiveMany([], NOW + 1_000)).toEqual([]);
    expect(env.recipient.listInbox()).toHaveLength(1);

    expect(env.relay.acknowledge(firstReceived.ackBytes, NOW + 1_000).status).toBe('acknowledged');
    expect(env.relay.fetch(env.indexes[0].mailbox.id, NOW + 1_000)).toEqual([second.depositBytes]);
    expect(env.relay.acknowledge(secondReceived.ackBytes, NOW + 1_000).status).toBe('acknowledged');
    expect(env.relay.fetch(env.indexes[0].mailbox.id, NOW + 1_000)).toEqual([]);
  });

  it('reopens an inbox commit without an ACK and retries deduplicated delivery', () => {
    const env = fixture();
    const created = create(env);
    env.relay.deposit(created.depositBytes, ADMISSION, NOW);
    const defaultRename = vi.mocked(renameSync).getMockImplementation()!;
    vi.mocked(renameSync)
      .mockImplementationOnce(defaultRename)
      .mockImplementationOnce(() => { throw new Error('injected ACK snapshot failure'); });

    expect(() => env.recipient.receive(created.depositBytes, NOW + 1)).toThrow('injected ACK snapshot failure');
    env.recipient.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'recipient.json'),
      encryptionKey: env.recipientKey,
      now: env.now,
    }));
    expect(reopened.listInbox()).toHaveLength(1);
    expect(reopened.pendingAcks()).toEqual([]);
    const redelivered = reopened.receive(created.depositBytes, NOW + 1);
    expect(redelivered.status).toBe('duplicate');
    expect(reopened.listInbox()).toHaveLength(1);
    expect(reopened.pendingAcks()).toEqual([redelivered.ackBytes]);
    expect(env.relay.acknowledge(redelivered.ackBytes, NOW + 1).status).toBe('acknowledged');
  });

  it('enforces two local generations and permits a third only after old ACK evidence', () => {
    const env = fixture();
    const first = create(env);
    env.relay.deposit(first.depositBytes, ADMISSION, NOW);
    env.setCurrent(env.indexes[1]);
    const second = env.sender.redeposit({ requestId: first.requestId, index: env.indexes[1], admission: ADMISSION });
    env.relay.deposit(second.depositBytes, ADMISSION, NOW + 1_000);
    env.setCurrent(env.indexes[2]);
    expect(() => env.sender.redeposit({
      requestId: first.requestId,
      index: env.indexes[2],
      admission: ADMISSION,
    })).toThrow('drain_required');

    const received = env.recipient.receive(first.depositBytes, NOW + 2_000);
    expect(env.relay.acknowledge(received.ackBytes, NOW + 2_000).status).toBe('acknowledged');
    env.sender.recordGenerationAck(first.requestId, received.ackBytes);
    const third = env.sender.redeposit({
      requestId: first.requestId,
      index: env.indexes[2],
      admission: ADMISSION,
    });
    expect(third.generationId).not.toBe(second.generationId);
    expect(env.relay.deposit(third.depositBytes, ADMISSION, NOW + 2_000).status).toBe('stored');
  });
  it('rejects forged publication keys without draining old generations or falsely acknowledging the latest', () => {
    const env = fixture();
    const first = create(env);
    env.relay.deposit(first.depositBytes, ADMISSION, NOW);
    env.setCurrent(env.indexes[1]);
    const second = env.sender.redeposit({ requestId: first.requestId, index: env.indexes[1], admission: ADMISSION });
    env.relay.deposit(second.depositBytes, ADMISSION, NOW + 1_000);
    const oldAck = env.recipient.receive(first.depositBytes, NOW + 2_000).ackBytes;
    const latestAck = env.recipient.receive(second.depositBytes, NOW + 2_000).ackBytes;
    const attacker = generateLeasedIndexKeyMaterialV1();
    expect(() => env.sender.recordGenerationAck(first.requestId, forgedAck(oldAck, attacker)))
      .toThrow('retained index');
    expect(() => env.sender.redeposit({
      requestId: first.requestId,
      index: env.indexes[2],
      admission: ADMISSION,
    })).toThrow('drain_required');

    env.sender.recordGenerationAck(first.requestId, oldAck);
    expect(() => env.sender.recordGenerationAck(first.requestId, forgedAck(latestAck, attacker)))
      .toThrow('retained index');
    expect(() => env.sender.recordGenerationAck(
      first.requestId,
      forgedAck(latestAck, env.keys, `mbx_${'X'.repeat(43)}`),
    )).toThrow('retained index');
    const retained = env.sender.listOutbox()[0];
    expect(retained.state).not.toBe('acknowledged');
    expect(retained.generations.at(-1)!.ackBytes).toBeNull();
    expect(env.relay.acknowledge(oldAck, NOW + 2_000).status).toBe('acknowledged');
    expect(env.relay.acknowledge(latestAck, NOW + 2_000).status).toBe('acknowledged');
  });

  it('opens legacy snapshots without indexes but refuses to record their ACKs', () => {
    const env = fixture();
    const created = create(env);
    const ackBytes = env.recipient.receive(created.depositBytes, NOW + 1).ackBytes;
    const snapshot = (env.sender as any).snapshot;
    const state = snapshot.read();
    delete state.outbox[0].generations[0].indexBytes;
    snapshot.write(state);
    env.sender.close();
    const reopened = open(OfflineRequestStore.open({
      path: join(env.directory, 'sender.json'),
      encryptionKey: env.senderKey,
      now: env.now,
    }));
    expect(() => reopened.recordGenerationAck(created.requestId, ackBytes))
      .toThrow('retained signed leased index');
    expect(reopened.listOutbox()[0].generations[0].ackBytes).toBeNull();
  });
});

describe('closed clients and immutable expiry', () => {
  it('drops delivered recipient signatures at expiry during maintenance without reopening the store', () => {
    const env = fixture();
    const created = create(env);
    const received = env.recipient.receive(created.depositBytes, NOW + 1);
    env.recipient.markAcknowledged(received.ackBytes);
    expect(env.recipient.listInbox()[0].deliveredAcks).toEqual([received.ackBytes]);
    env.setNow(NOW + DAY);
    expect(env.recipient.pendingAcks()).toEqual([]);
    expect(env.recipient.listInbox()[0].deliveredAcks).toEqual([]);
  });

  it('performs no work after close and refuses new sends at request expiry', () => {
    vi.useFakeTimers();
    const env = fixture();
    const created = create(env);
    env.sender.close();
    expect(() => env.sender.retry(created.requestId)).toThrow('closed');
    expect(() => env.recipient.close()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);

    const other = fixture();
    const otherRequest = create(other);
    other.setNow(NOW + DAY);
    expect(() => other.sender.beginSend(otherRequest.requestId, otherRequest.generationId)).toThrow('expired');
    vi.useRealTimers();
  });
});

function parseDeposit(raw: string) {
  return parseOfflineDiscoveryDepositV1(raw);
}

function forgedAck(
  raw: string,
  attacker: ReturnType<typeof generateLeasedIndexKeyMaterialV1>,
  mailboxId?: string,
): string {
  const { signature: _, ...body } = parseOfflineDiscoveryAckV1(raw);
  const forgedBody = {
    ...body,
    publicationKey: encodeBase64(attacker.signingKeyPair.publicKey),
    publicationId: attacker.publicationId,
    ...(mailboxId ? { mailboxId } : {}),
  };
  const signature = encodeBase64(sign(decodeUTF8(
    `resonance:offline-discovery-ack:v1\n${canonicalize(forgedBody)}`,
  ), attacker.signingKeyPair.secretKey));
  return serializeOfflineDiscoveryAckV1({ ...forgedBody, signature });
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => (
    `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key])}`
  )).join(',')}}`;
}

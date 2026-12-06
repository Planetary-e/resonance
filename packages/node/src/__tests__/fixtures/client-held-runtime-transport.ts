import { generateIdentity, parseContentChannelOperationV2, parseLeasedIndexOperationV1, type AckPayload, type AdmissionCapabilityV2, type Identity } from '@resonance/core';
import { LeasedIndexStore, MailboxGenerationStore } from '@resonance/relay';
import { join } from 'node:path';
import type { ClientHeldRelayDestination, ClientHeldTransportFactory } from '../../client-held-runtime.js';
import type { OfflineRequestAdmissionReservationV1 } from '../../offline-request-store.js';
import type { ClientHeldRelayClient } from '../../relay-client.js';

export const TEST_ADMISSION: AdmissionCapabilityV2 = {
  version: 2,
  kind: 'admission-capability',
  scheme: 'fixed-test-v1',
  issuer: 'community:test',
  token: 'A'.repeat(43),
  requestProof: 'B'.repeat(43),
};

interface DeferredCall {
  destination: ClientHeldRelayDestination;
  operationBytes: string;
}

export class MemoryClientHeldNetwork {
  readonly identities: Identity[];
  readonly destinations: ClientHeldRelayDestination[];
  readonly leased: LeasedIndexStore[];
  readonly mailboxes: MailboxGenerationStore[];
  readonly submits: Array<{ relayId: string; bytes: string }> = [];
  readonly deposits: Array<{ relayId: string; bytes: string; reservation: OfflineRequestAdmissionReservationV1 }> = [];
  readonly contentAcks: string[] = [];
  readonly contentSendWhilePollWaiting: boolean[] = [];
  submitCalls = 0;
  lookupCalls = 0;
  failSubmits = false;
  failLookups = false;
  failFetches = false;
  failAcks = false;
  failAckFetches = false;
  failNextDepositAfterCommit = false;
  failNextContentSend = false;
  contentAckHook?: (operationBytes: string) => void;
  private contentPollWaiting = false;
  private contentPollGate?: {
    promise: Promise<void>;
    release: () => void;
    entered: () => void;
  };
  private submitGate?: {
    call?: DeferredCall;
    promise: Promise<void>;
    release: () => void;
    entered: (call: DeferredCall) => void;
  };
  private readonly content = new Map<string, string[]>();

  constructor(readonly directory: string, readonly now: () => number, count = 3) {
    this.identities = Array.from({ length: count }, () => generateIdentity());
    this.destinations = this.identities.map((identity, index) => ({
      relayId: identity.did,
      relayUrl: `ws://127.0.0.1:${20_000 + index}/`,
    }));
    this.leased = this.identities.map(() => new LeasedIndexStore());
    this.mailboxes = this.identities.map((relayIdentity, index) => new MailboxGenerationStore({
      directory: join(directory, `memory-relay-${index}`),
      relayIdentity,
      currentIndex: (clientLeaseId, publicationId) => publicationId
        ? this.leased[index].currentByPublication(publicationId)
        : this.leased[index].currentByLease(clientLeaseId),
      authorizedIndex: clientLeaseId => this.leased[index].authorizedByLease(clientLeaseId),
      indexForGeneration: generationId => this.leased[index].byGeneration(generationId),
      verifyAdmission: () => true,
    }));
  }

  readonly transportFactory: ClientHeldTransportFactory = destination => {
    const index = this.destinations.findIndex(candidate => candidate.relayId === destination.relayId);
    if (index < 0) throw new Error('Unknown memory relay');
    let disconnected = false;
    const usable = () => {
      if (disconnected) throw new Error('disconnected');
    };
    const client = {
      connect: async () => { usable(); },
      disconnect: () => { disconnected = true; },
      submitLeasedIndexOperation: async (bytes: string): Promise<AckPayload> => {
        usable();
        this.submitCalls++;
        if (this.submitGate) {
          const gate = this.submitGate;
          gate.call = { destination, operationBytes: bytes };
          gate.entered(gate.call);
          await gate.promise;
          usable();
        }
        if (this.failSubmits) throw new Error('injected submit failure');
        this.submits.push({ relayId: destination.relayId, bytes });
        const operation = parseLeasedIndexOperationV1(bytes);
        const result = this.leased[index].apply(bytes, this.now());
        if (operation.kind === 'leased-discovery-withdrawal') this.mailboxes[index].withdraw(operation);
        return ['accepted', 'duplicate', 'terminal'].includes(result.status)
          ? { ref: operation.publicationId, status: 'ok' }
          : { ref: operation.publicationId, status: 'error', message: result.status };
      },
      lookupLeasedIndex: async (request: Parameters<ClientHeldRelayClient['lookupLeasedIndex']>[0]) => {
        usable();
        this.lookupCalls++;
        if (this.failLookups) throw new Error('injected lookup failure');
        return this.leased[index].getExactBytes(request.publicationId, request.generationId) ?? null;
      },
      searchLeasedIndexes: async (request: Parameters<ClientHeldRelayClient['searchLeasedIndexes']>[0]) => {
        usable();
        return this.leased[index].activeRecords(this.now()).filter(operation => (
          operation.groupId === request.groupId
          && operation.itemType === (request.itemType === 'need' ? 'offer' : 'need')
          && operation.fingerprint.epoch === request.fingerprintEpoch
          && operation.fingerprint.value === request.fingerprint
        )).slice(0, request.limit).map(operation => JSON.stringify(operation));
      },
      depositOfflineDiscoveryReserved: async (bytes: string, reservation: OfflineRequestAdmissionReservationV1, valid?: () => void) => {
        usable(); valid?.();
        this.deposits.push({ relayId: destination.relayId, bytes, reservation });
        const result = this.mailboxes[index].deposit(bytes, reservation.admission, this.now());
        if (this.failNextDepositAfterCommit) {
          this.failNextDepositAfterCommit = false;
          throw new Error('injected outcome-unknown deposit');
        }
        return result;
      },
      fetchOfflineDiscovery: async (request: Parameters<ClientHeldRelayClient['fetchOfflineDiscovery']>[0]) => {
        usable();
        if (this.failFetches) throw new Error('injected fetch failure');
        return this.mailboxes[index].fetch(request.mailboxId, this.now());
      },
      fetchOfflineDiscoveryAck: async (request: Parameters<ClientHeldRelayClient['fetchOfflineDiscoveryAck']>[0]) => {
        usable();
        if (this.failAckFetches) throw new Error('injected sender ACK fetch failure');
        return this.mailboxes[index].fetchAck(request, this.now());
      },
      acknowledgeOfflineDiscovery: async (bytes: string): Promise<AckPayload> => {
        usable();
        if (this.failAcks) throw new Error('injected ACK failure');
        const { parseOfflineDiscoveryAckV1 } = await import('@resonance/core');
        const ack = parseOfflineDiscoveryAckV1(bytes);
        const result = this.mailboxes[index].acknowledge(bytes, this.now());
        return ['acknowledged', 'duplicate'].includes(result.status)
          ? { ref: ack.ackId, status: 'ok' }
          : { ref: ack.ackId, status: 'error', message: result.status };
      },
      sendContentOperation: async (bytes: string, valid?: () => void): Promise<AckPayload> => {
        usable(); valid?.();
        this.contentSendWhilePollWaiting.push(this.contentPollWaiting);
        if (this.failNextContentSend) {
          this.failNextContentSend = false;
          throw new Error('injected content send failure');
        }
        const operation = parseContentChannelOperationV2(bytes);
        const key = contentKey(operation.channelId, operation.recipientRelationshipId);
        const queue = this.content.get(key) ?? [];
        if (!queue.includes(bytes)) queue.push(bytes);
        this.content.set(key, queue);
        return { ref: operation.channelId, status: 'ok' };
      },
      pollContent: async (request: Parameters<ClientHeldRelayClient['pollContent']>[0]) => {
        usable();
        if (this.contentPollGate) {
          const gate = this.contentPollGate;
          this.contentPollWaiting = true;
          gate.entered();
          await gate.promise;
          this.contentPollWaiting = false;
          usable();
        }
        const operation = this.content.get(contentKey(request.channelId, request.relationshipId))?.[0];
        if (!operation) throw new Error('poll_expired');
        return operation;
      },
      acknowledgeContentOperation: async (request: Parameters<ClientHeldRelayClient['acknowledgeContentOperation']>[0]) => {
        usable();
        const key = contentKey(request.channelId, request.relationshipId);
        const queue = this.content.get(key) ?? [];
        const operation = queue.find(bytes => parseContentChannelOperationV2(bytes).messageId === request.operationId);
        if (!operation) throw new Error('unknown_operation');
        this.contentAckHook?.(operation);
        this.contentAcks.push(request.operationId);
        this.content.set(key, queue.filter(bytes => bytes !== operation));
        return { ref: request.ackId, status: 'ok' };
      },
    };
    return client as unknown as ClientHeldRelayClient;
  };

  gateNextContentPoll(): { release: () => void; entered: Promise<void> } {
    let release!: () => void;
    let entered!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    this.contentPollGate = {
      promise,
      entered,
      release: () => {
        release();
        this.contentPollGate = undefined;
      },
    };
    return { release: this.contentPollGate.release, entered: enteredPromise };
  }

  gateNextSubmit(): { release: () => void; entered: Promise<DeferredCall> } {
    let release!: () => void;
    let entered!: (call: DeferredCall) => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const enteredPromise = new Promise<DeferredCall>(resolve => { entered = resolve; });
    this.submitGate = {
      promise,
      entered,
      release: () => {
        release();
        this.submitGate = undefined;
      },
    };
    return { release: this.submitGate.release, entered: enteredPromise };
  }
}

function contentKey(channelId: string, relationshipId: string): string {
  return `${channelId}\n${relationshipId}`;
}

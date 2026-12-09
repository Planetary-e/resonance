// Source-format serializer only. No network, runtime/store mutation, admission
// verifier, capability redemption or group authorization is exercised here.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  generateSigningKeyPair, generateIdentity, generateLeasedIndexKeyMaterialV1, createLeasedIndexV1,
  createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, createOfflineDiscoveryRequestV1,
  encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1, serializeOfflineDiscoveryDepositV1,
  createOfflineDiscoveryAckV1, verifyOfflineDiscoveryAckForDepositV1, createOfflineSyncRequestV1,
  createClientHeldRepairRequestV1, serializeLeasedIndexOperationV1, parseClientHeldFrameV1,
  createMessage, serializeMessage, OFFLINE_SYNC_FRAME_TYPE, CLIENT_HELD_REPAIR_FRAME_TYPE,
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE, type OfflineDiscoverySyncEventV1, type AdmissionCapabilityV2,
} from '../packages/core/src/index.js';
const at = 1_800_000_000_000, source = generateIdentity(), target = generateIdentity();
const keys = generateLeasedIndexKeyMaterialV1();
const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
  derivationId: 'union-wire-control', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1),
  originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
  createdAt: at, expiresAt: at + 86_400_000 }, keys);
// Syntactic representative widths only: 354-byte serialized RSA token -> 472
// base64url characters; SHA-512 request proof -> 86. This is NOT a valid token.
const admission: AdmissionCapabilityV2 = { version: 2, kind: 'admission-capability', scheme: 'privacy-pass-blind-rsa-v1',
  issuer: 'synthetic-union-cost', token: 'A'.repeat(472), requestProof: 'B'.repeat(86) };
const sender = generateSigningKeyPair();
const deposits = Array.from({ length: 8 }, () => {
  const request = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16), createdAt: at, expiresAt: at + 60_000,
    payload: 'synthetic union serializer', replyCapability: 'reply' }, index, sender);
  const deposit = createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request), request, sender);
  const ack = createOfflineDiscoveryAckV1(request, index, keys, at + 1);
  assert(verifyOfflineDiscoveryAckForDepositV1(ack, deposit, index));
  return { deposit, ack };
});
function size(kind: 'deposit' | 'ack', count: number) {
  const events: OfflineDiscoverySyncEventV1[] = deposits.slice(0, count).map(({ deposit, ack }) => kind === 'deposit'
    ? { kind, deposit, admission } : { kind, ack, deposit, admission });
  const request = createOfflineSyncRequestV1({ targetRelayId: target.did, clientLeaseId: index.clientLeaseId,
    cursor: 0, events, createdAt: at, expiresAt: at + 10_000 }, source);
  const frame = JSON.stringify({ type: OFFLINE_SYNC_FRAME_TYPE, request });
  parseClientHeldFrameV1(frame); // Original signed request/parser and event bounds only.
  const emptyReply = serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
    { kind: 'sync', events: [], nextCursor: 0, requestId: request.requestId }, target));
  const fullReply = serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
    { kind: 'sync', events, nextCursor: count, requestId: request.requestId }, target));
  return { events: count, eventJsonBytes: Buffer.byteLength(JSON.stringify(events)), requestBytes: Buffer.byteLength(frame),
    emptyReplyBytes: Buffer.byteLength(emptyReply), fullReplyBytes: Buffer.byteLength(fullReply),
    pushDataWithEmptyReply: Buffer.byteLength(frame) + Buffer.byteLength(emptyReply),
    bidirectionalFullPageData: Buffer.byteLength(frame) + Buffer.byteLength(fullReply) };
}
const cases = { deposit: [0,1,2,8].map(n => size('deposit', n)), ack: [0,1,2,8].map(n => size('ack', n)) };
const frames = cases.ack.map(row => ({ paddedAckEventsPerTransfer: row.events,
  scenarios: [1800, 16200].flatMap(seconds => [2,5,10,30].map(periodSeconds => {
    const epochs = Math.ceil(seconds / periodSeconds);
    return { seconds, periodSeconds, epochs,
      starEightTransferData: 8 * epochs * row.pushDataWithEmptyReply,
      allToAllTwentyTransferData: 20 * epochs * row.pushDataWithEmptyReply,
      eventSlotsPerEpochPerLink: row.events, fresh10sCompletionGuaranteed: false };
  })) }));
const repair = createClientHeldRepairRequestV1({ targetRelayId: target.did, operationBytes: serializeLeasedIndexOperationV1(index),
  createdAt: at, expiresAt: at + 10_000 }, source);
const repairFrame = JSON.stringify({ type: CLIENT_HELD_REPAIR_FRAME_TYPE, request: repair }); parseClientHeldFrameV1(repairFrame);
console.log(JSON.stringify({ kind: 'offline-approved-sync-wire-shape-cost', networkConnections: 0,
  validAdmissionClaimed: false, capabilitiesRedeemed: false, productionChanges: false, qualified: false,
  originalSignedDepositBytes: Buffer.byteLength(serializeOfflineDiscoveryDepositV1(deposits[0].deposit)),
  originalSignedAckBytes: Buffer.byteLength(JSON.stringify(deposits[0].ack)),
  syntacticAdmissionBytes: Buffer.byteLength(JSON.stringify(admission)), historicalIndexRepairFrameBytes: Buffer.byteLength(repairFrame),
  cases, frames, conditionalOwnerReadSavingFor334BeforeAnyCertificate: 81477296,
  minimumAckEventDeliveriesFor334AtFourPeers: 1336,
  eventDrivenAckFourPeerData: 1336 * cases.ack[1].pushDataWithEmptyReply,
  oneFrontOnlyWriteTargetAdmissionDecisions: 4,
  limits: ['Synthetic capability has only representative source-format widths; it is not valid admission and is never redeemed.',
    'Approved source and valid input parser do not prove target application, eligibility, quota, origin closure or an existing replication loop.',
    'These are direct JSON DATA bytes only; fixed cover/certificates, setup, framing, TLS, physical packets, retries and catch-up remain additional.',
    'Constant-capacity event transfer is a size/frequency scenario, not an implemented privacy-safe transport or passing workload.',
    'One-front-only accepted writes need independently valid target evidence and target admission; peer approval never waives that gate.',
    'Actual per-target/all-origin quorum signoff, cursor incarnation and group grant remain unimplemented.',
    'Eight concurrent observed-remove ACKs require eight full source-format ACK events or a separately priced new reference protocol.'],
  sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex') }, null, 2));

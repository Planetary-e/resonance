/** Local store ordering control. Relay receipt and original recipient signatures are real. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLeasedIndexV1, createOfflineDiscoveryReceiptV1, createOriginalCommitmentV1,
  generateIdentity, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1,
  parseOfflineDiscoveryDepositV1, type AdmissionCapabilityV2,
} from '../packages/core/src/index.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';

const dir = mkdtempSync(join(tmpdir(), 'early-receipt-order-'));
try {
  const keys = generateLeasedIndexKeyMaterialV1(), now = Date.now();
  const index = createLeasedIndexV1({
    leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
    derivationId: 'receipt-order', fingerprintEpoch: 'pilot-static-v1', fingerprint: randomBytes(64),
    originalCommitment: createOriginalCommitmentV1(randomBytes(32), generateOriginalCommitmentKeyV1()),
    createdAt: now - 1000, expiresAt: now + 600_000,
  }, keys);
  const relays = Array.from({ length: 5 }, () => generateIdentity());
  const senderKey = randomBytes(32);
  const openSender = (name: string) => OfflineRequestStore.open({ path: join(dir, name), encryptionKey: senderKey });
  const sender = openSender('start');
  const owner = OfflineRequestStore.open({ path: join(dir, 'owner'), encryptionKey: randomBytes(32) });
  owner.retainGeneration(index, keys);
  const admission: AdmissionCapabilityV2 = { version: 2, kind: 'admission-capability', scheme: 'fixed-test-v1',
    issuer: 'community:test', token: 'A'.repeat(43), requestProof: 'B'.repeat(43) };
  const made = sender.createDeposit({ index, admission, selectedRelayIds: relays.map(r => r.did),
    requestNonce: randomBytes(16), payload: 'receipt ordering', replyCapability: 'bounded control',
    createdAt: now, expiresAt: now + 60_000 });
  sender.beginSend(made.requestId, made.generationId);
  const deposit = parseOfflineDiscoveryDepositV1(made.depositBytes);
  const receipts = relays.map(relay => createOfflineDiscoveryReceiptV1(deposit, 'stored', relay, now));
  const { ackBytes } = owner.receive(made.depositBytes, now, { relayId: relays[0].did, relayUrl: 'wss://localhost/' });
  owner.close();
  sender.recordReceipt(made.requestId, receipts[0]);
  sender.close();

  const results = [];
  for (const order of ['ack-before-late-receipts', 'all-receipts-before-ack', 'one-confirmed-copy'] as const) {
    copyFileSync(join(dir, 'start'), join(dir, order));
    const store = openSender(order);
    if (order === 'ack-before-late-receipts') store.recordGenerationAck(made.requestId, ackBytes);
    if (order !== 'one-confirmed-copy') {
      for (const receipt of receipts.slice(1)) store.recordReceipt(made.requestId, receipt);
    }
    if (order !== 'ack-before-late-receipts') store.recordGenerationAck(made.requestId, ackBytes);
    store.close();
    const reopened = openSender(order);
    const [row] = reopened.listOutbox();
    const exactProof = row.generations[0].ackBytes === ackBytes;
    assert.equal(row.generations[0].receipts.length, order === 'one-confirmed-copy' ? 1 : 5);
    assert(exactProof);
    assert.equal(row.state, order === 'ack-before-late-receipts' ? 'queued' : 'acknowledged');
    results.push({ order, receiptsAfterReopen: row.generations[0].receipts.length, exactProof, state: row.state });
    reopened.close();
  }
  console.log(JSON.stringify({ qualified: false, results, scope: 'Original encrypted stores and signed receipts. Synthetic funding. Tests local outbox ordering only.' }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

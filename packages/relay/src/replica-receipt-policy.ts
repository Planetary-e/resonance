import { createHash } from 'node:crypto';
import { didToPublicKey, publicKeyToDid, type RelayReplicaReceiptV1 } from '@resonance/core';

/** One policy per controller, shared by outbound links and inbound volunteers. */
export class ReplicaReceiptPolicy {
  readonly requireHybrid: boolean;
  private readonly pins = new Map<string, string>();

  constructor(expectedKeys?: ReadonlyMap<string, string>) {
    const mode = process.env.RESONANCE_REPLICA_PQ;
    if (mode !== undefined && mode !== 'legacy' && mode !== 'require-hybrid') {
      throw new Error('Invalid RESONANCE_REPLICA_PQ mode');
    }
    this.requireHybrid = mode === 'require-hybrid';
    for (const [relayId, key] of expectedKeys ?? []) {
      const bytes = Buffer.from(key, 'base64');
      const edKey = didToPublicKey(relayId);
      if (edKey.length !== 32 || publicKeyToDid(edKey) !== relayId
        || bytes.length !== 1952 || bytes.toString('base64') !== key
        || !this.pin(relayId, key)) throw new Error('Invalid replica identity pin');
    }
  }

  private pin(relayId: string, key: string): boolean {
    const fingerprint = createHash('sha256').update(key).digest('hex');
    const known = this.pins.get(relayId);
    if (known !== undefined) return known === fingerprint;
    // Keep a bounded first-use cache even with rotating volunteer identities.
    if (this.pins.size >= 4096) return false;
    this.pins.set(relayId, fingerprint);
    return true;
  }

  /** Only call after signature, request and authenticated responder checks.
   * Live and restored confirmations must satisfy the same policy. */
  acceptsVerified(receipt: RelayReplicaReceiptV1): boolean {
    if (!receipt.hybridProof) return !this.requireHybrid && !this.pins.has(receipt.responderRelayId);
    return this.pin(receipt.responderRelayId, receipt.hybridProof.publicKey);
  }
}

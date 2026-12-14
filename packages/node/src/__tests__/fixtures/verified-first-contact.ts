// Application example only. Both endpoints read their own trusted local manager.
import { createHash, randomBytes } from 'node:crypto';
import {
  createHybridProof, hybridConsentTranscriptV1, verifyHybridProof,
  type HybridProof, type SigningKeyPair,
} from '@resonance/core';
import type { PairwiseChannelManagerV2 } from '@resonance/node';

const domain = 'example:verified-first-contact:disclosure:v1';

export interface PeerPin {
  readonly ed25519: Uint8Array;
  readonly mlDsa65: string;
}

function view(manager: PairwiseChannelManagerV2, id: string) {
  // A manager read validates both signed messages and the stored hybrid binding.
  const channel = manager.getByChannelId(id);
  if (channel?.status !== 'active' || !channel.offer.hybrid || !channel.accept?.hybrid
    || channel.pendingOutbound) throw new Error('Expected an idle active hybrid channel');
  const { role, offer, accept } = channel;
  const digest = createHash('sha256').update(hybridConsentTranscriptV1(offer, accept)).digest('hex');
  return { role, digest, acceptance: accept.messageId };
}

function statement(local: ReturnType<typeof view>, signer: 'initiator' | 'responder', challenge: string) {
  return Buffer.from(JSON.stringify([signer, local.digest, local.acceptance, challenge]));
}

// The signer chooses its own local relationship. Never sign a supplied digest.
export function attest(manager: PairwiseChannelManagerV2, id: string, key: SigningKeyPair, challenge: string) {
  if (!/^[0-9a-f]{64}$/.test(challenge)) throw new Error('Invalid challenge');
  const local = view(manager, id);
  return createHybridProof(domain, statement(local, local.role, challenge), key);
}

// Pins come only from independent enrollment, never from the proof or the relay.
// Remove the entry on revocation/recovery. Re-enrollment creates a new object.
export async function releaseTask(
  manager: PairwiseChannelManagerV2, id: string, pins: ReadonlyMap<string, PeerPin>,
  requestProof: (challenge: string, signal: AbortSignal) => Promise<HybridProof>, task: string,
  signal = AbortSignal.timeout(60_000),
) {
  signal.throwIfAborted();
  const pin = pins.get(id);
  if (!pin || typeof pin.mlDsa65 !== 'string') throw new Error('Missing peer binding');
  const before = view(manager, id);
  const challenge = randomBytes(32).toString('hex');
  const proof = await requestProof(challenge, signal);
  signal.throwIfAborted();
  const current = view(manager, id);
  const peer = current.role === 'initiator' ? 'responder' : 'initiator';
  if (pins.get(id) !== pin || current.role !== before.role || current.digest !== before.digest
    || current.acceptance !== before.acceptance
    || !verifyHybridProof(domain, statement(current, peer, challenge), pin.ed25519, proof, pin.mlDsa65)) {
    throw new Error('Peer verification failed');
  }
  return manager.sendDisclosure(id, task, 'specific');
}

import { getPublicKey, secretFromSeed, vrf } from '@scure/sr25519';
import nacl from 'tweetnacl';
import type { BridgeHint } from '../../core/src/bridge-discovery';

// Private to one encrypted post. Never include these fields in a directory,
// invitation, publication, mailbox frame or relay diagnostic.
export interface BridgeRotation {
  seed: Uint8Array;
  day: number;
  relayId: string;
}

interface Draw {
  day: number;
  previous: string;
  candidates: string[];
}

const context = new TextEncoder().encode('resonance/mobile/bridge-rotation/v1');

function transcript({day, previous, candidates}: Draw) {
  const ids = [...new Set(candidates)].sort();
  if (!Number.isSafeInteger(day) || day < 0 || !previous || !ids.length || ids.length > 16 ||
      ids.some(id => typeof id !== 'string' || !id || id === previous)) {
    throw new Error('Invalid bridge rotation input');
  }
  return { ids, message: new TextEncoder().encode(JSON.stringify([day, previous, ids])) };
}

export function proveBridgeChoice(seed: Uint8Array, draw: Draw) {
  const { message } = transcript(draw);
  const secret = secretFromSeed(seed);
  try {
    return { publicKey: getPublicKey(secret), proof: vrf.sign(message, secret, context) };
  } finally {
    secret.fill(0);
  }
}

// Supply the expected key and roster independently. Invalid proofs throw or
// fail verification. Only the unique output point (not the randomized proof
// scalars) contributes to the choice. Hash before reducing a compressed point.
export function verifyBridgeChoice(publicKey: Uint8Array, draw: Draw, proof: Uint8Array): string {
  const { ids, message } = transcript(draw);
  if (!vrf.verify(message, proof, publicKey, context)) throw new Error('Invalid bridge rotation proof');
  const digest = nacl.hash(proof.subarray(0, 32));
  let index = 0;
  for (const byte of digest) index = (index * 256 + byte) % ids.length;
  return ids[index];
}

export function orderBridgeHints(hints: BridgeHint[], state: BridgeRotation, day: number): BridgeHint[] {
  const candidates = hints.flatMap(h => h.relayId && h.relayId !== state.relayId ? [h.relayId] : []);
  let first = state.relayId;
  if (day > state.day && candidates.length) {
    const draw = { day, previous: state.relayId, candidates };
    const { publicKey, proof } = proveBridgeChoice(state.seed, draw);
    first = verifyBridgeChoice(publicKey, draw, proof);
  }
  // An endpoint alias gives a relay no additional votes. Keep the prior
  // identity available for outages, behind every other known alternative.
  function priority({relayId}: BridgeHint) {
    if (relayId === first) return 0;
    if (relayId === state.relayId) return 3;
    return relayId ? 1 : 2;
  }
  return hints.sort((a, b) => priority(a) - priority(b));
}

export function newBridgeSeed() {
  return crypto.getRandomValues(new Uint8Array(32));
}

// A distinct transcript for a post without a prior entry. "initial" cannot
// be an infrastructure DID. Endpoint aliases never increase a relay's weight.
export function initialBridge(hints: BridgeHint[], seed: Uint8Array, day: number) {
  const candidates = [...new Set(hints.flatMap(h => h.relayId ? [h.relayId] : []))];
  if (candidates.length < 2) return candidates[0];
  const draw = { day, previous: 'initial', candidates };
  const { publicKey, proof } = proveBridgeChoice(seed, draw);
  return verifyBridgeChoice(publicKey, draw, proof);
}

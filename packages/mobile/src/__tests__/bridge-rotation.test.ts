import { expect, it } from 'vitest';
import { initialBridge, orderBridgeHints, proveBridgeChoice, verifyBridgeChoice, type BridgeRotation } from '../bridge-rotation';
import { encryptedStorage } from '../vault';

const seed = new Uint8Array(32).fill(19);
const draw = { day: 20000, previous: 'A', candidates: ['D', 'B', 'C'] };

it('binds a stable VRF choice to a canonical set of relay identities', () => {
  const { publicKey, proof } = proveBridgeChoice(seed, draw);
  const reordered = { ...draw, candidates: ['C', 'B', 'B', 'D'] };
  const again = proveBridgeChoice(seed, reordered);
  expect(again.proof.slice(0, 32)).toEqual(proof.slice(0, 32));
  expect(verifyBridgeChoice(publicKey, reordered, proof)).toBe('B');
  expect(verifyBridgeChoice(publicKey, draw, again.proof)).toBe('B');
  expect(seed).toEqual(new Uint8Array(32).fill(19));
});

it('rejects altered proofs, wrong keys, changed context and invalid inputs', () => {
  const { publicKey, proof } = proveBridgeChoice(seed, draw);
  const other = proveBridgeChoice(new Uint8Array(32).fill(20), draw);
  expect(() => verifyBridgeChoice(other.publicKey, draw, proof)).toThrow();
  for (const index of [0, 32, 64]) {
    const changed = proof.slice();
    changed[index] ^= 1;
    expect(() => verifyBridgeChoice(publicKey, draw, changed)).toThrow();
  }
  expect(() => verifyBridgeChoice(publicKey, draw, proof.slice(0, 32))).toThrow();
  for (const change of [{day: draw.day + 1}, {previous: 'X'}, {candidates: ['B','C']},
    {candidates: []}, {candidates: ['A']}, {candidates: Array.from({length: 17}, (_, i) => String(i))}]) {
    expect(() => verifyBridgeChoice(publicKey, { ...draw, ...change }, proof)).toThrow();
  }
});

it('rotates on the next active day, after a gap, and across encrypted restarts', () => {
  let ciphertext = '';
  const vault = encryptedStorage(new Uint8Array(32).fill(37), {
    setItem: (_, value) => { ciphertext = value; }, getItem: () => ciphertext,
  });
  const hints = ['A', 'D', 'B', 'A', 'C', undefined].map((relayId, i) => ({relayId, endpoint: 'wss://b' + i + '.example/'}));
  vault.write('post', {seed, relayId:'A', day:19999});
  expect(ciphertext).not.toContain('seed');
  const state = vault.read<BridgeRotation>('post');
  const order = (day: number) => orderBridgeHints(hints.slice(), state, day).map(h => h.relayId);
  expect(order(19999)[0]).toBe('A');
  expect(order(19998)[0]).toBe('A');
  expect(order(20000)).toEqual(['B', 'D', 'C', undefined, 'A', 'A']);
  expect(order(20005)[0]).not.toBe('A');
  expect(orderBridgeHints([hints[0]], state, 20000)).toEqual([hints[0]]);
  expect(orderBridgeHints([hints[0], hints[2]], state, 20000)[0].relayId).toBe('B');
});

it('gives each signed identity one initial vote across aliases and directory changes', () => {
  const hints = ['A', 'B', 'C'].map(relayId => ({relayId, endpoint: 'wss://' + relayId + '.example/'}));
  const winner = initialBridge(hints, seed, draw.day);
  expect(initialBridge([{relayId: 'A', endpoint: 'wss://alias.example/'}, ...hints.slice().reverse()],
    seed, draw.day)).toBe(winner);
  expect(initialBridge(hints.filter(h => h.relayId !== winner), seed, draw.day)).not.toBe(winner);
  expect(initialBridge([hints[0]], seed, draw.day)).toBe('A');
  expect(initialBridge([{endpoint: 'wss://unknown.example/'}], seed, draw.day)).toBeUndefined();
});

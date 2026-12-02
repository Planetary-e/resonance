import { createLeasedIndexV1, createOriginalCommitmentV1, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1, generateRelationshipKeyMaterial, type LeasedIndexV1 } from '@resonance/core';
import { describe, expect, it } from 'vitest';
import {
  CLIENT_HELD_DESKTOP_REQUEST_KIND,
  desktopChannelMatchSimilarity,
  desktopMatchSimilarity,
  publicRelationship,
  type DesktopDiscoveryRequestV1,
} from '../client-held-session.js';

const NOW = 1_800_000_000_000;

function index(itemType: 'need' | 'offer', overrides: Partial<Parameters<typeof createLeasedIndexV1>[0]> = {}): LeasedIndexV1 {
  return createLeasedIndexV1({
    groupId: 'public',
    itemType,
    derivationId: 'desktop-match-validation',
    fingerprintEpoch: 'pilot-static-v1',
    fingerprint: new Uint8Array(64).fill(3),
    originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
    createdAt: NOW,
    expiresAt: NOW + 60_000,
    ...overrides,
  }, generateLeasedIndexKeyMaterialV1());
}

describe('desktop incoming match validation', () => {
  it('computes similarity locally from complementary active indexes', () => {
    expect(desktopMatchSimilarity(index('offer'), index('need'), NOW)).toBe(1);
  });

  it('rejects expired, wrong-scope, and same-type indexes instead of trusting the sender', () => {
    const target = index('offer');
    expect(() => desktopMatchSimilarity(target, index('need', { createdAt: NOW - 2, expiresAt: NOW - 1 }), NOW)).toThrow('scope, type, or activity');
    expect(() => desktopMatchSimilarity(target, index('need', { groupId: 'private' }), NOW)).toThrow('scope, type, or activity');
    expect(() => desktopMatchSimilarity(target, index('offer'), NOW)).toThrow('scope, type, or activity');
    expect(() => desktopMatchSimilarity(target, index('need', { fingerprintEpoch: 'other' }), NOW)).toThrow('scope, type, or activity');
  });

  it('returns the actual lower channel score when the request claims 1', () => {
    const fingerprint = new Uint8Array(64);
    fingerprint.fill(255, 0, 16);
    const request = desktopRequest(index('need', { fingerprint }), 1);
    expect(desktopChannelMatchSimilarity(index('offer', { fingerprint: new Uint8Array(64) }), request, NOW)).toBe(0.75);
  });

  it('rejects channel creation below the local 0.65 threshold', () => {
    const fingerprint = new Uint8Array(64);
    fingerprint.fill(255, 0, 24);
    const request = desktopRequest(index('need', { fingerprint }), 1);
    expect(() => desktopChannelMatchSimilarity(index('offer', { fingerprint: new Uint8Array(64) }), request, NOW))
      .toThrow('local matching threshold');
  });
});

function desktopRequest(requesterIndex: LeasedIndexV1, similarity: number): DesktopDiscoveryRequestV1 {
  return {
    version: 1,
    kind: CLIENT_HELD_DESKTOP_REQUEST_KIND,
    matchId: `match_${'M'.repeat(43)}`,
    requesterIndex,
    relationship: publicRelationship(generateRelationshipKeyMaterial()),
    similarity,
  };
}

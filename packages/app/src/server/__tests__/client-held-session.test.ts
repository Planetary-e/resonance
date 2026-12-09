import { createLeasedIndexV1, createOriginalCommitmentV1, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1, generateRelationshipKeyMaterial, type LeasedIndexV1 } from '@resonance/core';
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createOfflineDiscoveryRequestV1, generateSigningKeyPair, createLeasedIndexGenerationIdV1, createPairwiseChannelId } from '@resonance/core';
import type { ClientHeldOfflineRequestIdentity } from '@resonance/node';
import {
  CLIENT_HELD_DESKTOP_REQUEST_KIND,
  CLIENT_HELD_DESKTOP_REPLY_KIND,
  completedDesktopIntroduction,
  desktopReplyReplayGuard,
  desktopReplyCapability,
  encodeDesktopRequest,
  encodeDesktopReply,
  openClientHeldSessionState,
  type ClientHeldChannelRecord,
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


it('persists exact completed introduction evidence, preserving legacy and ambiguous fallbacks', () => {
  const root = mkdtempSync(join(tmpdir(), 'completed-desktop-introduction-'));
  const options = { path: join(root, 'session.json'), encryptionKey: randomBytes(32) };
  let state = openClientHeldSessionState(options);
  try {
    const local = index('need'), partner = index('offer');
    const localKeys = generateRelationshipKeyMaterial(), peerKeys = generateRelationshipKeyMaterial();
    const matchId = `match_${'C'.repeat(43)}`;
    const pending = { matchId, localPublicationId: local.publicationId, partnerPublicationId: partner.publicationId,
      partnerIndex: partner, localRelationshipKeys: localKeys, similarity: 1, createdAt: NOW };
    const payload = encodeDesktopRequest({ version: 1, kind: CLIENT_HELD_DESKTOP_REQUEST_KIND, matchId,
      requesterIndex: local, relationship: publicRelationship(localKeys), similarity: 1 });
    const original = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16), payload,
      replyCapability: desktopReplyCapability(matchId), createdAt: NOW, expiresAt: partner.expiresAt }, partner, generateSigningKeyPair());
    const retained: ClientHeldOfflineRequestIdentity = { requestId: original.requestId, index: partner,
      generationIds: [createLeasedIndexGenerationIdV1(partner)], payload, replyCapability: original.replyCapability,
      createdAt: NOW, expiresAt: original.expiresAt };
    const reply = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16),
      payload: encodeDesktopReply({ version: 1, kind: CLIENT_HELD_DESKTOP_REPLY_KIND, matchId,
        responderIndex: partner, relationship: publicRelationship(peerKeys) }),
      replyCapability: desktopReplyCapability(matchId), createdAt: NOW, expiresAt: local.expiresAt }, local, generateSigningKeyPair());
    const channel: ClientHeldChannelRecord = { matchId,
      channelId: createPairwiseChannelId(matchId, localKeys.relationshipId, peerKeys.relationshipId),
      localPublicationId: local.publicationId, partnerPublicationId: partner.publicationId, partnerIndex: partner,
      similarity: 1, replyPayload: null, replyIndex: null, replySent: true, active: true, createdAt: NOW };
    state.saveChannel(channel);
    expect(desktopReplyReplayGuard(state)(retained, [retained])).toBeUndefined(); // Legacy generic channel.
    expect(completedDesktopIntroduction(pending, reply, [])).toBeUndefined();
    expect(completedDesktopIntroduction(pending, reply, [retained, { ...retained, requestId: `oreq_${'X'.repeat(43)}` }])).toBeUndefined();
    const evidence = completedDesktopIntroduction(pending, reply, [retained]);
    expect(evidence?.reply.requestId).toBe(reply.requestId);
    for (const changed of [{ ...channel, channelId: `chn_${'Q'.repeat(43)}` },
      { ...channel, localPublicationId: partner.publicationId }, { ...channel, partnerPublicationId: local.publicationId }]) {
      expect(() => state.saveChannel({ ...changed, completedIntroduction: evidence })).toThrow();
    }
    state.savePending(pending);
    state.saveChannel({ ...channel, completedIntroduction: evidence });
    state.close(); state = openClientHeldSessionState(options);
    expect(state.pending(matchId)).toBeUndefined();
    const guard = desktopReplyReplayGuard(state);
    expect(guard(retained, [retained])).toEqual({ consentChannelId: channel.channelId, completedIntroduction: true });
    // Later generation ACK reconciliation does not rewrite the immutable original identity.
    const later = { ...retained, generationIds: [...retained.generationIds!, 'later-generation'] };
    expect(guard(later, [later])).toMatchObject({ completedIntroduction: true });
    for (const changed of [{ ...retained, requestId: `oreq_${'Y'.repeat(43)}` },
      { ...retained, expiresAt: retained.expiresAt - 1 }, { ...retained, index: index('offer') }]) {
      expect(() => guard(changed, [changed])).toThrow('identity changed');
    }
    expect(() => guard(retained, [retained, { ...retained, requestId: `oreq_${'Z'.repeat(43)}` }])).toThrow('identity changed');
    expect(() => state.saveChannel({ ...channel, completedIntroduction: { request: retained, reply: { ...reply, requestId: `oreq_${'W'.repeat(43)}` } } })).toThrow();
    state.setChannelActive(channel.channelId, false);
    expect(() => guard(retained, [retained])).toThrow('consent');
  } finally { state.close(); rmSync(root, { recursive: true, force: true }); }
});

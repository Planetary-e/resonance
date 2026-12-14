import { expect, it } from 'vitest';
import { createConsentOfferV2, createDeterministicMatchId, generateRelationshipKeyMaterial } from '@resonance/core';
import { portableAccept, portableFinish, portableOfferKeys } from '../../../core/src/portable-hybrid-channel';
import { acceptHybridOffer, finishHybridOffer, generateHybridOfferKeys } from '../../../node/src/hybrid-channel';
import { makePost } from '../exchange';

it.each([true, false])('agrees on the channel key across OpenSSL and mobile (mobile initiates=%s)', mobile => {
  const a = makePost('a', 'need', new Uint8Array(64), 'ws://localhost');
  const b = makePost('b', 'offer', new Uint8Array(64), 'ws://localhost');
  const alice = generateRelationshipKeyMaterial(), bob = generateRelationshipKeyMaterial();
  const match = createDeterministicMatchId(a.record.publicationId, b.record.publicationId);
  const keys = mobile ? portableOfferKeys() : generateHybridOfferKeys();
  const offer = createConsentOfferV2(match, a.record, b.record, a.keys, alice, undefined, undefined, keys.publicKey);
  const { acceptance, sharedKey } = mobile
    ? acceptHybridOffer(offer, {
      record: b.record, keys: b.keys, publicationId: b.record.publicationId, itemId: 'b',
      tombstone: null, createdAt: '', updatedAt: '',
    }, bob)
    : portableAccept(offer, b.record, b.keys, bob);
  const recovered = typeof keys.secret === 'string'
    ? finishHybridOffer(offer, acceptance, alice, keys.secret)
    : portableFinish(offer, acceptance, alice, keys.secret);
  expect(recovered).toHaveLength(32);
  expect(recovered).toEqual(sharedKey);
});

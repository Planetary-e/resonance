// Dedicated, single-purpose blind coupon for the isolated standing-watch control.
import { createHash } from 'node:crypto';
import { publicVerif, Token, TOKEN_TYPES } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionChallengeV2, createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2 } from '../packages/core/src/index.js';

const digest = (value: Uint8Array) => createHash('sha256').update(value).digest();
export async function openFixtureWakeIssuer(issuerName = 'fixture-wake-only') {
  const mode = publicVerif.BlindRSAMode.PSS;
  const key = await publicVerif.Issuer.generateKey(mode, { modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) });
  const scope = { issuer: issuerName, community: 'public', epoch: 'fixture-wake-v1' };
  const challenge = await createBlindAdmissionChallengeV2(scope);
  const challengeHash = digest(challenge.serialize());
  const keyHash = digest(await publicVerif.getPublicKeyBytes(key.publicKey));
  const issuer = new publicVerif.Issuer(mode, scope.issuer, key.privateKey, key.publicKey);
  return {
    async issue() {
      const request = await createBlindAdmissionRequestV2(scope, key.publicKey);
      return request.finalize(await issueBlindAdmissionRequestV2(issuer, request.request));
    },
    async verify(value: string) {
      try {
        const bytes = Buffer.from(value, 'base64url');
        if (bytes.length !== 354 || bytes.toString('base64url') !== value) return false;
        const token = Token.deserialize(TOKEN_TYPES.BLIND_RSA, new Uint8Array(bytes));
        return challengeHash.equals(token.authInput.challengeDigest) && keyHash.equals(token.authInput.tokenKeyId)
          && await new publicVerif.Origin(mode).verify(token, key.publicKey);
      } catch { return false; }
    },
  };
}

export async function issueFixtureWakeCoupon() {
  const issuer = await openFixtureWakeIssuer();
  return {coupon: await issuer.issue(), verify: issuer.verify};
}

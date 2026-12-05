import { publicVerif } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2, presentBlindAdmissionTokenV2, verifyBlindAdmissionTokenV2 } from '@resonance/core';
import { expect, it } from 'vitest';
import { IntegratedNativeFixtureIssuer } from '../client-held-fixture-issuer.js';

it('matches SDK issuance byte for byte and spends through the configured verifier', async () => {
  const scope = { issuer: 'native-fixture', community: 'public', epoch: 'fixture' };
  const makeKey = () => publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  });
  const keys = await makeKey();
  const native = new IntegratedNativeFixtureIssuer(scope.issuer, keys);
  const sdk = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, keys.privateKey, keys.publicKey);
  const different = await makeKey();
  const mismatch = new IntegratedNativeFixtureIssuer(scope.issuer, { privateKey: different.privateKey, publicKey: keys.publicKey });
  const blind = await createBlindAdmissionRequestV2(scope, keys.publicKey);
  const signed = await issueBlindAdmissionRequestV2(native, blind.request);
  expect(signed).toEqual(await issueBlindAdmissionRequestV2(sdk, blind.request));
  const token = await blind.finalize(signed);
  const binding = 'ab'.repeat(32);
  const cap = presentBlindAdmissionTokenV2(token, scope, 'search', binding);
  expect(await verifyBlindAdmissionTokenV2(cap, scope, 'search', binding, keys.publicKey)).toEqual(expect.any(String));
  expect(await verifyBlindAdmissionTokenV2(cap, scope, 'search', binding, different.publicKey)).toBeNull();

  const wrongKey = blind.request.slice();
  wrongKey[2] ^= 1;
  await expect(issueBlindAdmissionRequestV2(native, wrongKey)).rejects.toThrow('another issuer key');
  await expect(issueBlindAdmissionRequestV2(native, blind.request.subarray(1))).rejects.toThrow('size');
  await expect(issueBlindAdmissionRequestV2(mismatch, blind.request)).rejects.toThrow();
  for (const byte of [0, 1, 255]) {
    const input = blind.request.slice();
    input.fill(0, 3);
    if (byte === 255) input.fill(255, 3);
    else input[input.length - 1] = byte;
    if (byte === 255 || byte === 0) {
      await expect(issueBlindAdmissionRequestV2(native, input)).rejects.toThrow();
      await expect(issueBlindAdmissionRequestV2(sdk, input)).rejects.toThrow();
    } else {
      expect(await issueBlindAdmissionRequestV2(native, input)).toEqual(await issueBlindAdmissionRequestV2(sdk, input));
    }
  }
});

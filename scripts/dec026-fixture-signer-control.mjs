import { publicVerif } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2, presentBlindAdmissionTokenV2, verifyBlindAdmissionTokenV2 } from '@resonance/core';
import { timingSafeEqual } from 'node:crypto';
import { IntegratedNativeFixtureIssuer } from '../packages/eval/src/client-held-fixture-issuer.ts';

const scope = { issuer: 'dec025-integrated-configured', community: 'public', epoch: '2026-12' };
const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
  modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
});
const sdk = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, keys.privateKey, keys.publicKey);
const native = new IntegratedNativeFixtureIssuer(scope.issuer, keys);
const rows = [];
const spent = new Set();
for (let index = 0; index < 8; index++) {
  const started = performance.now();
  const blind = await createBlindAdmissionRequestV2(scope, keys.publicKey);
  const blindMs = performance.now() - started;
  const row = { first: index % 2 ? 'native' : 'sdk', blindMs };
  const signatures = {};
  for (const [label, signer] of (index % 2 ? [['native', native], ['sdk', sdk]] : [['sdk', sdk], ['native', native]])) {
    const signStart = performance.now();
    signatures[label] = await issueBlindAdmissionRequestV2(signer, blind.request);
    row[label + 'IssueMs'] = performance.now() - signStart;
  }
  if (!timingSafeEqual(signatures.sdk, signatures.native)) throw Error('Fixture signatures differ');
  const finalizeStart = performance.now();
  const token = await blind.finalize(signatures.native);
  row.finalizeMs = performance.now() - finalizeStart;
  const binding = String(index);
  const cap = presentBlindAdmissionTokenV2(token, scope, 'search', binding);
  const identifier = await verifyBlindAdmissionTokenV2(cap, scope, 'search', binding, keys.publicKey);
  if (!identifier || spent.has(identifier)) throw Error('Invalid or repeated fixture token');
  spent.add(identifier);
  rows.push(row);
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
  uniqueVerified: spent.size, rows }, null, 2));

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionRequestV2, generateSigningKeyPair, issueBlindAdmissionRequestV2 } from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createConfiguredAdmissionVerifier } from '@resonance/relay';
import { openManagedAdmissionWallet } from '../../managed-admission-wallet.js';

/** Instance-local credential issuer, verifier and two independent durable wallets for the handoff control. */
export async function createHandoffAdmission(directory: string, destinationUrl: string, allowance = 12) {
  if (!Number.isSafeInteger(allowance) || allowance < 1 || allowance > 64) throw new Error('Invalid bounded fixture allowance');
  const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  });
  const der = Buffer.from(await crypto.subtle.exportKey('spki', keys.publicKey)).toString('base64');
  const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
  const scope = { issuer: 'local-handoff-control', community: 'public', epoch: 'handoff-v1' };
  const authorityKeys = generateSigningKeyPair();
  const authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
  const now = Date.now();
  const policy = await signAdmissionPolicy({
    version: 1, kind: 'admission-policy', revision: 1, issuedAt: now - 1_000,
    expiresAt: now + 86_400_000, activeKey: admissionKeyFingerprint(issuerPublicKey),
    keys: [{
      profile: { version: 1, scope, issuerPublicKey, relayUrls: [destinationUrl] },
      notBefore: now - 1_000, issueUntil: now + 3_600_000,
      spendUntil: now + 7_200_000, retryUntil: now + 86_400_000,
    }],
  }, authority, authorityKeys.secretKey);
  const localVerifier = await createConfiguredAdmissionVerifier({
    directory: join(directory, 'spend'), authority, policy, encryptionKey: randomBytes(32), initialize: true,
  });
  const wallets: Array<Awaited<ReturnType<typeof openManagedAdmissionWallet>>> = [];
  const decisions: Record<string, number> = {};
  async function close() {
    try {
      for (const wallet of wallets) wallet.close();
      await localVerifier.drainPolicyObservations();
    } finally { localVerifier.close(); }
  }
  try {
    const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, keys.privateKey, keys.publicKey);
    for (const role of ['owner', 'requester']) {
      const wallet = await openManagedAdmissionWallet({ directory: join(directory, role), encryptionKey: randomBytes(32) });
      wallets.push(wallet);
      await wallet.installPolicy(policy, authority);
      const tokens: string[] = [];
      for (let index = 0; index < allowance; index++) {
        const request = await createBlindAdmissionRequestV2(scope, keys.publicKey);
        tokens.push(await request.finalize(await issueBlindAdmissionRequestV2(issuer, request.request)));
      }
      await wallet.importTokens(tokens);
    }
    const destinationVerifier = {
      async verifyAndSpend(...args: Parameters<typeof localVerifier.verifyAndSpend>) {
        const result = await localVerifier.verifyAndSpend(...args);
        const label = `${args[1].action}:${result.status}`;
        decisions[label] = (decisions[label] ?? 0) + 1;
        return result;
      },
    };
    return {
      destinationVerifier, receiverProvider: wallets[0].provider(), senderProvider: wallets[1].provider(),
      close, stats: () => ({ ...decisions }),
      inventory: () => wallets.map(wallet => {
        const { available, reserved, total } = wallet.status();
        return { available, reserved, total };
      }),
    };
  } catch (error) { await close(); throw error; }
}

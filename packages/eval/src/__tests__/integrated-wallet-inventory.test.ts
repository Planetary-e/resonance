import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { createAdmissionRequestBindingV2, createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2 } from '@resonance/core';
import { openManagedAdmissionWallet } from '@resonance/node';
import { expect, it, vi } from 'vitest';
import { expectedPairTokenCount, IntegratedWalletInventory } from '../client-held-integrated-fixtures.js';

it('stages the frozen allowance within both wallet limits and reconciles a lost import response', async () => {
  const count = expectedPairTokenCount(48);
  expect(count).toBe(1024);
  const inventory = new IntegratedWalletInventory(Array.from({ length: count }, (_, i) => String(i)));
  const received = new Set<string>();
  let available = 0;
  let loseResponse = false;
  const status = async () => ({ available, availableCapacity: 256, total: received.size, capacity: 4096 });
  const send = vi.fn(async (batch: string[]) => {
    const before = received.size;
    for (const token of batch) received.add(token);
    const added = received.size - before;
    available += added;
    expect(available).toBeLessThanOrEqual(256);
    if (loseResponse) {
      loseResponse = false;
      throw new Error('response lost after atomic import');
    }
    return added;
  });
  await Promise.all([inventory.refill(status, send), inventory.refill(status, send)]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(inventory.summary()).toMatchObject({ issued: 1024, confirmedImports: 256, unimported: 768 });
  await inventory.refill(status, send);
  expect(send).toHaveBeenCalledTimes(1);
  available = 128;
  loseResponse = true;
  await expect(inventory.refill(status, send)).rejects.toThrow('response lost');
  expect(received.size).toBe(384);
  await inventory.refill(status, send);
  expect(send.mock.calls[2][0]).toEqual(send.mock.calls[1][0]);
  expect(inventory.summary().confirmedImports).toBe(384);
  while (inventory.summary().unimported) {
    available = 32;
    await inventory.refill(status, send);
  }
  expect(received.size).toBe(count);
  const read = vi.fn(status);
  await inventory.refill(read, send);
  expect(read).not.toHaveBeenCalled();

  const full = new IntegratedWalletInventory(['extra']);
  const attempt = vi.fn(async () => 1);
  await full.refill(async () => ({ available: 0, availableCapacity: 256, total: 4096, capacity: 4096 }), attempt);
  expect(attempt).not.toHaveBeenCalled();
});

it('imports token 257 only after real persisted reservations and preserves their exact binding', async () => {
  const scope = { issuer: 'integrated-inventory', community: 'public', epoch: 'fixture' };
  const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  });
  const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, keys.privateKey, keys.publicKey);
  const tokens: string[] = [];
  for (let offset = 0; offset < 257; offset += 8) {
    const batch = Array.from({ length: Math.min(8, 257 - offset) }, async () => {
      const blind = await createBlindAdmissionRequestV2(scope, keys.publicKey);
      return blind.finalize(await issueBlindAdmissionRequestV2(issuer, blind.request));
    });
    tokens.push(...await Promise.all(batch));
  }
  const relayUrl = 'ws://127.0.0.1:45999/';
  const issuerDer = await crypto.subtle.exportKey('spki', keys.publicKey);
  const pem = '-----BEGIN PUBLIC KEY-----\n' + Buffer.from(issuerDer).toString('base64') + '\n-----END PUBLIC KEY-----';
  const directory = mkdtempSync(join(tmpdir(), 'dec026-staged-wallet-'));
  const options = { directory, encryptionKey: randomBytes(32) };
  let wallet = await openManagedAdmissionWallet(options);
  try {
    await wallet.configure({ version: 1, scope, issuerPublicKey: pem, relayUrls: [relayUrl] });
    const inventory = new IntegratedWalletInventory(tokens);
    const refill = () => inventory.refill(async () => wallet.status(), batch => wallet.importTokens(batch));
    await refill();
    expect(wallet.status()).toMatchObject({ available: 256, total: 256 });
    await expect(wallet.importTokens([tokens[256]])).rejects.toThrow('at most 256 available');
    const context = (index: number) => ({
      relayUrl, action: 'search' as const, requestBinding: createAdmissionRequestBindingV2('search', { index }),
    });
    const first = wallet.capabilityFor(context(0));
    for (let i = 1; i < 128; i++) wallet.capabilityFor(context(i));
    await refill();
    expect(inventory.summary()).toMatchObject({ issued: 257, confirmedImports: 257, unimported: 0 });
    wallet.close();
    wallet = await openManagedAdmissionWallet(options);
    expect(wallet.status()).toMatchObject({ available: 129, reserved: 128, total: 257 });
    expect(wallet.capabilityFor(context(0))).toEqual(first);
  } finally {
    wallet.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000); // Includes generating 257 genuine one-use tokens and 128 durable reservations.

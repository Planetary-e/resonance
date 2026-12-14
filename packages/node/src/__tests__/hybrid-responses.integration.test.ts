import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createPublicationRecord, generatePublicationKeyMaterial, hybridPublicKey, generateIdentity } from '@resonance/core';
import { createRelayClient } from '../relay-client.js';
import { loadOrCreateRelayIdentity, createRelayServer } from '@resonance/relay';

it.each([true, false])('enforces a pinned relay identity on real replies (hybrid=%s)', async hybridResponses => {
  const persistDir = mkdtempSync(join(tmpdir(), 'hybrid-response-'));
  const identity = loadOrCreateRelayIdentity(persistDir);
  const pin = { did: identity.did, mlDsa65: hybridPublicKey(identity) };
  identity.secretKey.fill(0);
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, persistDir, hybridResponses });
  try {
    await relay.start();
    const relayUrl = 'ws://127.0.0.1:' + relay.getListeningPort();
    expect(() => createRelayClient({ relayUrl, hybridResponsePins: new Map() })).toThrow('Missing hybrid');
    async function publish(key: typeof pin) {
      const client = createRelayClient({ relayUrl, hybridResponsePins: new Map([[relayUrl, key]]) });
      const now = Date.now();
      try {
        return await client.submitPublicationOperation(createPublicationRecord({
          groupId: 'public', fingerprintEpoch: 'pilot-static-v1', itemType: 'offer',
          fingerprint: new Uint8Array(64).fill(42), createdAt: now, expiresAt: now + 86_400_000,
        }, generatePublicationKeyMaterial()));
      } finally { client.disconnect(); }
    }
    await expect(publish({ ...pin, mlDsa65: hybridPublicKey(generateIdentity()) })).rejects.toThrow();
    await expect(publish({ ...pin, did: generateIdentity().did })).rejects.toThrow();
    if (hybridResponses) await expect(publish(pin)).resolves.toBeDefined();
    else await expect(publish(pin)).rejects.toThrow();
  } finally {
    await relay.stop({ graceful: false });
    rmSync(persistDir, { recursive: true, force: true });
  }
});

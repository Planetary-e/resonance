import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { generateIdentity, parseLeasedIndexOperationV1 } from '@resonance/core';
import { ClientHeldRuntime } from '../client-held-runtime.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

it.each(['current', 'legacy', 'mixed', 'lost-response', 'mismatch', 'changed-relay'] as const)(
  'uses per-relay fresh write observations with ordinary readback fallback (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'write-observation-runtime-'));
    const now = 1_800_000_000_000;
    const network = new MemoryClientHeldNetwork(join(root, 'network'), () => now, 5);
    let runtime: ClientHeldRuntime | undefined;
    try {
      runtime = await ClientHeldRuntime.start({ directory: join(root, 'client'), identity: generateIdentity(),
        now: network.now, autoSchedule: false,
        admissionWallet: { provider: () => () => structuredClone(TEST_ADMISSION) },
        transportFactory(destination, provider) {
          const client = network.transportFactory(destination, provider);
          const ordinal = network.destinations.findIndex(row => row.relayId === destination.relayId);
          return { ...client, async submitLeasedIndexOperationObserved(bytes) {
            const ack = await client.submitLeasedIndexOperation(bytes);
            if (mode === 'lost-response' && ordinal === 0) throw new Error('lost write result');
            const current = network.leased[ordinal].getExactBytes(parseLeasedIndexOperationV1(bytes).publicationId);
            return { ack, relayId: mode === 'changed-relay' && ordinal === 0 ? generateIdentity().did : destination.relayId, currentOperationBytes: mode === 'legacy' || mode === 'mixed' && ordinal === 0 ? null
              : mode === 'mismatch' && ordinal === 0 ? bytes + ' ' : current === bytes ? bytes : null };
          } };
        },
      });
      const publication = await runtime.publish({ originalBytes: new TextEncoder().encode('original'), groupId: 'public',
        itemType: 'need', derivationId: 'observation-runtime', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
        selectedRelays: network.destinations, createdAt: now, expiresAt: now + 86_400_000 });
      expect(publication.state).toBe('ready'); expect(network.submitCalls).toBe(5);
      expect(network.lookupCalls).toBe(mode === 'current' ? 5 : mode === 'legacy' ? 10 : 6);
      // Observations are call-local. A later explicit reconciliation reads all
      // independently selected destinations afresh even after all writes proved current.
      const before = network.lookupCalls;
      await runtime.runOnce();
      expect(network.lookupCalls - before).toBe(5);
    } finally { await runtime?.stop(); rmSync(root, { recursive: true, force: true }); }
  },
);

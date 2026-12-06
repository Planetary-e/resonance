import { afterEach, expect, it, vi } from 'vitest';
import { createPrivateDiscoveryRequestV1, serializePrivateDiscoveryRequestV1, parsePrivateDiscoveryRequestV1,
  createPrivateRequestV1, generateIdentity, generateRelayTransportKeyV1, openPrivateEntryRequestV1, PrivateRequestReplayCacheV1 } from '@resonance/core';
import { RateLimiter } from '@resonance/relay';
import { createPrivateOperation } from '../../../node/src/private-operation.js';

afterEach(() => vi.useRealTimers());

it('falsifies deriving the original parent10s deadline from the current15s indirect-discovery frame', async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000);
  const parent = createPrivateOperation();
  try {
    await vi.advanceTimersByTimeAsync(9_000);
    const wire = serializePrivateDiscoveryRequestV1(createPrivateDiscoveryRequestV1('wss://[::1]:19000/'));
    await vi.advanceTimersByTimeAsync(1_001);
    expect(() => parent.check()).toThrow('ten-second');
    const parsed = parsePrivateDiscoveryRequestV1(wire, Date.now());
    expect(parsed.expiresAt - parsed.createdAt).toBe(15_000);
    // The real server decoder and unchanged backend gate still accept their own
    // frame lifetime. Neither reveals that the original caller is already late.
    expect(new RateLimiter().check('transport:one-source', 'discovery')).toBe(true);
    expect(parsed.expiresAt).toBeGreaterThan(Date.now());
  } finally { parent.dispose(); }
});

it('falsifies deriving the original parent10s deadline from the current30s private envelope', async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000);
  const first = await generateRelayTransportKeyV1(generateIdentity(), Date.now());
  const second = await generateRelayTransportKeyV1(generateIdentity(), Date.now());
  const parent = createPrivateOperation();
  try {
    await vi.advanceTimersByTimeAsync(9_000);
    const exchange = await createPrivateRequestV1(Buffer.from('controlled dispatcher provenance'), first.attestation, second.attestation);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(() => parent.check()).toThrow('ten-second');
    const destination = await openPrivateEntryRequestV1(exchange.request, first, new PrivateRequestReplayCacheV1(), Date.now());
    expect(destination.expiresAt).toBe(exchange.request.expiresAt);
    expect(destination.expiresAt - Date.now()).toBe(28_999);
  } finally { parent.dispose(); }
});

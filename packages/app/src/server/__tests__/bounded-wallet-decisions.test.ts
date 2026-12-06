import { expect, it, vi } from 'vitest';
import type { ManagedAdmissionWallet } from '@resonance/node';
import { boundedWalletDecisions, observedWalletAtCleanup } from './fixtures/bounded-wallet-decisions.js';

it('counts local allocation failures without exposing a binding or changing provider results', () => {
  const empty = new Error('Admission wallet has no unreserved tokens; import more access tokens');
  const unrelated = new Error('private test detail');
  const reserve = vi.fn<ManagedAdmissionWallet['capabilityFor']>();
  const status = vi.fn<ManagedAdmissionWallet['status']>();
  const wallet = { capabilityFor: reserve, status };
  expect(observedWalletAtCleanup(wallet)).toBeNull();
  expect(status).not.toHaveBeenCalled();
  // The actual managed provider resolves wallet.capabilityFor on each dispatch.
  const provider = (...args: Parameters<typeof reserve>) => wallet.capabilityFor(...args);
  const context = { relayUrl: 'wss://private.example/', action: 'mailbox-deposit' as const, requestBinding: 'private-test-binding' };
  const baseline = boundedWalletDecisions(wallet);
  const presentation = {} as NonNullable<ReturnType<typeof reserve>>;
  reserve.mockReturnValueOnce(presentation).mockReturnValueOnce(undefined)
    .mockImplementationOnce(() => { throw empty; }).mockImplementationOnce(() => { throw unrelated; });
  expect(provider(context)).toBe(presentation);
  expect(provider(context)).toBeUndefined();
  expect(() => provider(context)).toThrow(empty);
  expect(() => provider(context)).toThrow(unrelated);
  expect(baseline.empty).toEqual({});
  const current = boundedWalletDecisions(wallet);
  expect(current).toEqual({ presentations: 1, unconfigured: 1, otherErrors: 1, empty: { 'mailbox-deposit': 1 } });
  expect(JSON.stringify(current)).not.toContain('private');
  status.mockReturnValueOnce({ available: 2, reserved: 3, total: 5 } as ReturnType<typeof status>)
    .mockImplementationOnce(() => { throw unrelated; });
  expect(observedWalletAtCleanup(wallet)).toEqual({ available: 2, reserved: 3, total: 5, allocator: current });
  expect(observedWalletAtCleanup(wallet)).toEqual({ balanceUnavailable: true, allocator: current });
  expect(reserve).toHaveBeenCalledTimes(4);
});

import { isRelayAdmissionActionV2, type RelayAdmissionActionV2 } from '@resonance/core';
import type { ManagedAdmissionWallet } from '@resonance/node';

type Wallet = Pick<ManagedAdmissionWallet, 'capabilityFor'>;
type Decisions = {
  presentations: number;
  unconfigured: number;
  otherErrors: number;
  empty: Partial<Record<RelayAdmissionActionV2, number>>;
};

const observations = new WeakMap<Wallet, Decisions>();

/** Starts with the first bounded content snapshot. Only counts decisions made by the real allocator. */
export function boundedWalletDecisions(wallet: Wallet): Decisions {
  const prior = observations.get(wallet);
  if (prior) return { ...prior, empty: { ...prior.empty } };
  const counts: Decisions = { presentations: 0, unconfigured: 0, otherErrors: 0, empty: {} };
  const reserve = wallet.capabilityFor;
  wallet.capabilityFor = function (context) {
    try {
      const result = reserve.call(this, context);
      if (result === undefined) counts.unconfigured++;
      else counts.presentations++;
      return result;
    } catch (error) {
      if (error instanceof Error && error.message === 'Admission wallet has no unreserved tokens; import more access tokens'
        && isRelayAdmissionActionV2(context.action)) {
        counts.empty[context.action] = (counts.empty[context.action] ?? 0) + 1;
      } else counts.otherErrors++;
      throw error;
    }
  };
  observations.set(wallet, counts);
  return { ...counts, empty: {} };
}

/** Snapshot at cleanup entry, before the fixture closes its session or sockets. */
export function observedWalletAtCleanup(wallet?: Pick<ManagedAdmissionWallet, 'capabilityFor' | 'status'>) {
  const counts = wallet && observations.get(wallet);
  if (!counts || !wallet) return null;
  const allocator = { ...counts, empty: { ...counts.empty } };
  try {
    const { available, reserved, total } = wallet.status();
    return { available, reserved, total, allocator };
  } catch {
    // Cleanup must remain available when the protected store has already closed.
    return { balanceUnavailable: true, allocator };
  }
}

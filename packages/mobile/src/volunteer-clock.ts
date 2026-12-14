import { MAX_LINK_CHALLENGE_LIFETIME_MS, parseRelayLinkChallengeV1 } from '../../core/src/relay-link';

// The TLS relay creates the nonce after the request leaves the phone and
// before its answer arrives. Use that interval only for this socket. Bound
// clock correction independently of the signed challenge's short lifetime.
export function volunteerClock(raw: string, sent: number, received: number, wall: number) {
  const transit = Math.ceil(received - sent);
  const issued = JSON.parse(raw)?.expiresAt - MAX_LINK_CHALLENGE_LIFETIME_MS;
  if (!Number.isSafeInteger(issued) || transit < 0 || transit >= MAX_LINK_CHALLENGE_LIFETIME_MS ||
      issued > wall + 2000) throw new Error('Relay clock outside allowed interval');
  if (issued + transit < wall - 2000) {
    // Older implementations can issue shorter challenges. Their expiry
    // provides no useful clock estimate. Retain the original local check.
    const challenge = parseRelayLinkChallengeV1(raw, wall);
    const local = (tick: number) => wall + Math.max(0, Math.floor(tick - received));
    return {challenge, earliest: local, latest: local};
  }
  const earliest = (tick: number) => issued + Math.max(0, Math.floor(tick - received));
  const latest = (tick: number) => earliest(tick) + transit;
  const challenge = parseRelayLinkChallengeV1(raw, Math.max(wall, latest(received)));
  return {challenge, earliest, latest};
}

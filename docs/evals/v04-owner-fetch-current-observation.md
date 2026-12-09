# Same-pass owner fetch/current observation

Bounded candidate for the existing post-day and startup maintenance cost blocker.
Only wire, relay and private-client changes are included here; runtime scheduling
and cross-pass policy are outside this patch.

A caller explicitly requests a current-byte observation with its existing signed,
admitted owner fetch. The relay rechecks exact owner/mailbox/current generation,
activity and quarantine after asynchronous admission, reads the actual current
stored bytes and signs their SHA-256 digest with the mailbox result. No historical
or other owner's operation is disclosed. Direct and open relays provide no proof.

Ordinary fetches retain their original result. A legacy parser may reject the
explicit extension before producing a response. The private client allows one
bounded legacy retry with the same signed request and exact admission capability,
under the original operation deadline. This transport failure disables the
optimization only for that client instance's expected relay identity; neither
route proofs nor results are cached. Every later operation makes fresh discovery
and fresh private envelope state. All attempted traffic and gate charges remain.

Acceptance includes real private TLS controls, legacy parser fallback with exact
capability reuse, no repeated probes, fresh later operations, selected relay identity,
tamper/replay, admission-time generation changes and unchanged ordinary callers.
No full workload, physical network, privacy-gate or production qualification follows.

## Ordinary-fetch authority correction

The owner/publication key, client lease, mailbox, current generation, activity and
quarantine checks apply to ordinary fetches as well as requested observations.
All are repeated after asynchronous admission, including request expiry, before
the mailbox store is read. An observation opt-in does not determine access rights.

Validation: 16 focused real TLS controls and the existing owner-pause integration
test pass together (17/17), and the root TypeScript build passes. Five ordinary
negative controls use signed wrong-mailbox/wrong-lease requests or introduce
withdrawal, quarantine or expiry during admission. All reject with zero mailbox
store reads; valid ordinary callers and legacy fallback continue to pass. The
existing paid-inbox control and four core handoff parsing controls also passed
during this candidate's compatibility review.

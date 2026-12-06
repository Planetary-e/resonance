# DEC-026 baseline-relative confirmation review

Base `aebd228`. **Verdict: the compact original-deadline confirmation merits protocol/privacy review as a selectable offline candidate.** The absence of a stronger no-ciphertext-after-unobserved-remote-revoke guarantee does not by itself reject it: the original route does not provide that guarantee either. This is not authorization to implement/enable a handshake, session, scope expansion or workload. Default routing/protocol remains untouched and no new integrated run occurred.

## Binding baseline boundary

The original client freshly validates signed descriptor/transport key and address separation in `discoverRoute` (`packages/node/src/private-relay-client.ts`). `sendTo` then prepares/encrypts the request and opens its application socket. At actual open it calls `operation.check`, its request guard, route expiry validation and the prepared admission provider's `assertCurrent`; an experimental contact scope additionally checks actual entry address and independent destination DNS there. Configured admission performs its ordinary policy observation before building the capability. No remote revocation notification channel atomically connects fresh discovery to the later application send.

At the destination (`packages/relay/src/server.ts`, private-forward handler), the discovery rate gate precedes HPKE open; the opened payload is parsed and delegated to ordinary request/admission handling before any publication commit. The admission authority can refuse after application ciphertext has arrived/decrypted. The binding K3 rule (`docs/developers/v0.4-acceptance-kpis.md`) is **no new authorization under revoked policy after effective cutoff**, including current authenticated policy on reconnect, not a global ban on ciphertext sent after an unobserved remote change. All current policy/consent/admission/reservation rules remain binding; this review does not grandfather a stale authorization or withdraw accepted deposits.

Two real trusted-WSS controls use the **unchanged original fresh-route client with no contact scope**, a synthetic request-bound admission verifier and its actual provider-current guard. They do not claim a protected policy/witness quorum or full application session lifecycle. Both produce zero committed publications:

| Causal race | Actual application DATA E / D | Destination admission | Result |
| --- | ---: | --- | --- |
| Fresh discovery fully validated; remote verifier permission changes before app socket send | 1 / 1 | Rejects | Client refuses, 5 paid discovery charges |
| Local current-permission guard withdraws at actual application socket-open | 0 / 0 | Never invoked | Client refuses before DATA, 3 paid discovery charges |

Remote ordering is asserted as fresh-route validation → remote change → entry DATA → destination DATA → admission refusal. Local ordering is socket-open withdrawal → actual-send guard refusal. Counters are relay-inbound decrypted API/DATA observations, not packet evidence; no original private text was published. The existing public runtime tests of maintenance destination guards remain separate (`packages/node/src/__tests__/mailbox-ack-maintenance.integration.test.ts`); this fixture does not substitute its provider guard for every application consent API.

The offline alternative has matched controls: a local permission/rebind/original-deadline guard prevents dispatch; an honest destination atomically rejects a revoked, used, expired or other-socket transport grant. A previously signed fresh proof remains client-valid after an unobserved remote revoke, and a dishonest authorized key holder can lie about undisclosed current state. Those are explicit passing counterexamples. Thus both paths have an observation-to-use interval; the alternative must still run ordinary destination admission after its transport proof. Transport grants carry no application authorization. This supports a baseline-relative review, **not an exact equivalence claim for a nonexistent handler**.

The original configured discovery hint has no expectedRelayId argument; the offline candidate pins its retained roster identity. That is a deliberate fail-closed scoped fingerprint constraint, not automatic availability equivalence on identity replacement. A changed signing identity/exact configured endpoint/permission cannot become a successful arbitrary cold retry. Legitimate owner-authorized rebind creates a new scope and is separately charged. The modeled hop-role checks are illustrative for the configured multi-role fixture; an operation-family contract must preserve legitimate supported roles without disclosing a new application type.

## Selectable original-deadline mode

The earlier five-second **calendar-aligned** proof window was an experimental availability restriction, not a baseline requirement. Both modes are retained; the original receipt at `aebd228` is unchanged. Current source adds the explicit offline selector:

```sh
DEC026_OFFLINE_CONFIRMATION_ORIGINAL_DEADLINE=1 node --import tsx scripts/dec026-route-confirmation-offline.ts
```

This mode expires every proof at the minimum of the **original shared ten-second operation deadline** and descriptor/key expiry. A fresh confirmation at operation age nine seconds still expires at the old deadline; it cannot start another ten-second budget. Both modes pass 74 offline controls and have the same 2,135-byte encoding scenario. The original 60-second rate windows and per-frame gate charges remain unchanged. No production flag or wire handler is added. No calendar alignment penalty is charged to the selectable original-deadline design; actual proof/dispatch latency and deadline failure probabilities remain unmeasured.

For context only, uniformly phased five-second calendar windows would reject a fixed 10/50/100/250-ms proof-to-dispatch span at 0.2/1/2/5% respectively. Those are mathematical sensitivity values, not observed network probabilities, and show why the extra calendar restriction should not be mistaken for a binding safety property.

## Conditional cold/retry envelope

The byte model retains the 69,272,124-byte frozen nominal C3 allowance and 16,244 private RPCs. The 2,135-byte confirmation leaves 34,591,184 bytes before proof TLS/IP, initial cold pairs, failures and updates. All original scope/capacity qualifications remain: 16 or 44 owner/client/age epochs are scenarios, not measured workload counts.

A **permitted pre-application mismatch** recovery scenario costs 21,948 cold-discovery stream splice + 10,254 fresh two-WSS setup/post-DATA splice + another 2,135-byte proof = **34,337 bytes** before additional transport/new policy work. This is a conservative splice scenario, not a measured new-protocol retry or certified upper bound. It assumes at most one recovery, unchanged exact operation identity/reservation and original deadline. Once application bytes have been handed off, uncertainty/idempotency and already-dispatched exact reservations remain authoritative. There is no new retry in production. Persistent revocation, unauthorized endpoint/identity replacement, late cancellation or lack of fresh admission has retry-success probability zero until separately authorized state changes; probabilities below describe only a hypothetical recoverable mismatch.

| Paid scope scenario | Additional proof transport/RPC | Maximum 34,337-byte retry scenarios | Mean independent mismatch frontier |
| --- | ---: | ---: | ---: |
| 16 epochs, 240 initial cold pairs | 0 B | 853 | 5.251% |
| 16 epochs, 240 initial cold pairs | 132 B | 791 | 4.869% |
| 44 epochs, 660 initial cold pairs | 0 B | 585 | 3.601% |
| 44 epochs, 660 initial cold pairs | 132 B | 523 | 3.220% |

These frontiers are expectations, not guarantees. For independent p=5% mismatches, the conditional probability of fitting the 16-epoch retry count is ~93.06% in the zero-additional-transport row and only ~22.88% in the 132-byte row. Correlated/active failure can force all mismatches and invalidates these assumptions. One frozen all-RPC cold-refresh case already exceeds the budget. Cover slots, independent policy/witness queries and arbitrary retries are not free allowances.

Under healthy independent uniform draws from three entries, after n calls to one destination the expected distinct entries are `3*(1-(2/3)^n)` and the chance the **next** drawn entry is unseen is `(2/3)^n`. Three calls have exact distinct-entry probabilities 1/9, 2/3, 2/9 for one/two/three entries (mean 19/9). A new age/rebind/owner epoch restarts occupancy. Draws must never be redirected to a warm pair. These are conditional occupancy identities, not an observed hit rate or assurance under adversarial failures.

If p is a hypothetical independent pre-application mismatch rate, q the probability a permitted single recovery actually succeeds within its remaining original deadline/current authority, and m private RPCs are all required by one logical operation, then conditional logical success is `(1-p*(1-q))^m`. This is not the measured mixed workload's joint distribution. Even an expected success of 0.997 gives only ~64.72% chance of at least 997 good out of 1000 under independent identical outcomes. Example p=1%, q=90%, m=3 yields 0.997003 logical success and ~64.79% chance of ≥997/1000; p=1%, q=99%, m=15 yields 0.998501 and ~93.46%. No empirical p, q, m-distribution, independence or latency estimate is supplied by the controls.

## Review decision and remaining gates

The measured compact encoding and baseline-relative races remove two reasons to dismiss the alternative without review: full discovery DATA is not a necessary wire-size lower bound, and global post-observation no-disclosure is not a demonstrated original guarantee. A bounded **offline selectable candidate** therefore merits protocol, observer/privacy and state-machine review.

Review must still establish exact actual-connection/grant binding, honest current-state semantics, stale malicious intermediary handling, no per-client retained-version/roster tag, earlier selected-peer/timing disclosure, permission/cancellation/rebind and original deadline, capacity/nonce-memory costs, conditional failure amplification, exact reservations, all existing policy/admission gates, and complete raw/header/native/packet accounting. No formal HPKE key privacy, supported deployment, 2 GiB bound, rate/deadline pass, K3/K6 qualification or ready-to-enable protocol follows. The main candidate remains untouched.

## Reproduction and retained evidence

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt DEC026_CONTACT_OUTPUT=/tmp/<fresh-baseline-races>.json ./node_modules/.bin/vitest run packages/node/src/__tests__/publication-contact-reuse.integration.test.ts
npm run build
DEC026_OFFLINE_CONFIRMATION_ORIGINAL_DEADLINE=1 node --import tsx scripts/dec026-route-confirmation-offline.ts > /tmp/<fresh-original-deadline>.json
node --import tsx scripts/dec026-route-confirmation-offline.ts > /tmp/<fresh-calendar>.json
python3 scripts/dec026-route-confirmation-review.py > /tmp/<fresh-conditional>.json
```

All 16 host WSS controls pass (7.27 seconds), root build passes, both offline modes pass 74 controls with equal byte counts, and deterministic conditional arithmetic assertions pass. Retained JSON contains sanitized counters, causal ordering, exact source/framer hashes and labeled hypothetical probabilities. No raw logs, credentials, identities, keys, nonces, grants or actual transcripts are committed.

## Marginal transport cost over the measured two-hop path

The public two-hop WSS control captured 48 IPv4 workload DATA segments and 36 IPv6 workload DATA segments. Their IP plus TCP headers were 52 and 72 bytes respectively. Its 24 IPv4 and 17 IPv6 plain ACKs used the same respective widths. The archived packet capture excludes artificial proxy back legs from these counts.

If each of the six offline confirmation frames occupies one unpadded TLS 1.3 record and one new TCP segment, four cross the IPv4 leg and two cross the IPv6 leg. With a 16-byte AEAD tag, the resulting extra cost above the 2,135-byte representation is 484 bytes per RPC if ACKs are already carried by other traffic. One extra plain ACK per proof segment raises that to 836 bytes. Either case assumes existing application records and segments absorb the grant carriers and header growth. These are explicit packetization scenarios. Future protocol traffic has yet to establish its actual framing, retransmission, ACK or recovery costs.

At 16,244 RPCs, the latter scenario adds 13,579,984 bytes. The 16-epoch model then has 15,743,680 bytes for remaining work and the 44-epoch model has 6,525,520 bytes. Those amounts fit at most 458 and 190 of the 34,337-byte recovery splices before any additional recovery transport or other unpriced work. The 100-epoch scenario exceeds the budget even without a recovery. [Input hashes, header counts and scenarios](packet-cost.json)

For the candidate with eleven coded slots per page, the frozen two-worker geometry contains 16,244 private RPCs and the eight-worker geometry contains 16,324. The latter uses 1,910 requester RPCs. With one stable metadata scope per desktop lifetime, the respective designs pay for 660 and 720 initial cold contact pairs. Under the one-extra-ACK scenario and the existing 100 MiB reserve, 6,525,520 and 3,114,560 bytes remain. The eight-worker remainder would buy at most 141 further cold bundles, or 90 full recovery splices if spent exclusively on recovery. Descriptor rotation, independent denied operations and partial-share fallbacks could consume this margin.

Three entry checks per ordinary RPC across three 60-unit entry gates require at least one entry to use 271 fixed windows in the nominal schedule and 273 in the burst schedule. Even allowing favorable partially used first and last windows, the intervening windows alone take at least 4 h 29 min and 4 h 31 min. These figures apply to the modeled 1,002 offers and are a lower bound before background work. They motivate measuring descriptor and owner-scope turnover when pricing cold traffic. They do not measure an individual request's active latency or imply that a given desktop pair lasts the entire run. [Coded schedules](../dec026-offline-sharded-pages/result.json) · [Reconstructed transport and epoch counts](packet-cost.json)

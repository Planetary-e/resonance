# DEC-026 private forwarding failure diagnosis — December 5, 2026

## Bounded contract

For the unresolved DEC-026 desktop verification failure, distinguish a destination
discovery refusal from transport failure and invalid destination input with focused
live relay controls, then one existing desktop lifecycle scenario if feasible.
Retain only opt-in fixed local failure categories, a whitelisted peer close
marker, the forwarding stage and duration. Preserve the client-visible generic refusal, destination
confidentiality, sixty-request fixed discovery windows, the ten-second private
deadline and all qualification stop rules. No workload, session or retry-policy
change is authorized by this diagnostic slice. Record controls separately from
causal attribution to any desktop run; earlier logs without correlated events
cannot establish the cause of the earlier verification failure.

## Proven control results

A live entry and destination completed a private publication. One descriptor
contact and that forward charged two discovery units at the destination. A
further 58 direct descriptor contacts from the same IP filled its default
sixty-unit fixed window. The next direct contact was refused, and a fresh private
publication then reached the entry but returned the generic
`1011 private_forward_failed`. No additional publication was stored. This control
establishes destination discovery exhaustion as one real cause of that generic
failure. It does not attribute the earlier desktop verification failure.

Fresh real relay controls distinguish invalid inner input from a failed
connection. The diagnostic hook reports only fixed categories and numeric
elapsed time. It preserves generic client-visible failures, omits all endpoint,
relay, request and payload data, maps arbitrary peer codes/reasons to `other`,
and ignores observer exceptions. Socket closure and promise resolution start
before the observer runs. `RelayConfig.privateForwardDiagnostic` is explicit
opt-in; ordinary operation adds no forwarding timing log or observer event.
A peer's `forward-refused` marker remains an observation rather than verified
rate-limit evidence.

## One bounded desktop diagnostic

The existing first desktop lifecycle scenario failed after 122.87 seconds at a
content-grant assertion. Its error reported indirect destination discovery
refusal where the assertion expected `counterparty_offline`. This happened
before restart, clock advance and paused-publication verification; those later
steps were not validated.

An owner `content-poll` started at 12:52:53.454 UTC and failed at
12:52:54.026 with the generic forwarding failure. The entry observed a
`private_forward_rejected` close marker at 12:52:54.019, with one millisecond
inside its forwarding stage. The only other recorded entry failures were client
cancellations. No independent destination gate event was retained. The marker
and timestamps distinguish this current content-poll failure from transport
connect failure; they cannot establish the historical verification cause or
independently authenticate the peer's explanation.

The [sanitized local run evidence](../handover/2026-12-05/private-forward-diagnosis.json)
contains only evaluator labels and numeric measurements. The run used disposable
local logging before the final opt-in narrowing; its instrumentation naming is
recorded as a limitation. The temporary desktop trace was removed. The separate
`/tmp/dec026-isolated-suite.log` and `/tmp/dec026-renew-desktop.log` describe
different runs: their events cannot be joined to prove the earlier cause.

## Validation and remaining work

The candidate is based on `0c413db`. Source SHA-256 values before final
validation are:

| File | SHA-256 |
| --- | --- |
| `packages/relay/src/server.ts` | `bc092c6a29ce6e2bd20e7d95a0fd2eea4b7342146c75b6d4ec2d030f404d771f` |
| `packages/relay/src/index.ts` | `49f7f7117ee30d7307a86fa0def9680ded16f4a05dd58d13948cc731944088b1` |
| `packages/relay/src/__tests__/private-forward-failure.integration.test.ts` | `d91cc421207bdd099143dda5cfbcf6528e8185f21d46351bdcd876d3a32e8a99` |
| `package-lock.json` (unchanged) | `dd0c98cd79b9e7266c618498e2ab15289cac460da7829c87c8cede9f1a454041` |

Node was `v24.19.0` on local macOS. Locked dependency versions were reused from
the archived baseline; all `@resonance/*` workspace links resolve into this
checkout, and the archived `package-lock.json` has the same SHA-256. Validation:

- `npm run build`: PASS.
- Frozen final affected suite: 34/34 tests across five files PASS, 61.16 seconds,
  with `NODE_EXTRA_CA_CERTS` set to the relay fixture CA and `--maxWorkers=1`.
  Files: `private-forward-failure.integration.test.ts`,
  `private-forward.integration.test.ts`, `private-reply-mix.integration.test.ts`,
  `client-held-owner-pause.integration.test.ts`, and
  `private-relay-client.integration.test.ts`.
- The six new live controls cover default discovery exhaustion, invalid inner
  input, connection failure, opt-in absence, observer failure and cleanup order,
  and arbitrary peer close data.
- A prior suite begun before the observer-order correction retained the earlier
  server module and failed the new order assertion (33/34). The frozen final run
  above includes the correction and passed. No implementation changed afterward.
- `git diff --check`: PASS. The desktop fixture has no remaining diff.

Review narrowed the original instrumentation to explicit opt-in, fixed peer
markers and cleanup-before-callback behavior. The final suite validates those
corrections.
The forwarding evidence gap is bounded; the desktop recovery failure is not
fixed. A future attribution run needs independently observed destination refusal
and a correlated verification attempt. No new lifecycle run, DEC-026 workload,
forecast, session prototype, threshold change or qualification claim follows.

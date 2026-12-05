# Offline-only pre-upgrade evidence supplement

The frozen `16fa74e` run remains **zero supported sockets and four unknown sockets** under this supplement. Its physical proof still passes all 1,774 directions at 8,150,927 workload IP bytes. Four exact oriented tuple/role matches are unique in the observed whole capture, but the run contains no retained capture/ownership brackets. The asymmetric fourth candidate also has no explicit server protocol state. **The historical relay semantic ledger remains invalid.** This implementation changes neither that validator nor any historical result. [Safe historical reduction](16fa74e.json)

The classifier is an independently invoked Python script, not a production or live evaluation gate. It always emits `fullSemanticPass: false`, `qualificationEligible: false` and a partial component scope. A supported socket proves only the narrow zero-application-DATA transport classification under all stated prerequisites. It does not erase TLS, HTTP upgrade, WebSocket controls, failed setup or any physical bytes, and never reports application/admission success or K6 acceptance.

## Required proof

Before considering a socket, the unchanged native-bracket/FIN/ACK/reset proof must independently replay the complete header capture against every native/exported connection: zero kernel drops, header-only loopback records, exact counts, original API/native byte checks, closed lifetimes, one-to-one mappings and every observed direction consumed. A passing flag supplied in a file is insufficient. Failure returns an unqualified physical-prerequisite result and no socket support.

Positive supplemental classification additionally requires SHA-256-bound input files and the prospective capture/ownership record. Six ordered marker pairs retain Linux monotonic microseconds and Unix wall microseconds: collector ready, before evaluator spawn, after spawn, owned closure observation, before collector stop and after collector stop. Complete endpoint lifetimes must start after the before-spawn marker and end before owned closure, in both recorded clocks. The packet record interval must lie inside collection. A regressed clock or unknown/malformed/missing sidecar remains partial; the independent physical proof is still returned.

The sidecar must independently record the supervisor PID 1 and the same positive collector PID, with exactly those two unique live PIDs, at both namespace censuses. Both require `dedicatedV2Root: true`, integer `kernelTasks: 2` and a recognized live collector state checked after that counter. The cgroup task counter closes the process-iteration fork/exit race; a procfs scan or sampled zero alone is insufficient. Every registered desktop and relay must be stopped with available evidence, every desktop registered at creation, cleanup joined, and the evaluator PID plus all child PIDs positive, unique and distinct from supervisor/collector. The registered/closed count and independent process-memory final-live/error checks must agree. Parent-owned producer changes `54e7e11`, `5cfaafb` and `22735f9` supply this prospective schema. The isolated namespace, trusted supervisor/collector and correct source/provenance remain explicit trust boundaries.

The v1 classifier handles a desktop-client front socket and its proxy-back server socket. It requires exact tuple orientation for that role, one export per side, distinct front/back tuples, exactly one closed kernel lifetime for **each tuple over the entire capture**, correct TCP initiators, and exactly one observer group per role/tuple. A reused tuple, duplicate observer, cross-owner identifier collision, missing endpoint, changed socket, sequence gap or duplicate lifecycle remains unknown. Only fixed process-local ordinals and boolean attestation presence leave memory; original observer IDs and all digests stay private.

Both endpoints must positively attest a real connected socket, the correct client/server source, TLS transport, valid ordered monotonic/wall lifetimes and actual closure. For the three pre-TLS cases, both must have no established TLS/HTTP/upgrade/WebSocket and no raw/inner application event. For the asymmetric case, the client must have authorized TLS but no observed upgrade or established WebSocket; the independently linked server must attest TLS, HTTP, upgrade, established WebSocket and actual close. The server wire oracle must be **valid and finalized**, with zero sent/received DATA messages, zero DATA payload bytes and empty occurrence digests. Source `prepareDiagnosticWire` sets valid only after both hooks, close and `parser.finish`; finish rejects partial headers, payload and fragments. Zero completed messages alone is not proof. A zero-length DATA message still counts as a message. WebSocket controls may exist and remain charged.

No application payload is parsed or decrypted, and no new identifier, protocol message, routing behavior, timer or traffic schedule is introduced.

## What the frozen run actually contains

The three pre-TLS candidates have valid, connected client and server protocol records, zero raw/inner events and contiguous process-local terminal/lifecycle sequences. Their client closes precede the proxy's JavaScript accept callback. That timing inversion is retained; the supplement does not substitute an arbitrary tolerance. Whole-run singleton tuple identity is a stronger **conditional** join, requiring the missing outer ownership proof before support.

The fourth client reports authorized TLS and no established WebSocket. Its server wire oracle is already positively complete with zero DATA, including no unfinished frame. Its ordinary server lifecycle lacks a protocol object, so it cannot attest the required connected/upgrade/close chain. Absence of that record cannot be repaired by tuple equality or by the zero message count. The new server observer hook supplies the missing prospective record from the actual accepted socket identity and linked TLS wrapper.

Running the same supplement on the retained earlier inputs preserves their failures: `290ef71` fails the physical prerequisite with its unexplained coverage gap; the sanitized `73f433a` physical archive reproduces physical closure but lacks the required observer/capture ownership inputs. Neither gains socket support. [Earlier failure](290ef71.json) · [Earlier physical archive](73f433a.json)

## Prospective instrumentation, separate from the classifier

Commit `7c68729` adds only the capture-bound recorder and five offline controls. The parent owns runner-main integration. An incomplete ownership census can still retain actual marker values with `complete: false`; it cannot become a positive proof. Capture-bound serialization failure must not prevent the original physical report from being written.

Commit `12fbe6c` adds an observer-only link from `observeServerProtocol` to the original accepted socket. `linked(socket)` uses the existing raw socket / TLS-parent WeakMap identity, never tuple equality. The relay WebSocket lifecycle waits for that original socket's close before reading connected/TLS/HTTP/upgrade/WebSocket/close state. There is one bounded close consumer, callback errors remain isolated, and absent observers install nothing. The lifecycle contains only fixed protocol labels, booleans and timing, alongside the existing wire summary. No source key or external identifier is added. Core and relay type checks plus eight pure event/parser controls passed. These tests create no sockets or listeners.

This hook is prospective and requires independent review before live use. It does not expand the accepted cases in `reconcileIntegratedSemanticLedger` or change `classifyPreUpgrade`. A positive offline component result must remain a separate result even after the hook is used.

## Offline controls and reproduction

The public input model keeps only four selected native/header lifetimes and whitelisted zero-DATA protocol events, removes identifiers/digests/close codes and renames process-local observers to synthetic control labels. Its root PIDs and positive ownership sidecars are fabricated test inputs. A further asymmetric server record is fabricated only inside its positive unit test. **None is a historical attestation.** The fixture contains original private-file provenance hashes and is used only to test the logical classifier and negative predicates.

With fabricated complete ownership bounds, three pre-TLS model cases support the narrow classification while the missing server state remains unknown. Adding a separately fabricated correct server protocol state permits the fourth model case. Negative controls cover native/capture changes, drops/gaps, missing namespace/cgroup proof, orphan/task counts, collector change/death, non-PID-1 supervisor, missing/duplicate root identities, bounds/hash/clock errors, disconnected endpoints, role reversal, duplicate owners/sequences/lifecycles, tuple reuse, raw DATA, partial frames, missing server records and observer loss. The tuple-reuse predicate is also tested independently with a deliberately duplicated tracker lifetime; that test is not a new real socket trace.

```sh
python3 -m unittest discover -s packages/eval/scripts -p 'test_preupgrade*.py' -v
./node_modules/.bin/vitest run packages/eval/src/__tests__/server-protocol-link.offline.test.ts
./node_modules/.bin/tsc -b packages/core packages/relay --pretty false
```

Replay the actual frozen inputs without creating sockets:

```sh
python3 packages/eval/scripts/preupgrade_supplement.py PRIVATE_RUN --output SAFE_REDUCTION.json
```

For a prospective run, add `--bounds PRIVATE_RUN/capture-ownership-bounds.json`. Missing/unreadable/malformed sidecars retain physical evidence and unknown component status. The script publishes only fixed reasons, local ordinals, booleans, numeric counts and whole-file SHA-256 provenance. Raw inputs, source keys, application credentials and observer digests must remain private. [Validation receipt](checks.json)

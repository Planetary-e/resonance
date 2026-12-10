# DEC-026 bounded compiled-launch memory control

Status: reduced real launch behavior only; not qualification, a workload replay, or a release-default change.

The candidate deploys existing `npm run build` JavaScript at the same logical source-relative paths and changes package entry metadata from `.ts` to `.js`. It does not tree-shake, replace authentication, alter admission, share application processes/stores/keys, force GC, or clear caches. The original fixture still imports the actual app `start` entry point; the relay fixture still creates the real configured server. The third-party installed closure is identical. The existing production sidecar script also builds JavaScript, but this experiment does **not** claim to test that bundled sidecar artifact.

Each arm starts one independent entry relay, one configured destination relay, an owner desktop and a requester desktop. Tests cover unauthenticated API rejection, fresh independent identities and stores, init/unlock, signed policy installation, real blind-token import, real private WSS search with accepted destination admission, lock/token revocation, and reopening the same encrypted identity. The comparison order is tsx/compiled/compiled/tsx. Owner has 64 tokens; requester has 256. The unchanged fixed-embedding fixture is used in both arms: real embedding model weights and activation cost are absent, while password derivation remains actual Argon2id (64 MiB, three iterations).

The original 1,024-token attempt failed at `POST /api/admission-wallet/import`, HTTP 409. It issued batches of 64: owner 64 accepted, requester four batches/256 accepted, fifth batch failed before any search. The existing evaluator estimates 1,024 for a 48-operation pair, while the actual wallet caps **available** tokens at 256 (history capacity is separately 4,096). This is an independent setup incompatibility, not a compiled-launch regression. The retained failure log lacks a final receipt/source manifest; counts follow the frozen sequential control and failure location. The corrected 256-token runs prospectively assert rejection of one additional valid token with the exact capacity error, without importing or spending it. No capacity or refill policy was changed.

## Measurement boundary

Linux arm64 Node v24.19.0, dependency image `sha256:afb46bb5f8aab1098e625214ef31fbd36143274a34bebad711f9bdc78a75f96c`. Source archive base and script hashes are retained in `source.json` and the final receipt. The image's old `.git` identity is not the deployed source identity. The source archive replaces packages/scripts, verifies the image's lockfile byte-for-byte, and runs the root build. No dependency installation or external network is used.

The 50 ms procfs sampler runs from before child creation through shutdown. It sums actual child RSS and observed descendants, retaining PID birth identity; controller RSS is separately shown. Worker threads reside within process RSS. Short-lived unobserved descendants and between-sample peaks remain unmeasured; maximum observed sampling gap and errors are retained. The asynchronous controller's cryptographic work can delay sampling. Per-role high waters are separate maxima, not a simultaneous total. No forced GC or cooldown normalization is applied. Owner/requester initialization is sequential in this reduced control, unlike possible concurrent evaluator warmup; peak overlap is not transferable.

The exploratory 64/64 run is retained unchanged. Its `candidate` field is the dependency image's old git identity, not its deployed code; actual source base was `6c5634b`. It also stopped sampling before child shutdown. Use it only as preliminary behavior/directional evidence; use the final ABBA receipt for the forecast.

## Scaling interpretation

The forecast multiplies each observed checkpoint's role unit by 3 entries + 5 destinations + 8 owners + 8 requesters. This is a **conditional additive scenario**, not an actual 24-process launch, guaranteed lower bound, or proof of general architecture infeasibility. It excludes the real integrated evaluator parent, resident publications, larger relay stores, workload overlap, real embedding model, and unobserved peaks. The reduced controller is reported but not substituted for the integrated evaluator parent. Frozen eight-relay-plus-parent 1,446,617,088 B belongs to a different state and cannot simply be replaced by the reduced relay measurement.

A feasible design must satisfy `3 E + 5 D + 8 O + 8 R + P <= 2,147,483,648` at every relevant measured instant, including startup, derivation and first real use. Passing READY alone would be insufficient. No workload, rate, deadline, acceptance threshold or denominator changed here.

## Observed results and conditional forecast

All four arms passed the seven behavior/control categories and the root build passed. Sampling errors were zero; maximum gaps were 262–287 ms. RSS values include observed loader helpers. Natural tsx cache warming reduced the final baseline arm substantially; no cache intervention occurred.

| Launch arm | 24-process READY scenario, no parent | Configured/unlocked scenario, no parent | Actual reduced observed peak, with controller |
| --- | ---: | ---: | ---: |
| tsx 0 | 4,950,237,184 B | 6,617,919,488 B | 1,244,483,584 B |
| compiled 1 | 2,521,358,336 B | 4,331,843,584 B | 908,955,648 B |
| compiled 2 | 2,524,565,504 B | 4,409,761,792 B | 958,304,256 B |
| tsx 3 | 3,351,224,320 B | 5,311,283,200 B | 1,006,780,416 B |

Compiled desktop READY units were 101,953,536–103,911,424 B; relay READY units were 108,867,584–109,940,736 B, with zero observed loader helpers. Configured/unlocked desktops were 210,821,120–225,689,600 B. After the first real private search, requester RSS fell to 146,247,680–149,135,360 B while owner remained 212,361,216–225,689,600 B; deferred costs and GC timing matter.

This candidate saves substantial launch memory but its conditional READY scenario still exceeds 2 GiB by 373,874,688–377,081,856 B **before** the evaluator parent. It therefore is not a sufficient passing design. With the measured compiled READY relay footprint held fixed, the average of sixteen desktops must be at most about 79.4–79.7 MB with zero parent, or 66.3–66.6 MB if the parent costs 200 MiB. Those are necessary algebraic thresholds under the stated additive scenario, not measured attainable targets.

## Independent memory-tool review

The parent's distributed WSS control measures warmed endpoint RSS increments for 4 echo desktops + 3 entries + 5 destinations, with trusted TLS and exact payload echo. Its endpoint totals exclude the controller and stop sampling before drain/stop; these numbers cannot certify absolute app/model/parent memory. Its separate summed per-process high waters are not concurrent peaks. No blocker was found for that stated incremental experiment.

`native_tree_memory.py` correctly parses Linux stat fields and retains PID birth identity, process-group membership and discovered descendants across reparenting. The launcher uses a new session. Remaining limits are unobserved short-lived/detached-before-first-sample descendants, sampling gaps, and no explicit final sample in `finish`; external observer/tcpdump processes are outside its stated evaluator tree. These limits prevent a blanket completeness claim but do not invalidate an observed over-budget total.

## Reproduction

Use a fresh disposable Linux checkout/container with this exact source/dependency closure; retain a fresh candidate-source manifest rather than the container image's git identity. Run `npm run build`, then `DEC026_LAUNCH_OUTPUT=/tmp/<fresh-name>.json node scripts/dec026-launch-memory.mjs`. The output is exclusive-create and never overwrites prior evidence. `candidate-source.json` must name the actual base commit, archive SHA-256 and both script hashes. The stage script refuses an existing output directory. Validate/forecast with `python3 scripts/dec026-launch-memory-forecast.py /tmp/<fresh-name>.json`; no live workload is involved. Source and receipt hashes must be compared before treating a reproduction as the same candidate.

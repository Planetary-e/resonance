# DEC-026 bounded heap and size compilation diagnostic

Three reduced real independent launch arms pass: ordinary workspace bundle, minified bundle with `--max-old-space-size=64 --max-semi-space-size=1 --optimize-for-size`, and the same minified bundle with old-space 32 MiB. Source base 6ce1ba3 plus retained script hashes; same Linux dependency image, actual app/relay fixtures, 64/256-token setup, unchanged WASM Argon2id 64 MiB/three passes. Root build passes. No production default, workload, authentication, rate or wallet capacity change. Earlier bootstrap negative was not repeated. The first container setup had a copy-command typo and was stopped; only corrected fail-fast `size2` evidence is retained as a result.

| Arm | Desktop READY owner/requester B | Configured owner/requester B | Requester after real search B | Requester after re-unlock B |
| --- | ---: | ---: | ---: | ---: |
| ordinary bundle | 83,668,992 / 83,259,392 | 192,389,120 / 184,156,160 | 119,783,424 | 187,129,856 |
| size + heap64 | 77,135,872 / 76,795,904 | 104,177,664 / 105,099,264 | 108,380,160 | 177,364,992 |
| size + heap32 | 76,783,616 / 77,549,568 | 122,736,640 / 107,917,312 | 109,146,112 | 175,845,376 |

Conditional additive 16-desktop+8-relay sums excluding parent: size64 READY 1,859,846,144 B; configured 2,305,486,848 B; after search 2,343,137,280 B; after re-unlock 2,895,015,936 B. Size32 configured 2,476,199,936 B and after re-unlock 3,032,076,288 B. These do not pass 2 GiB even before actual parent or loaded stores. Smaller old-space was not monotonically better at these retained checkpoints; GC/allocator state and real use matter. This is not a guaranteed bound or actual 24-process measurement.

Observed private search HTTP elapsed times: ordinary 432.61 ms, size64 466.98 ms, size32 597.65 ms. Initial unlocks range 526.61–717.60 ms; subsequent requester unlock 163.75–175.01 ms. These are individual reduced-arm observations, not latency distributions or a performance acceptance result. Per-endpoint durations/statuses are retained for actual init, unlock, policy, imports, private search, lock and re-unlock. No raw tokens, identities or password-derived material is exported.

No OOM was observed in any arm; all named API controls completed. This only establishes that this reduced state fits the diagnostic V8 heaps. It does not show loaded publications/full operation mix fit, nor that OS memory exhaustion cannot occur. V8 old-space flags are not RSS caps: WASM, native allocations, code and other spaces remain outside them. Abort/exit/OOM evidence is retained separately from successful completion; no failure is converted into acceptance. The sampler still reports observed, not continuous, peaks and gaps. No forced GC or cooldown normalization was used.

The useful next comparison is the same size64 profile with the original and separately reviewed native KDF backends on the same source. The isolated native KDF memory delta must not be multiplied across all 24 processes; relay setup does not follow desktop password derivation, and heap pressure already changes WASM residency.

Reproduction: exact source/dependency closure and fresh candidate-source manifest, root build, then `DEC026_LAUNCH_OUTPUT=/tmp/<fresh-name>.json node scripts/dec026-launch-memory.mjs`. Default diagnostic arms at this commit are bundled,bundled-size64,bundled-size32. Output is exclusive-create. Retain the completed boolean, per-role OOM/exit facts and API statuses; do not infer success solely from the controller exit code. All prior fixed-model, independent-store, sequential-initialization, sampling and nonqualification limitations apply.

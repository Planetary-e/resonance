# Warm resident two-leg TLS/WSS state sensitivity

Standalone loopback verified-WSS fixture; no product routing/session, admission, packet work or actual workload. Three sequential **fresh child processes** run on Darwin arm64, Node v24.19.0/OpenSSL3.5.7. Each reuses two HTTPS listeners and one test certificate/CA. One logical scope holds two separate fresh TLS/WSS connections, **both ends in the same process**: two TCP connections/four socket endpoints. Each connection verifies TLS, rejects session reuse, exchanges an exact64-byte public binary echo and remains idle until final close.

Each process warms one scope and closes it, then takes a GC-assisted baseline. Open points1/8/16/32/64 are cumulative; allocations are not separate randomized arms. RSS is sampled before/after explicit GC at each point, plus a10ms timer during allocation/close. This is sampled process RSS, not a hard transient high-water bound.

| Logical scopes / TCP connections | GC-assisted RSS increase over warm baseline, three replicates (bytes) | Verified socket FD increase |
| --- | --- | ---: |
| 1 / 2 | 180,224 / 98,304 / 81,920 | 4 |
| 8 / 16 | 4,276,224 / 2,867,200 / 2,506,752 | 32 |
| 16 / 32 | 6,848,512 / 5,668,864 / 5,193,728 | 64 |
| 32 / 64 | 12,845,056 / 11,894,784 / 11,108,352 | 128 |
| 64 / 128 | **24,051,712 / 24,657,920 / 23,920,640** | **256** |

Warm baseline RSS was92,979,200 /78,315,520 /79,118,336 bytes. Sampled peak increases were26,574,848 /27,181,056 /26,427,392 bytes. There were33/34/37 samples; largest observed gaps12.874/12.480/12.375ms. These differences describe this small cumulative fixture, not a confidence interval or per-scope allocation theorem.

## Closure and descriptor evidence

Each child creates130 TCP connections: two for warmup plus128 at64 open scopes. **All260 endpoint close events have code1000**, with no watchdog termination. Client/peer registries return to zero. Independent OS `fstat` classification of this process's descriptors confirms exactly four extra socket FDs per logical scope, return to the warmed socket-FD baseline after close, then two fewer socket FDs after listener closure.

The initial attempt asserted total FD equality and failed because one unrelated **non-socket** descriptor disappeared in replicate1. The corrected instrument records total/socket/non-socket/vanished enumeration counts separately and retains that drift. Final replicate1 total FD increase is255 while socket FD increase is exactly256; replicates2/3 are256. No unexplained socket was forgiven. `/dev/fd` listing itself contributes one entry that has vanished by `fstat`; this is explicitly counted at every sample. Descriptor contents/targets are not read or published.

RSS does not fall when FDs close. Retaining closed JS references, then dropping them and forcing GC, leaves roughly26.4–27.2MB above the warm baseline. This is allocator/cache/path retention evidence, not proof of an open-socket leak or a precise attribution to one TLS component. All socket FD and normal-close assertions still pass.

## Comparison boundary

The prior **99,315,712-byte slack** came from a conditional same-sample replication of another native run, not measured spare memory in this experiment. This fixture's largest sampled delta,27,181,056 bytes, is numerically below that amount; **no deployment/full-workload pass follows**. Do not extrapolate linearly, subtract it as certified available headroom, or add it blindly to the earlier RSS: the earlier measured processes already contained some TLS state.

This process shares Node/module heaps, two server contexts, certificate/CA objects and allocator caches. A real multi-process/two-hop topology with different relay identities, Linux/JITless profile, active application/HPKE buffers, blocked writes, observer state, registration journals, churn and useful-work RSS can differ substantially. Socket objects and native TLS state alone are being sensitized. A logical scope is a fixture accounting unit, not an implemented owner-publication subscription. Increasing beyond64 scopes is unmeasured.

Both warm-baseline subtraction and explicit GC can hide transient initialization and retained arenas; the before-GC, cold, after-close, phase-peak and final samples remain in `result.json`. Three clean-process replicates do not remove these biases. No additional quota, resource or latency entitlement is inferred.

## Reproduction

```sh
./node_modules/.bin/tsc --noEmit --strict --module NodeNext --moduleResolution NodeNext \
  --target ES2022 --esModuleInterop --skipLibCheck scripts/dec026-resident-tls-state.ts
node --import tsx scripts/dec026-resident-tls-state.ts > /tmp/NEW-resident-tls-state.json
```

The parent launches three child processes with explicit GC enabled and inherited `NODE_OPTIONS` cleared. Parent/controller RSS is excluded. Each child has a30-second termination watchdog and each natural close batch a5-second failure bound; success requires the watchdog never fired. Strict TypeScript checking passed, all three final child runs exited normally and all closure/FD assertions passed. The receipt contains numeric observations, platform versions, biases and source hashes; no socket addresses, payloads, private keys or credentials are exported. No root build or native evaluator ran.

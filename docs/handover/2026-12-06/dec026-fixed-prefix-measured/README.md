# Fixed-prefix codec: actual isolated WSS measurement and conditional forecast

**No live product/native carrier is enabled or recommended.** This branch implements a bounded offline codec and measures actual binary DATA over isolated trusted loopback WSS. It does not change the canonical evaluator CLI, resource target, core protocol, relay/client transport, authorization, consent, padding, cache scope or production default. The fresh-data-plus-cold-discovery forecast still exceeds even the separately requested **1.5 MiB/good sensitivity**. The original 1 MiB/good gate remains separately reported.

## What was measured

`packFixedPrefix(raw)` replaces exactly 10,920 canonical Base64 ciphertext characters with their original 8,190 bytes plus an eight-byte `RSC1`/offset header. `unpackFixedPrefix(wire)` returns the original serialized bytes. Both enforce a 512-KiB legacy limit before expansion; the decoder validates its exact field/canonical re-encoding using the original entry, signed-forward or private-response parser. Invalid header/size/offset/truncation/marker inputs refuse. Packed ciphertext tampering still fails original AEAD authentication. No adaptive codec or legacy downgrade is attempted.

The control ran **48 two-hop WSS arms**, 24 matched original/compact pairs: every one of the 23 unique retained numeric request/response sizes plus a genuinely signed lookup. The opaque-size cases are newly encrypted fixture bytes, not reconstructed historical requests or real deposits. Admission/redemption and the application handler are **not exercised**. In each pair the exact same original serialized entry request, signed forward and encrypted reply travel through independent codec-fixture arms. Fresh replay caches are fixture state, not permission to replay a real accepted operation.

Both endpoints on each hop count actual sent/received DATA; separate transparent TCP proxies count encrypted TLS stream bytes. Each original serialization is restored byte for byte, and the original HPKE opener and signature/parser checks operate on that restored value. The entry forwards the received packed reply unchanged. Assertions distinguish actual wire buffers from restored JSON; restored JSON is never reported as compact on-wire bytes.

The final control passed **3,774 assertions**, including **2,304 eligible length-vector equality/order comparisons**, a legal equal-old-length forward pair with different ciphertext buckets/whitespace, invalid carrier probes and original-AEAD tamper rejection. Each eligible frame saves exactly **2,722 DATA bytes**, hence **10,888 B** for four complete transmissions. Endpoint counts agree for every arm. Actual compact stream residuals are approximately **10.1–10.2 kB (decimal) per completed two-hop RPC**, including fresh TLS/HTTP upgrade, WS framing and close in this fixture. They are TCP-stream measurements, not IP/TCP packet counts or a universal deployment bound.

`codec-wire-formatted.json` contains only sizes, booleans, source/dependency hashes and scenario labels. No payload, ciphertext, token, signing key or private identifier is retained.

## Frozen full burst forecast with measured remaining costs

The full arithmetic keeps the healthy fresh five-front burst geometry: **26,974 completed RPCs**, 24 pairs, 334 operations of each kind and 14,230 requester resident-inbox fetches. Counts are conditional on complete fresh work, not an unconditional lower bound for partially graded executions. The forecast takes the larger of published fixed-prefix DATA and the actual measured template for each method and charges the largest measured compact fresh-DATA-socket residual for that method. No new socket pooling, session, wider metadata cache or payment authority is credited.

| Charged item | Bytes |
| --- | ---: |
| Conservative complete DATA templates | 1,220,037,936 |
| Actual measured fresh DATA-socket residual templates | 273,045,030 |
| DATA plus measured fresh socket costs | **1,493,082,966** |
| Revised 997-good budget at 1.5 MiB | 1,568,145,408 |
| Remaining before discovery and every other full cost | **75,062,442** |

The forecast joins metadata connections to exact proxy tuple lifetimes in two retained native receipts, including the budget-only baseline. Client entry-contact and indirect-discovery samples require an accepted terminal outcome. Destination-contact samples require paired frames in opposite directions. Those destination observations establish stream cost without independently establishing application acceptance. No ambiguous lifetime is assigned. Observed complete cold-route bundles comprise entry contact, indirect request and destination contact, at **24,431–24,510 B per bundle**, including their actual metadata bodies/TLS/HTTP/WS/close. These are observed current-fixture cost templates, not a universal bound.

With every other full-workload cost optimistically zero, the remaining revised margin affords at most **3,072 bundles at the observed minimum**, or **3,062 at the observed maximum**. One more exceeds the available margin. The original budget is already overrun before any bundle. The break-even is an affordability ceiling, not permission to omit other costs.

The current publication-only contact scope needs at least **23,154 cold bundles**: 21,244 non-publication RPCs with no across-operation contact cache plus at least five fresh destination/entry contacts for each of 382 fresh publications. Independent draws may require all 15 contacts/publication, giving 26,974 healthy all-cold bundles; failures may require more. No reroll or average-distribution assumption is used.

Even charging the optimistic minimum bundle count at the minimum observed template adds **565,675,374 B**, for **2,058,758,340 B** total: **490,612,932 B over the revised budget**. Extra full-workload policy/reauthorization, failures, background, content, local HTTP, packet overhead and longer-run key/address changes remain additive/unpriced. The forecast therefore supplies no passing margin to implement a product/session carrier. Changing metadata lifetime/authority or reusing a socket would require its own independently reviewed architecture and cost proof.

## Bounded-six conditional comparisons

The retained captures contain header-only packet metadata and keyed semantic evidence, not the original JSON/ciphertext. **Zero captured payloads were re-encoded.** The following is a source/format-conditioned projection: subtract 2,722 B only for eligible complete received raw frames from the four physical transmission classes. Missing/partial directions receive no four-frame completion credit. All other measured bytes remain exactly charged; no historical receipt or verdict is rewritten.

| Retained receipt | Original measured total | Complete eligible frames | Conditional DATA reduction | Conditional total retaining everything else |
| --- | ---: | ---: | ---: | ---: |
| HG0sO7: six primary good, content0/4 | 33,613,122 | 1,457 | 3,965,954 | **29,647,168** |
| x6Pm22: five primary good, content4/4 | 29,123,337 | 1,273 | 3,465,106 | **25,658,231** |

Unmodified categories retained are **13,567,295 B** and **11,472,494 B**, respectively, in addition to the compacted eligible DATA. This includes all measured discovery, handshake/framing, local HTTP, background, failure and noneligible traffic. These numbers are not compact native measurements or a full-run extrapolation. Small six-offer tests amortize fixed startup differently from 1,002 offers. Original native/semantic evidence remains independently authoritative.

## Exact blockers to a live carrier

Current product clients/relays reject these binary private frames. A safe live integration needs explicit mutually agreed format/cohort policy without silent fallback, pre-allocation decoder review, raw **binary wire** observations/HMACs and cost decomposition joined separately to exact restored logical bytes, and new mixed/failure/teardown controls. A decode shim logging reconstructed JSON as raw wire would invalidate reconciliation and is not implemented here.

Fixed reduction proves length equality/order only within the tested eligible frame cohort. Format choice, changed lengths relative to discovery/control traffic, packetization, timing and mixed-version behavior require independent joint observer/privacy review. This receipt does not prove K6 or that live integration is inherently impossible. It establishes that no accepted live path or passing current cold-route forecast exists. No native evaluator, campaign, production endpoint, target change or admission relaxation was run/applied.

## Reproduction

Run only after shared host compute is released; use fresh output files:

```sh
node --import tsx scripts/dec026-fixed-prefix-wire-control.ts > /tmp/NEW-codec-wire.json
python3 scripts/dec026-fixed-prefix-forecast.py --control /tmp/NEW-codec-wire.json \
  --capture /tmp/dec026-native-control.HG0sO7 \
  --capture /tmp/dec026-native-control.x6Pm22 > /tmp/NEW-codec-forecast.json
```

TLS signatures/headers can vary slightly, so new stream residuals and template totals may differ. Exact original bytes, fixed2,722-B DATA reduction, endpoint equality, bounded decode and arithmetic identities are the assertions. Input hashes and the measured result pin this receipt. Forecast validation refuses optimized Python; original raw logs and credentials stay outside git.


## Final readability and binding pass

The three scripts were formatted without downloads using installed TypeScript/esbuild and Python AST tools; executable-equivalence checks distinguished formatting from logic changes. WSS callbacks/results and forecast categories now occupy separate named sections/fields. The final harness explicitly requires TLS verification and closes owned proxies in a `finally` block even on failure. Its complete 48-arm/3,774-assertion control was rerun, then the forecast and break-even/accounting identities were verified again. All owned host work has stopped.

Final measured inputs are `codec-wire-formatted.json`, `forecast-formatted.json` and `formatted-source.json`. Earlier `codec-wire.json`, `forecast.json` and `source.json` remain unchanged as the preceding measurement at80eb155. Small fresh-TLS differences move the latest affordability ceiling to3,062–3,072 discovery bundles; they do not alter the negative full forecast. This pass introduces no product transport or evaluator change.

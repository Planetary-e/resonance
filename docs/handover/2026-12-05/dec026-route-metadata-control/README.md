# DEC-026 bounded public route metadata diagnostic

Base `abd1de8`; prospective experiment only. No product cache scope, session, socket pool, private protocol, authentication, permission or default changes. No workload/campaign was run. The main integrated smoke runs independently and this experiment does not qualify it. Offline source checks complete in under one second. A short separate host WSS comparison measures only the finite metadata counterfactual; remote freshness remains unproven.

## Blocker and falsification

The frozen nominal C3 source scenario has 16,244 private RPCs, 704,734,572 DATA bytes, 166,565,976 private two-WSS setup/residual splice bytes, and a 100 MiB other reserve. This leaves 69,272,124 bytes for discovery or a replacement proof. The unchanged publication-only contact scope needs at least 12,464 cold bundles: 273,559,872 discovery stream splice bytes. Its deficit is 99,430,148 bytes before the other reserve. This model retains that original result and source hashes.

A finite per-unlock owner metadata cache is arithmetically interesting but fails current-state equivalence. Actual signed descriptors demonstrate three worlds: storage becomes full, a mailbox role is withdrawn, or an endpoint is removed. A higher signed sequence supersedes the older descriptor in RelayDirectory; the old descriptor nevertheless still passes isolated signature/time validity before expiry. The cache's local view is identical whether the unobserved successor exists or not. Old transport attestations also remain time-active after key rotation; a restarted server need not retain the old private key. Age, independent DNS and TLS certificate/SPKI pins do not establish which signed relay identity and current descriptor/key inhabit a new connection. Multiple signing identities can share one trusted certificate.

This is not evidence of a universal revocation mechanism being bypassed: the current descriptor API has no global revocation oracle. Fresh discovery proves a current responder/key and advertises a current descriptor, within the existing trust model; a retained object cannot reproduce that observation. Endpoint ownership and compromised-key revocation outside that model are not solved by either path. Server storage availability is explicitly a rounded hint and full transitions can publish immediately before the previous descriptor expires. Ordinary operation admission/capacity refusal still applies and must never be treated as cached success.

## Finite local contract

The offline scope model checks one owner epoch, a finite already-authorized publication set, exact configured destination and independently drawn entry, a maximum age, bounded capacity, no failed/provisional contact insertion, failure eviction, renewed permission, cancellation and rebind. It does not choose a warm entry in place of a new draw. These local controls do not establish remote freshness. They are not integrated into a product client.

The existing experimental publication scope is only 10 seconds, belongs to one processPublication invocation, and keys contacts by private client identity, exact destination and drawn entry. A broader design also needs an explicit owner and stable client identity; arbitrary cross-consent or cross-client reuse is unavailable. Rebind, lock, restored operation permission, descriptor/key expiry, actual entry address, independent destination DNS, fresh request and authorization checks must all remain. The live private path rechecks policy observations and admission provider validity per operation and checks scope at actual socket-open; this report does not replace those checks with the model's booleans. A leaf/SPKI pin is useful transport evidence but cannot stand in for the relay signing identity.

With five destinations and three entries, each genuinely stable owner/client/age epoch can have at most 15 distinct pairs. Conditional cold-bundle totals for 16/44/100/200 epochs are 240/660/1500/3000; 211 epochs need 3165 bundles, already beyond the total allowance of 3156. Failures, refresh, re-created private clients, rotation and age expiry consume this same allowance. These are counts under a fixed roster, not bounds on how many actual owners or age epochs a complete workload needs. Uniform draws are retained; expected distinct entries after n draws are `3*(1-(2/3)^n)`, never a guarantee of choosing the warm pair.

## Same-transient-connection fresh-proof alternative

An offline alternative could authenticate each actual transient entry and destination connection before application DATA: a fresh challenge or transcript-bound proof of the selected relay signing identity, current descriptor/key digest, audience, roster, nonce and bounded expiry. The destination proof must originate on its actual connection through the selected entry. A mismatch updates/denies before application disclosure. A changed endpoint or key cannot be silently accepted merely because its TLS certificate passes. This requires an independently reviewed protocol/handler and disclosure analysis; none is implemented here and no revocation parity is claimed.

For one concrete **serial two-round** design: client↔entry proof costs two frames; client→entry→destination and the reply costs four more. Thus 16,244 RPCs need 97,464 proof frames across both hops and at least two logical proof rounds before application DATA. This is a chosen construction, not a proof that no parallel or conditional construction can use another round count. It removes the three *additional* discovery TCP/TLS sockets compared with a cold RPC, while retaining the two application WSS sockets. Proof alone would add 32,488 entry and 16,244 destination discovery-equivalent requests. The existing private application exchange also charges one per hop: total 48,732 entry and 32,488 destination charges before any additional policy RPCs. Reducing socket opens does not authorize removal/merging of per-frame rate/admission/capacity gates. Frame/size ceilings, original operation deadline, cancellation, policy observation and exact operation admission remain.

The source WSS control measured 6,788 DATA bytes for the six discovery frames over three sockets. Carrying those full DATA contents on existing connections every RPC would consume 110,264,272 bytes: a 40,992,148-byte deficit even before new binding fields, WS/TLS/packet overhead, failures or descriptor updates. It cannot pass that scenario. A compact conditional proof is a different design: the ceiling is 4,264.47 **total additional bytes per RPC across both hops**, with zero cold refresh cost. Hypothetical 1/2/4 KiB total proof DATA leaves 52,638,268/36,004,412/2,736,700 bytes for all proof transport/context/update costs. These are sensitivities, not measured encodings or a pass. No residual is allocated to invent a proof size.

## Observer review boundary

The baseline's fresh discovery has fresh request keys and visible connection/frame ordering; a wider cache removes that sequence selectively on warm owner/destination/entry pairs. This creates a hit/miss and age/rotation/failure timing pattern, potentially correlating calls within one owner epoch. Existing public relay transport key IDs can already persist across baseline discovery, so this report does not invent a wholly new key-ID tag solely because of caching. The joint view still changes when connection sequences disappear. Uniform entry selection and no warm-entry steering are necessary but do not by themselves establish equal distributions. A fresh same-connection proof adds another visible pre-application sequence and may expose stable descriptor digests/currentness requests, targeted roster/audience or downgrade tags. Independent review must compare who already sees each field and the joint timing/size distribution; no K6 acceptance is inferred. No cover traffic, extra ACK requirement or broader product reuse is silently introduced.

## Reproduction

`node --import tsx scripts/dec026-route-metadata-control.ts > /tmp/<fresh-offline-result>.json`

Thirty actual-signature, directory, key-lifetime and finite-scope assertions pass. `offline.json` retains only sanitized booleans/counts/costs and exact input/source hashes, with no keys, credentials, raw network logs or endpoint identities. Historical physical capture/header/native proof is untouched.

## Focused host WSS follow-up

Fourteen controls passed in 6.95 seconds on the Darwin host with normal certificate verification and the repository CA. Root TypeScript build passes. No Docker or integrated workload was used. The existing control matrix retains stop, age, DNS, binding, transport-key/descriptor expiry, ambiguous response, destination restart, actual entry address change, independent redraw, provisional-contact and failed-sibling negatives.

The new positive comparison injects a **test-only** widened check into the existing experimental scope. Only two specifically authorized publications share the same private client and a maximum 10-second scope. Production checks/defaults are untouched. Two entries are freshly selected in the explicit branch-coverage pattern 0,1,0,0,1,0; this is not a statistical test of uniform randomness or a warm-entry steering algorithm. Each publication performs lookup/write/verification. All six admitted requests and both writes remain real. The verifier is synthetic request-bound admission: six fresh provider calls are proven, but real wallet/policy observation and blind-token spending are not qualified by this fixture.

| Observation across both hops | Per-publication scopes | Test-only owner scope |
| --- | ---: | ---: |
| Fresh WSS sockets | 24 | 18 |
| Relay-inbound socket API bytes | 335,464 | 319,962 |
| DATA payload bytes | 327,404 | 313,828 |
| Discovery gate charges | 24 | 18 |
| Capability calls / writes | 6 / 2 | 6 / 2 |

Every application request/response phase has exactly equal counts and byte totals between arms. Only two cold pairs disappear (six sockets; 13,576 DATA bytes = 2×6,788). Socket API bytes are decrypted relay-inbound totals counted once per hop, including their observed HTTP/WS bytes; they are **not encrypted TCP or packet bytes** and cannot replace the frozen 21,948-byte cold stream splice. Fresh sockets still open for every ordinary exchange. The actual gate observation also shows a warm application RPC continues to incur one discovery charge at each hop; those mandatory charges are retained separately in the proof arithmetic.

The distinguishing new consent control revokes the second publication before its first RPC. It closes the widened scope and refuses before any extra socket, provider call or draw: only the original publication's 12 sockets, three capabilities and one write occur. Arbitrary publication IDs, cross-client owners, restored consent and unlimited unlock age are not authorized by this test. The negative authority worlds in the offline model remain indistinguishable from unchanged cached metadata; this measured socket saving does not overturn that NO-GO.

Reproduce the WSS matrix with:

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt DEC026_CONTACT_OUTPUT=/tmp/<fresh-owner-wss>.json ./node_modules/.bin/vitest run packages/node/src/__tests__/publication-contact-reuse.integration.test.ts
npm run build
```

The initial deferred attempt failed while constructing the second signed index from encoded fields; no comparison passed in that attempt. The corrected input retains raw fingerprint bytes and the complete 14-control result is retained in `owner-wss.json`, with source hashes and no credentials/raw logs. Same-connection compact proof encoding remains a separate offline design task.

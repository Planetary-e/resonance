# DEC-026 bounded publication contact reuse control

This opt-in experiment removes repeated public-contact discovery within one
publication processing call. It does not reuse sockets or reduce the three signed
application operations. The trusted local WSS control passes; this is not a
qualification or packet measurement.

Base: `46004a9`. The numeric receipt and exact measured source hashes are in
[`control.json`](../handover/2026-12-05/publication-contact-reuse/control.json).
No payloads, stable relay/client identities, keys, message digests, or raw network
addresses are exported. Source-file hashes identify the candidate.

## Explicit scope and limits

`ClientHeldRuntimeOptions.experimentalPublicationContactReuse` defaults to false.
When true, `processPublication` creates one scope for its exact publication ID,
passes it explicitly through lookup → write → verification, and closes it in
`finally`. Other publication entry paths outside that call, mailbox/target reads,
searches and content operations do not inherit an ambient cache. The existing
runtime epoch guard is checked before work and immediately before each DATA send.

The optional second argument to the two private leased-index client methods is an
`ExperimentalPublicationContactScope`. A fixture can construct one with an active
call guard and must close it. Direct transport rejects this argument. Each scope
has one original ten-second monotonic ceiling, including scheduler, discovery,
admission and validation work. Its signal aborts outstanding operations; later
RPCs cannot extend the ceiling. Ordinary per-operation deadlines still apply.
Storage is capped at sixteen clients and sixteen selected pairs per client and
cleared on completion, expiry, binding failure, or any operation failure.

The retained material is only the previously authenticated public descriptor,
public transport-key attestation, endpoint and observed address. The key is exact
client instance, exact destination endpoint and independently selected entry
endpoint. Every new RPC performs the existing independent random entry draw;
reuse occurs only when that pair has already been authenticated in this scope.
Policy observation and its admitted request retain the existing within-operation
route behavior, and neither policy proofs nor admission capabilities are cached.
The control does not cover configured policy-observer/wallet overhead.

Every application DATA has fresh HPKE state and a fresh socket. Before sending,
the client checks signed descriptor/key validity, verifies the actual TLS socket's
entry address equals the authenticated observation, and repeats independent
destination address validation against that actual entry address. Hostnames use
fresh DNS resolution; literal-IP endpoints use the existing independent literal
check. After that await, the operation, scope, epoch and admission validity checks
run again immediately before the send. The positive WSS controls use literal IPs;
the invalid-DNS control injects failure at this validation function.

A signed contact is **not current destination liveness**. Restart/key rotation,
expiry, changed entry address, changed/overlapping DNS, validation failure or an
uncertain response ends the scope. No cached-route refresh or automatic replay is
attempted after such failure. A later independent processing call must authenticate
new contacts. Existing acknowledged state remains authoritative; this experiment
does not turn a missing response into proof of non-delivery.

## Observed three-wave result

One real entry and one real destination, trusted WSS, lookup of an absent signed
publication, exact signed publication write, then lookup verifying the same bytes.
Fresh request-bound synthetic admission is used, not a production blind wallet.
Both relays retain unchanged rate limiter decisions and limits.

| Observation | Default | Scoped reuse |
|---|---:|---:|
| Entry closed sockets / discovery charges | 9 / 9 | 5 / 5 |
| Destination closed sockets / discovery charges | 6 / 6 | 4 / 4 |
| Publication-write charges | 1 | 1 |
| Fresh admission-provider calls | 3 | 3 |
| Entry application request + response DATA | 80,124 B | 80,124 B |
| Destination application request + response DATA | 70,002 B | 70,002 B |
| All entry observed DATA, including discovery | 94,821 B | 85,023 B |
| All destination observed DATA, including discovery | 75,669 B | 71,891 B |
| Entry socket API bytes | 97,824 B | 86,734 B |
| Destination socket API bytes | 77,659 B | 73,247 B |

Discovery traffic accounts for the 13,576 B observed DATA difference. The total
socket API difference is 15,502 B (175,483 → 159,981 B). These are decrypted
relay-inbound socket counters, counted once per hop, **not encrypted TCP streams,
packets, or a full physical partition**. Raw diagnostic send events include
attempted sends: the deliberately dropped-response arm can therefore have more
observed DATA than successful socket writes. No global ledger completeness or
physical-coverage claim is inferred from observer errors being zero.

The independent-entry test forces draws entry A → entry B → entry A through the
existing random draw, with actual WSS relays. It observes seven entry and five
destination discovery charges/sockets: only the third wave hits retained contacts.
This prevents the single-entry savings from being generalized to arbitrary
multi-entry selection. With five replicas and one entry, the measured per-pair
counts project publication-chain discovery charges 45 → 25 at the entry and
30 → 20 across destinations. That is a count scenario, not an observed five-replica
physical run or a latency/memory/qualification result.

## Controls and checks

Ten WSS tests pass: baseline/reuse comparison; active-call stop; original monotonic
expiry; invalid independent destination validation; wrong publication binding;
expired signed contact; lost response after send; actual destination restart at
the same endpoint with new transport keys; changed actual entry address injected
at WebSocket open; independent entry redraw. Each failing scope rejects subsequent
calls without a discovery refresh or replay. DNS/address rejection may still have
acquired an admission capability and established an empty TLS socket; the receipt
retains that cost rather than assigning it zero work.

The public runtime test uses five independent real relay stores over the existing
in-memory transport: publish calls ten lookups and five writes under one scope,
then closes it; resumePublication performs five lookups under a distinct scope,
then closes it. This checks propagation/lifetime, not WSS bytes or wallet spend.
The full runtime suite passes 51/51. The existing private relay integration file
passes 17/17 with default behavior. Root `npm run build` passes. Independent review
is still required before integration or enabling the experiment in a desktop run.

Reproduce from repository root with a fresh output destination; never overwrite
the archived receipt:

```sh
candidate_dir=$(mktemp -d /tmp/dec026-contact.XXXXXX)
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" \
DEC026_CONTACT_OUTPUT="$candidate_dir/control.json" \
npx vitest run --config scripts/dec026-publication-contact.config.ts
npx vitest run packages/node/src/__tests__/client-held-runtime.test.ts --maxWorkers=1
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" \
npx vitest run packages/node/src/__tests__/private-relay-client.integration.test.ts --maxWorkers=1
npm run build
```

No stopped campaign, private session, rate change, protocol change or automatic
sender retry was added. The next earned control is a reviewed, explicitly enabled
configured desktop vertical with real wallet policy behavior and independent
physical accounting; these component counts do not establish its feasibility.

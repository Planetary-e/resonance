# Sixteen-request recipient lifetime under a q16 alternative

Separate healthy fixture from a5e9647. Strict standalone TypeScript and **525 checks passed**. No product file, original quota, original rate threshold or q6 standing-grant implementation is changed.

Sixteen legitimate encrypted incoming requests are independently admitted and durably stored at five real mailbox fronts. Each arrival on each front crosses its original client-initiated loopback WSS connection as a signed wake, causes a newly admitted targeted recipient fetch and reaches the original durable owner receive/ACK path. All 80 reads and 80 original relay ACKs execute: the local duplicate guard yields 16 inbox records and 64 duplicate receives but never suppresses a front's fetch or ACK. Owner-store restart retains 16 records and zero pending ACKs. Reopened front stores have no pending payload, and 80 signed diagnostic checks find the exact correct ACK for every request/front pair.

The fixture first executes 15 genuinely admitted publication setup operations: absence lookup, signed write and exact readback on each front. Five distinct cryptographically verified blind coupons and owner-signed q16 permissions establish five routes once. Eighty signed wake frames cross those same five WSS connections; there is no per-success registration, global inbox scan or client application traffic on the wake connections. Shutdown joins all sockets. These are actual local WSS hint counters; setup, deposits, reads and ACK service calls execute in process. There is no private-routing or physical-byte qualification.

## Funding and new authority

The existing standing grant caps attempts at 6; it cannot represent this 16-wake-per-front case unchanged. This control explicitly substitutes a **separately priced q16 fixture authority** with 16 attempts and 120 s validity, not a production permission or an approved extension of q6. Its healthy path does not inherit proof of q16 silent-loss, cap recovery, replay, revocation, restart or multi-route coupon accounting from a different control. Missing/replayed hints and actual policy negotiation remain separate gates.

Ordinary owner inventory is split 25/25/25/24/24 = 123. Five dedicated wake coupons give total allocation 128. Actual ordinary owner reservations are 95: 15 setup + 80 targeted reads. With the assumed q16 price of one unit per distinct permission, recipient cost is **100**, leaving 28 units. Each ordinary front spends 19. The counterparty separately spends 80 independent deposit admissions. This is recipient-side arithmetic, not whole-system funding or a forecast; the dedicated coupon's price/admission contract is an explicit new assumption.

ACK presence checks inspect fixture-owned reopened stores using original signed request and exact ACK verification. They are white-box assertions, not 80 free requester service reads. Sender ACK discovery/collection and its funding are outside this recipient control; the separate sender-wake control must retain its own scope limits.

## Original quota boundary and other limits

The complete 16-request lifetime succeeds without quota alteration. A separate 17th preflight probe returns `request_limit` on all five original stores, even after the 80 durable ACKs. The retained logical-request quota has genuinely reached 16; delivery ACKs do not erase those accepted obligations. No 17th deposit is admitted or funded by the probe. More arrivals during that retained lifetime need an explicitly valid lifecycle solution, not a claimed empty queue or relaxed quota.

Only one resident publication, one generation, five fixture-owned fronts and a short healthy active period are covered. Actual subscription wire authorization, observer privacy, standing route retirement, prolonged idle/offline operation, reconnect, concurrent clients, startup/rate overlap, whole workload latency, persistent spend/replay state and deployed delivery are not qualified. The original implementation's ownership/consent guards remain the data-path authority; q16 is a prospective isolated fixture contract.

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-recipient-q16-lifetime.ts
npx tsx scripts/dec026-recipient-q16-lifetime.ts > /tmp/dec026-recipient-q16.json
```

Only anonymous counts and source hashes are exported. No keys, identities, fingerprints, operation bytes, grant receipts or private digests are published. The first setup attempt compared absent storage directly with `null`; the final control uses the original handler's `undefined`-to-`null` normalization. That initial setup is not reported as passing.

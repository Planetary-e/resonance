# DEC-026 measured setup on both private WSS hops — December 5, 2026

The bounded control measured **14,775 bytes of connection setup at the entry** and
**9,844 bytes at the destination**, across three and two connections respectively.
Setup is measured encrypted TCP-stream traffic before the first application DATA
send on each connection. This is separate from application DATA and from later
unallocated transport bytes. It is not a historical traffic attribution or a
qualification forecast.

## Contract and scope

Parent blocker: DEC-026/K1/K7 missing one-time setup versus per-message separation.
Run one existing private `searchV2` operation through actual current-source entry
and destination relays, trusted WSS and the existing per-edge TCP proxies. Gate
first application sends only in the measurement fixture. Preserve TLS validation,
private envelopes, discovery, deadlines, rates and server behavior. Require closed
connections, exact semantic occurrence reconciliation, no observer errors, and
one setup measurement for every connection. Export numeric evidence only; no
payloads, TLS key logs, private keys or message digests. Cleanup all local relays
and temporary identity directories. No session prototype, full desktop workload,
performance claim or threshold change.

Two executions were made: initial passing control, then a passing rerun after
adding explicit TLS authorization and unique-connection assertions. The retained
receipt is the final execution. This is a finite correctness/measurement control,
not a statistical sample. Its one empty-result search does not include managed
wallet admission, publication, mailbox, content, failed attempts, desktop startup
or application maintenance. Those obligations remain in the full workload budget.

## Measurement method

[The control](../../packages/eval/src/__tests__/dec026-wss-setup.control.test.ts)
uses actual `createRelayClient`, `createRelayServer` and `IntegratedEdgeProxy`.
The entry is IPv4 loopback; the destination is IPv6 loopback. Vite aliases map all
workspace imports to this isolated checkout's current source. Existing installed
third-party dependencies are used; no installation or build was needed.

For each WebSocket client connection, the fixture intercepts its **first DATA
send**, after the normal TLS handshake and HTTP upgrade. It asserts the actual
TLS socket is encrypted and authorized and refuses disabled TLS verification.
The original application frame is held while proxy front/back byte counters are
sampled every 10 ms until four consecutive equal samples, within a 1-second bound.
The front-read/backend-write and front-write/backend-read pairs must agree then.
A unique live socket tuple associates the gate with one proxy connection. The
fixture records the encrypted front read+write sum and releases the unmodified
send through its original callback path. Server replies cannot precede this
request; no application DATA has yet been transmitted on that connection.

This setup definition includes TLS handshake, certificate exchange, HTTP upgrade
and any negotiation/session tickets that arrive before the gate. Late tickets
remain in later residual. It does not claim each component is individually
measured. The gate introduces a small artificial delay, so no latency result is
reported. All limits and deadlines remain unchanged.

After close on both proxy socket sides, final front stream counters are compared
with the matched DATA ledger. Independent wire occurrence counts/digests validate
raw DATA observations; nested inner costs do not add physical bytes. Each physical
hop is counted once, not again at its artificial proxy backend or peer endpoint.
The final partition is:

`final encrypted stream = measured pre-DATA setup + matched DATA + post-setup non-DATA`

The last term remains explicitly unallocated among TLS records, WebSocket framing,
WebSocket control/close, late tickets and TLS shutdown. It is not called entirely
close overhead, and contains no inferred retransmission or IP/TCP header estimate.

## Numeric result

The sanitized [receipt](dec026-wss-setup-control-2026-12-05.json) includes source
hashes, Node version, per-connection counts and successful reconciliation flags.

| Hop and first DATA phase | Measured setup | Matched DATA | Post-setup non-DATA | Final stream |
| --- | ---: | ---: | ---: | ---: |
| Entry contact discovery | 4,924 B | 2,522 B | 128 B | 7,574 B |
| Entry indirect discovery | 4,926 B | 2,377 B | 132 B | 7,435 B |
| Entry private request | 4,925 B | 26,708 B | 208 B | 31,841 B |
| Destination contact discovery | 4,922 B | 1,889 B | 128 B | 6,939 B |
| Destination private forward | 4,922 B | 23,334 B | 199 B | 28,455 B |
| **Entry total** | **14,775 B** | **31,607 B** | **468 B** | **46,850 B** |
| **Destination total** | **9,844 B** | **25,223 B** | **327 B** | **35,394 B** |
| **Both hops** | **24,619 B** | **56,830 B** | **795 B** | **82,244 B** |

All five connections closed; all five setup gates had four stable samples. The
semantic ledger is valid, with zero semantic failures and zero observer errors.
At the entry, setup/DATA/residual are approximately 31.54%/67.46%/1.00%; at the
destination 27.81%/71.26%/0.92%. Those percentages describe this one stream control,
not coverage of the historical desktop workload or full packet traffic.

The two actual private request/response connections retain 50,042 DATA bytes
(entry 26,708, destination 23,334), plus 9,847 measured setup bytes and 407 later
transport bytes. The destination DATA differs from the offline representative
control by 16 bytes because this real signed forwarding descriptor has different
serialized metadata. No assumed equality of sample bodies is used.

## What the experiment supports

There is now a direct numeric setup measurement on **both** hops, rather than a
setup estimate obtained by subtracting application bytes from a total. Under a
counterfactual that preserves every body and message in this single control,
removing all measured setup would save 24,619/82,244 = **29.93%**, leaving 57,625 B.
Removing discovery connections as well changes message counts and is a distinct
counterfactual. Neither saving is assigned to the historical profiles.

Connection reuse could avoid some repeated negotiation, but the control does not
implement reuse, establish a persistent-session privacy/recovery contract or
predict its changes to polling, retries and failures. DATA overhead and message
count may also change in an alternative; no choice is made without that model.
The older unchanged-count/body/local calculation remains conditional, and its
invalid ledgers remain invalid. This new control neither repairs their missing
observations nor fills their historical unknown bytes by multiplication.

## Reproduction and limits

From the isolated checkout with dependencies resolving from its `node_modules`:

```sh
control_dir="$(mktemp -d /tmp/dec026-wss-setup.XXXXXX)"
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" \
DEC026_SETUP_OUTPUT="$control_dir/result.json" \
node_modules/.bin/vitest run --config scripts/dec026-wss-setup.config.ts
```

The archived measurement command passed **1/1 test**. Reproductions write to a
fresh temporary directory; the control now uses exclusive creation and refuses
to replace existing evidence. Fixture key/certificate files already exist
in the repository; the output contains neither private key material nor generated
identities. Random handshake signatures, generated descriptors, ephemeral ports
and versions can change exact lengths on reproduction; the partition and safety
assertions, not literal byte equality across runs, are the acceptance condition.

These are encrypted TCP-stream bytes, not packet captures: IP/TCP headers, ACK-only
packets and retransmissions are outside the measurement. Per-direction proxy
kernel acceptance/delivery at final shutdown is not separately packet-verified.
Local API traffic and the standalone lifecycle experiment are outside this
control. No host performance/energy claim or DEC-026 GO follows. Exact packet
closure, qualifying workload demand and the architecture decision remain open.


## Build and forwarding correction

The initial measurement fixture passed its transpiled focused test but failed
root TypeScript build because its replacement `send` lacked a declared receiver
and called an overloaded function with an incorrectly narrowed rest tuple. The
correction explicitly types `this: WebSocket` and forwards the original complete
argument list with `Reflect.apply`. It preserves `send(data)`, `send(data,
callback)` and `send(data, options, callback)` without dropping options or callbacks.

A failed asynchronous gate now rejects the active search immediately, invokes a
provided unsent callback with the error, and terminates the socket even if that
callback throws. Cleanup disconnects the client and joins pending gates before
restoring the prototype, preventing a delayed send after fixture teardown. The
original protocol deadlines remain unchanged.

`npm run build` passed in the isolated checkout. The real focused WSS control
then passed **1/1 test**, writing a new candidate receipt in a fresh `mktemp -d`
directory. Its sanitized copy is
[the separate typed-control receipt](dec026-wss-setup-typed-control-2026-12-05.json).
It measured entry setup/DATA/residual of **14,774 / 31,607 / 468 B** and destination
**9,841 / 25,223 / 327 B**. DATA and residual partitions match conceptually; tiny
setup-length variation is allowed, and no literal byte equality is asserted.

The original receipt and all its source hashes remain byte-identical to commit
`b769fc3`; they describe the earlier measured source. The new receipt identifies
the corrected source separately. Both receipts' arithmetic closes. Output now uses
exclusive creation (`wx`) so a reproduction cannot overwrite prior evidence.

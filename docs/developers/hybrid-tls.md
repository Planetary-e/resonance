# Hybrid relay TLS

## Deployment

Use a Node 24 build with OpenSSL 3.5 and X25519MLKEM768 enabled. Check the
exact CLI, service or bundled desktop runtime on each host. Set
`RESONANCE_RELAY_TLS` before starting the process. Restart after a change.
Reinstall desktop service definitions to propagate the policy to a separately
managed relay.

| Policy | Behavior |
| --- | --- |
| `prefer-hybrid` (default) | Offer X25519MLKEM768 first using OpenSSL's group list and retain provider defaults. Older providers without that list syntax use their normal TLS defaults. Classical peers can connect. |
| `require-hybrid` | Require TLS 1.3 and X25519MLKEM768. Unsupported providers fail at startup. Classical-only peers fail the handshake. The shared endpoint validator rejects cleartext URLs. |

Unknown policy values fail startup. Trust chain, host and date checks still
apply. Strict relay listeners require native TLS with the existing certificate,
key and identity passphrase settings. A local backend can bind an unadvertised
literal loopback address, as required by outbound home volunteers. Keep this
backend local. TLS termination at an external proxy needs its own enforcement.
Verify all peers before requiring hybrid mode, including any clients using OS
TLS stacks. A strict listener can exclude older clients.

Run the following on an isolated checkout with dependencies installed.

```sh
npm run build
npx vitest run --maxWorkers=1 packages/relay/src/__tests__/tls-paths.integration.test.ts
```

The test requires a hybrid-capable runtime. It reads the negotiated group
from a live TLS socket, tests both directions against X25519-only peers and
exercises the private WSS route through renewal and restart. For deployment,
verify the negotiated group at every TLS termination point. A successful
request in compatibility mode alone cannot establish hybrid protection.

## Coverage and remaining migration

The Node client, desktop backend and relay paths using the shared TLS policy
use OpenSSL's [RFC 10024](https://www.rfc-editor.org/rfc/rfc10024.html)
key exchange. Hybrid secrecy applies to recorded traffic on that TLS hop.
A terminating relay can still observe what the application hands it.
Certificates, endpoint identity and stored data have separate security properties.

- Native mobile WebSockets, direct ICE traffic, push gateways and external
  proxies need separate negotiation and compatibility checks.
- Private envelopes, mailbox encryption and relationship establishment still
  use classical key agreement. Introduce a versioned hybrid application
  protocol with authenticated capabilities, downgrade protection, fresh keys,
  explicit key confirmation and independent review before changing wire data.
  Include offline recovery and mixed-version devices in the migration tests.
- Ed25519 identities, receipts and authorizations need a separate signature
  transition. Preserve verification of historical records, bind replacement
  keys to existing identities and test rollback, revocation and key recovery.
  Review the VRF and admission credentials independently.
- Measure frame sizes, fragmentation, latency, energy and storage against the
  existing limits before rollout. Previously recorded messages cannot acquire
  retroactive protection through a transport update.

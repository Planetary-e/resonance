# Joining after the founder goes offline

This closed-network transport prototype exercises a new client discovering a serving relay and exchanging real Resonance frames after both the founding application relay and its DHT node stop. It runs under Node 24. The independent [WSS bridge evaluation](../../../../docs/developers/wss-bridges.md) exercises the mobile exchange and relay server used by the applications. It covers discovery, a fresh invitation and recovery after the founding bridge stops with UDP blocked.

From a checkout with the root dependencies installed:

```sh
cd packages/eval/scripts/founder-outage
npm ci --workspaces=false
node --import tsx run.mjs
```

Four private routing nodes start from one founding node. Two participants advertise forwarding service under a discovery topic. A separate storage volunteer discovers both keys and advertises the Resonance service under another topic. The new client gets one surviving routing contact from the fixture, representing an invitation or a bundled independent introduction. It begins with no storage or forwarding keys. All sockets bind to loopback. The run contacts no public DHT.

After founder shutdown the client challenges the discovered relay, obtains its signed discovery response, and submits a need and an offer with separate publication identities. The storage volunteer uses alternating discovered forwarders. The fixture closes the next selected forwarding service and leaves the stale route available. The first mailbox read must fail, the retry must use the surviving forwarder, and the recovered match must decrypt to the exact partner publication. The check verifies the relay signer, request references, pairing counters and decrypted content. One client process represents the two publication owners.

## Linux firewall run

Run in a disposable Linux network namespace or container with loopback up, Node dependencies installed, iptables available, and NET_ADMIN inside that namespace. The two rules are namespace-local. The first two commands below belong inside the disposable namespace.

```sh
iptables -A OUTPUT -s 127.0.0.2 -d 127.0.0.3 -j DROP
iptables -A OUTPUT -s 127.0.0.3 -d 127.0.0.2 -j DROP
RESONANCE_EVAL_SPLIT_LOOPBACK=1 node --import tsx run.mjs
iptables -nvL OUTPUT
```

On December 11 the Linux run passed with five client-to-service datagrams dropped and four blind-forwarder pairings across two forwarding services. The endpoints suppress public-address advertisement and LAN shortcuts for this control. The firewall enforces the direct-path block. These observations cover a Linux fixture with UDP access to the surviving intermediaries. Carrier NAT, UDP-blocking networks, network changes, and suspended native devices still need separate coverage.

## TCP-only transit control

The separate `tcp-only.mjs` fixture uses two outbound secure WebSockets to a known introduction service. The volunteer connects first. The client then connects to the same service and authenticates a separate TLS session to the storage relay through that pair. Each endpoint verifies its own test certificate authority. The client verifies the signed relay acknowledgements and decrypts the resulting match.

From this directory run `node --import tsx tcp-only.mjs` with OpenSSL available. To reproduce the December 11 firewall control, run in a disposable Linux network namespace, drop outbound UDP with `iptables -A OUTPUT -p udp -j DROP`, send a UDP control datagram, and set `RESONANCE_EVAL_TCP_PORT=443` for the experiment. The isolated run recorded one dropped 29-byte datagram, two accepted publications and one verified match across three WSS pairs. It used a known gateway and test trust roots. Independent gateway discovery, automatic transport fallback and the native clients require integration.

## Remaining integration

- Give fresh installations independent introductions through a bundled discovery mechanism or a current invitation. A device with only a dead address and no other source of contact information cannot discover an unknown network.
- Integrate transport selection into opted-in desktop and native phone volunteer sessions. Keep device power, metered-data policies, owner limits, and background execution grants in force. A suspended device contributes while its operating system grants execution.
- Integrate and qualify TCP-only routes on networks that block UDP, exercise abrupt storage-relay and forwarder losses independently, and verify replica recovery with the original operation evidence.
- Review discovery-topic visibility, stable transport keys, transit quotas and route privacy before enabling public advertisements. The closed fixture advertises ephemeral test identities and uses the ordinary publication and mailbox protocol. It does not qualify the private desktop path or the three-receipt channel guarantee.

[HyperDHT transport](https://github.com/holepunchto/hyperdht) · [Blind forwarding](https://github.com/holepunchto/blind-relay) · [First-contact decision](../../../../delivery/decisions/DEC-027.md)

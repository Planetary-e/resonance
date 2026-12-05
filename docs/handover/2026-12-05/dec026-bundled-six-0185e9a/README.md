# DEC-026 bounded Linux desktop run at 0185e9a

**Decision remains NO-GO.** Five of six primary operations passed. Both mailboxes produced durable sender acknowledgements. All four initial publications were ready on five relays. The second measured publication committed on five relays, but all five readback paths reported discovery cooldown and the desktop returned a waiting state. The separate exact replay matched all five original commits with unchanged wallet counts. The invalid-admission probe was rejected. [Operation and gate evidence](operations.json)

The two channel setup windows completed in 1.768 and 1.657 seconds. Of four exchanges, the first two delivered the original content with a durable grant acknowledgement in 1.957 and 1.964 seconds. In the last two the requester retained a pending signed operation and the owner never recorded an inbound request. Each exceeded the original ten-second deadline. Pre-offer waits were 60.009, 0.002, 60.005 and 109.563 seconds.

The owner imported 64 tokens and emitted 64 distinct inner application request frames carrying an admission capability. The counts before creation of the four requests were 50, 52, 62 and 64. Its last two paid frames were mailbox work during the third exchange. Distinct frame counts alone do not prove distinct wallet reservations. This run did not retain the owner's wallet balance at failure. The reported funding totals count each pair once. The historical evaluator repeated the same two pair records during final serialization.

Independent packet reconciliation covered all 8,996 directions and 42,060,703 workload IP bytes. The capture namespace census remained incomplete. Three destination responses had no corresponding receipt at the entry. A local HTTP body-based occurrence identity also collided across requests. The semantic gate failed. Lifetime sampling recorded a 1,343,287,296-byte peak across the 13 processes, zero sampling errors and zero live processes at the end. This run used four desktops. The burst design requires sixteen.

## Reproduction

Use the clean source at `0185e9a6f9d46ebccb88ff285c6e329ace974cdb` and the existing Linux capture base image specified in the launcher. The supervisor grants the collector the local capabilities in the launcher and disables external networking. The evaluator exited with code 1. The source manifest and raw diagnostic data are produced within the local receipt directory.

```sh
bash scripts/run-dec026-native-preflight.sh --execute --bundled-native --publication-contacts --content-handoff
```

The measured control used 12 seed publications, two separately funded pairs and eight relays. It supplied no release or prototype authorization.

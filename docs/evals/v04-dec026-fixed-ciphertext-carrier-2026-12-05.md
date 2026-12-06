# DEC-026 fixed ciphertext carrier experiment

The current private transport sends encrypted bytes as Base64 on each hop. This offline experiment takes 10,920 characters from the existing public ciphertext field and represents that fixed prefix in 8,190 bytes. An 8-byte experimental header gives the format and the byte offset. The remaining bytes stay in their original order. Decoding reproduced each original serialized entry request, signed relay forward and encrypted response byte for byte. The original signed operations, nested encryption and padding all remain inside those serializations.

| Test input per direction | Existing DATA on both hops | Experimental DATA on both hops | Saved |
| --- | ---: | ---: | ---: |
| 64 B | 50,026 B | 39,138 B | 10,888 B |
| 4,096 B | 50,026 B | 39,138 B | 10,888 B |
| 7,000 B | 75,514 B | 64,626 B | 10,888 B |

Each eligible frame shrinks by exactly 2,722 B. A completed exchange in this control has four frame transmissions across the two hops. The existing 8 KiB minimum inner/response padding supplies the fixed ciphertext prefix. Minimum, maximum and malformed carrier lengths have to be enforced before reconstructing or parsing the original bounded frame. Rejected offset and truncation probes exercised the control decoder. Discovery, controls and failed attempts with fewer frames need separate counts.

Keeping the reduction fixed preserves the equality and ordering of eligible frame lengths. The deployment would introduce a format cohort and change lengths relative to other traffic. Timing, K6 observer games, mixed-version handling, authenticated capability negotiation, decoder review, allocation costs and actual TLS/packet overhead remain untested. This is an option for the byte forecast. It supplies neither a fixed-window saving nor a new receive for the content handoff.

Reproduce with `node --import tsx scripts/dec026-envelope-attribution.ts --packed-carrier`. The control exercises the current HPKE request, response and signed forward, opens the request and response, and verifies exact byte reconstruction. The [measured result](dec026-fixed-ciphertext-carrier-2026-12-05.json) includes source and dependency fingerprints. No transport endpoint implements this carrier.

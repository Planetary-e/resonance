# Local native-six integration contract

Parent owns the separate named opt-in/CLI and integration on the current vector-six source. Do not activate from the older `65eb08c` base without `4321740` / integrated `04c248f` actual-dispatch revalidation.

1. Require the exact authorized bundled nominal-six shape and preserve its original two pairs/four desktops, frozen publication vectors, funding, normal background work, routes, caps, content operations and ten-second active clock. Record a distinct control/result/interruption name and opt-in metadata.
2. Add fixture environment `RESONANCE_EXPERIMENTAL_SINGLE_GRANT_RECOVERY=1` only in this arm. The content IPC then includes the actual runtime's consent summary. The helper safely refuses if it is absent.
3. Immediately after each attempt's original `deadline` is assigned, construct one helper and retain its numeric receipt in both attempt and interruption checkpoint **before** calling the exchange. There is no extra funding call:

```ts
const recovery = enabled
  ? singleGrantRecovery(deadlineContentPeer(pair.owner, deadline), deadline)
  : undefined;
if (recovery) checkpoint.grantRecovery = attempt.grantRecovery = recovery.receipt;
const exchange = await exchangeIntegratedContent(
  deadlineContentPeer(pair.requester, deadline), deadlineContentPeer(pair.owner, deadline),
  channelId, pair.text, deadline, trace,
  observation => { checkpoint.grantHttp = attempt.grantHttp = observation; },
  recovery?.recover,
);
```

4. The seventh callback still records the original actual grant result before recovery. The eighth callback may perform the one GET and returns only a process-local selected grant identity to tighten final verification. Never serialize that private context/identity/bytes into a public receipt.
5. The fixture must own request/grant creation during the arm. Both snapshots reject any other pending operation, but a normal GET is global and the snapshot-to-GET race is not an atomic scope reservation. Keep ordinary automatic polls/background work and charge them. Do not claim exclusive dispatch across concurrent callers.
6. Keep the existing success requirement: exact original requester `responseReceived`/text plus the same original grant `used`, before the same deadline. Original409 remains independently recorded even on eventual recovery. Never promote GET200, dispatch, pending/sending or a late ACK into success.
7. Charge every additional ordinary authorization/discovery/poll/byte and preserve refusals. Do not silently assume the previous 105-unit content offer covers new work or create free capacity. The original HTTP/grade deadline does not cancel the shared runtime run; retain late work and follow the README's explicit deadline boundary.

No CLI/supervisor/evaluator activation is supplied by this isolated component commit. Run combined source/build/control checks on the final integrated source before the separately authorized arm.

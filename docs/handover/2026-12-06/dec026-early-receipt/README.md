# Opening the paid sender receipt read after deposit

## Question and decision rule

On the previous compact two-pair path, all five relay ACK replies arrived within 5.712 seconds. The sender's durable receipt and the completion of the operation took 7.337 and 7.462 seconds. Test whether a sender that has verified its first signed deposit receipt can spend one exact authorized read at that front and await the original signed ACK there. Keep all five writes, recipient fetches and recipient ACKs. Keep relay-triggered notifications, ordinary relay mixing, SDK timing, original deadlines and source limits. [Baseline and original receipts](../dec026-paid-rsc1/ordinary/README.md)

Before the new timing runs, the target for a useful improvement is at least one second off median active completion time in the bounded compact comparison. Count confirmations within six seconds and within ten seconds separately. Use two pairs per arm and both run orders. Include every offered pair and failed attempt. Measure admission wait, elapsed service, all paid operations, held resources, presented wire bytes and strict close failures. A controlled delivery needs exact signed evidence after reopening both sides. A lost read can consume a second authorization on a different front. Report that cost separately. An expiry, loss or cancellation cannot count as confirmation.

This experiment uses isolated evaluation code. Product changes and private-session qualification remain subject to DEC-026. [Decision and budgets](../../../../delivery/decisions/DEC-026.md)

## Why the sender joins the outstanding deposit replies

The existing encrypted outbox has two independent writes. The sender records each relay's signed deposit receipt and later records the recipient's signed ACK. If the ACK is recorded first, a late deposit receipt can change the outbox state back to `queued`. Reopening retained the exact ACK bytes and all five receipts but still reported `queued`. Recording the five deposit receipts first and the same ACK last reopened as `acknowledged`. The control used the same encrypted starting state, recipient proof and five signed relay receipts for both orders. A third arm retained only one deposit receipt and the valid recipient proof. It correctly reopened as acknowledged. The five-front benchmark grades replica coverage separately. [Reproduction and results](outbox-order.json)

A sender can open the paid read as soon as the first verified deposit reply arrives. The bounded experiment joins the already-running deposit writes before committing sender success. This keeps the read and recipient delivery concurrent. Crash recovery before local success still depends on the durable remote proof and a funded retry. An integration that accepts late duplicate receipt writes after local success needs the outbox itself to preserve that state.

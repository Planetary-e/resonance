# Opening the paid sender receipt read after deposit

## Question and decision rule

On the previous compact two-pair path, all five relay ACK replies arrived within 5.712 seconds. The sender's durable receipt and the completion of the operation took 7.337 and 7.462 seconds. Test whether a sender that has verified its first signed deposit receipt can spend one exact authorized read at that front and await the original signed ACK there. Keep all five writes, recipient fetches and recipient ACKs. Keep relay-triggered notifications, ordinary relay mixing, SDK timing, original deadlines and source limits. [Baseline and original receipts](../dec026-paid-rsc1/ordinary/README.md)

Before the new timing runs, the target for a useful improvement is at least one second off median active completion time in the bounded compact comparison. Count confirmations within six seconds and within ten seconds separately. Use two pairs per arm and both run orders. Include every offered pair and failed attempt. Measure admission wait, elapsed service, all paid operations, held resources, presented wire bytes and strict close failures. A controlled delivery needs exact signed evidence after reopening both sides. A lost read can consume a second authorization on a different front. Report that cost separately. An expiry, loss or cancellation cannot count as confirmation.

This experiment uses isolated evaluation code. Product changes and private-session qualification remain subject to DEC-026. [Decision and budgets](../../../../delivery/decisions/DEC-026.md)

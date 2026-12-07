/** Evaluation-only common interval body. The caller authenticates the version and entire body. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

export const BODY_BYTES = 832;
export const MAX_TICKETS = 128;
const BITS = BODY_BYTES * 8;
const DOMAIN = 'resonance/dec026/summary-membership/v1\0';

function positions(ticket: Uint8Array): number[] {
  assert.equal(ticket.length, 32);
  const digest = createHash('sha256').update(DOMAIN).update(ticket).digest();
  return Array.from({length: 8}, (_, i) => digest.readUInt32BE(i * 4) % BITS);
}

export function buildMembershipBody(tickets: readonly Buffer[], cover: () => Buffer = () => randomBytes(32)) {
  if (tickets.length > MAX_TICKETS) return {overflow: true, body: randomBytes(BODY_BYTES)};
  const body = Buffer.alloc(BODY_BYTES);
  for (let i = 0; i < MAX_TICKETS; i++) {
    for (const bit of positions(tickets[i] ?? cover())) body[bit >>> 3] |= 1 << (bit & 7);
  }
  return {overflow: false, body};
}

export function possibleTicket(page: ReturnType<typeof buildMembershipBody>, ticket: Buffer) {
  assert(!page.overflow, 'overflow requires funded reconciliation');
  const { body } = page;
  assert.equal(body.length, BODY_BYTES);
  return positions(ticket).every(bit => (body[bit >>> 3] & (1 << (bit & 7))) !== 0);
}

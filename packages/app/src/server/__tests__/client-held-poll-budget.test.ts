import { expect, it } from 'vitest';
import { clientHeldContentPollMs } from '../client-held-poll-budget.js';

it('leaves private transport reply headroom by default', () => {
  expect(clientHeldContentPollMs(false)).toBe(10_000);
  expect(clientHeldContentPollMs(true)).toBe(8_000);
});

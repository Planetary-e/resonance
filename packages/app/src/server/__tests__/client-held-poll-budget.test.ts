import { expect, it } from 'vitest';
import { clientHeldContentPollMs } from '../client-held-poll-budget.js';

it('shortens only an explicitly opted-in private receive window', () => {
  expect(clientHeldContentPollMs(false, false)).toBe(10_000);
  expect(clientHeldContentPollMs(false, true)).toBe(10_000);
  expect(clientHeldContentPollMs(true, false)).toBe(10_000);
  expect(clientHeldContentPollMs(true, true)).toBe(8_000);
});

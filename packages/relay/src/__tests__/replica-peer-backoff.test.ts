import { afterEach, expect, it, vi } from 'vitest';
import { ReplicaPeerBackoff } from '../replica-peer-backoff.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
it('isolates peers, preserves a rate cooldown across late replies, and resets after recovery', () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const retry = new ReplicaPeerBackoff();
  const reply = (reason: string | null) => [{ responderRelayId: 'a', reason }];
  retry.observe(['a'], reply('rate-limited'));
  retry.observe(['a'], reply(null));
  expect(retry.ready('b')).toBe(true);
  vi.advanceTimersByTime(60_000);
  expect(retry.ready('a')).toBe(false);
  vi.advanceTimersByTime(501);
  expect(retry.ready('a')).toBe(true);
  retry.observe(['a'], []);
  vi.advanceTimersByTime(999);
  expect(retry.ready('a')).toBe(false);
  vi.advanceTimersByTime(1);
  retry.observe(['a'], reply(null));
  retry.observe(['a'], []);
  vi.advanceTimersByTime(500);
  expect(retry.ready('a')).toBe(true);
});

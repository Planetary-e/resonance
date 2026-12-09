import { expect, it, vi } from 'vitest';
import { PublicationEntryFanout, type PrivateContact } from '../publication-entry-fanout.js';

const fronts = ['a', 'b', 'c'].map(s => ({ relayUrl: s, relayId: s.toUpperCase() }));
const contact = {} as PrivateContact;

it('seals before the physical challenge and rejects late, serial, duplicate or unbound entrants', async () => {
  const members = new PublicationEntryFanout('owner', 'op', fronts);
  const a = new AbortController(), b = new AbortController();
  expect(members.register('other-owner', 'op', 'a', 'A', 'entry', a.signal)).toBeUndefined();
  expect(members.register('owner', 'other', 'a', 'A', 'entry', a.signal)).toBeUndefined();
  expect(members.register('owner', 'op', 'a', 'B', 'entry', a.signal)).toBeUndefined();
  const first = members.register('owner', 'op', 'a', 'A', 'entry', a.signal)!;
  const second = members.register('owner', 'op', 'b', 'B', 'entry', b.signal)!;
  expect(members.register('owner', 'op', 'a', 'A', 'entry', a.signal)).toBeUndefined();
  let resolve!: (c: PrivateContact) => void;
  const discover = vi.fn((_entry: string, _signal: AbortSignal) => new Promise<PrivateContact>(r => { resolve = r; }));
  const one = first.read(discover, a.signal);
  expect(members.register('owner', 'op', 'c', 'C', 'entry', b.signal)).toBeUndefined();
  expect(discover).not.toHaveBeenCalled(); // Shared probe cannot predate the second dispatch.
  const two = second.read(discover, b.signal);
  await vi.waitFor(() => expect(discover).toHaveBeenCalledTimes(1));
  a.abort();
  await expect(one).rejects.toThrow();
  expect(discover.mock.calls[0][1].aborted).toBe(false);
  resolve(contact);
  expect(await two).toBe(contact);
  expect(discover).toHaveBeenCalledTimes(1);
  expect(members.register('owner', 'op', 'c', 'C', 'entry', b.signal)).toBeUndefined();
  await expect(second.read(discover, b.signal)).rejects.toThrow();
});

it('keeps independently drawn entries distinct and aborts a challenge after all members cancel', async () => {
  const members = new PublicationEntryFanout('owner', 'op', fronts);
  const a = new AbortController(), b = new AbortController();
  const first = members.register('owner', 'op', 'a', 'A', 'entry-1', a.signal)!;
  const second = members.register('owner', 'op', 'b', 'B', 'entry-2', b.signal)!;
  const discover = vi.fn((_entry: string, signal: AbortSignal) => new Promise<PrivateContact>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const one = first.read(discover, a.signal), two = second.read(discover, b.signal);
  await vi.waitFor(() => expect(discover).toHaveBeenCalledTimes(2));
  expect(discover.mock.calls.map(([endpoint]) => endpoint)).toEqual(['entry-1', 'entry-2']);
  a.abort(); b.abort();
  expect((await Promise.allSettled([one, two])).every(result => result.status === 'rejected')).toBe(true);
  expect(discover.mock.calls.every(([, signal]) => signal.aborted)).toBe(true);
});

it('does not admit new work after synchronous registration ends, even before a delayed challenge', async () => {
  const members = new PublicationEntryFanout('owner', 'op', fronts);
  const signal = new AbortController().signal;
  const first = members.register('owner', 'op', 'a', 'A', 'entry', signal)!;
  await Promise.resolve();
  expect(members.register('owner', 'op', 'b', 'B', 'entry', signal)).toBeUndefined();
  await expect(first.read(async () => contact, signal)).resolves.toBe(contact);
});

it('releases the remaining scheduled member if a registered peer never dispatches and cancels', async () => {
  const members = new PublicationEntryFanout('owner', 'op', fronts);
  const a = new AbortController(), b = new AbortController();
  const first = members.register('owner', 'op', 'a', 'A', 'entry', a.signal)!;
  members.register('owner', 'op', 'b', 'B', 'entry', b.signal);
  const discover = vi.fn(async () => contact);
  const one = first.read(discover, a.signal);
  await Promise.resolve();
  expect(discover).not.toHaveBeenCalled();
  b.abort();
  expect(await one).toBe(contact);
  expect(discover).toHaveBeenCalledTimes(1);
});

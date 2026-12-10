import { expect, it } from 'vitest';
import { createRelayLinkChallengeV1 } from '../../../core/src/relay-link';
import { volunteerClock } from '../volunteer-clock';

it.each([-500, 500])('bounds peer time with a handset offset of %i ms', offset => {
  const issued = 1_000_000;
  const raw = JSON.stringify(createRelayLinkChallengeV1(issued));
  const clock = volunteerClock(raw, 10, 30, issued + offset);
  expect(clock.earliest(45)).toBe(issued + 15);
  expect(clock.latest(45)).toBe(issued + 35);
});
it('rejects stale, future and long-delayed challenges', () => {
  const raw = JSON.stringify(createRelayLinkChallengeV1(100_000));
  expect(() => volunteerClock(raw, 0, 10, 90_000)).toThrow();
  expect(() => volunteerClock(raw, 0, 10, 110_000)).toThrow();
  expect(() => volunteerClock(raw, 0, 10_000, 100_000)).toThrow();
});

it('accepts a conforming shorter challenge on the local clock', () => {
  const challenge = {...createRelayLinkChallengeV1(100_000), expiresAt:104_000};
  const clock = volunteerClock(JSON.stringify(challenge), 10, 30, 100_020);
  expect(clock.earliest(40)).toBe(100_030);
  expect(clock.challenge.expiresAt).toBe(104_000);
});

it('retains existing copies across an uncertain expiry and refuses a future publication', async () => {
  const { volunteerStore } = await import('../volunteer');
  const { makePost } = await import('../exchange');
  const { createPublicationRecord } = await import('../../../core/src/protocol-v2');
  const endpoint = 'wss://pilot.example/';
  const store = volunteerStore({readVolunteer:() => null, saveVolunteer:() => {}}, endpoint);
  const post = () => makePost('Volunteer clock fixture', 'offer', new Uint8Array(64).fill(42), endpoint);
  const a = post(), b = post();
  const nearExpiry = a.record.expiresAt - 100;
  expect(store.put(a.record, nearExpiry).status).toBe('stored');
  const record = (at: number) => createPublicationRecord({
    groupId:'public', fingerprintEpoch:'pilot-static-v1', fingerprint:new Uint8Array(64).fill(42),
    itemType:'offer', createdAt:at, expiresAt:at + 3600000,
  }, b.keys);
  expect(store.put(record(nearExpiry + 10), nearExpiry, nearExpiry + 200).status).toBe('rejected');
  expect(store.put(record(nearExpiry), nearExpiry, nearExpiry + 200, nearExpiry + 150).status).toBe('stored');
  expect(store.state.records.some(r => r.signature === a.record.signature)).toBe(true);
});

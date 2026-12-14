import { afterEach, expect, it, vi } from 'vitest';
import { volunteerStore, runVolunteer } from '../volunteer';
import { volunteerRetry } from '../volunteer-schedule';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('retains the first slot over reactivation, cancels on pause, and honors a relay cooldown after restart', () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(.5);
  const memory = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v) });
  const sockets: Socket[] = [];
  class Socket {
    constructor() { sockets.push(this); }
    close() {}
    onclose?: (event: {code: number; reason: string}) => void;
  }
  vi.stubGlobal('WebSocket', Socket);
  const address = 'wss://pilot.example/';
  const store = volunteerStore({ readVolunteer: () => null, saveVolunteer: () => {} }, address);
  const run = () => runVolunteer(address, store, () => {});
  let stop = run();
  vi.advanceTimersByTime(500_000);
  stop();
  vi.advanceTimersByTime(100_000);
  stop = run();
  vi.advanceTimersByTime(299_999);
  expect(sockets).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(sockets).toHaveLength(1);
  sockets[0].onclose!({ code: 4008, reason: 'rate_limited:60000' });
  stop();
  stop = run();
  vi.advanceTimersByTime(60_749);
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(sockets).toHaveLength(2);
  stop();
  vi.runAllTimers();
  expect(sockets).toHaveLength(2);
});
it('bounds exponential jitter even after prolonged failures', () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(.5);
  expect(volunteerRetry(0, {code: 4008, reason: 'rate_limited'}).nextAt).toBe(Date.now() + 60_751);
  expect(volunteerRetry(7, {code: 1006, reason: ''})).toEqual({ failures: 7, nextAt: Date.now() + 45000 });
});

it('uses an OS grant during an initial wait and preserves an explicit relay retry deadline', () => {
  vi.useFakeTimers();
  const address = 'wss://pilot.example/';
  const key = 'resonance-volunteer-schedule:' + address;
  const memory = new Map<string,string>([[key, JSON.stringify({nextAt: Date.now() + 900000, failures: 0})]]);
  vi.stubGlobal('localStorage', { getItem:(k:string) => memory.get(k), setItem:(k:string,v:string) => memory.set(k,v) });
  const calls = vi.fn();
  vi.stubGlobal('WebSocket', class { constructor() { calls(); } close() {} });
  const store = volunteerStore({readVolunteer:() => null, saveVolunteer:() => {}}, address);
  const grant = () => runVolunteer(address, store, () => {}, 5000, true);
  let stop = grant();
  vi.advanceTimersByTime(5000);
  expect(calls).toHaveBeenCalledTimes(1);
  stop();
  memory.set(key, JSON.stringify({nextAt: Date.now() + 60000, failures: 1}));
  stop = grant();
  vi.advanceTimersByTime(59999);
  expect(calls).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(calls).toHaveBeenCalledTimes(2);
  stop();
});

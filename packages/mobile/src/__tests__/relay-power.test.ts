import { beforeEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  start: vi.fn(), stop: vi.fn(), addListener: vi.fn(), remove: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => native }));
import { runWithPowerPolicy, watchExternalPower } from '../relay-power';

beforeEach(() => {
  vi.resetAllMocks();
  native.addListener.mockResolvedValue({remove: native.remove});
  native.stop.mockResolvedValue(undefined);
});

it('starts from external power, pauses on unplug, resumes on plug and ignores events after cleanup', async () => {
  native.start.mockResolvedValue({external: true});
  const update = vi.fn();
  const stop = watchExternalPower(update);
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith(true));
  const emit = native.addListener.mock.calls[0][1];
  emit({external: false}); emit({external: true});
  stop(); emit({external: false});
  await vi.waitFor(() => expect(native.stop).toHaveBeenCalledOnce());
  expect(update.mock.calls.flat()).toEqual([true, false, true]);
  expect(native.remove).toHaveBeenCalledOnce();
});

it('keeps a newer unplug event when an older initial snapshot arrives late', async () => {
  let snapshot!: (state: {external: boolean}) => void;
  native.start.mockImplementation(() => new Promise(resolve => { snapshot = resolve; }));
  const update = vi.fn();
  const stop = watchExternalPower(update);
  await vi.waitFor(() => expect(native.start).toHaveBeenCalledOnce());
  native.addListener.mock.calls[0][1]({external: false});
  snapshot({external: true});
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(update.mock.calls.flat()).toEqual([false]);
  stop();
  await vi.waitFor(() => expect(native.stop).toHaveBeenCalledOnce());
});

it('keeps volunteering paused when native state is unavailable', async () => {
  native.start.mockRejectedValue(new Error('Unavailable'));
  const update = vi.fn();
  const stop = watchExternalPower(update);
  await vi.waitFor(() => expect(update.mock.calls.flat()).toEqual([false]));
  stop();
  await vi.waitFor(() => expect(native.stop).toHaveBeenCalledOnce());
});

it('owns one link while plugged in and closes it immediately on unplug and foreground cleanup', () => {
  let power!: (external: boolean) => void;
  const unwatch = vi.fn();
  const watch = (listener: typeof power) => { power = listener; return unwatch; };
  const disconnect = vi.fn();
  const start = vi.fn(() => disconnect);
  const cleanup = runWithPowerPolicy(true, start, vi.fn(), watch);
  expect(start).not.toHaveBeenCalled();
  power(false); power(true); power(true);
  expect(start).toHaveBeenCalledTimes(1);
  power(false); power(false);
  expect(disconnect).toHaveBeenCalledTimes(1);
  power(true); cleanup();
  expect(start).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(unwatch).toHaveBeenCalledOnce();
});

it('allows battery use only in the explicitly unrestricted mode without observing power', () => {
  const watch = vi.fn();
  const stop = vi.fn();
  const start = vi.fn(() => stop);
  const cleanup = runWithPowerPolicy(false, start, vi.fn(), watch);
  expect(watch).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledOnce();
  cleanup();
  expect(stop).toHaveBeenCalledOnce();
});

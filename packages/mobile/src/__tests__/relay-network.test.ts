import { expect, it, vi } from 'vitest';
import type { ConnectionStatus } from '@capacitor/network';
import { runWithNetworkPolicy } from '../relay-network';
import { runWithPowerPolicy } from '../relay-power';

function monitor(initial: ConnectionStatus['connectionType']) {
  let emit!: (state: ConnectionStatus) => void;
  const remove = vi.fn();
  const network = {
    addListener: vi.fn(async (_event, fn) => { emit = fn; return {remove}; }),
    getStatus: vi.fn(async () => ({connected: true, connectionType: initial})),
    removeAllListeners: vi.fn(),
  };
  return {network, remove, change: (type: ConnectionStatus['connectionType']) => emit({connected: type !== 'none', connectionType:type})};
}

it('waits for Wi-Fi by default, closes on handoff and restarts only after Wi-Fi returns', async () => {
  const net = monitor('cellular');
  const stop = vi.fn(), start = vi.fn(() => stop), paused = vi.fn();
  const cleanup = runWithNetworkPolicy(false, start, paused, net.network);
  await vi.waitFor(() => expect(paused).toHaveBeenCalledOnce());
  expect(start).not.toHaveBeenCalled();
  net.change('wifi'); net.change('wifi'); net.change('cellular'); net.change('unknown');
  expect(start).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
  net.change('wifi'); cleanup(); net.change('wifi');
  expect(start).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(net.remove).toHaveBeenCalledOnce();
});

it('permits cellular with consent and still requires power when charging-only is selected', async () => {
  const net = monitor('cellular');
  const stop = vi.fn(), start = vi.fn(() => stop);
  let power!: (external: boolean) => void;
  const cleanup = runWithNetworkPolicy(true, () => runWithPowerPolicy(true, start, vi.fn(), listener => {
    power = listener; return vi.fn();
  }), vi.fn(), net.network);
  await vi.waitFor(() => expect(power).toBeTypeOf('function'));
  expect(start).not.toHaveBeenCalled();
  power(true); net.change('wifi'); net.change('cellular');
  expect(start).toHaveBeenCalledOnce();
  power(false); power(true); net.change('unknown'); net.change('none');
  expect(stop).toHaveBeenCalledTimes(2);
  cleanup();
});

it('ignores a stale Wi-Fi snapshot after a cellular handoff', async () => {
  const net = monitor('wifi'), start = vi.fn(() => vi.fn());
  let resolve!: (state: ConnectionStatus) => void;
  net.network.getStatus.mockImplementation(() => new Promise(r => { resolve = r; }));
  const cleanup = runWithNetworkPolicy(false, start, vi.fn(), net.network);
  await vi.waitFor(() => expect(resolve).toBeDefined());
  net.change('cellular');
  resolve({connected:true, connectionType:'wifi'});
  await new Promise(r => setTimeout(r, 0));
  expect(start).not.toHaveBeenCalled();
  cleanup();
});

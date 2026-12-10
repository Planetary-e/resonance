import { Network, type ConnectionStatus } from '@capacitor/network';
import type { PluginListenerHandle } from '@capacitor/core';

export function runWithNetworkPolicy(
  allowCellular: boolean,
  start: () => () => void,
  paused: () => void,
  network = Network,
) {
  let live = true;
  let observed = false;
  let handle: PluginListenerHandle | undefined;
  let stop: (() => void) | undefined;

  function apply(state?: ConnectionStatus) {
    if (!live) return;
    if (state?.connected && (state.connectionType === 'wifi' || (allowCellular && state.connectionType === 'cellular'))) {
      stop ??= start();
    } else {
      stop?.();
      stop = undefined;
      paused();
    }
  }

  async function observe() {
    const listener = await network.addListener('networkStatusChange', state => {
      observed = true;
      apply(state);
    });
    if (!live) { await listener.remove(); return; }
    handle = listener;
    const state = await network.getStatus();
    if (!observed) apply(state);
  }
  void observe().catch(() => { if (!observed) apply(); });
  return () => {
    live = false;
    stop?.();
    void handle?.remove();
  };
}

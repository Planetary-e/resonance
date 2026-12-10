import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

interface PowerState { external: boolean }
interface RelayPowerPlugin {
  start(): Promise<PowerState>;
  stop(): Promise<void>;
  addListener(event: 'powerChanged', listener: (state: PowerState) => void): Promise<PluginListenerHandle>;
}
const power = registerPlugin<RelayPowerPlugin>('RelayPower');
let lifecycle = Promise.resolve();

// Serialize bridge operations so a late cleanup cannot cancel the next subscription.
export function watchExternalPower(update: (external: boolean) => void) {
  let live = true;
  let observed = false;
  let handle: PluginListenerHandle | undefined;
  lifecycle = lifecycle.then(async () => {
    if (!live) return;
    handle = await power.addListener('powerChanged', state => {
      observed = true;
      if (live) update(state.external === true);
    });
    if (!live) return;
    const state = await power.start();
    if (live && !observed) update(state.external === true);
  }).catch(() => { if (live) update(false); });
  return () => {
    live = false;
    lifecycle = lifecycle.then(async () => {
      try { await handle?.remove(); } finally { await power.stop(); }
    }).catch(() => {});
  };
}

// Own exactly one link while the selected power condition is satisfied.
export function runWithPowerPolicy(
  onlyPlugged: boolean,
  start: () => () => void,
  paused: () => void,
  watch = watchExternalPower,
) {
  let stop: (() => void) | undefined;
  function apply(external: boolean) {
    if (external) { stop ??= start(); return; }
    stop?.();
    stop = undefined;
    paused();
  }
  const unwatch = onlyPlugged ? watch(apply) : undefined;
  if (!onlyPlugged) apply(true);
  return () => { unwatch?.(); stop?.(); };
}

import React, { useEffect, useState } from 'react';
import { App } from '@capacitor/app';
import { runWithNetworkPolicy } from './relay-network';
import { runWithPowerPolicy } from './relay-power';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { overnightStore, volunteerLease } from './overnight';

import type { openVault } from './vault';

const overnight = registerPlugin<{ configure(options: {endpoint: string; key?: string; initial?: string; schedule?: string}): Promise<{scheduled?:boolean;state?:string}>;
  foreground(options:{endpoint:string;enabled:boolean;cellular:boolean}): Promise<void>;
  addListener(event:'status', fn:(s:{value:string})=>void):Promise<PluginListenerHandle> }>('Overnight');


interface Props {
  endpoint: string;
  vault: Awaited<ReturnType<typeof openVault>>;
  visible: boolean;
}

export function VolunteerSettings({ endpoint, vault, visible }: Props) {
  const preference = 'resonance-volunteer-enabled:' + endpoint;
  const [enabled, setEnabled] = useState(() => localStorage.getItem(preference) === 'yes');
  const powerPreference = 'resonance-volunteer-power:' + endpoint;
  const [onlyPlugged, setOnlyPlugged] = useState(() => localStorage.getItem(powerPreference) !== 'any');
  const cellularPreference = 'resonance-volunteer-cellular:' + endpoint;
  const [allowCellular, setAllowCellular] = useState(() => localStorage.getItem(cellularPreference) === 'yes');
  const [changing, setChanging] = useState(false);
  const [active, setActive] = useState(false);
  const [status, setStatus] = useState('');
  const [relayId, setRelayId] = useState('');
  useEffect(() => {
    let live = true;
    let observed = false;
    const subscription = App.addListener('appStateChange', state => {
      observed = true;
      if (live) setActive(state.isActive);
    });
    void subscription.then(() => App.getState()).then(state => {
      if (live && !observed) setActive(state.isActive);
    }).catch(() => { if (live) setActive(false); });
    return () => { live = false; void subscription.then(s => s.remove()); };
  }, []);
  const [key, setKey] = useState('');
  const [scheduled, setScheduled] = useState(true);
  const nativeEngine = Capacitor.getPlatform() === 'ios';
  useEffect(() => {
    let live = true;
    setKey('');
    void (async () => {
      if (!enabled) { await overnight.configure({endpoint}); return; }
      const scoped = await vault.volunteerKey(endpoint);
      if (!live) return;
      if (new URL(endpoint).protocol !== 'wss:') throw new Error();
      const store = overnightStore(endpoint, scoped, vault);
      setRelayId(store.state.identity.did);
      const name = 'resonance-overnight:' + endpoint;
      const migrated = 'resonance-native-store:' + endpoint;
      const initial = nativeEngine && !localStorage.getItem(migrated) ? localStorage.getItem(name)! : undefined;
      const schedule = initial ? localStorage.getItem('resonance-volunteer-schedule:' + new URL(endpoint).href) : null;
      const result = await overnight.configure({endpoint, key: scoped, initial, schedule: schedule ?? undefined});
      if (live) {
        if (result?.state) {
          localStorage.setItem(name, result.state);
          localStorage.setItem(migrated, 'yes');
        }
        setScheduled(result?.scheduled !== false);
        setKey(scoped);
      }
    })().catch(() => { if (live) setStatus('Couldn’t set up helping on this phone'); });
    return () => { live = false; };
  }, [enabled, endpoint, vault, nativeEngine]);
  useEffect(() => {
    if (!enabled || !active || !key) return;
    setStatus('Checking connection');
    const startRelay = () => {
      try {
        if (new URL(endpoint).protocol !== 'wss:') throw new Error();
        if (nativeEngine) {
          let live = true;
          const subscription = overnight.addListener('status', event => { if (live) setStatus(event.value); });
          void overnight.foreground({endpoint,enabled:true,cellular:allowCellular}).catch(() => { if (live) setStatus('Helping paused'); });
          return () => {
            live = false;
            void subscription.then(listener => listener.remove());
            void overnight.foreground({endpoint,enabled:false,cellular:false});
          };
        }
        return volunteerLease(endpoint, key, setStatus);
      } catch {
        setStatus('Couldn’t start helping on this device.');
        return () => {};
      }
    };
    return runWithNetworkPolicy(allowCellular, () => {
      setStatus(onlyPlugged ? 'Checking power' : 'Connecting');
      return runWithPowerPolicy(onlyPlugged, startRelay, () => setStatus('Waiting for power'));
    }, () => setStatus(allowCellular ? 'Waiting for a connection' : 'Waiting for Wi-Fi'));
  }, [enabled, active, key, onlyPlugged, allowCellular, endpoint, vault, nativeEngine]);
  if (!visible) return null;
  return <section>
    <label><input type="checkbox" checked={enabled} disabled={changing} onChange={async event => {
      const checked = event.target.checked;
      setChanging(true);
      try {
        if (!checked) await overnight.configure({endpoint});
        localStorage.setItem(preference, checked ? 'yes' : 'no');
        setEnabled(checked);
      } catch {
        setStatus('Couldn’t update helping on this phone');
      } finally { setChanging(false); }
    }} /> Help run Resonance</label>
    <p>Your phone can keep small copies of public matching information. When you leave the app, your phone can also help while charging on Wi-Fi. Your phone chooses when to run.</p>
    {enabled && <>
      <label><input type="checkbox" checked={onlyPlugged} onChange={event => {
        const checked = event.target.checked;
        localStorage.setItem(powerPreference, checked ? 'plugged' : 'any');
        setOnlyPlugged(checked);
      }} /> Only while plugged in</label>
      <label><input type="checkbox" checked={allowCellular} onChange={event => {
        const checked = event.target.checked;
        localStorage.setItem(cellularPreference, checked ? 'yes' : 'no');
        setAllowCellular(checked);
      }} /> Allow cellular data</label>
      {!scheduled && <p>Background helping is unavailable on this device.</p>}
      <p role="status">{active ? status : 'Waiting for a background opportunity'}</p>
      {relayId && <details><summary>Volunteer ID for the pilot organizer</summary><code>{relayId}</code></details>}
    </>}
  </section>;
}

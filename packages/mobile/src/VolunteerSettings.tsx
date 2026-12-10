import React, { useEffect, useState } from 'react';
import { App } from '@capacitor/app';
import { runWithNetworkPolicy } from './relay-network';
import { runWithPowerPolicy } from './relay-power';
import { runVolunteer, volunteerStore } from './volunteer';
import type { openVault } from './vault';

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
  useEffect(() => {
    if (!enabled || !active) return;
    setStatus('Checking connection');
    const startRelay = () => {
      try {
        if (new URL(endpoint).protocol !== 'wss:') throw new Error();
        const store = volunteerStore(vault, endpoint);
        setRelayId(store.state.identity.did);
        return runVolunteer(endpoint, store, setStatus);
      } catch {
        setStatus('Couldn’t start helping on this device.');
        return () => {};
      }
    };
    return runWithNetworkPolicy(allowCellular, () => {
      setStatus(onlyPlugged ? 'Checking power' : 'Connecting');
      return runWithPowerPolicy(onlyPlugged, startRelay, () => setStatus('Waiting for power'));
    }, () => setStatus(allowCellular ? 'Waiting for a connection' : 'Waiting for Wi-Fi'));
  }, [enabled, active, onlyPlugged, allowCellular, endpoint, vault]);
  if (!visible) return null;
  return <section>
    <label><input type="checkbox" checked={enabled} onChange={event => {
      const checked = event.target.checked;
      localStorage.setItem(preference, checked ? 'yes' : 'no');
      setEnabled(checked);
    }} /> Help run Resonance</label>
    <p>While Resonance is open, your phone can keep small copies of matching information for other people and answer searches. Helping pauses when you leave the app.</p>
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
      <p role="status">{active ? status : 'Paused'}</p>
      {relayId && <details><summary>Volunteer ID for the pilot organizer</summary><code>{relayId}</code></details>}
    </>}
  </section>;
}

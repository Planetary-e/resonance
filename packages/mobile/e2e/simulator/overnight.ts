import { registerPlugin } from '@capacitor/core';
import { openVault } from '../../src/vault';
import { overnightStore } from '../../src/overnight';

// Simulator-only entry point. Provision the normal identity and enrollment
// without opening a foreground socket. No foreground code can sign a receipt.
async function enroll() {
  const endpoint = 'wss://127.0.0.1:43728/';
  const vault = await openVault();
  const key = await vault.volunteerKey(endpoint);
  const store = overnightStore(endpoint, key, vault);
  localStorage.setItem('resonance-volunteer-enabled:' + endpoint, 'yes');
  const plugin = registerPlugin<{configure(options: {endpoint:string;key:string;initial:string}): Promise<{state:string;scheduled:boolean}>}>('Overnight');
  const name = 'resonance-overnight:' + endpoint;
  const result = await plugin.configure({endpoint,key,initial:localStorage.getItem(name)!});
  localStorage.setItem(name,result.state);
  const records = overnightStore(endpoint,key).state.records.length;
  const submitted = result.scheduled;
  await fetch('http://127.0.0.1:43729/report', {method:'POST',body:JSON.stringify({id:store.state.identity.did,submitted,locks:!!navigator.locks,records})});
  console.info('OVERNIGHT enrollment', store.state.identity.did, 'submitted', submitted,
    'locks', !!navigator.locks, 'records', store.state.records.length);
}
void enroll().catch(e => console.error('OVERNIGHT enrollment failed', String(e)));

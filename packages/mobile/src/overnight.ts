import { decodeBase64 } from '../../core/src/crypto';
import { encryptedStorage, type openVault } from './vault';
import { openVolunteerDatabase } from './volunteer-database';
import { runVolunteer, volunteerStore } from './volunteer';

export function overnightStore(endpoint: string, key: string, legacy?: Awaited<ReturnType<typeof openVault>>) {
  const name = 'resonance-overnight:' + endpoint;
  const codec = encryptedStorage(decodeBase64(key));
  if (!localStorage.getItem(name)) {
    if (!legacy) throw new Error('Volunteer identity has not been provisioned');
    codec.write(name, volunteerStore(legacy, endpoint).state);
  }
  return volunteerStore({
    readVolunteer: <T>() => codec.read<T>(name),
    saveVolunteer: (_, state) => codec.write(name, state),
  }, endpoint);
}

// Ownership spans the lifetime of the socket. Re-read state after taking the
// lock so a resumed UI sees records committed during a background grant.
export function volunteerLease(endpoint: string, key: string, status: (s: string) => void, windowMs?: number) {
  const abort = new AbortController();
  void navigator.locks.request('relay:' + endpoint, {signal: abort.signal}, async () => {
    if (abort.signal.aborted || localStorage.getItem('resonance-volunteer-enabled:' + endpoint) !== 'yes') return;
    const database = await openVolunteerDatabase(endpoint, key);
    try {
      if (abort.signal.aborted) return;
      const stop = runVolunteer(endpoint, database.store, status, windowMs, windowMs !== undefined);
      await new Promise<void>(resolve => abort.signal.addEventListener('abort', () => resolve(), {once:true}));
      await stop();
    } finally { database.close(); }
  }).catch(() => { if (!abort.signal.aborted) status('Couldn’t open volunteer storage'); });
  return () => abort.abort();
}

import { decodeBase64 } from '../../core/src/crypto';
import { encryptedStorage } from './vault';
import { volunteerStore } from './volunteer';

// A receipt can outlive the renderer. Use an IndexedDB strict commit for the
// authenticated ciphertext before acknowledging placement to the controller.
export async function openVolunteerDatabase(endpoint: string, key: string) {
  const name = 'resonance-overnight:' + endpoint;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('resonance-volunteer-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('replicas');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  let staged: string | undefined;
  async function commit() {
    if (staged === undefined) return;
    const value = staged;
    staged = undefined;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('replicas', 'readwrite', {durability:'strict'});
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Volunteer commit aborted'));
      tx.objectStore('replicas').put(value, endpoint);
    });
  }
  try {
    let saved = await new Promise<string | undefined>((resolve, reject) => {
      const request = db.transaction('replicas').objectStore('replicas').get(endpoint);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (saved === undefined) {
      saved = localStorage.getItem(name) ?? undefined;
      if (!saved) throw new Error('Volunteer identity has not been provisioned');
      staged = saved;
      await commit();
    }
    const codec = encryptedStorage(decodeBase64(key), {
      getItem: () => saved ?? null,
      setItem: (_, value) => { staged = value; },
    });
    const store = volunteerStore({
      readVolunteer: <T>() => codec.read<T>(name),
      saveVolunteer: (_, state) => codec.write(name, state),
    }, endpoint);
    return {store:{...store, commit}, close:() => db.close()};
  } catch (error) { db.close(); throw error; }
}

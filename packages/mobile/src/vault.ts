import { androidVault } from './android-vault';
import { Capacitor } from '@capacitor/core';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import { decodeBase64, encodeBase64, decodeUTF8, encodeUTF8, secretboxEncrypt, secretboxDecrypt } from '../../core/src/crypto';
import type { Post } from './exchange';

const keyName = 'resonance-v1-storage-key';
const prefix = 'resonance-post:';

export async function openVault() {
  if (!Capacitor.isNativePlatform()) throw new Error('Open the Resonance pilot app to use secure device storage.');
  const ids = Object.keys(localStorage).filter(key => key.startsWith(prefix));
  const create = !ids.length && !Object.keys(localStorage).some(id => id.startsWith('resonance-volunteer:'));
  let key: Uint8Array;
  if (Capacitor.getPlatform() === 'android') {
    key = decodeBase64((await androidVault.open({ create })).value);
  } else if ((await SecureStoragePlugin.keys()).value.includes(keyName)) {
    key = decodeBase64((await SecureStoragePlugin.get({ key: keyName })).value);
  } else {
    if (!create) {
      throw new Error('This device can no longer unlock its saved data.');
    }
    key = crypto.getRandomValues(new Uint8Array(32));
    await SecureStoragePlugin.set({ key: keyName, value: encodeBase64(key) });
  }
  if (key.length !== 32) throw new Error('Invalid device storage key.');
  const { read, write } = encryptedStorage(key);
  async function volunteerKey(endpoint: string) {
    const material = await crypto.subtle.importKey('raw', new Uint8Array(key), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
    return encodeBase64(new Uint8Array(await crypto.subtle.sign('HMAC', material,
      new TextEncoder().encode('resonance-overnight-v1:' + endpoint))));
  }
  function save(post: Post) { write(prefix + post.record.publicationId, post); }
  return {
    volunteerKey,
    posts: ids.map(id => read<Post>(id)).sort((a,b) => b.record.createdAt - a.record.createdAt), save,
    readVolunteer<T>(relay: string): T | null {
      const id = 'resonance-volunteer:' + relay;
      return localStorage.getItem(id) === null ? null : read<T>(id);
    },
    saveVolunteer(relay: string, value: unknown) { write('resonance-volunteer:' + relay, value); },
  };
}

export function encryptedStorage(key: Uint8Array,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  function read<T>(id: string): T {
    const { ciphertext, nonce } = JSON.parse(storage.getItem(id)!);
    const bytes = secretboxDecrypt(decodeBase64(ciphertext), decodeBase64(nonce), key);
    if (!bytes) throw new Error('A saved post could not be unlocked.');
    return JSON.parse(encodeUTF8(bytes), (_, value) =>
      value && typeof value.bytes === 'string' ? decodeBase64(value.bytes) : value);
  }
  function write(id: string, value: unknown) {
    const json = JSON.stringify(value, (_, value) => value instanceof Uint8Array ? { bytes: encodeBase64(value) } : value);
    const { nonce, ciphertext } = secretboxEncrypt(decodeUTF8(json), key);
    storage.setItem(id, JSON.stringify({
      nonce: encodeBase64(nonce), ciphertext: encodeBase64(ciphertext),
    }));
  }
  return { read, write };
}

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openVault } from '../vault';
import { makePost } from '../exchange';
import { encodeBase64 } from '../../../core/src/crypto';

const { open, keys, get, set, platform } = vi.hoisted(() => ({
  open: vi.fn(), keys: vi.fn(), get: vi.fn(), set: vi.fn(), platform: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: platform },
  registerPlugin: () => ({ open }),
}));
vi.mock('capacitor-secure-storage-plugin', () => ({ SecureStoragePlugin: { keys, get, set } }));

beforeEach(() => {
  vi.resetAllMocks();
  const storage: Record<string, string> = {};
  vi.stubGlobal('localStorage', Object.assign(storage, {
    setItem(id: string, value: string) { storage[id] = value; },
    getItem(id: string) { return storage[id] ?? null; },
  }));
});

afterEach(() => vi.unstubAllGlobals());

it.each(['android','ios'])('reopens encrypted signing material on %s and refuses replacement on failure', async os => {
  platform.mockReturnValue(os);
  const key = { value: encodeBase64(crypto.getRandomValues(new Uint8Array(32))) };
  open.mockResolvedValue(key);
  keys.mockResolvedValue({value:['resonance-v1-storage-key']});
  get.mockResolvedValue(key);
  const post = makePost('sensitive words', 'need', new Uint8Array(64), 'wss://example.test/');
  (await openVault()).save(post);
  expect(JSON.stringify(localStorage)).not.toContain(post.text);
  expect(JSON.stringify(localStorage)).not.toContain(encodeBase64(post.keys.signingKeyPair.secretKey));
  expect((await openVault()).posts).toEqual([post]);
  keys.mockResolvedValue({ value: [] });
  open.mockRejectedValue(new Error('Keystore unavailable'));
  await expect(openVault()).rejects.toThrow();
  if (os === 'android') {
    expect(open).toHaveBeenLastCalledWith({create:false});
    expect(keys).not.toHaveBeenCalled();
  }
  expect(set).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mobileNotifications } from '../push';

const { native, listeners, ready } = vi.hoisted(() => {
  const listeners = new Map<string, (value: {value:string}) => void>();
  return {listeners, ready:vi.fn(), native:{
    register:vi.fn(), unregister:vi.fn(), checkPermissions:vi.fn(), requestPermissions:vi.fn(),
    addListener:vi.fn(async (name: string, handler: (value: {value:string}) => void) => {
      listeners.set(name, handler);
      return {remove:async () => { listeners.delete(name); }};
    }),
  }};
});
vi.mock('@capacitor/core', () => ({
  Capacitor: {getPlatform: () => 'android'}, registerPlugin: () => ({pushConfigured:ready}),
}));
vi.mock('@capacitor/push-notifications', () => ({ PushNotifications:native }));

const storage = new Map<string,string>();
beforeEach(() => {
  vi.clearAllMocks();
  storage.clear();
  listeners.clear();
  vi.stubGlobal('localStorage', {
    getItem:storage.get.bind(storage), setItem:storage.set.bind(storage), removeItem:storage.delete.bind(storage),
  });
  vi.stubGlobal('document', {visibilityState:'visible'});
  ready.mockResolvedValue({ready:true});
  native.checkPermissions.mockResolvedValue({receive:'prompt'});
  native.requestPermissions.mockResolvedValue({receive:'granted'});
  native.unregister.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

it('registers only on opt-in, rotates in memory and ignores late callbacks after opt-out', async () => {
  const change = vi.fn(), wake = vi.fn();
  const service = mobileNotifications('public', vi.fn(), change, wake);
  expect(service.enabled()).toBe(false);
  expect(native.register).not.toHaveBeenCalled();
  await service.configure(true, true);
  expect(native.register).toHaveBeenCalledTimes(1);
  for (const value of ['one', 'one', 'two']) listeners.get('registration')!({value});
  expect(change).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenLastCalledWith({publicKey:'public', address:{provider:'fcm', token:'two'}});
  expect([...storage.values()]).toEqual(['on']);
  listeners.get('pushNotificationReceived')!({value:'untrusted'});
  expect(wake).toHaveBeenCalledWith();
  await service.configure(false);
  expect(native.unregister).toHaveBeenCalledOnce();
  listeners.get('registration')!({value:'late'});
  listeners.get('pushNotificationReceived')!({value:'late'});
  expect(change).toHaveBeenLastCalledWith();
  expect(wake).toHaveBeenCalledOnce();
  expect(storage.size).toBe(0);
  service.dispose();
  expect(listeners.size).toBe(0);
});

it('does not silently prompt, enroll on denial or call Firebase in an unconfigured build', async () => {
  const service = mobileNotifications('public', vi.fn(), vi.fn(), vi.fn());
  await service.configure(true);
  expect(native.requestPermissions).not.toHaveBeenCalled();
  native.requestPermissions.mockResolvedValue({receive:'denied'});
  await service.configure(true, true);
  ready.mockResolvedValue({ready:false});
  await service.configure(true, true);
  expect(native.requestPermissions).toHaveBeenCalledOnce();
  expect(native.register).not.toHaveBeenCalled();
  expect(service.enabled()).toBe(false);
  service.dispose();
});

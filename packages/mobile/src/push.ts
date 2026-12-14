import { androidVault } from './android-vault';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { MobilePush } from './exchange';

const preference = 'resonance-mobile-wake';

export function mobileNotifications(publicKey: string, update: (message: string) => void,
  change: (push?: MobilePush) => void, wake: () => void) {
  let enabled = localStorage.getItem(preference) === 'on';
  let listening = false;
  let disposed = false;
  let token: string | undefined;
  const listeners: PluginListenerHandle[] = [];

  async function listen() {
    if (listening) return;
    listeners.push(await PushNotifications.addListener('registration', result => {
      if (!enabled || disposed || token === result.value) return;
      token = result.value;
      const provider = Capacitor.getPlatform() === 'ios' ? 'apns' : 'fcm';
      change({ publicKey, address: {provider, token} });
      update('Alerts requested on compatible relays.');
    }));
    listeners.push(await PushNotifications.addListener('registrationError', () => {
      if (enabled && !disposed) update('Registration failed. Reopen the app or refresh to check for updates.');
    }));
    listeners.push(await PushNotifications.addListener('pushNotificationReceived', () => {
      if (enabled && !disposed && document.visibilityState === 'visible') wake();
    }));
    listening = true;
    if (disposed) dispose();
  }

  function dispose() {
    disposed = true;
    for (const listener of listeners.splice(0)) void listener.remove();
  }

  async function configure(on: boolean, prompt = false) {
    if (!on) {
      enabled = false;
      token = undefined;
      localStorage.removeItem(preference);
      change();
      try {
        if (Capacitor.getPlatform() !== 'android' || (await androidVault.pushConfigured()).ready) {
          await PushNotifications.unregister();
        }
      } catch { update('Check notification permissions in device settings.'); }
      return;
    }
    try {
      if (Capacitor.getPlatform() === 'android' && !(await androidVault.pushConfigured()).ready) {
        update('This build has no Android notification service.');
        return;
      }
      await listen();
      let permission = await PushNotifications.checkPermissions();
      if (prompt && permission.receive.startsWith('prompt')) permission = await PushNotifications.requestPermissions();
      if (disposed) return;
      if (permission.receive !== 'granted') {
        if (enabled) await configure(false);
        update('Allow notifications in device settings to receive alerts.');
        return;
      }
      localStorage.setItem(preference, 'on');
      enabled = true;
      update('Registering for alerts…');
      await PushNotifications.register();
    } catch {
      update('Alerts unavailable. You can still refresh your posts.');
    }
  }

  return { configure, dispose, enabled: () => enabled };
}

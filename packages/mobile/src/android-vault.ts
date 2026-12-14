import { registerPlugin } from '@capacitor/core';

export const androidVault = registerPlugin<{
  open(options: {create: boolean}): Promise<{value: string}>;
  pushConfigured(): Promise<{ready: boolean}>;
}>('DeviceVault');

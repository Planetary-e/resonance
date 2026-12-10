import { volunteerLease } from './overnight';

// The native host supplies only the key for the opted-in relay. Its own OS
// timer terminates this context even if JavaScript stops making progress.
Object.assign(window, {
  startOvernight(endpoint: string, key: string) {
    const url = new URL(endpoint);
    if (url.protocol !== 'wss:' || url.username || url.password) throw new Error('Invalid relay');
    return volunteerLease(endpoint, key, () => {}, 5000);
  },
});

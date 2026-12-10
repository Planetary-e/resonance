import { overnightStore, volunteerLease } from './overnight';
import { installVolunteerSocket } from './android-socket';
import { runVolunteer } from './volunteer';

// The native host supplies only the key for the opted-in relay. Its own OS
// timer terminates this context even if JavaScript stops making progress.
Object.assign(window, {
  startOvernight(endpoint: string, key: string) {
    const url = new URL(endpoint);
    if (url.protocol !== 'wss:' || url.username || url.password) throw new Error('Invalid relay');
    installVolunteerSocket();
    return volunteerLease(endpoint, key, status => console.info('resonance-worker: ' + status), 5000);
  },
});

Object.assign(window, {
  startNativeVolunteer(endpoint: string, key: string, grant: boolean, status: (s: string) => void) {
    return runVolunteer(endpoint, overnightStore(endpoint, key), status, grant ? 0 : undefined, grant);
  },
});

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { openStoreAsync } from '../../store.js';

const [path, boundary] = process.argv.slice(2);
const store = await openStoreAsync(path, new Uint8Array(32));
const publish = fs.renameSync;
fs.renameSync = (from, to) => {
  if (!String(from).endsWith('.tmp')) return publish(from, to);
  if (boundary === 'after') publish(from, to);
  process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
store.recordMailboxReceipt('candidate', 'synthetic', 'application-operation');
throw new Error('Crash boundary not reached');

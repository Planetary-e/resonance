import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, webcrypto } from 'node:crypto';
import { providers, type Providers } from './providers.js';
import { wakeGateway } from './server.js';

const path = process.argv[2];
if (!path) throw new Error('Supply a private gateway configuration file');
const algorithm = {name: 'ECDH', namedCurve: 'P-256'};
if (process.argv[3] === '--init') {
  const keys = await webcrypto.subtle.generateKey(algorithm, true, ['deriveBits']);
  const privateKey = await webcrypto.subtle.exportKey('jwk', keys.privateKey);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64');
  writeFileSync(path, JSON.stringify({privateKey, publicKey, bearer:randomBytes(32).toString('base64url')}, null, 2),
    {flag:'wx', mode:0o600});
  console.log('VITE_MOBILE_WAKE_PUBLIC_KEY=' + publicKey);
} else {
  let config: Providers & {privateKey: JsonWebKey; bearer: string};
  try { config = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot read gateway configuration'); }
  if (!config.apns && !config.fcm) throw new Error('Configure APNs or FCM');
  const key = await crypto.subtle.importKey('jwk', config.privateKey, algorithm, false, ['deriveBits']);
  wakeGateway(key, config.bearer, providers(config)).listen(9450, '127.0.0.1');
}

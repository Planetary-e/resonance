import { readFileSync } from 'node:fs';
import { createRelayServer } from '@resonance/relay';

const server = createRelayServer({
  host: '0.0.0.0', port: 8443, persistDir: '/tmp/relay',
  identityPassphrase: process.env.LAB_RELAY, hybridResponses: true,
  tls: { cert: readFileSync('/tmp/cert.pem'), key: readFileSync('/tmp/key.pem') },
});
await server.start();
console.log('READY');

/** Synthetic bootstrap only. After mutual consent, run the field observer unmodified. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { createPublicationRecord, generatePublicationKeyMaterial } from '@resonance/core';
import { createIdentityManager } from '../../packages/node/src/identity.js';
import { DB_FILENAME, IDENTITY_FILENAME, deriveStoreKey } from '../../packages/node/src/config.js';
import { openStoreAsync } from '../../packages/node/src/store.js';
import { createRelayClient } from '../../packages/node/src/relay-client.js';
import { createPairwiseChannelManagerV2 } from '../../packages/node/src/pairwise-channel-v2.js';

const [role, host, stun, useTurn] = process.argv.slice(2);
const relay = 'wss://' + host + ':8443';
const input = createInterface({ input: process.stdin, terminal: false });
async function barrier(name: string) {
  console.log(name);
  if (await input.question('') !== 'go') throw new Error('Barrier aborted');
}
const profile = '/tmp/profile';
mkdirSync(profile, { mode: 0o700 });
const password = randomBytes(32).toString('hex');
const identity = await createIdentityManager(profile + '/' + IDENTITY_FILENAME).create(password);
const store = await openStoreAsync(profile + '/' + DB_FILENAME, deriveStoreKey(identity));
const client = createRelayClient({ relayUrl: relay });
const manager = createPairwiseChannelManagerV2(store, client);
const type = role === 'A' ? 'offer' : 'need';
const keys = generatePublicationKeyMaterial();
const createdAt = Date.now();
const record = createPublicationRecord({
  groupId: 'public', fingerprintEpoch: 'pilot-static-v1', itemType: type,
  fingerprint: new Uint8Array(64).fill(42), createdAt, expiresAt: createdAt + 3600000,
}, keys);
store.insertItem({ id: type, type, rawText: type, embedding: new Float32Array([1]), privacyLevel: 'medium' });
store.insertPublication(type, record, keys);
manager.setInvitationPolicy(record.publicationId, 'review');
await client.submitPublicationOperation(record);
await barrier('published');
await manager.syncMailboxes();
const matches = store.listMailboxMatches();
if (matches.length !== 1) throw new Error('Expected exactly one match');
const id = matches[0].matchId;
if (role === 'A') await manager.initiate(id);
await barrier('offered');
if (role === 'B') {
  await manager.syncMailboxes();
  const invitations = manager.listPendingInvitations(record.publicationId);
  if (invitations.length !== 1 || invitations[0].matchId !== id || !invitations[0].hybrid
    || manager.getByMatchId(id)) throw new Error('Expected pending hybrid consent');
  await manager.acceptInvitation(id, invitations[0].offerId);
}
await barrier('accepted');
if (role === 'A') await manager.syncMailboxes();
const channel = manager.getByMatchId(id);
if (channel?.status !== 'active' || !channel.accept?.hybrid) throw new Error('Expected hybrid activation');
const server = { host: stun, port: 3478 };
const ice = useTurn === 'yes'
  ? { stun: server, turn: { ...server, username: 'observer', password: process.env.LAB_TURN } }
  : { stun: server };
writeFileSync('/tmp/config.json', JSON.stringify({
  profile, password, relay, channelId: channel.channelId, allowAddressDisclosure: true, ice,
}), { mode: 0o600 });
store.close();
client.disconnect();
input.close();

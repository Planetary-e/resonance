import { createHash, timingSafeEqual } from 'node:crypto';
import {
  createContentPollRequestV1,
  parseContentChannelOperationV2,
  type AdmissionCapabilityV2,
  type RelationshipKeyMaterial,
} from '@resonance/core';
import { ContentGrantStore } from '../../content-grant-store.js';
import { createRelayClient } from '../../relay-client.js';

const config = JSON.parse(process.env.RESONANCE_TEST_CLIENT_HELD_CONTENT_REQUESTER!);
const controlToken = Buffer.from(process.env.RESONANCE_TEST_CONTROL_TOKEN!, 'base64url');
const store = ContentGrantStore.open({
  path: config.path,
  encryptionKey: Buffer.from(config.key, 'base64url'),
});
const relationship: RelationshipKeyMaterial = {
  relationshipId: config.relationship.relationshipId,
  mailboxId: config.relationship.mailboxId,
  signingKeyPair: {
    publicKey: Uint8Array.from(Buffer.from(config.relationship.signingPublicKey, 'base64')),
    secretKey: Uint8Array.from(Buffer.from(config.relationship.signingSecretKey, 'base64')),
  },
  channelKeyPair: {
    publicKey: Uint8Array.from(Buffer.from(config.relationship.channelPublicKey, 'base64')),
    secretKey: Uint8Array.from(Buffer.from(config.relationship.channelSecretKey, 'base64')),
  },
  mailboxKeyPair: {
    publicKey: Uint8Array.from(Buffer.from(config.relationship.mailboxPublicKey, 'base64')),
    secretKey: Uint8Array.from(Buffer.from(config.relationship.mailboxSecretKey, 'base64')),
  },
};
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const network = createRelayClient({
  relayUrl: config.relayUrl,
  admissionCapabilityProvider: context => ({
    version: 2,
    kind: 'admission-capability',
    scheme: 'live-test-v1',
    issuer: 'community:test',
    token: digest(`token:${context.requestBinding}`),
    requestProof: digest(context.requestBinding),
  } satisfies AdmissionCapabilityV2),
});

function authenticated(message: any): boolean {
  if (typeof message?.token !== 'string') return false;
  const supplied = Buffer.from(message.token, 'base64url');
  return supplied.length === controlToken.length && timingSafeEqual(supplied, controlToken);
}

process.on('message', async (message: any) => {
  if (!authenticated(message)) {
    process.send?.({ id: message?.id, error: 'Fixture control authentication failed' });
    return;
  }
  try {
    if (message.command === 'stop') {
      network.disconnect();
      store.close();
      process.send?.({ id: message.id, result: true });
      process.exit(0);
      return;
    }
    if (message.command !== 'run' || typeof message.operationId !== 'string') {
      throw new Error('Unknown fixture command');
    }
    const raw = await network.pollContent(createContentPollRequestV1({
      channelId: config.channelId,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30_000,
    }, relationship));
    const operation = parseContentChannelOperationV2(raw);
    if (operation.messageId !== message.operationId) throw new Error('Unexpected content operation');
    process.send?.({ event: 'network-receipt', operationId: operation.messageId }, () => {
      process.kill(process.pid, 'SIGKILL');
    });
  } catch (error) {
    process.send?.({ id: message.id, error: String(error) });
  }
});

process.send?.({ event: 'ready' });

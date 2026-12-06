import { expect, it } from 'vitest';
import {
  CONTENT_HANDOFF_FRAME_TYPE, CONTENT_SEND_FRAME_TYPE, LEASED_INDEX_OPERATION_FRAME_TYPE,
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE, createContentChannelOperationV2, createContentDeliveryAckV1,
  createContentHandoffRequestV1, createContentPollRequestV1, createContentRequestV1,
  createLeasedIndexV1, createOriginalCommitmentV1, generateOriginalCommitmentKeyV1,
  generateLeasedIndexKeyMaterialV1, generateRelationshipKeyMaterial, parseClientHeldFrameV1,
  parseClientHeldResponsePayloadV1, serializeContentChannelOperationV2, diagnosticOperationKind,
} from '../index.js';

const now = 1_800_000_000_000;
function fixture() {
  const owner = generateLeasedIndexKeyMaterialV1(), requester = generateLeasedIndexKeyMaterialV1();
  const recipient = generateRelationshipKeyMaterial(), sender = generateRelationshipKeyMaterial();
  const index = createLeasedIndexV1({ groupId: 'public', itemType: 'offer', derivationId: 'handoff-rpc',
    fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
    originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
    createdAt: now, expiresAt: now + 86_400_000 }, owner);
  const channelId = `chn_${'H'.repeat(43)}`;
  const request = createContentRequestV1({ channelId, requesterRelationshipId: sender.relationshipId,
    index, createdAt: now, expiresAt: now + 5_000 }, requester);
  const operationBytes = serializeContentChannelOperationV2(createContentChannelOperationV2({ record: request,
    recipientRelationshipId: recipient.relationshipId, sequence: 1, sharedKey: new Uint8Array(32).fill(1),
    relationshipKeys: sender, createdAt: now, expiresAt: now + 5_000 }));
  const ack = createContentDeliveryAckV1({ operationBytes, createdAt: now, expiresAt: now + 5_000 }, recipient);
  const poll = createContentPollRequestV1({ channelId, createdAt: now, expiresAt: now + 1_000 }, recipient);
  return { index, operationBytes, ack, poll, recipient };
}

it('separates the independently signed ACK from successor validation', () => {
  const { ack, poll } = fixture();
  const request = createContentHandoffRequestV1(ack, poll);
  expect(parseClientHeldFrameV1(JSON.stringify({ type: CONTENT_HANDOFF_FRAME_TYPE, request }))).toMatchObject({ request });
  expect(parseClientHeldFrameV1(JSON.stringify({ type: CONTENT_HANDOFF_FRAME_TYPE,
    request: { ...request, poll: { invalid: true } }, admission: { invalid: true } }))).toMatchObject({ request: { ack } });
  expect(() => parseClientHeldFrameV1(JSON.stringify({ type: CONTENT_HANDOFF_FRAME_TYPE,
    request: { ...request, ack: { ...ack, signature: 'invalid' } } }))).toThrow();
});

it('rejects creator-side cross-channel or recipient bindings', () => {
  const { ack, recipient } = fixture();
  const other = createContentPollRequestV1({ channelId: `chn_${'X'.repeat(43)}`, createdAt: now, expiresAt: now + 1000 }, recipient);
  expect(() => createContentHandoffRequestV1(ack, other)).toThrow('binding mismatch');
});

it('keeps sender metadata opt-in and rejects malformed ceilings or unrelated-frame fields', () => {
  const { operationBytes, index } = fixture();
  expect(parseClientHeldFrameV1(JSON.stringify({ type: CONTENT_SEND_FRAME_TYPE, operationBytes, releaseBy: now + 10_000 })))
    .toMatchObject({ releaseBy: now + 10_000 });
  for (const releaseBy of [-1, null, '100', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parseClientHeldFrameV1(JSON.stringify({ type: CONTENT_SEND_FRAME_TYPE, operationBytes, releaseBy }))).toThrow();
  }
  expect(() => parseClientHeldFrameV1(JSON.stringify({ type: LEASED_INDEX_OPERATION_FRAME_TYPE,
    operationBytes: JSON.stringify(index), releaseBy: now + 10_000 }))).toThrow();
});

it('does not parse false ACKs, phantom deliveries or readiness-only statuses as a completed handoff', () => {
  const { ack, poll, operationBytes } = fixture();
  const response = { kind: 'content-handoff', requestId: poll.pollId, ackId: ack.ackId, acknowledged: true, status: 'refused' };
  expect(parseClientHeldResponsePayloadV1(response, poll.pollId, 'content-handoff')).toEqual(response);
  for (const altered of [{ ...response, acknowledged: false }, { ...response, status: 'ready' },
    { ...response, status: 'delivered' }, { ...response, operationBytes }]) {
    expect(() => parseClientHeldResponsePayloadV1(altered, poll.pollId, 'content-handoff')).toThrow();
  }
  expect(parseClientHeldResponsePayloadV1({ ...response, status: 'delivered', operationBytes }, poll.pollId, 'content-handoff'))
    .toMatchObject({ acknowledged: true, status: 'delivered' });
  expect(diagnosticOperationKind(JSON.stringify({ type: CLIENT_HELD_RESPONSE_MESSAGE_TYPE, payload: response }))).toBe('content');
});

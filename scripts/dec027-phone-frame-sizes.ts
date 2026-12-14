// Measure serialized application frames for the overnight phone-placement model.
import { createRelayReplicaPutFrameV1, createRelayReplicaPutV1, createRelayReplicaReceiptFrameV1,
  createRelayReplicaReceiptV1, generateIdentity } from '@resonance/core';
import { makePost } from '../packages/mobile/src/exchange';

const origin = generateIdentity(), phone = generateIdentity();
const bytes = (frame: unknown) => Buffer.byteLength(JSON.stringify(frame));
const samples = [];
for (let i = 0; i < 100; i++) {
  const post = makePost('Local fixture', i % 2 ? 'need' : 'offer', crypto.getRandomValues(new Uint8Array(64)), 'wss://pilot.invalid');
  const put = createRelayReplicaPutV1(post.record, origin);
  const ack = createRelayReplicaReceiptV1(put, phone, { status: 'stored' });
  samples.push([bytes(post.record), bytes(createRelayReplicaPutFrameV1(put)), bytes(createRelayReplicaReceiptFrameV1(ack))]);
}
const median = (i: number) => samples.map(s => s[i]).sort((a,b) => a-b)[50];
console.log(JSON.stringify({ samples: samples.length, recordBytes: median(0), putBytes: median(1), ackBytes: median(2) }, null, 2));

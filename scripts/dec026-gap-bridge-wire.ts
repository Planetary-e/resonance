/** Measure actual transfer of public origin cut certificates and a synchronized fresh head. */
import assert from 'node:assert/strict';
import { openSharedPageEndpoint, transferSharedPages } from './dec026-shared-page-wire.js';

export async function measureBridgeTransfer(bundles: Buffer[][], verify: (bytes: Buffer, front: number, sequence: number) => void) {
  const fronts = bundles.length, caches = 3, clients = 16;
  const count = bundles[0].length;
  assert.equal(fronts,5);
  assert.equal(count,37);
  const copies = Array.from({length:caches}, () => Array.from({length:fronts}, () => [] as Buffer[]));
  type Stream = Awaited<ReturnType<typeof transferSharedPages>>;
  const publication: Stream[] = [], reconnect: Stream[] = [];
  for (const [front, rows] of bundles.entries()) {
    const source = await openSharedPageEndpoint(rows);
    try {
      for (let cache = 0; cache < caches; cache++) {
        publication.push(await transferSharedPages({port:source.port,after:0,through:count,expected:rows,
          verify:(bytes,seq)=>verify(bytes,front,seq),
          onVerified:bytes=>{copies[cache][front].push(Buffer.from(bytes));}}));
      }
    } finally { await source.close(); }
  }
  assert(copies.every(cache => cache.every(rows => rows.length === count)));
  for (const [cache, perOrigin] of copies.entries()) {
    const rows = perOrigin[0].map((_, i) => Buffer.concat(perOrigin.map(origin => origin[i])));
    const endpoint = await openSharedPageEndpoint(rows);
    try {
      for (let client = cache; client < clients; client += caches) {
        reconnect.push(await transferSharedPages({port:endpoint.port,after:0,through:count,expected:rows,
          verify(bytes,seq) {
            const size = perOrigin[0][seq-1].length;
            assert.equal(bytes.length,fronts*size);
            for (let front=0;front<fronts;front++) verify(bytes.subarray(front*size,(front+1)*size),front,seq);
          }}));
      }
    } finally { await endpoint.close(); }
  }
  function totals(entries: Stream[]) {
    assert(entries.every(e=>e.complete && e.freshVerifiedTLS && e.encryptedTcpBytes !== null));
    return {connections:entries.length, tcpBytes:entries.reduce((n,e)=>n+e.encryptedTcpBytes!,0),
      acceptedBodyBytes:entries.reduce((n,e)=>n+e.acceptedBodyBytes,0),
      strictStreamFailures:entries.filter(e=>!e.naturalClosePass).length};
  }
  return {publication:totals(publication),reconnect:totals(reconnect),publicationStreams:publication,reconnectStreams:reconnect};
}

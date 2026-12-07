/** Fresh-connection price for one normal public seal and a separate fresh tip issuance round. */
import assert from 'node:assert/strict';
import { openSharedPageEndpoint, transferSharedPages } from './dec026-shared-page-wire.js';

export async function publishOnce(rows: Buffer[], verify: (bytes: Buffer, front: number) => void) {
  assert.equal(rows.length,5);
  const transfers = [];
  for (const [front,row] of rows.entries()) {
    const source = await openSharedPageEndpoint([row]);
    try {
      for (let cache=0;cache<3;cache++) {
        const stream = await transferSharedPages({port:source.port,after:0,through:1,expected:[row],
          verify:bytes=>verify(bytes,front)});
        transfers.push({front,cache,...stream});
      }
    } finally { await source.close(); }
  }
  assert(transfers.every(t=>t.complete && t.freshVerifiedTLS && t.encryptedTcpBytes !== null));
  return {connections:transfers.length, tcpBytes:transfers.reduce((n,t)=>n+t.encryptedTcpBytes!,0),
    acceptedBodyBytes:transfers.reduce((n,t)=>n+t.acceptedBodyBytes,0),
    strictStreamFailures:transfers.filter(t=>!t.naturalClosePass).length, transfers};
}

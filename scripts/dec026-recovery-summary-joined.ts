/** Actual journal pages -> verified WSS -> independent public cache -> local matching -> original paid store service.
 * Fixture only: the protected service remains in-process, and the original foreground offer is already expired.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { runRecoverySummaryControl } from './dec026-recovery-summary-control.js';
import { decodeSummaryPage, summaryDigest, SUMMARY_INTERVAL_MS } from './dec026-recovery-summary.js';
import { openSharedPageEndpoint, transferSharedPages } from './dec026-shared-page-wire.js';

type Transfer = Awaited<ReturnType<typeof transferSharedPages>>;
const publicTransfers: { role: 'origin-to-cache' | 'cache-to-client'; origin: number | null; result: Transfer }[] = [];
const ordering: { event: string; elapsedMs: number }[] = [];
const began = performance.now();
const mark = (event: string) => ordering.push({ event, elapsedMs: performance.now() - began });
let callbackUsed = false;

const control = await runRecoverySummaryControl({
  async transfer(originalPages, context) {
    assert(!callbackUsed && originalPages.length === 5 && context.signers.length === 5);
    callbackUsed = true;
    mark('actual-journal-signed-pages-ready-after-source-reopen');
    const sourceEndpoints: Awaited<ReturnType<typeof openSharedPageEndpoint>>[] = [];
    let cacheEndpoint: Awaited<ReturnType<typeof openSharedPageEndpoint>> | undefined;
    // This cache has no store, protected scope, client secret, or admission capability.
    const cachePages: Buffer[] = [];
    const verify = (bytes: Buffer, origin: number) => {
      const page = decodeSummaryPage(bytes, context.signers[origin]);
      assert.equal(page.sequence, context.sequence);
      assert.equal(page.from, context.originMs + (page.sequence - 1) * SUMMARY_INTERVAL_MS);
      assert.equal(page.to, context.originMs + page.sequence * SUMMARY_INTERVAL_MS);
      assert(page.issuedAt <= context.nowMs && context.nowMs < page.expiresAt);
      assert(page.complete && bytes.equals(originalPages[origin]));
    };
    try {
      // Each independent original signer publishes its one actual first interval.
      for (let origin = 0; origin < 5; origin++) {
        const source = await openSharedPageEndpoint([originalPages[origin]], context.sequence - 1);
        sourceEndpoints.push(source);
        const result = await transferSharedPages({
          port: source.port, after: context.sequence - 1, through: context.sequence,
          expected: [originalPages[origin]],
          verify: bytes => verify(bytes, origin),
          onVerified: bytes => cachePages.push(Buffer.from(bytes)),
        });
        publicTransfers.push({ role: 'origin-to-cache', origin, result });
        assert(result.complete && result.freshVerifiedTLS && result.naturalClosePass);
        assert.deepEqual(source.stats(), { requests: 1, sendFailures: 0 });
      }
      assert.equal(cachePages.length, 5);
      mark('all-five-original-pages-verified-and-cached');
      // Public fixed origin order, not a protected per-owner selection. The cache's range indexes
      // the five carrier rows; the original page sequence/signature is verified independently.
      cacheEndpoint = await openSharedPageEndpoint(cachePages, 0);
      const received: Buffer[] = [];
      const result = await transferSharedPages({
        port: cacheEndpoint.port, after: 0, through: 5, expected: cachePages,
        verify: (bytes, row) => verify(bytes, row - 1),
        onVerified: bytes => received.push(Buffer.from(bytes)),
      });
      publicTransfers.push({ role: 'cache-to-client', origin: null, result });
      assert(result.complete && result.freshVerifiedTLS && result.naturalClosePass);
      assert.deepEqual(cacheEndpoint.stats(), { requests: 1, sendFailures: 0 });
      assert(received.every((bytes, origin) => bytes.equals(originalPages[origin])));
      mark('client-verified-exact-five-pages-before-local-match-and-paid-read');
      return received;
    } finally {
      await cacheEndpoint?.close();
      for (const endpoint of sourceEndpoints) await endpoint.close();
    }
  },
});
mark('original-paid-service-and-durable-reopen-controls-completed');
assert(callbackUsed && control.transferApplied && control.originalJournalSIGKILL);
assert.equal(control.finalOwnerRows, 15);
assert.equal(control.finalOwnerPendingACKs, 0);
assert.equal(control.counts.localMatchMailboxQueries, 0);
assert.equal(publicTransfers.length, 6);
assert(publicTransfers.every(row => row.result.complete && row.result.naturalClosePass));

const total = (field: 'encryptedTcpBytes' | 'encryptedTcpUpBytes' | 'encryptedTcpDownBytes' | 'acceptedBodyBytes' | 'publicRequestBytes') =>
  publicTransfers.reduce((sum, row) => sum + (row.result[field] ?? 0), 0);
const sourcePaths = [
  'scripts/dec026-recovery-summary-joined.ts',
  'scripts/dec026-shared-page-wire.ts',
  'scripts/dec026-closed-stream-proxy.ts',
];
console.log(JSON.stringify({
  kind: 'actual-journal-wss-cache-summary-match-paid-store-recovery',
  qualified: false,
  scope: 'Five actual original signed journal pages transferred over six fresh verified WSS connections through an independent cache before local matching and existing configured paid in-process service. No routed protected WSS, native capture, full workload, or fresh original foreground success.',
  ordering,
  publicTransferTotals: {
    originalPageBytes: control.firstPages.reduce((sum, page) => sum + Buffer.from(page, 'base64').length, 0),
    carriedPageBytes: total('acceptedBodyBytes'),
    publicRequestBytes: total('publicRequestBytes'),
    encryptedTcpUpBytes: total('encryptedTcpUpBytes'),
    encryptedTcpDownBytes: total('encryptedTcpDownBytes'),
    encryptedTcpBytes: total('encryptedTcpBytes'),
    connections: publicTransfers.length,
    strictNaturalClosedConnections: publicTransfers.filter(row => row.result.naturalClosePass).length,
  },
  originalPageDigests: control.firstPages.map(page => summaryDigest(Buffer.from(page, 'base64')).toString('hex')),
  publicTransfers,
  control,
  limits: [
    'Public transfer counters include actual TLS/WS stream and natural teardown at the transparent proxies; not IP packets, retransmissions, native reconciliation, or protected-service bytes.',
    'Cache is independently instantiated but runs on the same host/process, with repository test CA and server certificates. Original origin signatures, not cache identity, establish page provenance.',
    'One logical accepted interval boundary and one five-origin page cohort. Not six-hour retention transfer or arbitrary reconnect phase coverage; current unsealed tail and fresh head authority remain separate gates.',
    'Healthy witness writes/flushes occur in this joined run, but elapsed ordering spans genuine wallet provisioning and all later negative controls; it is not an application latency qualification.',
    'Every protected paid read and original ACK in the underlying control remains in-process. No wire/version negotiation, remote grant provisioning, or operator deployment is implemented.',
  ],
  source: sourcePaths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })),
}, null, 2));

/** Temporary evaluation module; the repository's product server is never written. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { createRelayServer } from '../packages/relay/src/server.js';
export async function loadDeferredAckServer() {
  const path = resolve('packages/relay/src/server.ts'), original = readFileSync(path, 'utf8');
  const start = original.indexOf('      if (frame.type === OFFLINE_ACK_FETCH_FRAME_TYPE) {');
  const end = original.indexOf('      if (frame.type === OFFLINE_ACK_FRAME_TYPE) {', start);
  assert(start > 0 && end > start);
  const block = original.slice(start, end);
  assert(block.includes("await authorizeAdmission(ws, request.requestId, frame.admission, 'mailbox-fetch', request, now)"));
  assert(block.includes("rateLimiter.check(`transport:${ip}`, 'search')"));
  const before = '        const result = generationMailbox.fetchAck(request, now);';
  assert.equal(original.split(before).length, 2, 'one exact original ACK-fetch seam');
  const replacement = `        const result = await evaluationDeferredAck.await({
          front: relayIdentity.did, request,
          read: currentNow => generationMailbox.fetchAck(request, currentNow),
          alive: () => !stopping && ws.readyState === WebSocket.OPEN,
          mayWait: () => {
            const current = leasedIndexes.currentByLease(request.clientLeaseId);
            return !!current && createLeasedIndexGenerationIdV1(current) === request.generationId
              && isLeasedIndexActiveV1(current, Date.now())
              && !generationMailbox.isGenerationQuarantined(request.clientLeaseId, request.generationId);
          },
          onClose: listener => { ws.once('close', listener); return () => ws.off('close', listener); },
          closeTransport: () => ws.close(1011, 'fixture_selected_wait_interrupted'),
        });
        if (stopping || ws.readyState !== WebSocket.OPEN || Date.now() < request.createdAt || Date.now() >= request.expiresAt) return;`;
  assert(block.includes(before));
  let adapted = original.replace(before, replacement);
  // Retain original module identities: only module specifiers become absolute URLs.
  const require = createRequire(path);
  adapted = adapted.replace(/(from\s+|import\s*\()(['"])([^'"]+)\2/g, (all, prefix, quote, specifier) => {
    if (specifier.startsWith('node:')) return all;
    let target: string;
    if (specifier.startsWith('.')) {
      target = resolve(dirname(path), specifier);
      if (!existsSync(target) && target.endsWith('.js') && existsSync(target.slice(0, -3) + '.ts')) target = target.slice(0, -3) + '.ts';
      assert(existsSync(target), 'original relative module exists');
    } else target = require.resolve(specifier);
    return prefix + quote + pathToFileURL(target).href + quote;
  });
  adapted = `import { evaluationDeferredAck } from '${pathToFileURL(resolve('scripts/dec026-deferred-ack.ts')).href}';\n` + adapted;
  const directory = mkdtempSync(join(tmpdir(), 'dec026-deferred-server-'));
  try {
    const file = join(directory, 'server.ts'); writeFileSync(file, adapted);
    const module = await import(pathToFileURL(file).href) as { createRelayServer: typeof createRelayServer };
    return { createRelayServer: module.createRelayServer, originalSha256: createHash('sha256').update(original).digest('hex'),
      adaptedSha256: createHash('sha256').update(adapted).digest('hex'), changedSemanticSites: 1,
      originalAdmissionAndSearchPreserved: true, productFileWritten: false };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

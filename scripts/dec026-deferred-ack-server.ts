/** Temporary evaluation module; the repository's product server is never written. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { evaluationDeferredAck } from './dec026-deferred-ack.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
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
        if (stopping || ws.readyState !== WebSocket.OPEN || Date.now() < request.createdAt || Date.now() >= request.expiresAt) return;
        deferredAckResponseValid = () => {
          if (stopping || ws.readyState !== WebSocket.OPEN || Date.now() < request.createdAt || Date.now() >= request.expiresAt) return false;
          if (result.status !== 'acknowledged') return true;
          const current = generationMailbox.fetchAck(request, Date.now());
          return current.status === 'acknowledged' && current.ackBytes === result.ackBytes;
        };`;
  assert(block.includes(before));
  let adapted = original.replace(before, replacement);
  const connectionState = "    let privateReply: { responseKey: string; requestId: string } | null = null;";
  assert.equal(adapted.split(connectionState).length, 2);
  adapted=adapted.replace(connectionState,connectionState+'\n    let deferredAckResponseValid: (() => boolean) | undefined;');
  const responseStart=adapted.indexOf('    function sendClientResponse('), responseEnd=adapted.indexOf('    function respondClientHeld(',responseStart);
  const responseBlock=adapted.slice(responseStart,responseEnd), responseGuard='        if (ws.readyState !== WebSocket.OPEN) return;';
  assert.equal(responseBlock.split(responseGuard).length,2);
  adapted=adapted.slice(0,responseStart)+responseBlock.replace(responseGuard,"        if (ws.readyState !== WebSocket.OPEN) return;\n        if (deferredAckResponseValid && !deferredAckResponseValid()) { ws.close(4000, 'fixture_deferred_response_expired'); return; }")+adapted.slice(responseEnd);
  // Retain original module identities: only module specifiers become absolute URLs.
  adapted = adapted.replace(/(from\s+|import\s*\()(['"])([^'"]+)\2/g, (all, prefix, quote, specifier) => {
    if (specifier.startsWith('node:')) return all;
    let target: string;
    if (specifier.startsWith('.')) {
      target = resolve(dirname(path), specifier);
      if (!existsSync(target) && target.endsWith('.js') && existsSync(target.slice(0, -3) + '.ts')) target = target.slice(0, -3) + '.ts';
      assert(existsSync(target), 'original relative module exists');
    } else return prefix + quote + import.meta.resolve(specifier) + quote;
    return prefix + quote + pathToFileURL(target).href + quote;
  });
  adapted = `import { evaluationDeferredAck } from '${pathToFileURL(resolve('scripts/dec026-deferred-ack.ts')).href}';\n` + adapted;
  adapted += '\nexport { RateLimiter as __evaluationRateLimiter, MailboxGenerationStore as __evaluationMailboxGenerationStore, WebSocket as __evaluationWS, evaluationDeferredAck as __evaluationDeferredAck };\n';
  const directory = mkdtempSync(join(tmpdir(), 'dec026-deferred-server-'));
  try {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
    const file = join(directory, 'server.ts'); writeFileSync(file, adapted);
    const module = await import(pathToFileURL(file).href) as { createRelayServer: typeof createRelayServer; __evaluationRateLimiter: typeof RateLimiter; __evaluationMailboxGenerationStore: typeof MailboxGenerationStore; __evaluationWS: typeof WebSocket; __evaluationDeferredAck: typeof evaluationDeferredAck };
    assert.equal(module.__evaluationRateLimiter, RateLimiter, 'original limiter module identity retained');
    assert.equal(module.__evaluationMailboxGenerationStore, MailboxGenerationStore, 'original mailbox-store module identity retained');
    assert.equal(module.__evaluationWS, WebSocket, 'original shared WS constructor retained');
    assert.equal(module.__evaluationDeferredAck, evaluationDeferredAck, 'same exact controller registry retained');
    return { createRelayServer: module.createRelayServer, originalSha256: createHash('sha256').update(original).digest('hex'),
      adaptedSha256: createHash('sha256').update(adapted).digest('hex'), changedSemanticSites: 2,
      originalAdmissionAndSearchPreserved: true, productFileWritten: false, originalModuleIdentityMatched: true };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

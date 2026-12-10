#!/usr/bin/env node

/**
 * Resonance Desktop — Entry point.
 * Starts the HTTP server and opens the browser.
 */

import { createAppServer } from './server.js';
import { closeSession } from './session.js';

const PORT = parseInt(process.env.RESONANCE_PORT ?? '3000');
const RELAY_URL = process.env.RESONANCE_RELAY ?? 'ws://localhost:9091';
const SHUTDOWN_LINE = '{"type":"resonance-shutdown","version":1}';

const server = createAppServer({ port: PORT, relayUrl: RELAY_URL });
let shutdownPromise: Promise<void> | undefined;

async function main(): Promise<void> {
  console.log('Starting Resonance...');
  const actualPort = await server.start();
  // Print a machine-readable line so the Tauri shell can detect the port
  console.log(`RESONANCE_READY:${actualPort}`);
  console.log(`Resonance running on port ${actualPort}`);
}

function shutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  const forced = setTimeout(() => process.exit(1), 10_000);
  forced.unref();
  shutdownPromise = (async () => {
    console.log('\nShutting down...');
    await closeSession();
    await server.stop();
    clearTimeout(forced);
    process.exit(0);
  })();
  return shutdownPromise;
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

if (process.env.RESONANCE_DESKTOP_IPC === '1') {
  let pending = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    pending += chunk;
    if (pending.length > 4096) { pending = ''; return; }
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) if (line === SHUTDOWN_LINE) void shutdown();
  });
  process.stdin.on('end', () => { void shutdown(); });
  process.stdin.resume();
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});

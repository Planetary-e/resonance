import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import initSqlJs from 'sql.js';
import {
  createMatchNoticeMessage,
  createMatchOperationV2,
  createPublicationRecord,
  createPublicationTombstone,
  generateIdentity,
  generatePublicationKeyMaterial,
} from '@resonance/core';
import { DB_FILENAME, deriveStoreKey, IDENTITY_FILENAME } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { openStoreAsync } from '../store.js';

it.each([5, 6, 7, 8])('reviews pending and historical notices offline across CLI restarts without rewriting schema v%i', async version => {
  const dir = mkdtempSync(join(tmpdir(), 'resonance-matches-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const password = 'test-password';
  const identity = await createIdentityManager(join(dir, IDENTITY_FILENAME)).create(password);
  const path = join(dir, DB_FILENAME);
  const store = await openStoreAsync(path, deriveStoreKey(identity));
  const now = Date.now();
  const base = {
    groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(42),
    createdAt: now - 60_000, expiresAt: now + 86_400_000,
  };
  const relay = generateIdentity();
  function addNotice(id: string, expiresAt: number, withdraw = false) {
    const keys = generatePublicationKeyMaterial();
    const local = createPublicationRecord({ ...base, itemType: 'need' }, keys);
    const partner = createPublicationRecord({ ...base, itemType: 'offer' }, generatePublicationKeyMaterial());
    store.insertItem({
      id, type: 'need', rawText: 'private description', embedding: new Float32Array([1]), privacyLevel: 'high',
    });
    store.insertPublication(id, local, keys);
    const operation = createMatchOperationV2(local, partner, relay, { createdAt: now - 30_000, expiresAt });
    const notice = createMatchNoticeMessage(local, partner, operation, relay);
    expect(store.insertMailboxMatch(id, notice)).toBe(true);
    expect(store.insertMailboxMatch(id, notice)).toBe(false);
    if (withdraw) {
      store.setPublicationTombstone(id, createPublicationTombstone(local, 'withdrawn', keys.signingKeyPair, now));
    }
    return notice.payload;
  }
  const expired = addNotice('expired', now - 1);
  const withdrawn = addNotice('withdrawn', base.expiresAt, true);
  const pending = addNotice('pending', base.expiresAt);
  const url = 'wss://private-history.example/';
  if (version >= 6) store.setPublicationRelays('pending', [{ url, publish: 'acknowledged' }]);
  store.close();
  if (version < 8) {
    // Reconstruct the previous schema with the same signed notices and tombstone.
    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(path));
    try {
      db.run('DROP TABLE application_messages; UPDATE schema_version SET version=7');
      if (version < 7) db.run('DROP TABLE invitation_review; DROP TABLE pairwise_invitations; UPDATE schema_version SET version=6');
      if (version === 5) db.run(`ALTER TABLE publication_secrets DROP COLUMN relays_encrypted;
        ALTER TABLE publication_secrets DROP COLUMN relays_nonce;
        UPDATE schema_version SET version=5`);
      writeFileSync(path, db.export());
    } finally { db.close(); }
  }
  utimesSync(path, 1, 1);
  const modified = statSync(path).mtimeMs;

  const logs = join(dir, 'cli-logs');
  function matches(...args: string[]) {
    const cli = fileURLToPath(new URL('../cli.ts', import.meta.url));
    return execFileSync(process.execPath, ['--import', 'tsx', cli, 'matches', '--log-level', 'debug', '--log-dir', logs, ...args], {
      env: { ...process.env, RESONANCE_DATA_DIR: dir }, input: password + '\n', encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }
  const current = matches();
  expect(current).toContain(pending.matchId);
  expect(current).not.toContain(expired.matchId);
  expect(current).not.toContain(withdrawn.matchId);
  const history = matches('--all');
  expect(history.match(/^  match_\S+$/gm)?.map(line => line.trim())).toEqual([
    pending.matchId, withdrawn.matchId, expired.matchId,
  ]);
  expect([...history.matchAll(/Status:\s+(\S+)/g)].map(match => match[1])).toEqual(['pending', 'withdrawn', 'expired']);
  expect(history).toContain(expired.partnerPublicationId);
  for (const secret of [url, identity.did, relay.did, 'private description', expired.partnerMailbox.id, expired.partnerPublicationKey]) {
    expect(history).not.toContain(secret);
  }
  const records = readFileSync(join(logs, 'current.ndjson'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  // Neither the selected view nor the notices themselves belong in diagnostics.
  const lifecycle = [
    { timestamp: expect.any(String), level: 'debug', command: 'matches', event: 'command_started', message: 'Starting command.' },
    { timestamp: expect.any(String), level: 'info', command: 'matches', event: 'command_completed', message: 'Command completed.' },
  ];
  expect(records).toEqual([...lifecycle, ...lifecycle]);
  expect(statSync(path).mtimeMs).toBe(modified);
  const reopened = await openStoreAsync(path, deriveStoreKey(identity));
  try {
    expect(reopened.getPublicationRelays('pending')).toEqual(version === 5 ? [] : [{ url, publish: 'acknowledged' }]);
    expect(reopened.listMatchNotifications({ all: true }).map(n => n.status)).toEqual(['pending', 'withdrawn', 'expired']);
  } finally { reopened.close({ persist: false }); }
}, 15_000);

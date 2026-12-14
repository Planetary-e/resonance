import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import initSqlJs from 'sql.js';
import { createPublicationRecord, generatePublicationKeyMaterial, encodeBase64 } from '@resonance/core';
import { openStoreAsync } from '../store.js';
import { openNativeMemoryStoreDatabase } from '../local-store-database.js';

const previous = process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE;
const roots: string[] = [];
afterEach(() => {
  if (previous === undefined) delete process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE;
  else process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE = previous;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function path() { const root = mkdtempSync(join(tmpdir(), 'native-store-control-')); roots.push(root); return join(root, 'encrypted-fields.db'); }
function backend(value: string) { process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE = value; }
const key = new Uint8Array(32).fill(91);
const embedding = new Float32Array(Array.from({ length: 768 }, (_, i) => (i + 1) / 8192));
function publication() {
  const keys = generatePublicationKeyMaterial();
  return { keys, record: createPublicationRecord({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
    fingerprint: new Uint8Array(64).fill(77), itemType: 'need', createdAt: 1_800_000_000_000, expiresAt: 1_800_086_400_000 }, keys) };
}
async function inspect(file: string, mutate?: string) {
  const SQL = await initSqlJs(); const db = new SQL.Database(readFileSync(file));
  try {
    if (mutate) { db.run(mutate); writeFileSync(file, db.export()); }
    return { schema: db.exec('SELECT version FROM schema_version')[0].values[0][0],
      integrity: db.exec('PRAGMA quick_check')[0].values[0][0], foreignKeys: db.exec('PRAGMA foreign_key_check'),
      fields: db.exec('SELECT raw_text_encrypted, raw_text_nonce, embedding_encrypted, embedding_nonce FROM items ORDER BY id')[0]?.values };
  } finally { db.close(); }
}

for (const [first, second] of [['0', '1'], ['1', '0']]) {
  it(`preserves real encrypted fields/publication bytes across backend ${first} -> ${second} -> ${first}`, async () => {
    const file = path(), initial = publication(), next = publication(), secret = 'private publication original ☃';
    backend(first); let store = await openStoreAsync(file, key);
    store.insertItem({ id: 'one', type: 'need', rawText: secret, embedding, privacyLevel: 'medium' });
    store.insertPublication('one', initial.record, initial.keys); store.updateItemStatus('one', 'published'); store.close();
    const before = await inspect(file);
    expect(before).toMatchObject({ schema: 8, integrity: 'ok', foreignKeys: [] });
    const raw = readFileSync(file);
    for (const bytes of [Buffer.from(secret), Buffer.from(embedding.buffer), Buffer.from(initial.keys.signingKeyPair.secretKey), Buffer.from(initial.keys.mailboxKeyPair.secretKey), Buffer.from(encodeBase64(initial.keys.signingKeyPair.secretKey))]) expect(raw.includes(bytes)).toBe(false);
    backend(second); store = await openStoreAsync(file, key);
    expect(store.getItem('one')).toMatchObject({ rawText: secret, status: 'published', embedding });
    expect(store.getPublicationForItem('one')).toMatchObject(initial); store.close();
    expect((await inspect(file)).fields).toEqual(before.fields);
    store = await openStoreAsync(file, key);
    store.insertItem({ id: 'two', type: 'need', rawText: 'second private original', embedding, privacyLevel: 'high' });
    store.insertPublication('two', next.record, next.keys); store.close();
    backend(first); store = await openStoreAsync(file, key);
    expect(store.listItems()).toHaveLength(2); expect(store.getPublicationForItem('two')).toMatchObject(next); store.close();
    expect((await inspect(file)).integrity).toBe('ok');
    expect(readdirSync(roots.at(-1)!)).toEqual(['encrypted-fields.db']);
    store = await openStoreAsync(file, new Uint8Array(32).fill(92));
    expect(() => store.getItem('one')).toThrow('Decryption failed'); expect(() => store.getPublicationForItem('one')).toThrow('Decryption failed'); store.close();
  });
}
for (const selected of ['0', '1']) {
  it(`rolls back a real publication transaction after its second statement fails (${selected})`, async () => {
    backend(selected); const file = path(), { keys, record } = publication();
    let store = await openStoreAsync(file, key);
    store.insertItem({ id: 'one', type: 'need', rawText: 'private rollback original', embedding, privacyLevel: 'medium' });
    store.updateItemStatus('one', 'published'); store.close();
    await inspect(file, "CREATE TRIGGER reject_status BEFORE UPDATE OF status ON items BEGIN SELECT RAISE(ABORT, 'control abort'); END;");
    store = await openStoreAsync(file, key);
    expect(() => store.insertPublication('one', record, keys)).toThrow('control abort');
    expect(store.getPublicationForItem('one')).toBeNull(); expect(store.getItem('one')!.status).toBe('published'); store.close();
    backend(selected === '1' ? '0' : '1'); store = await openStoreAsync(file, key);
    expect(store.getPublicationForItem('one')).toBeNull(); expect(store.getItem('one')!.status).toBe('published'); store.close();
  });
  it(`migrates a preexisting encrypted v1 item without rewriting its ciphertext (${selected})`, async () => {
    backend(selected === '1' ? '0' : '1'); const file = path();
    let store = await openStoreAsync(file, key);
    store.insertItem({ id: 'legacy', type: 'need', rawText: 'legacy private original', embedding, privacyLevel: 'medium' }); store.close();
    await inspect(file, 'DROP TABLE application_messages; DROP TABLE invitation_review; DROP TABLE pairwise_invitations; DROP TABLE publication_secrets; DROP TABLE mailbox_matches; DROP TABLE pairwise_channels; DROP TABLE mailbox_receipts; DROP TABLE pairwise_messages; UPDATE schema_version SET version=1');
    const before = await inspect(file); expect(before.schema).toBe(1);
    backend(selected); store = await openStoreAsync(file, key);
    expect(store.getItem('legacy')).toMatchObject({ rawText: 'legacy private original', embedding });
    const { record, keys } = publication(); store.insertPublication('legacy', record, keys); store.close();
    const after = await inspect(file); expect(after.schema).toBe(8); expect(after.fields).toEqual(before.fields);
    backend(selected === '1' ? '0' : '1'); store = await openStoreAsync(file, key);
    expect(store.getPublicationForItem('legacy')).toMatchObject({ record, keys }); store.close();
  });
  it(`migrates v5 publications without inventing relay history and protects new addresses (${selected})`, async () => {
    backend(selected);
    const file = path(), { record, keys } = publication();
    let store = await openStoreAsync(file, key);
    store.insertItem({ id: 'existing', type: 'need', rawText: 'private', embedding, privacyLevel: 'medium' });
    store.insertPublication('existing', record, keys);
    store.updateItemStatus('existing', 'published');
    store.close();
    await inspect(file, `DROP TABLE application_messages; DROP TABLE invitation_review; DROP TABLE pairwise_invitations;
      ALTER TABLE publication_secrets DROP COLUMN relays_encrypted;
      ALTER TABLE publication_secrets DROP COLUMN relays_nonce;
      UPDATE schema_version SET version=5`);
    store = await openStoreAsync(file, key);
    expect(store.getPublicationRelays('existing')).toEqual([]);
    expect(store.getItem('existing')?.status).toBe('published');
    expect(store.getPublicationForItem('existing')?.record).toEqual(record);
    const url = 'wss://private-relay.example/';
    store.setPublicationRelays('existing', [{ url, publish: 'acknowledged' }]);
    store.close();
    expect(readFileSync(file).includes(url)).toBe(false);
    backend(selected === '1' ? '0' : '1');
    store = await openStoreAsync(file, key);
    expect(store.getPublicationRelays('existing')).toEqual([{ url, publish: 'acknowledged' }]);
    store.close();
    await inspect(file, 'UPDATE publication_secrets SET relays_encrypted = zeroblob(length(relays_encrypted))');
    store = await openStoreAsync(file, key);
    expect(() => store.getPublicationRelays('existing')).toThrow('Decryption failed');
    store.close();
  });
  it(`keeps v7 invitation review enabled after the application migration (${selected})`, async () => {
    backend(selected);
    const file = path(), { record, keys } = publication();
    let store = await openStoreAsync(file, key);
    store.insertItem({ id: 'existing', type: 'need', rawText: 'private', embedding, privacyLevel: 'medium' });
    store.insertPublication('existing', record, keys);
    store.setInvitationPolicy(record.publicationId, 'review');
    store.close();
    const before = await inspect(file, 'DROP TABLE application_messages; UPDATE schema_version SET version=7');
    store = await openStoreAsync(file, key);
    expect(store.getInvitationPolicy(record.publicationId)).toBe('review');
    expect(store.listApplicationMessages('synthetic')).toEqual([]);
    store.close();
    expect(await inspect(file)).toMatchObject({ schema: 8, integrity: 'ok', fields: before.fields });
  });
  it(`rejects future schema and corrupt snapshots without replacing bytes (${selected})`, async () => {
    backend(selected); const file = path(); const store = await openStoreAsync(file, key); store.close();
    await inspect(file, 'UPDATE schema_version SET version=9'); const before = readFileSync(file);
    await expect(openStoreAsync(file, key)).rejects.toThrow('newer'); expect(readFileSync(file)).toEqual(before);
    writeFileSync(file, 'invalid SQLite snapshot');
    await expect(openStoreAsync(file, key)).rejects.toThrow(); expect(readFileSync(file).toString()).toBe('invalid SQLite snapshot');
  });
}
it('fails closed without native snapshot support and leaves default backend usable', async () => {
  const prototype = DatabaseSync.prototype as unknown as { serialize?: unknown };
  const original = prototype.serialize;
  try {
    prototype.serialize = undefined;
    await expect(openNativeMemoryStoreDatabase()).rejects.toThrow('snapshot API unavailable');
    backend('0'); const store = await openStoreAsync(':memory:', key); store.close();
  } finally { prototype.serialize = original; }
});

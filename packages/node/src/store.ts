/**
 * Encrypted local data store backed by SQLite (sql.js — pure WASM, no native code).
 *
 * Sensitive fields (raw text, embedding, relay history) use secretbox
 * with an identity-derived key. The legacy perturbed column is unencrypted.
 * Protocol v2 sends only the signed fingerprint record.
 */

import { acquireLocalStateLock, canonicalLocalStatePath } from '@resonance/core/local-state';
import { cancelAttempts } from './relationship-dispatch.js';
import { pendingKemKey, supportsHybridChannel } from './hybrid-channel.js';
import { validatePublicationRelays, type PublicationRelay } from './publication-relays.js';
import initSqlJs from 'sql.js';
import { openNativeMemoryStoreDatabase, type LocalStoreDatabase } from './local-store-database.js';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { discardInterruptedSnapshots, publishStoreSnapshot } from './store-snapshot.js';
import {
  secretboxEncrypt,
  secretboxDecrypt,
  decodeBase64,
  decodeUTF8,
  encodeBase64,
  encodeUTF8,
  type ItemType,
  type MatchNoticePayload,
  type Message,
  type ConsentOfferV2,
  type ConsentAcceptV2,
  isApplicationContentV2,
  isApplicationProtocolV2,
  type ApplicationContentV2,
  type ChannelContentV2,
  type ChannelOperationV2,
  type PublicationKeyMaterial,
  type PublicationRecord,
  type PublicationTombstone,
  type PrivacyLevel,
  type RelationshipKeyMaterial,
  type RelationshipMailboxV2,
  verifyConsentOfferV2,
  verifyConsentAcceptV2,
  verifyChannelOperationV2,
  verifyPublicationRecord,
  verifyPublicationTombstone,
  verifyMatchNoticeMessage,
} from '@resonance/core';

// --- Public types ---

export interface StoredItem {
  id: string;
  type: ItemType;
  rawText: string;
  embedding: Float32Array;
  perturbed: Float32Array | null;
  privacyLevel: PrivacyLevel;
  epsilon: number | null;
  status: 'local' | 'published' | 'withdrawn';
  createdAt: string;
  updatedAt: string;
}

export interface CreateItemInput {
  id: string;
  type: ItemType;
  rawText: string;
  embedding: Float32Array;
  privacyLevel: PrivacyLevel;
  perturbed?: Float32Array;
  epsilon?: number;
}

export interface StoredMatch {
  id: string;
  itemId: string;
  partnerDID: string;
  similarity: number;
  relayId: string | null;
  status: 'pending' | 'consented' | 'confirmed' | 'rejected' | 'expired';
  createdAt: string;
}

export interface CreateMatchInput {
  id: string;
  itemId: string;
  partnerDID: string;
  similarity: number;
  relayId?: string;
}

export interface StoredChannel {
  id: string;
  matchId: string;
  partnerDID: string;
  sharedKey: Uint8Array | null;
  status: 'pending' | 'active' | 'closed';
  createdAt: string;
}

export interface CreateChannelInput {
  id: string;
  matchId: string;
  partnerDID: string;
  sharedKey?: Uint8Array;
}

export interface StoredPublication {
  itemId: string;
  publicationId: string;
  record: PublicationRecord;
  tombstone: PublicationTombstone | null;
  keys: PublicationKeyMaterial;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMailboxMatch {
  matchId: string;
  itemId: string;
  publicationId: string;
  partnerPublicationId: string;
  partnerMailboxId: string;
  similarity: number;
  notice: Message<MatchNoticePayload>;
  createdAt: string;
}

export interface LocalMatchNotification {
  matchId: string;
  partnerPublicationId: string;
  similarity: number;
  createdAt: string;
  status: 'pending' | 'handled' | 'unavailable' | PublicationTombstone['reason'];
}

export type InvitationPolicy = 'automatic' | 'review';
export type StoredInvitation =
  | { status: 'pending'; offer: ConsentOfferV2 }
  | { status: 'declined' | 'cancelled' };

export interface ApplicationPolicyV2 {
  protocol: string;
  version: number;
  retention: 'handoff' | 'history';
}

export interface StoredApplicationMessageV2 extends ApplicationContentV2 {
  channelId: string;
  messageId: string;
  direction: 'sent' | 'received';
  sequence: number;
  expiresAt: number;
  retention: ApplicationPolicyV2['retention'];
}

export const MAX_APPLICATION_HANDOFFS_V2 = 8;

export interface StoredPairwiseChannel {
  application?: ApplicationPolicyV2;
  channelId: string | null;
  matchId: string;
  localPublicationId: string;
  partnerPublicationId: string;
  role: 'initiator' | 'responder';
  status: 'offer-pending' | 'offer-sent' | 'accept-pending' | 'active' | 'closing' | 'closed';
  localKeys: RelationshipKeyMaterial;
  /** PKCS#8, only inside the encrypted pending offer state. */
  pendingKemSecret?: string;
  partnerRelationshipId: string | null;
  partnerRelationshipKey: string | null;
  partnerChannelKey: string | null;
  partnerMailbox: RelationshipMailboxV2 | null;
  sharedKey: Uint8Array | null;
  nextOutboundSequence: number;
  lastInboundSequence: number;
  pendingOutbound: ChannelOperationV2 | null;
  /** A deposit ACK does not prove receipt. Retain the cutoff for the next signed operation. */
  lastDisclosure?: { expiresAt: number; explicit: boolean };
  /** Absent on legacy records. Only an explicit false proves no dispatch. */
  disclosureDispatched?: boolean;
  cancelledDisclosure?: 'not-sent' | 'unknown';
  offer: ConsentOfferV2;
  accept: ConsentAcceptV2 | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredPairwiseMessage {
  messageId: string;
  channelId: string;
  direction: 'sent' | 'received';
  sequence: number;
  kind: 'disclosure' | 'close';
  content: ChannelContentV2 | null;
  createdAt: string;
}

export interface LocalStore {
  insertItem(input: CreateItemInput): void;
  getItem(id: string): StoredItem | null;
  listItems(filter?: { type?: ItemType; status?: string }): StoredItem[];
  updateItemStatus(id: string, status: string): void;
  setPerturbed(id: string, perturbed: Float32Array, epsilon: number): void;

  insertPublication(itemId: string, record: PublicationRecord, keys: PublicationKeyMaterial): void;
  getPublication(publicationId: string): StoredPublication | null;
  getPublicationForItem(itemId: string): StoredPublication | null;
  setPublicationTombstone(itemId: string, tombstone: PublicationTombstone): void;
  getPublicationRelays(itemId: string): PublicationRelay[];
  setPublicationRelays(itemId: string, relays: PublicationRelay[]): void;
  listPublications(): StoredPublication[];
  insertMailboxMatch(itemId: string, notice: Message<MatchNoticePayload>): boolean;
  listMailboxMatches(): StoredMailboxMatch[];
  listMatchNotifications(options?: { all?: boolean }): LocalMatchNotification[];
  setInvitationPolicy(publicationId: string, policy: InvitationPolicy): void;
  getInvitationPolicy(publicationId: string): InvitationPolicy;
  getInvitation(matchId: string): StoredInvitation | null;
  saveInvitation(offer: ConsentOfferV2): void;
  refuseInvitation(matchId: string, reason: 'declined' | 'cancelled'): void;
  upsertPairwiseChannel(channel: StoredPairwiseChannel): void;
  getPairwiseChannelByMatchId(matchId: string): StoredPairwiseChannel | null;
  listPairwiseChannels(): StoredPairwiseChannel[];
  insertPairwiseMessage(message: StoredPairwiseMessage): boolean;
  hasReceivedPairwiseMessage(channelId: string, messageId: string): boolean;
  listPairwiseMessages(channelId: string): StoredPairwiseMessage[];
  listApplicationMessages(channelId: string): StoredApplicationMessageV2[];
  removeApplicationMessage(channelId: string, messageId: string): boolean;
  commitApplication(
    channel: StoredPairwiseChannel, message: StoredApplicationMessageV2 | null, inboundEnvelopeId?: string,
  ): boolean;
  commitPairwiseOutbound(channel: StoredPairwiseChannel, message: StoredPairwiseMessage, replaceId?: string): void;
  commitPairwiseInbound(
    channel: StoredPairwiseChannel,
    message: StoredPairwiseMessage,
    envelopeId: string,
    mailboxId: string,
  ): void;
  hasMailboxReceipt(envelopeId: string, payloadType?: string): boolean;
  recordMailboxReceipt(envelopeId: string, mailboxId: string, payloadType: string): void;

  insertMatch(input: CreateMatchInput): void;
  getMatch(id: string): StoredMatch | null;
  listMatches(filter?: { status?: string }): StoredMatch[];
  updateMatchStatus(id: string, status: StoredMatch['status']): void;

  insertChannel(input: CreateChannelInput): void;
  getChannel(id: string): StoredChannel | null;
  getChannelByMatchId(matchId: string): StoredChannel | null;
  updateChannelStatus(id: string, status: StoredChannel['status']): void;
  updateChannelSharedKey(id: string, sharedKey: Uint8Array): void;

  close(options?: { persist?: boolean }): void;
}

// --- Schema ---

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id                   TEXT PRIMARY KEY,
  type                 TEXT NOT NULL CHECK(type IN ('need', 'offer')),
  raw_text_encrypted   BLOB NOT NULL,
  raw_text_nonce       BLOB NOT NULL,
  embedding_encrypted  BLOB NOT NULL,
  embedding_nonce      BLOB NOT NULL,
  perturbed            BLOB,
  privacy_level        TEXT NOT NULL DEFAULT 'medium' CHECK(privacy_level IN ('low', 'medium', 'high')),
  epsilon              REAL,
  status               TEXT NOT NULL DEFAULT 'local' CHECK(status IN ('local', 'published', 'withdrawn')),
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS matches (
  id           TEXT PRIMARY KEY,
  item_id      TEXT NOT NULL REFERENCES items(id),
  partner_did  TEXT NOT NULL,
  similarity   REAL NOT NULL,
  relay_id     TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'consented', 'confirmed', 'rejected', 'expired')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS channels (
  id                   TEXT PRIMARY KEY,
  match_id             TEXT NOT NULL REFERENCES matches(id),
  partner_did          TEXT NOT NULL,
  shared_key_encrypted BLOB,
  shared_key_nonce     BLOB,
  status               TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'active', 'closed')),
  created_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_matches_item_id ON matches(item_id);
CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
`;

const SCHEMA_V2 = `
CREATE TABLE IF NOT EXISTS publication_secrets (
  item_id                      TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  publication_id               TEXT NOT NULL UNIQUE,
  record_json                  TEXT NOT NULL,
  tombstone_json               TEXT,
  signing_secret_encrypted     BLOB NOT NULL,
  signing_secret_nonce         BLOB NOT NULL,
  mailbox_secret_encrypted     BLOB NOT NULL,
  mailbox_secret_nonce         BLOB NOT NULL,
  created_at                   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at                   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_publication_secrets_publication_id
  ON publication_secrets(publication_id);
`;

const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS mailbox_matches (
  match_id          TEXT NOT NULL,
  item_id           TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  publication_id    TEXT NOT NULL,
  notice_encrypted  BLOB NOT NULL,
  notice_nonce      BLOB NOT NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (match_id, publication_id)
);

CREATE INDEX IF NOT EXISTS idx_mailbox_matches_item_id ON mailbox_matches(item_id);
CREATE INDEX IF NOT EXISTS idx_mailbox_matches_publication_id ON mailbox_matches(publication_id);
`;

const SCHEMA_V4 = `
CREATE TABLE IF NOT EXISTS pairwise_channels (
  match_id          TEXT PRIMARY KEY,
  channel_id        TEXT UNIQUE,
  state_encrypted   BLOB NOT NULL,
  state_nonce       BLOB NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mailbox_receipts (
  envelope_id       TEXT PRIMARY KEY,
  mailbox_id        TEXT NOT NULL,
  payload_type      TEXT NOT NULL,
  received_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pairwise_channels_channel_id ON pairwise_channels(channel_id);
CREATE INDEX IF NOT EXISTS idx_mailbox_receipts_mailbox_id ON mailbox_receipts(mailbox_id);
`;

const SCHEMA_V5 = `
CREATE TABLE IF NOT EXISTS pairwise_messages (
  message_id          TEXT PRIMARY KEY,
  channel_id          TEXT NOT NULL,
  direction           TEXT NOT NULL CHECK(direction IN ('sent', 'received')),
  sequence            INTEGER NOT NULL,
  kind                TEXT NOT NULL CHECK(kind IN ('disclosure', 'close')),
  content_encrypted   BLOB,
  content_nonce       BLOB,
  created_at          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pairwise_messages_channel_sequence
  ON pairwise_messages(channel_id, sequence, created_at);
`;

// --- Internal helpers ---

function float32ToBytes(arr: Float32Array): Uint8Array {
  return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
}

function bytesToFloat32(bytes: Uint8Array): Float32Array {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return new Float32Array(ab);
}

function encryptField(data: Uint8Array, key: Uint8Array): { encrypted: Uint8Array; nonce: Uint8Array } {
  const result = secretboxEncrypt(data, key);
  return { encrypted: result.ciphertext, nonce: result.nonce };
}

function decryptField(encrypted: Uint8Array, nonce: Uint8Array, key: Uint8Array): Uint8Array {
  const result = secretboxDecrypt(encrypted, nonce, key);
  if (!result) throw new Error('Decryption failed — wrong key or corrupted data');
  return result;
}

// --- sql.js initialization (cached) ---

let sqlPromise: Promise<any> | null = null;
function getSqlJs(): Promise<any> {
  if (!sqlPromise) sqlPromise = initSqlJs();
  return sqlPromise!;
}

// --- Migration ---

function migrate(db: LocalStoreDatabase): void {
  const result = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'");
  if (result.length === 0 || result[0].values.length === 0) {
    db.run(SCHEMA_V1);
    db.run('INSERT INTO schema_version (version) VALUES (?)', [1]);
  }

  const versionRow = queryOne(db, 'SELECT version FROM schema_version LIMIT 1');
  const version = Number(versionRow?.version ?? 0);
  if (version > 8) throw new Error(`Database schema version ${version} is newer than this client supports`);

  if (version < 2) {
    db.run('BEGIN');
    try {
      db.run(SCHEMA_V2);
      db.run('UPDATE schema_version SET version = 2');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  if (version < 3) {
    db.run('BEGIN');
    try {
      db.run(SCHEMA_V3);
      db.run('UPDATE schema_version SET version = 3');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  if (version < 4) {
    db.run('BEGIN');
    try {
      db.run(SCHEMA_V4);
      db.run('UPDATE schema_version SET version = 4');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  if (version < 5) {
    db.run('BEGIN');
    try {
      db.run(SCHEMA_V5);
      db.run('UPDATE schema_version SET version = 5');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  if (version < 6) {
    db.run('BEGIN');
    try {
      db.run('ALTER TABLE publication_secrets ADD COLUMN relays_encrypted BLOB');
      db.run('ALTER TABLE publication_secrets ADD COLUMN relays_nonce BLOB');
      db.run('UPDATE schema_version SET version = 6');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }
  if (version < 7) {
    db.run('BEGIN');
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS invitation_review (
          publication_id TEXT PRIMARY KEY
        );
        CREATE TABLE IF NOT EXISTS pairwise_invitations (
          match_id TEXT PRIMARY KEY,
          refusal TEXT CHECK(refusal IN ('declined', 'cancelled')),
          offer_encrypted BLOB,
          offer_nonce BLOB,
          CHECK ((refusal IS NULL AND offer_encrypted IS NOT NULL AND offer_nonce IS NOT NULL)
            OR (refusal IS NOT NULL AND offer_encrypted IS NULL AND offer_nonce IS NULL))
        );
        UPDATE schema_version SET version = 7;
      `);
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }
  if (version < 8) {
    db.run('BEGIN');
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS application_messages (
          message_id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          handoff_expiry INTEGER,
          encrypted BLOB NOT NULL,
          nonce BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_application_channel ON application_messages(channel_id, handoff_expiry);
        UPDATE schema_version SET version = 8;
      `);
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }
}

// --- Query helpers ---

function queryOne(db: LocalStoreDatabase, sql: string, params: any[] = []): Record<string, any> | null {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (!stmt.step()) { stmt.free(); return null; }
  const row = stmt.getAsObject();
  stmt.free();
  return row as Record<string, any>;
}

function queryAll(db: LocalStoreDatabase, sql: string, params: any[] = []): Record<string, any>[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: Record<string, any>[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as Record<string, any>);
  }
  stmt.free();
  return rows;
}

// --- Store implementation ---

export function openStore(dbPath: string, encryptionKey: Uint8Array): LocalStore {
  // sql.js requires async init, but we cache the SQL module.
  // For openStore to remain sync, we initialize sql.js eagerly before calling openStore.
  // Use openStoreAsync for the first call.
  throw new Error('Use openStoreAsync() instead');
}

export async function openStoreAsync(dbPath: string, encryptionKey: Uint8Array): Promise<LocalStore> {
  // Both backends write complete snapshots. A second live snapshot could
  // otherwise retry an operation or overwrite an already committed withdrawal.
  if (dbPath === ':memory:') return openOwnedStore(dbPath, encryptionKey);
  const path = canonicalLocalStatePath(dbPath);
  const release = acquireLocalStateLock(path);
  try {
    if (existsSync(path) && statSync(path).nlink !== 1) throw new Error('Expected a single-link store');
    discardInterruptedSnapshots(path);
    return await openOwnedStore(path, encryptionKey, release);
  } catch (error) {
    release();
    throw error;
  }
}

async function openOwnedStore(dbPath: string, encryptionKey: Uint8Array, release?: () => void): Promise<LocalStore> {
  const readSnapshot = () => dbPath !== ':memory:' && existsSync(dbPath) ? readFileSync(dbPath) : undefined;
  let db: LocalStoreDatabase;
  if (process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE === '1') {
    db = await openNativeMemoryStoreDatabase(readSnapshot());
  } else {
    const SQL = await getSqlJs();
    db = new SQL.Database(readSnapshot()); // Preserve the default read-after-initialization ordering.
  }

  // sql.js reopens the database on export. Restore secure deletion there too,
  // so released handoffs and replaced pending operations leave no free-page copy.
  function enableSecureDelete() { db.run('PRAGMA secure_delete = ON'); }
  try { db.run('PRAGMA foreign_keys = ON'); enableSecureDelete(); migrate(db); }
  catch (error) { db.close(); throw error; }

  const key = encryptionKey;
  const filePath = dbPath === ':memory:' ? null : dbPath;

  function persist(): void {
    if (!filePath) return;
    try {
      const data = db.export();
      enableSecureDelete();
      publishStoreSnapshot(filePath, data);
    } catch (error) {
      // SQLite may have committed in memory only. Never ACK a replay from
      // uncertain state or write it from close(). Reopen the last snapshot.
      store.close({ persist: false });
      throw error;
    }
  }

  function decryptRow(row: Record<string, any>): StoredItem {
    const rawTextBytes = decryptField(
      new Uint8Array(row.raw_text_encrypted),
      new Uint8Array(row.raw_text_nonce),
      key,
    );
    const embeddingBytes = decryptField(
      new Uint8Array(row.embedding_encrypted),
      new Uint8Array(row.embedding_nonce),
      key,
    );

    return {
      id: row.id as string,
      type: row.type as ItemType,
      rawText: encodeUTF8(rawTextBytes),
      embedding: bytesToFloat32(embeddingBytes),
      perturbed: row.perturbed ? bytesToFloat32(new Uint8Array(row.perturbed)) : null,
      privacyLevel: row.privacy_level as PrivacyLevel,
      epsilon: row.epsilon as number | null,
      status: row.status as StoredItem['status'],
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  function decryptChannelRow(row: Record<string, any>): StoredChannel {
    let sharedKey: Uint8Array | null = null;
    if (row.shared_key_encrypted && row.shared_key_nonce) {
      sharedKey = decryptField(
        new Uint8Array(row.shared_key_encrypted),
        new Uint8Array(row.shared_key_nonce),
        key,
      );
    }
    return {
      id: row.id as string,
      matchId: row.match_id as string,
      partnerDID: row.partner_did as string,
      sharedKey,
      status: row.status as StoredChannel['status'],
      createdAt: row.created_at as string,
    };
  }

  function readPublicationMetadata(row: Record<string, any>) {
    const record: unknown = JSON.parse(row.record_json as string);
    if (!verifyPublicationRecord(record)) throw new Error('Stored publication record is invalid');

    let tombstone: PublicationTombstone | null = null;
    if (row.tombstone_json) {
      const parsed: unknown = JSON.parse(row.tombstone_json as string);
      if (!verifyPublicationTombstone(parsed) || parsed.publicationId !== record.publicationId) {
        throw new Error('Stored publication tombstone is invalid');
      }
      tombstone = parsed;
    }
    return { record, tombstone };
  }

  function decryptPublicationRow(row: Record<string, any>): StoredPublication {
    const { record, tombstone } = readPublicationMetadata(row);
    const signingSecret = decryptField(
      new Uint8Array(row.signing_secret_encrypted),
      new Uint8Array(row.signing_secret_nonce),
      key,
    );
    const mailboxSecret = decryptField(
      new Uint8Array(row.mailbox_secret_encrypted),
      new Uint8Array(row.mailbox_secret_nonce),
      key,
    );

    return {
      itemId: row.item_id as string,
      publicationId: row.publication_id as string,
      record,
      tombstone,
      keys: {
        publicationId: record.publicationId,
        signingKeyPair: {
          publicKey: decodeBase64(record.publicationKey),
          secretKey: signingSecret,
        },
        mailboxId: record.mailbox.id,
        mailboxKeyPair: {
          publicKey: decodeBase64(record.mailbox.encryptionKey),
          secretKey: mailboxSecret,
        },
      },
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  function decryptMailboxMatchRow(row: Record<string, any>): StoredMailboxMatch {
    const plaintext = decryptField(
      new Uint8Array(row.notice_encrypted),
      new Uint8Array(row.notice_nonce),
      key,
    );
    const notice: unknown = JSON.parse(encodeUTF8(plaintext));
    if (!verifyMatchNoticeMessage(notice)) throw new Error('Stored mailbox match notice is invalid');
    return {
      matchId: notice.payload.matchId,
      itemId: row.item_id as string,
      publicationId: notice.payload.recipientPublicationId,
      partnerPublicationId: notice.payload.partnerPublicationId,
      partnerMailboxId: notice.payload.partnerMailbox.id,
      similarity: notice.payload.similarity,
      notice,
      createdAt: row.created_at as string,
    };
  }

  function encryptPairwiseChannel(channel: StoredPairwiseChannel): {
    encrypted: Uint8Array;
    nonce: Uint8Array;
  } {
    validatePairwiseChannel(channel);
    const serializable = {
      ...channel,
      localKeys: {
        relationshipId: channel.localKeys.relationshipId,
        signingPublicKey: encodeBase64(channel.localKeys.signingKeyPair.publicKey),
        signingSecretKey: encodeBase64(channel.localKeys.signingKeyPair.secretKey),
        channelPublicKey: encodeBase64(channel.localKeys.channelKeyPair.publicKey),
        channelSecretKey: encodeBase64(channel.localKeys.channelKeyPair.secretKey),
        mailboxId: channel.localKeys.mailboxId,
        mailboxPublicKey: encodeBase64(channel.localKeys.mailboxKeyPair.publicKey),
        mailboxSecretKey: encodeBase64(channel.localKeys.mailboxKeyPair.secretKey),
      },
      sharedKey: channel.sharedKey ? encodeBase64(channel.sharedKey) : null,
    };
    return encryptField(decodeUTF8(JSON.stringify(serializable)), key);
  }

  function decryptPairwiseChannelRow(row: Record<string, any>): StoredPairwiseChannel {
    const plaintext = decryptField(
      new Uint8Array(row.state_encrypted),
      new Uint8Array(row.state_nonce),
      key,
    );
    const parsed = JSON.parse(encodeUTF8(plaintext)) as Record<string, any>;
    const channel: StoredPairwiseChannel = {
      channelId: parsed.channelId,
      matchId: parsed.matchId,
      localPublicationId: parsed.localPublicationId,
      partnerPublicationId: parsed.partnerPublicationId,
      role: parsed.role,
      status: parsed.status,
      localKeys: {
        relationshipId: parsed.localKeys?.relationshipId,
        signingKeyPair: {
          publicKey: decodeBase64(parsed.localKeys?.signingPublicKey),
          secretKey: decodeBase64(parsed.localKeys?.signingSecretKey),
        },
        channelKeyPair: {
          publicKey: decodeBase64(parsed.localKeys?.channelPublicKey),
          secretKey: decodeBase64(parsed.localKeys?.channelSecretKey),
        },
        mailboxId: parsed.localKeys?.mailboxId,
        mailboxKeyPair: {
          publicKey: decodeBase64(parsed.localKeys?.mailboxPublicKey),
          secretKey: decodeBase64(parsed.localKeys?.mailboxSecretKey),
        },
      },
      ...(parsed.pendingKemSecret === undefined ? {} : { pendingKemSecret: parsed.pendingKemSecret }),
      partnerRelationshipId: parsed.partnerRelationshipId,
      partnerRelationshipKey: parsed.partnerRelationshipKey,
      partnerChannelKey: parsed.partnerChannelKey,
      partnerMailbox: parsed.partnerMailbox,
      sharedKey: parsed.sharedKey ? decodeBase64(parsed.sharedKey) : null,
      nextOutboundSequence: parsed.nextOutboundSequence,
      lastInboundSequence: parsed.lastInboundSequence,
      pendingOutbound: parsed.pendingOutbound,
      ...(parsed.application === undefined ? {} : { application: parsed.application }),
      lastDisclosure: parsed.lastDisclosure,
      disclosureDispatched: parsed.disclosureDispatched,
      cancelledDisclosure: parsed.cancelledDisclosure,
      offer: parsed.offer,
      accept: parsed.accept,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
    };
    validatePairwiseChannel(channel);
    if (row.match_id !== channel.matchId || row.channel_id !== channel.channelId) {
      throw new Error('Stored pairwise channel index does not match encrypted state');
    }
    return channel;
  }

  function validatePairwiseChannel(channel: StoredPairwiseChannel): void {
    if (!channel || typeof channel !== 'object'
      || typeof channel.matchId !== 'string'
      || typeof channel.localPublicationId !== 'string'
      || typeof channel.partnerPublicationId !== 'string'
      || (channel.role !== 'initiator' && channel.role !== 'responder')
      || !['offer-pending', 'offer-sent', 'accept-pending', 'active', 'closing', 'closed'].includes(channel.status)
      || !verifyConsentOfferV2(channel.offer)
      || (channel.accept !== null && !verifyConsentAcceptV2(channel.accept))
      || channel.offer.matchId !== channel.matchId
      || channel.localKeys.relationshipId.length === 0
      || channel.localKeys.signingKeyPair.publicKey.length !== 32
      || channel.localKeys.signingKeyPair.secretKey.length !== 64
      || channel.localKeys.channelKeyPair.publicKey.length !== 32
      || channel.localKeys.channelKeyPair.secretKey.length !== 32
      || typeof channel.localKeys.mailboxId !== 'string'
      || channel.localKeys.mailboxKeyPair.publicKey.length !== 32
      || channel.localKeys.mailboxKeyPair.secretKey.length !== 32
      || !Number.isSafeInteger(channel.nextOutboundSequence)
      || channel.nextOutboundSequence < 0
      || !Number.isSafeInteger(channel.lastInboundSequence)
      || channel.lastInboundSequence < -1
      || (channel.lastDisclosure !== undefined
        && (typeof channel.lastDisclosure?.explicit !== 'boolean'
          || !Number.isSafeInteger(channel.lastDisclosure.expiresAt) || channel.lastDisclosure.expiresAt <= 0
          || channel.nextOutboundSequence === 0
          || (channel.pendingOutbound?.kind === 'channel-message'
            && channel.pendingOutbound.expiresAt !== channel.lastDisclosure.expiresAt)))
      || (channel.disclosureDispatched !== undefined
        && (typeof channel.disclosureDispatched !== 'boolean' || channel.pendingOutbound?.kind !== 'channel-message'))
      || (channel.cancelledDisclosure !== undefined
        && (!['not-sent', 'unknown'].includes(channel.cancelledDisclosure)
          || !['closing', 'closed'].includes(channel.status) || channel.pendingOutbound?.kind === 'channel-message'))
      || (channel.application !== undefined && (!channel.application
        || !isApplicationProtocolV2(channel.application.protocol, channel.application.version)
        || !['handoff', 'history'].includes(channel.application.retention)))
      || (channel.pendingOutbound !== null && !verifyChannelOperationV2(channel.pendingOutbound))
      || typeof channel.createdAt !== 'string'
      || typeof channel.updatedAt !== 'string') {
      throw new Error('Invalid pairwise channel state');
    }
    const offering = channel.status === 'offer-pending' || channel.status === 'offer-sent';
    if (offering && channel.offer.hybrid) {
      // Earlier runtimes can still read unrelated channels. Validate the key
      // before reuse on a KEM-capable runtime.
      if (typeof channel.pendingKemSecret !== 'string') throw new Error('Missing pending ML-KEM key');
      if (supportsHybridChannel()) pendingKemKey(channel.offer, channel.pendingKemSecret);
    } else if (channel.pendingKemSecret !== undefined) {
      throw new Error('Unexpected ML-KEM key outside pending hybrid offer');
    }
    if (!offering && (channel.offer.hybrid || channel.accept?.hybrid)) {
      const { offer, accept } = channel;
      const local = channel.role === 'initiator' ? offer : accept;
      const peer = channel.role === 'initiator' ? accept : offer;
      if (!offer.hybrid || !accept?.hybrid || accept.offerId !== offer.messageId
        || accept.channelId !== channel.channelId || accept.recipientRelationshipId !== offer.senderRelationshipId
        || accept.matchId !== channel.matchId || local?.senderPublicationId !== channel.localPublicationId
        || local.senderRelationshipId !== channel.localKeys.relationshipId
        || local.senderChannelKey !== encodeBase64(channel.localKeys.channelKeyPair.publicKey)
        || peer?.senderPublicationId !== channel.partnerPublicationId
        || peer.senderRelationshipId !== channel.partnerRelationshipId
        || peer.senderChannelKey !== channel.partnerChannelKey
        || peer.senderRelationshipKey !== channel.partnerRelationshipKey
        || (channel.pendingOutbound && channel.pendingOutbound.pqProof?.publicKey !== local.hybrid?.relationshipSigningKey)) {
        throw new Error('Invalid stored hybrid channel binding');
      }
    }
    if (offering) {
      if (channel.role !== 'initiator' || channel.channelId || channel.accept || channel.pendingOutbound
        || channel.offer.senderRelationshipId !== channel.localKeys.relationshipId) {
        throw new Error('Invalid pending pairwise offer');
      }
    } else if (!channel.channelId
      || !channel.partnerRelationshipId
      || !channel.partnerRelationshipKey
      || !channel.partnerChannelKey
      || !channel.partnerMailbox
      || !channel.sharedKey
      || channel.sharedKey.length !== 32) {
      throw new Error('Active pairwise channel is missing established key material');
    }
    if (channel.status === 'accept-pending' && (channel.pendingOutbound
      || channel.accept?.channelId !== channel.channelId
      || channel.accept.senderRelationshipId !== channel.localKeys.relationshipId
      || channel.accept.recipientRelationshipId !== channel.partnerRelationshipId
      || channel.accept.matchId !== channel.matchId)) {
      throw new Error('Invalid pending pairwise acceptance');
    }
    if (channel.pendingOutbound && (channel.pendingOutbound.channelId !== channel.channelId
      || channel.pendingOutbound.senderRelationshipId !== channel.localKeys.relationshipId
      || channel.pendingOutbound.recipientRelationshipId !== channel.partnerRelationshipId
      || channel.pendingOutbound.sequence !== channel.nextOutboundSequence - 1)) {
      throw new Error('Pending channel operation does not match its channel state');
    }
  }

  function decryptPairwiseMessageRow(row: Record<string, any>): StoredPairwiseMessage {
    let content: ChannelContentV2 | null = null;
    if (row.content_encrypted !== null && row.content_nonce !== null) {
      const plaintext = decryptField(
        new Uint8Array(row.content_encrypted),
        new Uint8Array(row.content_nonce),
        key,
      );
      content = JSON.parse(encodeUTF8(plaintext)) as ChannelContentV2;
    }
    return {
      messageId: row.message_id,
      channelId: row.channel_id,
      direction: row.direction,
      sequence: row.sequence,
      kind: row.kind,
      content,
      createdAt: row.created_at,
    };
  }

  function writePairwiseChannel(channel: StoredPairwiseChannel): void {
    if (queryOne(db, 'SELECT 1 FROM pairwise_invitations WHERE match_id = ? AND refusal IS NOT NULL', [channel.matchId])) {
      throw new Error('Cannot reopen refused consent');
    }
    const state = encryptPairwiseChannel(channel);
    db.run(
      `INSERT INTO pairwise_channels (
         match_id, channel_id, state_encrypted, state_nonce, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(match_id) DO UPDATE SET
         channel_id = excluded.channel_id,
         state_encrypted = excluded.state_encrypted,
         state_nonce = excluded.state_nonce,
         updated_at = excluded.updated_at`,
      [channel.matchId, channel.channelId, state.encrypted, state.nonce,
       channel.createdAt, channel.updatedAt],
    );
  }

  function writePairwiseMessage(message: StoredPairwiseMessage): boolean {
    if (!message.messageId || !message.channelId
      || (message.direction !== 'sent' && message.direction !== 'received')
      || !Number.isSafeInteger(message.sequence) || message.sequence < 0
      || (message.kind !== 'disclosure' && message.kind !== 'close')
      || (message.kind === 'disclosure' && !message.content)
      || (message.kind === 'close' && message.content !== null)) {
      throw new Error('Invalid pairwise message');
    }
    const encrypted = message.content
      ? encryptField(decodeUTF8(JSON.stringify(message.content)), key)
      : null;
    db.run(
      `INSERT OR IGNORE INTO pairwise_messages (
         message_id, channel_id, direction, sequence, kind,
         content_encrypted, content_nonce, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [message.messageId, message.channelId, message.direction, message.sequence, message.kind,
       encrypted?.encrypted ?? null, encrypted?.nonce ?? null, message.createdAt],
    );
    return db.getRowsModified() > 0;
  }

  function purgeExpiredHandoffs(channelId: string): void {
    db.run('DELETE FROM application_messages WHERE channel_id = ? AND handoff_expiry <= ?', [channelId, Date.now()]);
    if (db.getRowsModified()) persist();
  }

  function writeMailboxReceipt(envelopeId: string, mailboxId: string, payloadType: string): void {
    db.run(
      'INSERT OR IGNORE INTO mailbox_receipts (envelope_id, mailbox_id, payload_type) VALUES (?, ?, ?)',
      [envelopeId, mailboxId, payloadType],
    );
  }

  let closed = false;
  const store: LocalStore = {
    insertItem(input: CreateItemInput): void {
      const textEnc = encryptField(decodeUTF8(input.rawText), key);
      const embEnc = encryptField(float32ToBytes(input.embedding), key);
      const perturbedBytes = input.perturbed ? float32ToBytes(input.perturbed) : null;

      db.run(
        `INSERT INTO items (id, type, raw_text_encrypted, raw_text_nonce, embedding_encrypted, embedding_nonce, perturbed, privacy_level, epsilon, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [input.id, input.type, textEnc.encrypted, textEnc.nonce, embEnc.encrypted, embEnc.nonce,
         perturbedBytes, input.privacyLevel, input.epsilon ?? null, 'local'],
      );
      persist();
    },

    getItem(id: string): StoredItem | null {
      const row = queryOne(db, 'SELECT * FROM items WHERE id = ?', [id]);
      if (!row) return null;
      return decryptRow(row);
    },

    listItems(filter?: { type?: ItemType; status?: string }): StoredItem[] {
      let sql = 'SELECT * FROM items';
      const conditions: string[] = [];
      const params: any[] = [];

      if (filter?.type) { conditions.push('type = ?'); params.push(filter.type); }
      if (filter?.status) { conditions.push('status = ?'); params.push(filter.status); }
      if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
      sql += ' ORDER BY created_at DESC';

      return queryAll(db, sql, params).map(decryptRow);
    },

    updateItemStatus(id: string, status: string): void {
      db.run("UPDATE items SET status = ?, updated_at = datetime('now') WHERE id = ?", [status, id]);
      persist();
    },

    setPerturbed(id: string, perturbed: Float32Array, epsilon: number): void {
      db.run("UPDATE items SET perturbed = ?, epsilon = ?, updated_at = datetime('now') WHERE id = ?",
        [float32ToBytes(perturbed), epsilon, id]);
      persist();
    },

    // --- Protocol v2 publication methods ---

    insertPublication(itemId: string, record: PublicationRecord, keys: PublicationKeyMaterial): void {
      if (!verifyPublicationRecord(record)) throw new Error('Cannot store an invalid publication record');
      if (record.publicationId !== keys.publicationId) throw new Error('Publication ID does not match key material');
      if (record.publicationKey !== encodeBase64(keys.signingKeyPair.publicKey)) {
        throw new Error('Publication signing key does not match record');
      }
      if (record.mailbox.id !== keys.mailboxId
        || record.mailbox.encryptionKey !== encodeBase64(keys.mailboxKeyPair.publicKey)) {
        throw new Error('Publication mailbox key does not match record');
      }
      if (keys.signingKeyPair.secretKey.length !== 64 || keys.mailboxKeyPair.secretKey.length !== 32) {
        throw new Error('Invalid publication secret key material');
      }

      const signing = encryptField(keys.signingKeyPair.secretKey, key);
      const mailbox = encryptField(keys.mailboxKeyPair.secretKey, key);
      db.run('BEGIN');
      try {
        db.run(
          `INSERT INTO publication_secrets (
             item_id, publication_id, record_json,
             signing_secret_encrypted, signing_secret_nonce,
             mailbox_secret_encrypted, mailbox_secret_nonce
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [itemId, record.publicationId, JSON.stringify(record),
           signing.encrypted, signing.nonce, mailbox.encrypted, mailbox.nonce],
        );
        // A stored v2 record is pending until its relay acknowledgement. This
        // also clears a misleading v0.1 "published" status during upgrade.
        db.run("UPDATE items SET status = 'local', updated_at = datetime('now') WHERE id = ?", [itemId]);
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
    },

    getPublicationRelays(itemId: string): PublicationRelay[] {
      const row = queryOne(db,
        'SELECT publication_id, relays_encrypted, relays_nonce FROM publication_secrets WHERE item_id = ?', [itemId]);
      if (!row || (row.relays_encrypted === null && row.relays_nonce === null)) return [];
      const data = JSON.parse(encodeUTF8(decryptField(row.relays_encrypted, row.relays_nonce, key)));
      if (data.itemId !== itemId || data.publicationId !== row.publication_id) {
        throw new Error('Relay history does not belong to this publication');
      }
      validatePublicationRelays(data.relays);
      return data.relays;
    },

    setPublicationRelays(itemId: string, relays: PublicationRelay[]): void {
      validatePublicationRelays(relays);
      const row = queryOne(db, 'SELECT publication_id FROM publication_secrets WHERE item_id = ?', [itemId]);
      if (!row) throw new Error('Missing publication for relay history');
      const data = JSON.stringify({ itemId, publicationId: row.publication_id, relays });
      const { encrypted, nonce } = encryptField(decodeUTF8(data), key);
      db.run('UPDATE publication_secrets SET relays_encrypted = ?, relays_nonce = ? WHERE item_id = ?',
        [encrypted, nonce, itemId]);
      persist();
    },

    getPublication(publicationId: string): StoredPublication | null {
      const row = queryOne(db, 'SELECT * FROM publication_secrets WHERE publication_id = ?', [publicationId]);
      return row ? decryptPublicationRow(row) : null;
    },

    getPublicationForItem(itemId: string): StoredPublication | null {
      const row = queryOne(db, 'SELECT * FROM publication_secrets WHERE item_id = ?', [itemId]);
      return row ? decryptPublicationRow(row) : null;
    },

    setPublicationTombstone(itemId: string, tombstone: PublicationTombstone): void {
      if (!verifyPublicationTombstone(tombstone)) throw new Error('Cannot store an invalid publication tombstone');
      const row = queryOne(db, 'SELECT record_json FROM publication_secrets WHERE item_id = ?', [itemId]);
      if (!row) throw new Error(`No publication exists for item ${itemId}`);
      const record: unknown = JSON.parse(row.record_json as string);
      if (!verifyPublicationRecord(record)
        || tombstone.publicationId !== record.publicationId
        || tombstone.publicationKey !== record.publicationKey
        || tombstone.sequence <= record.sequence) {
        throw new Error('Publication tombstone does not supersede the stored record');
      }
      db.run(
        "UPDATE publication_secrets SET tombstone_json = ?, updated_at = datetime('now') WHERE item_id = ?",
        [JSON.stringify(tombstone), itemId],
      );
      persist();
    },

    listPublications(): StoredPublication[] {
      return queryAll(db, 'SELECT * FROM publication_secrets ORDER BY created_at DESC')
        .map(decryptPublicationRow);
    },

    insertMailboxMatch(itemId: string, notice: Message<MatchNoticePayload>): boolean {
      if (!verifyMatchNoticeMessage(notice)) throw new Error('Cannot store an invalid mailbox match notice');
      const publication = queryOne(
        db,
        'SELECT publication_id FROM publication_secrets WHERE item_id = ?',
        [itemId],
      );
      if (!publication || publication.publication_id !== notice.payload.recipientPublicationId) {
        throw new Error('Mailbox match notice recipient does not match local item');
      }
      // A relay cannot link pseudonymous publications to one owner. Suppress
      // a match between this device's own publications after decryption.
      if (queryOne(db, 'SELECT publication_id FROM publication_secrets WHERE publication_id = ?',
        [notice.payload.partnerPublicationId])) return false;
      const encrypted = encryptField(decodeUTF8(JSON.stringify(notice)), key);
      db.run(
        `INSERT OR IGNORE INTO mailbox_matches (
           match_id, item_id, publication_id, notice_encrypted, notice_nonce
         ) VALUES (?, ?, ?, ?, ?)`,
        [notice.payload.matchId, itemId, notice.payload.recipientPublicationId,
         encrypted.encrypted, encrypted.nonce],
      );
      const inserted = db.getRowsModified() > 0;
      persist();
      return inserted;
    },

    listMailboxMatches(): StoredMailboxMatch[] {
      return queryAll(db, 'SELECT * FROM mailbox_matches ORDER BY created_at DESC')
        .map(decryptMailboxMatchRow);
    },

    listMatchNotifications({ all = false } = {}): LocalMatchNotification[] {
      // Derive the view without opening publication secrets or channel keys.
      const ownIds = new Set(queryAll(db, 'SELECT publication_id FROM publication_secrets')
        .map(row => row.publication_id as string));
      const publications = new Map(queryAll(db, `
        SELECT record_json, tombstone_json FROM publication_secrets
        WHERE publication_id IN (SELECT publication_id FROM mailbox_matches)
      `).map(row => {
        const { record, tombstone } = readPublicationMetadata(row);
        return [record.publicationId, { expiresAt: record.expiresAt, reason: tombstone?.reason }];
      }));
      const now = Date.now();
      const notifications: LocalMatchNotification[] = [];
      const rows = queryAll(db, `SELECT m.*, COALESCE(c.match_id, i.refusal) AS handled
        FROM mailbox_matches m LEFT JOIN pairwise_channels c ON c.match_id = m.match_id
        LEFT JOIN pairwise_invitations i ON i.match_id = m.match_id
        ORDER BY m.created_at DESC, m.rowid DESC`);
      for (const row of rows) {
        const match = decryptMailboxMatchRow(row);
        // Old snapshots can predate the self-match check on insertion.
        if (ownIds.has(match.partnerPublicationId)) continue;
        const publication = publications.get(match.publicationId);
        let status: LocalMatchNotification['status'] = 'pending';
        if (row.handled) status = 'handled';
        else if (!publication) status = 'unavailable';
        else if (publication.reason) status = publication.reason;
        else if (Math.min(publication.expiresAt, match.notice.payload.expiresAt) <= now) status = 'expired';
        if (all || status === 'pending') {
          const { matchId, partnerPublicationId, similarity, createdAt } = match;
          notifications.push({ matchId, partnerPublicationId, similarity, createdAt, status });
        }
      }
      return notifications;
    },

    setInvitationPolicy(publicationId, policy) {
      if (!queryOne(db, 'SELECT 1 FROM publication_secrets WHERE publication_id = ?', [publicationId])) {
        throw new Error('Unknown local publication');
      }
      if (policy === 'review') db.run('INSERT OR IGNORE INTO invitation_review VALUES (?)', [publicationId]);
      else if (policy === 'automatic') db.run('DELETE FROM invitation_review WHERE publication_id = ?', [publicationId]);
      else throw new Error('Invalid invitation policy');
      persist();
    },

    getInvitationPolicy(publicationId) {
      return queryOne(db, 'SELECT 1 FROM invitation_review WHERE publication_id = ?', [publicationId])
        ? 'review' : 'automatic';
    },

    getInvitation(matchId) {
      const row = queryOne(db, 'SELECT * FROM pairwise_invitations WHERE match_id = ?', [matchId]);
      if (!row) return null;
      if (row.refusal) return { status: row.refusal };
      const offer = JSON.parse(encodeUTF8(decryptField(row.offer_encrypted, row.offer_nonce, key)));
      if (!verifyConsentOfferV2(offer) || offer.matchId !== matchId) throw new Error('Invalid stored invitation');
      return { status: 'pending', offer };
    },

    saveInvitation(offer) {
      if (!verifyConsentOfferV2(offer)) throw new Error('Invalid consent offer');
      if (queryOne(db, 'SELECT 1 FROM pairwise_channels WHERE match_id = ?', [offer.matchId])) {
        throw new Error('Consent already started');
      }
      const state = encryptField(decodeUTF8(JSON.stringify(offer)), key);
      db.run(`INSERT INTO pairwise_invitations (match_id, offer_encrypted, offer_nonce) VALUES (?, ?, ?)
        ON CONFLICT(match_id) DO UPDATE SET offer_encrypted = excluded.offer_encrypted,
          offer_nonce = excluded.offer_nonce WHERE refusal IS NULL`,
        [offer.matchId, state.encrypted, state.nonce]);
      persist();
    },

    refuseInvitation(matchId, reason) {
      const row = queryOne(db, 'SELECT * FROM pairwise_channels WHERE match_id = ?', [matchId]);
      if (reason === 'cancelled') {
        if (!row || !['offer-pending', 'offer-sent', 'accept-pending'].includes(decryptPairwiseChannelRow(row).status)) {
          throw new Error('No pending consent to cancel');
        }
      } else if (row || !queryOne(db,
        'SELECT 1 FROM pairwise_invitations WHERE match_id = ? AND refusal IS NULL', [matchId])) {
        throw new Error('No pending invitation to decline');
      }
      // Remove pending key material and leave a match-wide barrier in the same snapshot.
      db.run('BEGIN');
      try {
        db.run(`INSERT OR REPLACE INTO pairwise_invitations (match_id, refusal) VALUES (?, ?)`,
          [matchId, reason]);
        db.run('DELETE FROM pairwise_channels WHERE match_id = ?', [matchId]);
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
    },

    upsertPairwiseChannel(channel: StoredPairwiseChannel): void {
      db.run('BEGIN');
      try {
        writePairwiseChannel(channel);
        if (channel.status === 'accept-pending') {
          db.run('DELETE FROM pairwise_invitations WHERE match_id = ? AND refusal IS NULL', [channel.matchId]);
        }
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
    },

    getPairwiseChannelByMatchId(matchId: string): StoredPairwiseChannel | null {
      const row = queryOne(db, 'SELECT * FROM pairwise_channels WHERE match_id = ?', [matchId]);
      return row ? decryptPairwiseChannelRow(row) : null;
    },

    listPairwiseChannels(): StoredPairwiseChannel[] {
      return queryAll(db, 'SELECT * FROM pairwise_channels ORDER BY created_at DESC')
        .map(decryptPairwiseChannelRow);
    },

    insertPairwiseMessage(message: StoredPairwiseMessage): boolean {
      const inserted = writePairwiseMessage(message);
      persist();
      return inserted;
    },

    hasReceivedPairwiseMessage(channelId, messageId) {
      return queryOne(db,
        "SELECT 1 FROM pairwise_messages WHERE channel_id = ? AND message_id = ? AND direction = 'received'",
        [channelId, messageId],
      ) !== null;
    },

    listPairwiseMessages(channelId: string): StoredPairwiseMessage[] {
      return queryAll(
        db,
        'SELECT * FROM pairwise_messages WHERE channel_id = ? ORDER BY created_at ASC, sequence ASC',
        [channelId],
      ).map(decryptPairwiseMessageRow);
    },

    listApplicationMessages(channelId) {
      purgeExpiredHandoffs(channelId);
      return queryAll(db, 'SELECT * FROM application_messages WHERE channel_id = ? ORDER BY rowid', [channelId])
        .map(row => {
          const message: StoredApplicationMessageV2 = JSON.parse(encodeUTF8(decryptField(row.encrypted, row.nonce, key)));
          if (message.channelId !== channelId || message.messageId !== row.message_id
            || (message.retention === 'handoff' ? message.expiresAt : null) !== row.handoff_expiry) {
            throw new Error('Stored application message index mismatch');
          }
          return message;
        });
    },

    removeApplicationMessage(channelId, messageId) {
      db.run('DELETE FROM application_messages WHERE channel_id = ? AND message_id = ?', [channelId, messageId]);
      const removed = db.getRowsModified() > 0;
      if (removed) persist();
      return removed;
    },

    commitApplication(channel, message, inboundEnvelopeId) {
      const channelId = channel.channelId;
      if (!channelId || (!message && !inboundEnvelopeId)) throw new Error('Invalid application commit');
      if (message) {
        const { kind, protocol, version, payload } = message;
        if (!isApplicationContentV2({ kind, protocol, version, payload }) || channelId !== message.channelId
          || channel.application?.protocol !== protocol || channel.application.version !== version
          || channel.application.retention !== message.retention
          || message.direction !== (inboundEnvelopeId ? 'received' : 'sent')) {
          throw new Error('Invalid application message');
        }
        if (message.retention === 'handoff') {
          purgeExpiredHandoffs(channelId);
          if (!inboundEnvelopeId || message.expiresAt <= Date.now() || Number(queryOne(db,
            'SELECT COUNT(*) AS n FROM application_messages WHERE channel_id = ? AND handoff_expiry IS NOT NULL',
            [channelId])?.n) >= MAX_APPLICATION_HANDOFFS_V2) return false;
        }
      }
      db.run('BEGIN');
      try {
        if (message) {
          const { encrypted, nonce } = encryptField(decodeUTF8(JSON.stringify(message)), key);
          db.run('INSERT INTO application_messages (message_id, channel_id, handoff_expiry, encrypted, nonce) VALUES (?, ?, ?, ?, ?)',
            [message.messageId, channelId, message.retention === 'handoff' ? message.expiresAt : null, encrypted, nonce]);
        }
        writePairwiseChannel(channel);
        if (inboundEnvelopeId) writeMailboxReceipt(inboundEnvelopeId, channel.localKeys.mailboxId,
          message ? 'application-operation' : 'denied-application-operation');
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
      return true;
    },

    commitPairwiseOutbound(channel, message, replaceId): void {
      db.run('BEGIN');
      try {
        if (replaceId) {
          db.run("DELETE FROM pairwise_messages WHERE channel_id = ? AND direction = 'sent' AND message_id = ?",
            [message.channelId, replaceId]);
        }
        writePairwiseMessage(message);
        writePairwiseChannel(channel);
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
    },

    commitPairwiseInbound(channel, message, envelopeId, mailboxId): void {
      db.run('BEGIN');
      try {
        writePairwiseMessage(message);
        writePairwiseChannel(channel);
        writeMailboxReceipt(envelopeId, mailboxId, 'channel-operation');
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
    },

    hasMailboxReceipt(envelopeId: string, payloadType?: string): boolean {
      const row = queryOne(db, 'SELECT payload_type FROM mailbox_receipts WHERE envelope_id = ?', [envelopeId]);
      return row !== null && (payloadType === undefined || row.payload_type === payloadType);
    },

    recordMailboxReceipt(envelopeId: string, mailboxId: string, payloadType: string): void {
      writeMailboxReceipt(envelopeId, mailboxId, payloadType);
      persist();
    },

    // --- Match methods ---

    insertMatch(input: CreateMatchInput): void {
      db.run(
        'INSERT INTO matches (id, item_id, partner_did, similarity, relay_id, status) VALUES (?, ?, ?, ?, ?, ?)',
        [input.id, input.itemId, input.partnerDID, input.similarity, input.relayId ?? null, 'pending'],
      );
      persist();
    },

    getMatch(id: string): StoredMatch | null {
      const row = queryOne(db, 'SELECT * FROM matches WHERE id = ?', [id]);
      if (!row) return null;
      return {
        id: row.id, itemId: row.item_id, partnerDID: row.partner_did,
        similarity: row.similarity, relayId: row.relay_id, status: row.status, createdAt: row.created_at,
      };
    },

    listMatches(filter?: { status?: string }): StoredMatch[] {
      let sql = 'SELECT * FROM matches';
      const params: any[] = [];
      if (filter?.status) { sql += ' WHERE status = ?'; params.push(filter.status); }
      sql += ' ORDER BY created_at DESC';
      return queryAll(db, sql, params).map(row => ({
        id: row.id, itemId: row.item_id, partnerDID: row.partner_did,
        similarity: row.similarity, relayId: row.relay_id, status: row.status, createdAt: row.created_at,
      }));
    },

    updateMatchStatus(id: string, status: StoredMatch['status']): void {
      db.run('UPDATE matches SET status = ? WHERE id = ?', [status, id]);
      persist();
    },

    // --- Channel methods ---

    insertChannel(input: CreateChannelInput): void {
      let keyEnc: Uint8Array | null = null;
      let keyNonce: Uint8Array | null = null;
      if (input.sharedKey) {
        const enc = encryptField(input.sharedKey, key);
        keyEnc = enc.encrypted;
        keyNonce = enc.nonce;
      }
      db.run(
        'INSERT INTO channels (id, match_id, partner_did, shared_key_encrypted, shared_key_nonce, status) VALUES (?, ?, ?, ?, ?, ?)',
        [input.id, input.matchId, input.partnerDID, keyEnc, keyNonce, 'pending'],
      );
      persist();
    },

    getChannel(id: string): StoredChannel | null {
      const row = queryOne(db, 'SELECT * FROM channels WHERE id = ?', [id]);
      if (!row) return null;
      return decryptChannelRow(row);
    },

    getChannelByMatchId(matchId: string): StoredChannel | null {
      const row = queryOne(db, 'SELECT * FROM channels WHERE match_id = ?', [matchId]);
      if (!row) return null;
      return decryptChannelRow(row);
    },

    updateChannelStatus(id: string, status: StoredChannel['status']): void {
      db.run('UPDATE channels SET status = ? WHERE id = ?', [status, id]);
      persist();
    },

    updateChannelSharedKey(id: string, sharedKey: Uint8Array): void {
      const enc = encryptField(sharedKey, key);
      db.run('UPDATE channels SET shared_key_encrypted = ?, shared_key_nonce = ? WHERE id = ?',
        [enc.encrypted, enc.nonce, id]);
      persist();
    },

    close({ persist: saveSnapshot = true } = {}): void {
      if (closed) return;
      closed = true;
      try {
        cancelAttempts(store);
        if (saveSnapshot) persist();
      } finally {
        try { db.close(); } finally { release?.(); }
      }
    },
  };
  return store;
}

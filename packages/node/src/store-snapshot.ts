import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

function snapshotPrefix(file: string) { return `.${basename(file)}.store-`; }

/** Only the exclusive store owner can discard unpublished snapshots after a crash. */
export function discardInterruptedSnapshots(file: string): void {
  const directory = dirname(file);
  const prefix = snapshotPrefix(file);
  for (const name of readdirSync(directory)) {
    if (name.startsWith(prefix) && /^[a-f0-9]{16}\.tmp$/.test(name.slice(prefix.length))) {
      rmSync(join(directory, name));
    }
  }
}

/** A torn replacement must never destroy the last acknowledged SQLite snapshot. */
export function publishStoreSnapshot(file: string, data: Uint8Array): void {
  const directory = dirname(file);
  const temporary = join(directory, `${snapshotPrefix(file)}${randomBytes(8).toString('hex')}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  let published = false;
  try {
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, file);
    published = true;
    if (process.platform !== 'win32') {
      const parent = openSync(directory, 'r');
      try { fsyncSync(parent); } finally { closeSync(parent); }
    }
  } finally {
    if (!published) rmSync(temporary, { force: true });
  }
}

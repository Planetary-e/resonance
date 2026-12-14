import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeLogging, log, startLogging } from '../cli-logger.js';
import { createIdentityManager } from '../identity.js';

const entry = fileURLToPath(new URL('../cli.ts', import.meta.url));
let data: string;
let logs: string;
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'resonance-cli-'));
  logs = join(data, 'diagnostics');
});
afterEach(() => rmSync(data, { recursive: true, force: true }));

function run(...args: string[]) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', entry, ...args], {
    encoding: 'utf8', env: { ...process.env, RESONANCE_DATA_DIR: data }, timeout: 10000,
  });
  expect(result.error).toBeUndefined();
  const records = result.stderr.split('\n').filter(Boolean).map(line => JSON.parse(line));
  for (const record of records) {
    expect(new Date(record.timestamp).toISOString()).toBe(record.timestamp);
    expect(record.message).toEqual(expect.any(String));
  }
  return { ...result, records };
}

it('keeps command results on stdout and defaults to info without creating a log', () => {
  const result = run('status');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('Not initialized');
  expect(result.records).toEqual([expect.objectContaining({
    level: 'info', command: 'status', event: 'command_completed',
  })]);
  expect(readdirSync(data)).toEqual([]);
  const quiet = run('status', '--log-level', 'error');
  expect(quiet.stdout).toBe(result.stdout);
  expect(quiet.stderr).toBe('');
});

it('appends only filtered JSON lines, without copying private stdout or thrown errors', async () => {
  const identity = await createIdentityManager(join(data, 'identity.json')).create('secret-password');
  identity.secretKey.fill(0);
  const args = ['--log-dir', logs, '--log-level', 'debug', 'status', '--password'];
  const success = run(...args, 'secret-password');
  expect(success.status).toBe(0);
  expect(success.stdout).toContain(identity.did);
  expect(success.records.map(r => r.level)).toEqual(['debug', 'info']);
  const failure = run(...args, 'secret-wrong');
  expect(failure.status).toBe(1);
  expect(failure.records.map(r => r.event)).toEqual(['command_started', 'command_failed']);
  const warning = run('init', '--log-dir', logs, '--log-level', 'warn');
  expect(warning.status).toBe(0);
  expect(warning.records).toEqual([expect.objectContaining({ level: 'warn', event: 'identity_exists' })]);
  const path = join(logs, 'current.ndjson');
  const content = readFileSync(path, 'utf8');
  expect(content).toBe(success.stderr + failure.stderr + warning.stderr);
  for (const value of [data, identity.did, 'secret-', 'Error:', ' at ']) expect(content).not.toContain(value);
  if (process.platform !== 'win32') {
    expect(statSync(logs).mode & 0o077).toBe(0);
    expect(statSync(path).mode & 0o077).toBe(0);
  }
}, 15000);

it('omits argument values even on validation and parsing errors', () => {
  const result = run('publish', 'secret-text', '--relay', 'ws://secret-host', '--group', 'secret-group',
    '--password', 'secret-password', '--type', 'secret-type\ninjected', '--log-level', 'error', '--log-dir', logs);
  expect(result.status).toBe(1);
  expect(result.records).toEqual([expect.objectContaining({ event: 'invalid_type', level: 'error' })]);
  expect(result.stderr).not.toContain('secret');
  expect(readFileSync(join(logs, 'current.ndjson'), 'utf8')).toBe(result.stderr);
  for (const args of [['--log-level', 'secret-level'], ['--secret-flag']]) {
    const invalid = run('status', ...args);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).not.toContain('secret');
    expect(invalid.records).toEqual([expect.objectContaining({ level: 'error' })]);
  }
});

it('refuses an unsafe directory before running the action and preserves unrelated files', () => {
  mkdirSync(logs, { mode: 0o700 });
  const unrelated = join(logs, 'secret-file');
  writeFileSync(unrelated, 'private');
  const result = run('--log-dir', logs, 'status');
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.records).toEqual([expect.objectContaining({ event: 'log_open_failed' })]);
  expect(result.stderr).not.toContain(data);
  expect(readdirSync(logs)).toEqual(['secret-file']);
  expect(readFileSync(unrelated, 'utf8')).toBe('private');
});

it('stops appending after an unexpected write and keeps reporting on stderr', () => {
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    startLogging('status', 'info', logs);
    const path = join(logs, 'current.ndjson');
    writeFileSync(path, 'unexpected change');
    log('command_completed');
    log('identity_missing');
    expect(stderr.mock.calls.map(([line]) => JSON.parse(line).event)).toEqual([
      'command_completed', 'log_write_failed', 'identity_missing',
    ]);
    expect(readFileSync(path, 'utf8')).toBe('unexpected change');
  } finally {
    closeLogging();
    stderr.mockRestore();
  }
});

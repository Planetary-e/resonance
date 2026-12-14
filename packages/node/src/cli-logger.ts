import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { openBoundedDiagnostics } from '@resonance/relay/bounded-diagnostics';

export const logLevels = ['debug', 'info', 'warn', 'error'] as const;
type Level = typeof logLevels[number];

// No arbitrary metadata or error strings, even at debug. Command results and
// prompts belong to the terminal and never pass through the diagnostic writer.
const events = {
  command_started: ['debug', 'Starting command.'],
  command_completed: ['info', 'Command completed.'],
  model_loading: ['info', 'Initializing embedding model (first run downloads ~90 MB).'],
  model_ready: ['debug', 'Embedding model ready.'],
  database_created: ['debug', 'Local database created.'],
  identity_exists: ['warn', 'An identity or interrupted creation already exists. Preserve the existing files.'],
  publication_local: ['warn', 'No relay confirmed publication. Check local status.'],
  publication_partial: ['warn', 'Some relays did not confirm publication. Check local status.'],
  sync_unavailable: ['warn', 'Mailbox sync failed. Showing local messages.'],
  invalid_arguments: ['error', 'Invalid arguments. See resonance --help or resonance <command> --help.'],
  invalid_level: ['error', 'Choose a log level of debug, info, warn or error.'],
  invalid_type: ['error', 'Item type must be "need" or "offer".'],
  invalid_privacy: ['error', 'Privacy must be "low", "medium" or "high".'],
  invalid_text: ['error', 'Enter a nonempty description of at most 8 KB.'],
  empty_password: ['error', 'Password cannot be empty.'],
  identity_missing: ['error', 'No identity found. Run "resonance init" first.'],
  state_missing: ['error', 'No complete local state found. Run "resonance init" first.'],
  match_missing: ['error', 'Mailbox match not found. Run "resonance inbox" first.'],
  channel_missing: ['error', 'Protocol v2 channel not found.'],
  publication_missing: ['error', 'No protocol v2 publication found for this item.'],
  withdrawal_failed: ['error', 'Withdrawal could not be completed. Check local status.'],
  upgrade_incomplete: ['error', 'Some items require retry.'],
  sync_failed: ['error', 'Mailbox sync failed.'],
  consent_failed: ['error', 'Could not initiate consent.'],
  ice_unavailable: ['error', 'Direct channel unavailable. Check ICE configuration and mutual consent.'],
  channel_operation_failed: ['error', 'Channel operation failed.'],
  search_failed: ['error', 'Search failed.'],
  command_failed: ['error', 'Command failed. Check credentials and local state.'],
  log_open_failed: ['error', 'Cannot open diagnostics. Use a dedicated private directory with a single writer.'],
  log_write_failed: ['error', 'File diagnostics unavailable. Continuing on stderr.'],
} as const satisfies Record<string, readonly [Level, string]>;

let threshold: Level = 'info';
let command: string | undefined;
let file: ReturnType<typeof openBoundedDiagnostics> | undefined;

export function startLogging(name: string, level: Level, directory?: string): void {
  command = name; // Registered Commander name, never a positional argument.
  threshold = level;
  if (directory === undefined) return;
  if (!directory.trim()) throw new Error('Empty diagnostics directory');
  const path = resolve(directory);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && process.platform !== 'win32' && (existing.mode & 0o077)) {
    throw new Error('Diagnostics directory must be private');
  }
  file = openBoundedDiagnostics(path);
}

export function closeLogging(): void {
  const sink = file;
  file = undefined;
  try { sink?.close(); } catch { log('log_write_failed'); }
  command = undefined;
  threshold = 'info';
}

export function log(event: keyof typeof events): void {
  const [level, message] = events[event];
  if (logLevels.indexOf(level) < logLevels.indexOf(threshold)) return;
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, command, event, message });
  console.error(line);
  if (file) {
    file.write(line);
    if (!file.status().available) {
      // Retain the command and threshold until the action finishes.
      const failed = file;
      file = undefined;
      try { failed.close(); } catch { /* Already reporting the sink failure. */ }
      log('log_write_failed');
    }
  }
}

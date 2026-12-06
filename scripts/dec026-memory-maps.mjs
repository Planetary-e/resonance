import { readFileSync } from 'node:fs';

/** Numeric mapping categories only; paths and mapping addresses never leave this parser. */
export function parseMemoryMaps(text) {
  const result = { complete: true, mappings: 0, rssBytes: 0, pssBytes: 0, anonymousResidentBytes: 0,
    privateCleanBytes: 0, privateDirtyBytes: 0, sharedCleanBytes: 0, sharedDirtyBytes: 0,
    fileMappingRssBytes: 0, anonymousMappingRssBytes: 0, specialMappingRssBytes: 0 };
  const fields = { Rss: 'rssBytes', Pss: 'pssBytes', Anonymous: 'anonymousResidentBytes',
    Private_Clean: 'privateCleanBytes', Private_Dirty: 'privateDirtyBytes', Shared_Clean: 'sharedCleanBytes', Shared_Dirty: 'sharedDirtyBytes' };
  const coverage = Object.fromEntries(Object.keys(fields).map(key => [key, 0]));
  let mapping;
  const finish = () => { if (mapping && (!mapping.rss || mapping.seen.size !== Object.keys(fields).length)) result.complete = false; };
  for (const line of text.split('\n')) {
    const header = /^([0-9a-f]+)-([0-9a-f]+)\s+[-rwxps]+\s+[0-9a-f]+\s+\S+\s+\d+(?:\s+(.*))?$/.exec(line);
    if (header) {
      finish(); const path = header[3] ?? '';
      mapping = { rss: false, seen: new Set(), category: path.startsWith('/') ? 'fileMappingRssBytes'
        : !path || /^\[(heap|stack|anon)/.test(path) ? 'anonymousMappingRssBytes' : 'specialMappingRssBytes' };
      result.mappings++; continue;
    }
    const field = /^(Rss|Pss|Anonymous|Private_Clean|Private_Dirty|Shared_Clean|Shared_Dirty):\s+(\d+) kB$/.exec(line);
    if (!field) continue;
    if (!mapping) { result.complete = false; continue; }
    const bytes = Number(field[2]) * 1024;
    if (!Number.isSafeInteger(bytes)) { result.complete = false; continue; }
    if (mapping.seen.has(field[1])) result.complete = false;
    mapping.seen.add(field[1]);
    coverage[field[1]]++;
    result[fields[field[1]]] += bytes;
    if (field[1] === 'Rss') { if (mapping.rss) result.complete = false; mapping.rss = true; result[mapping.category] += bytes; }
  }
  finish(); if (!result.mappings) result.complete = false;
  for (const [field, count] of Object.entries(coverage)) if (count !== result.mappings) { result.complete = false; result[fields[field]] = null; }
  for (const [field, value] of Object.entries(result)) if (field.endsWith('Bytes') && value !== null && !Number.isSafeInteger(value)) { result[field] = null; result.complete = false; }
  return result;
}

export function readMemoryMaps(pid) {
  const startedMicros = Number(process.hrtime.bigint() / 1000n);
  try { return { ...parseMemoryMaps(readFileSync(`/proc/${pid}/smaps`, 'utf8')), startedMicros, completedMicros: Number(process.hrtime.bigint() / 1000n) }; }
  catch (error) { return { complete: false, errorCode: error.code ?? null, startedMicros, completedMicros: Number(process.hrtime.bigint() / 1000n) }; }
}

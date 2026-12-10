import assert from 'node:assert/strict';
import { test } from './dec026-fixture-test.ts';
import { parseMemoryMaps } from './dec026-memory-maps.mjs';

test('mapping RSS partitions close while private/anonymous/PSS remain overlapping measures', () => {
  const mapping = (header, rss, pss, anonymous, dirty) => `${header}\nRss: ${rss} kB\nPss: ${pss} kB\nAnonymous: ${anonymous} kB\nPrivate_Clean: 0 kB\nPrivate_Dirty: ${dirty} kB\nShared_Clean: 0 kB\nShared_Dirty: 0 kB\n`;
  const sample = mapping('1000-2000 r-xp 0000 01:01 4 /private-test/file', 8, 4, 2, 2)
    + mapping('2000-3000 rw-p 0000 00:00 0 [heap]', 16, 16, 16, 16)
    + mapping('3000-4000 r-xp 0000 00:00 0 [vdso]', 4, 1, 0, 0);
  const result = parseMemoryMaps(sample);
  assert(result.complete); assert.equal(result.rssBytes, 28 * 1024);
  assert.equal(result.fileMappingRssBytes + result.anonymousMappingRssBytes + result.specialMappingRssBytes, result.rssBytes);
  assert.equal(result.pssBytes, 21 * 1024); assert.equal(result.anonymousResidentBytes, 18 * 1024);
  assert(!JSON.stringify(result).includes('private-test'));
});
test('empty, orphan and missing/duplicate RSS records fail completeness', () => {
  for (const input of ['', 'Rss: 4 kB', '1000-2000 rw-p 0000 00:00 0\n', '1000-2000 rw-p 0000 00:00 0\nRss: 4 kB\nRss: 4 kB']) assert.equal(parseMemoryMaps(input).complete, false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { lastTargets, mergeTargets } from './crawl.ts';
import { scoreAll } from './score.ts';
import type { Target } from './types.ts';

const listing = (url: string, source: 'bazaar' | 'x402scan', over: Partial<Target> = {}): Target => ({
  url, sources: [source], method: 'GET', hasInputExample: false, hasOutputExample: false, ...over,
});

test('a failed x402scan crawl can be rebuilt from the last rows without changing the merged list', () => {
  const bazaar = [
    listing('https://a', 'bazaar', { payers30d: 3, hasInputExample: true }),
    listing('https://both', 'bazaar', { payers30d: 9, hasOutputExample: true, description: 'from bazaar' }),
  ];
  const scan = [
    listing('https://both', 'x402scan', { description: 'from x402scan', declaredAmount: '5' }),
    listing('https://scan-only', 'x402scan', { method: 'POST', payTo: '0x1' }),
  ];
  const good = mergeTargets(bazaar, scan);
  const saved = <T>(v: T): T => JSON.parse(JSON.stringify(v)); // drops undefined keys, as data/latest does
  const rows = saved(scoreAll(good, {}));
  assert.equal(lastTargets(rows, 'x402scan').length, 2);
  assert.deepEqual(saved(mergeTargets(bazaar, lastTargets(rows, 'x402scan'))), saved(good));
});

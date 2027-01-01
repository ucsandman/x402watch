// Crawl both discovery surfaces, probe every endpoint once, roll the history, write data/.
// Usage: node scripts/probe.ts [--max N]   (Node 24 runs .ts directly)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crawlBazaar, crawlScan, lastScanTargets, mergeTargets } from '../lib/crawl.ts';
import { PARTS, packProbes, partOf, splitRows, unpackProbes, type PackedProbe } from '../lib/parts.ts';
import { probeAll } from '../lib/probe.ts';
import { KEEP, scoreAll, statusClass } from '../lib/score.ts';
import type { History } from '../lib/types.ts';

const maxArg = process.argv.indexOf('--max');
const max = maxArg > -1 ? Number(process.argv[maxArg + 1]) : Infinity;

const [bazaar, scan] = await Promise.all([
  crawlBazaar(100, max),
  crawlScan().catch((e: Error) => {
    // Treating a failed crawl as an empty list would delist every x402scan endpoint and
    // erase its history, so probe what x402scan listed last time instead.
    console.error('x402scan crawl failed, reusing its last list:', e.message);
    if (!existsSync('data/latest')) return [];
    return Array.from({ length: PARTS }, (_, i) =>
      lastScanTargets(JSON.parse(readFileSync(`data/latest/${i}.json`, 'utf8'))),
    ).flat();
  }),
]);
const targets = mergeTargets(bazaar, scan).slice(0, max);
console.log(`crawled bazaar=${bazaar.length} x402scan=${scan.length} unique=${targets.length}`);

const t0 = Date.now();
const probes = await probeAll(targets);
console.log(`probed ${probes.size} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);

const history: History = {};
if (existsSync('data/history')) {
  // A missing part throws: better a failed run than a sixteenth of the history gone.
  for (let i = 0; i < PARTS; i++) {
    const part: Record<string, PackedProbe[]> = JSON.parse(readFileSync(`data/history/${i}.json`, 'utf8'));
    for (const url of Object.keys(part)) history[url] = unpackProbes(part[url]);
  }
}
for (const [url, p] of probes) history[url] = [...(history[url] ?? []), p].slice(-KEEP);
for (const url of Object.keys(history)) if (!probes.has(url)) delete history[url]; // delisted

const rows = scoreAll(targets, history);
const packed: Record<string, PackedProbe[]>[] = Array.from({ length: PARTS }, () => ({}));
for (const url of Object.keys(history)) packed[partOf(url)][url] = packProbes(history[url]);
const { order, parts } = splitRows(rows);
mkdirSync('data/history', { recursive: true });
mkdirSync('data/latest', { recursive: true });
for (let i = 0; i < PARTS; i++) {
  writeFileSync(`data/history/${i}.json`, JSON.stringify(packed[i]));
  writeFileSync(`data/latest/${i}.json`, JSON.stringify(parts[i]));
}
writeFileSync('data/latest/index.json', JSON.stringify({ generatedAt: new Date().toISOString(), count: rows.length, order }));

const counts: Record<string, number> = {};
for (const r of rows) counts[statusClass(r.lastStatus)] = (counts[statusClass(r.lastStatus)] ?? 0) + 1;
console.log(`wrote data/latest rows=${rows.length} ${JSON.stringify(counts)} priceDrift=${rows.filter((r) => r.priceDrift).length}`);

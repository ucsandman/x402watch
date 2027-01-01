// Crawl the discovery surfaces, probe every endpoint once, roll the history, write data/.
// Usage: node scripts/probe.ts [--max N]   (Node 24 runs .ts directly)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crawlBazaar, crawlPayai, crawlScan, lastTargets, mergeTargets } from '../lib/crawl.ts';
import { PARTS, packProbes, partOf, splitRows, unpackProbes, type PackedProbe } from '../lib/parts.ts';
import { probeAll } from '../lib/probe.ts';
import { KEEP, scoreAll, statusClass } from '../lib/score.ts';
import type { History, Row, Source, Target } from '../lib/types.ts';
import { addDeliveries, fetchDeliveries } from '../lib/vet402.ts';

const maxArg = process.argv.indexOf('--max');
const max = maxArg > -1 ? Number(process.argv[maxArg + 1]) : Infinity;

// Treating a failed crawl as an empty list would delist every endpoint only that directory
// lists and erase its history, so fall back to what it listed last time.
function lastListed(source: Source): Target[] {
  if (!existsSync('data/latest')) return [];
  return Array.from({ length: PARTS }, (_, i) =>
    lastTargets(JSON.parse(readFileSync(`data/latest/${i}.json`, 'utf8')), source),
  ).flat();
}

// Settles here, so a failure can't stop the probe.
const deliveriesJob = fetchDeliveries().catch((e: Error) => {
  console.error('vet402 read failed, keeping its last deliveries:', e.message);
  return null;
});

let payaiFailed = false;
const [bazaar, payai, scan] = await Promise.all([
  crawlBazaar(100, max),
  crawlPayai(100, max).catch((e: Error) => {
    console.error('payai crawl failed, reusing its last list:', e.message);
    payaiFailed = true;
    return lastListed('payai');
  }),
  crawlScan().catch((e: Error) => {
    console.error('x402scan crawl failed, reusing its last list:', e.message);
    return lastListed('x402scan');
  }),
]);
// PayAI first so Bazaar and x402scan fields win where a URL is listed on more than one.
const targets = mergeTargets(payai, bazaar, scan).slice(0, max);
console.log(`crawled bazaar=${bazaar.length} payai=${payai.length} x402scan=${scan.length} unique=${targets.length}`);

// A reused PayAI list has no example bodies, and a probe without one could mark a healthy
// endpoint as broken. Leave the endpoints only PayAI lists as they were.
const toProbe = payaiFailed ? targets.filter((t) => t.sources.some((s) => s !== 'payai')) : targets;
const t0 = Date.now();
const probes = await probeAll(toProbe);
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
const listed = new Set(targets.map((t) => t.url));
for (const url of Object.keys(history)) if (!listed.has(url)) delete history[url]; // delisted

const rows = scoreAll(targets, history);
const deliveries = await deliveriesJob;
let vet402AsOf = deliveries?.asOf;
let lastRows: Row[] = [];
if (!deliveries && existsSync('data/latest')) {
  vet402AsOf = JSON.parse(readFileSync('data/latest/index.json', 'utf8')).vet402AsOf;
  lastRows = Array.from({ length: PARTS }, (_, i) => JSON.parse(readFileSync(`data/latest/${i}.json`, 'utf8'))).flat();
}
addDeliveries(rows, deliveries, lastRows);
const packed: Record<string, PackedProbe[]>[] = Array.from({ length: PARTS }, () => ({}));
for (const url of Object.keys(history)) packed[partOf(url)][url] = packProbes(history[url]);
const { order, parts } = splitRows(rows);
mkdirSync('data/history', { recursive: true });
mkdirSync('data/latest', { recursive: true });
for (let i = 0; i < PARTS; i++) {
  writeFileSync(`data/history/${i}.json`, JSON.stringify(packed[i]));
  writeFileSync(`data/latest/${i}.json`, JSON.stringify(parts[i]));
}
writeFileSync('data/latest/index.json', JSON.stringify({ generatedAt: new Date().toISOString(), count: rows.length, order, vet402AsOf }));

const counts: Record<string, number> = {};
for (const r of rows) counts[statusClass(r.lastStatus)] = (counts[statusClass(r.lastStatus)] ?? 0) + 1;
console.log(`wrote data/latest rows=${rows.length} ${JSON.stringify(counts)} priceDrift=${rows.filter((r) => r.priceDrift).length} vet402=${rows.filter((r) => r.vet402).length}`);

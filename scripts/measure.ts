import { readFileSync } from 'node:fs';
import { crawlScan, SITES } from '../lib/crawl.ts';
import { probe } from '../lib/probe.ts';
const rows = Array.from({ length: 16 }, (_, i) => JSON.parse(readFileSync(`data/latest/${i}.json`, 'utf8'))).flat();
const t0 = Date.now();
const scan = await crawlScan(); // two requests: the window and one site
const urls = new Set(scan.map((t) => t.url));
console.log(`x402scan rows=${scan.length} urls=${urls.size} took=${Date.now() - t0}ms`);
const was = rows.filter((r) => r.sources.includes('x402scan'));
console.log(`published from x402scan=${was.length}, no longer listed=${was.filter((r) => !urls.has(r.url)).length}`);
for (const site of SITES) {
  const mine = scan.filter((t) => { const h = URL.parse(t.url)?.hostname ?? ''; return h === site || h.endsWith('.' + site); });
  console.log(`${site}: rows=${mine.length} urls=${new Set(mine.map((t) => t.url)).size} published now=${rows.filter((r) => r.url.includes(site)).length}`);
  for (const t of mine) { const p = await probe(t); console.log(`  ${t.method} ${t.url} -> ${p.s} ${p.ms}ms price=${p.p} listed=${t.declaredAmount}`); }
}

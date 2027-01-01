import { readFileSync } from 'node:fs';
const API = 'https://www.x402scan.com/api/trpc/';
const LIST = API + 'public.resources.list.paginated';
type Item = Record<string, any>;
type Page = { items: Item[]; total_count: number };
const t00 = Date.now();
const secs = () => ((Date.now() - t00) / 1000).toFixed(0) + 's';

// 1. today's crawl
let old: Item[] = [];
try {
  const r = await fetch(`${API}public.resources.search?input=${encodeURIComponent(JSON.stringify({ json: { search: '', limit: 20000 } }))}`, { signal: AbortSignal.timeout(60000) });
  old = r.ok ? (await r.json()).result?.data?.json ?? [] : [];
  console.log(`search: HTTP ${r.status} rows=${old.length} urls=${new Set(old.map((i) => i.resource)).size} ${secs()}`);
} catch (e) { console.log('search failed', String(e)); }

// 2. range crawl
const size = 1000;
let requests = 0, retries = 0, mismatches = 0;
const ms: number[] = [];
const errors: Record<string, number> = {};
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
async function read(where: object): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    requests++;
    const t0 = Date.now();
    try {
      const input = encodeURIComponent(JSON.stringify({ json: { pagination: { page: 0, page_size: size }, sorting: { id: 'lastUpdated', desc: false }, where } }));
      const res = await fetch(`${LIST}?input=${input}`, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 150)}`);
      const d = (await res.json())?.result?.data?.json;
      if (!d || !Array.isArray(d.items)) throw new Error('bad envelope');
      if (d.items.length !== Math.min(size, d.total_count)) throw new Error(`length mismatch`);
      ms.push(Date.now() - t0);
      if (requests % 50 === 0) console.log(`  ${requests} requests, ${items.length} rows, ${secs()}`);
      return d;
    } catch (e) {
      const k = String(e).slice(0, 160);
      errors[k] = (errors[k] ?? 0) + 1;
      if (attempt >= 4) throw e;
      retries++;
      await sleep(2000 * 2 ** attempt);
    }
  }
}
const items: Item[] = [];
const ids = new Set<string>();
let dup = 0;
const add = (i: Item) => { if (ids.has(i.id)) { dup++; return; } ids.add(i.id); items.push(i); };
async function collect(where: object, d: Page): Promise<void> {
  if (d.total_count <= size) { d.items.forEach(add); return; }
  const s = [...d.items].sort((a, b) => (a.id < b.id ? -1 : 1));
  const p = s[Math.floor((s.length - 1) / 2)];
  const lw = { AND: [where, { id: { lt: p.id } }] }, rw = { AND: [where, { id: { gt: p.id } }] };
  const l = await read(lw), r = await read(rw);
  const diff = l.total_count + r.total_count + 1 - d.total_count;
  if (diff) { mismatches++; console.log(`  count moved by ${diff} at total ${d.total_count}`); }
  add(p); await collect(lw, l); await collect(rw, r);
}
const root = { excluded: { is: null }, OR: [{ accepts: { some: {} } }, ...['siwx', 'unprotected', 'apiKey'].map((equals) => ({ metadata: { path: ['authMode'], equals } }))] };
const t1 = Date.now();
let first: Page | undefined;
try { first = await read(root); console.log(`list total=${first.total_count}`, Object.keys(first.items[0] ?? {}).join(',')); await collect(root, first); } catch (e) { console.log('RANGE CRAWL FAILED', String(e)); }
ms.sort((a, b) => a - b);
console.log(`range crawl: rows=${items.length} reported=${first?.total_count} dup=${dup} requests=${requests} retries=${retries} countMoves=${mismatches} took=${((Date.now() - t1) / 1000).toFixed(0)}s median=${ms[ms.length >> 1]}ms max=${ms.at(-1)}ms`);
console.log('errors', errors);

// 3. compare
const urls = new Set(items.map((i) => String(i.resource)));
const bad = [...urls].filter((u) => { try { new URL(u); return false; } catch { return true; } });
const rows: Item[] = Array.from({ length: 16 }, (_, i) => JSON.parse(readFileSync(`data/latest/${i}.json`, 'utf8'))).flat();
const have = new Map(rows.map((r) => [r.url, r]));
const scanRows = rows.filter((r) => r.sources.includes('x402scan'));
const missing = scanRows.filter((r) => !urls.has(r.url));
const oldUrls = new Set(old.map((i) => String(i.resource)));
console.log(`unique urls=${urls.size} unparsable=${bad.length} ${JSON.stringify(bad.slice(0, 5))}`);
console.log(`published rows=${rows.length} from x402scan=${scanRows.length}; of those not in range crawl=${missing.length} (x402scan only: ${missing.filter((r) => r.sources.length === 1).length}); also gone from today's search=${missing.filter((r) => !oldUrls.has(r.url)).length}`);
console.log('examples', missing.slice(0, 8).map((r) => r.url));
console.log(`today's search urls not in range crawl=${[...oldUrls].filter((u) => !urls.has(u)).length}`);
console.log(`new urls=${[...urls].filter((u) => !have.has(u)).length} union=${new Set([...urls, ...have.keys()]).size}`);
console.log(`range rows without accepts=${items.filter((i) => !i.accepts?.length).length}`);
const hosts: Record<string, number> = {};
for (const u of urls) { try { const h = new URL(u).host; hosts[h] = (hosts[h] ?? 0) + 1; } catch {} }
console.log('top hosts', Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 15));
console.log('hosts', Object.keys(hosts).length);
console.log('desc chars', items.reduce((n, i) => n + (i.metadata?.description?.length ?? 0), 0));
const pay = items.filter((i) => /^https?:\/\/([^/]*\.)?payforapi\.com(\/|$)/.test(i.resource));
console.log(`payforapi.com rows=${pay.length}; in search=${[...oldUrls].filter((u) => u.includes('payforapi.com')).length}; published=${rows.filter((r) => r.url.includes('payforapi.com')).length}`);
for (const i of pay) console.log('  ', i.method, i.resource, i.accepts?.length ?? 0, i.deprecatedAt ?? '');

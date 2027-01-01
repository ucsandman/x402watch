import type { Row, Source, Target } from './types';

const BAZAAR = 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources';
const PAYAI = 'https://facilitator.payai.network/discovery/resources';
const SCAN = 'https://www.x402scan.com/api/trpc/public.resources.search';

async function discoveryPage(base: string, source: Source, offset: number, pageSize: number): Promise<Response> {
  const url = `${base}?limit=${pageSize}&offset=${offset}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (res.ok) return res;
    await res.body?.cancel().catch(() => {});
    const error = new Error(`${source} ${res.status} offset=${offset} attempts=${attempt + 1}`);
    if (res.status !== 429 || attempt >= 3) throw error;

    const hint = res.headers.get('retry-after')?.trim() ?? '';
    const wait = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
    // Never retry sooner than the server requests. Leave the snapshot intact on failure.
    if (wait > 120000) throw new Error(`${error.message} Retry-After exceeds 120s`);
    const delay = wait >= 0 ? wait : 15000 * 2 ** attempt;
    console.warn(`${error.message} retrying in ${delay}ms`);
    await new Promise<void>((resolve) => setTimeout(resolve, delay));
  }
}

// Coinbase x402 Bazaar: offset-paginated, public, no key.
export function crawlBazaar(pageSize = 100, max = Infinity): Promise<Target[]> {
  return crawlDiscovery(BAZAAR, 'bazaar', pageSize, max);
}

// PayAI facilitator discovery: same /discovery/resources shape as the Bazaar, public, no key.
export async function crawlPayai(pageSize = 100, max = Infinity): Promise<Target[]> {
  const found = await crawlDiscovery(PAYAI, 'payai', pageSize, max);
  // The page links every row, so one listing without a web address would break it.
  return found.filter((t) => /^https?:$/.test(URL.parse(t.url)?.protocol ?? ''));
}

async function crawlDiscovery(base: string, source: Source, pageSize: number, max: number): Promise<Target[]> {
  const out: Target[] = [];
  for (let offset = 0; offset < max; offset += pageSize) {
    const res = await discoveryPage(base, source, offset, pageSize);
    const j = await res.json();
    for (const it of j.items ?? []) {
      const info = it.metadata?.bazaar?.info ?? it.extensions?.bazaar?.info;
      // PayAI also puts the method and example body in a top-level inputSchema when there is no bazaar extension.
      const input = info?.input ?? it.inputSchema;
      const accept = it.accepts?.[0];
      out.push({
        url: it.resource,
        sources: [source],
        method: input?.method === 'POST' ? 'POST' : 'GET',
        body: input?.body,
        description: it.description ?? accept?.description,
        declaredAmount: accept?.amount ?? accept?.maxAmountRequired,
        network: accept?.network,
        payTo: accept?.payTo,
        hasInputExample: Boolean(input?.body ?? input?.queryParams),
        hasOutputExample: info?.output?.example !== undefined,
        payers30d: it.quality?.l30DaysUniquePayers,
        calls30d: it.quality?.l30DaysTotalCalls,
        lastCalledAt: it.quality?.lastCalledAt,
      });
    }
    if (offset + pageSize >= (j.pagination?.total ?? 0)) break;
  }
  return out;
}

// Sites x402scan lists but the window below does not reach. Each one is looked up by name.
// Add a registrable domain here when its owner reports missing endpoints.
export const SITES = ['payforapi.com'];

async function scanSearch(search: string, limit: number): Promise<Array<Record<string, unknown>>> {
  const input = encodeURIComponent(JSON.stringify({ json: { search, limit } }));
  const res = await fetch(`${SCAN}?input=${input}`, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`x402scan ${res.status}`);
  return (await res.json()).result?.data?.json ?? [];
}

// A search matches text anywhere, so keep only the site itself and its subdomains.
function onSite(url: string, site: string): boolean {
  const host = URL.parse(url)?.hostname ?? '';
  return host === site || host.endsWith(`.${site}`);
}

// x402scan: tRPC search with an empty query returns one window of at most `limit` rows.
// 20000 is the largest limit the endpoint accepts. The catalog is far larger (442,449 rows on
// 2027-01-01) and reading all of it is not an option: see docs/DECISIONS.md.
export async function crawlScan(limit = 20000, sites = SITES): Promise<Target[]> {
  const items = await scanSearch('', limit);
  const seen = new Set(items.map((it) => it.resource));
  for (const site of sites) {
    for (const it of await scanSearch(site, 1000)) {
      if (!seen.has(it.resource) && onSite(String(it.resource), site)) items.push(it);
    }
  }
  return items.map((it) => {
    const accept = (it.accepts as Array<Record<string, unknown>> | undefined)?.[0];
    const schema = accept?.outputSchema as
      | { input?: { body?: unknown; queryParams?: unknown }; output?: { example?: unknown } }
      | null
      | undefined;
    return {
      url: String(it.resource),
      sources: ['x402scan' as Source],
      method: it.method === 'POST' ? 'POST' : 'GET',
      body: schema?.input?.body,
      description: (it.metadata as { description?: string } | null)?.description,
      declaredAmount: (accept?.maxAmountRequired ?? accept?.amount) as string | undefined,
      network: accept?.network as string | undefined,
      payTo: accept?.payTo as string | undefined,
      hasInputExample: Boolean(schema?.input?.body ?? schema?.input?.queryParams),
      hasOutputExample: schema?.output?.example !== undefined,
    };
  });
}

export function mergeTargets(...lists: Target[][]): Target[] {
  const byUrl = new Map<string, Target>();
  for (const t of lists.flat()) {
    const prev = byUrl.get(t.url);
    if (!prev) {
      byUrl.set(t.url, { ...t });
      continue;
    }
    byUrl.set(t.url, {
      ...prev,
      ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined && v !== false)),
      sources: [...new Set([...prev.sources, ...t.sources])],
    });
  }
  return [...byUrl.values()];
}

// What a directory's crawl would have returned, rebuilt from the last published rows.
// Example bodies are not published, so they are missing here.
export function lastTargets(rows: Row[], source: Source): Target[] {
  return rows
    .filter((r) => r.sources.includes(source))
    .map(({ url, method, description, declaredAmount, network, payTo, hasInputExample, hasOutputExample }) => ({
      url,
      sources: [source],
      method,
      description,
      declaredAmount,
      network,
      payTo,
      // crawlScan never sets these; the Bazaar's own values must not be credited to x402scan.
      hasInputExample: source !== 'x402scan' && hasInputExample,
      hasOutputExample: source !== 'x402scan' && hasOutputExample,
    }));
}

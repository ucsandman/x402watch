import { setTimeout } from 'node:timers/promises';
import type { Row } from './types';

// Sellers vet402 paid and got content back from in the last 90 days. One row per URL, method
// and network, 2,000 rows a page, no key. CC BY 4.0.
const SELLERS = 'https://vet402.com/api/v1/delivery/sellers.json?window_days=90';
const MAX_PAGES = 50;

export type Delivery = NonNullable<Row['vet402']>;

export interface Deliveries {
  asOf: string;
  byKey: Map<string, Delivery>;
}

// Listings mix x402 v1 network names with CAIP-2 ids. vet402 uses CAIP-2.
const V1_NETWORKS: Record<string, string> = {
  base: 'eip155:8453',
  solana: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
};

export function deliveryKey(url: string, method: string, network: string): string {
  const href = URL.canParse(url) ? new URL(url).href : url;
  return [href, method, V1_NETWORKS[network] ?? network].join(' ');
}

async function getPage(url: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'user-agent': 'x402watch/1' }, signal });
    if (res.ok) return res.json();
    if ((res.status !== 429 && res.status !== 503) || attempt === 4) throw new Error(`HTTP ${res.status}`);
    await res.body?.cancel().catch(() => {});
    const hint = res.headers.get('retry-after')?.trim() ?? '';
    const wait = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
    // Same rule as crawl.ts: never sooner than asked, and give up instead of holding the probe.
    if (wait > 120_000) throw new Error(`HTTP ${res.status} Retry-After exceeds 120s`);
    await setTimeout(wait >= 0 ? wait : 10_000, undefined, { signal });
  }
}

// All pages or nothing: a partial list would remove deliveries that are still on record.
export async function fetchDeliveries(timeoutMs = 120_000): Promise<Deliveries> {
  const signal = AbortSignal.timeout(timeoutMs);
  const byKey = new Map<string, Delivery>();
  let asOf = '';
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await getPage(SELLERS + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), signal);
    if (!Array.isArray(body.rows) || !body.as_of) throw new Error('unexpected response');
    asOf ||= body.as_of;
    for (const r of body.rows) {
      if (!r.last_delivered_at || !r.record_url?.startsWith('https://vet402.com/')) continue;
      const key = deliveryKey(r.url, r.method, r.network);
      const day = r.last_delivered_at.slice(0, 10);
      const seen = byKey.get(key);
      if (!seen || seen.day < day) byKey.set(key, { day, record: r.record_url });
    }
    cursor = body.next_cursor ?? null;
    if (!cursor) {
      if (!byKey.size) throw new Error('empty list');
      return { asOf, byKey };
    }
  }
  throw new Error(`more than ${MAX_PAGES} pages`);
}

// Shown beside the row, never scored. Without a fresh list, rows keep what they had last time.
export function addDeliveries(rows: Row[], fresh: Deliveries | null, last: Row[]): void {
  const key = (r: Row) => deliveryKey(r.url, r.method, r.network ?? '');
  const byKey = fresh?.byKey ?? new Map(last.map((r) => [key(r), r.vet402]));
  for (const r of rows) {
    const d = byKey.get(key(r));
    if (d) r.vet402 = d;
  }
}

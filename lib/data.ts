import type { Row } from './types';
import { statusClass, type StatusClass } from './score';
import { joinRows } from './parts';
import index from '@/data/latest/index.json';
import p0 from '@/data/latest/0.json';
import p1 from '@/data/latest/1.json';
import p2 from '@/data/latest/2.json';
import p3 from '@/data/latest/3.json';
import p4 from '@/data/latest/4.json';
import p5 from '@/data/latest/5.json';
import p6 from '@/data/latest/6.json';
import p7 from '@/data/latest/7.json';
import p8 from '@/data/latest/8.json';
import p9 from '@/data/latest/9.json';
import p10 from '@/data/latest/10.json';
import p11 from '@/data/latest/11.json';
import p12 from '@/data/latest/12.json';
import p13 from '@/data/latest/13.json';
import p14 from '@/data/latest/14.json';
import p15 from '@/data/latest/15.json';

export interface Feed {
  generatedAt: string;
  count: number;
  rows: Row[];
  vet402AsOf?: string;
}

const parts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13, p14, p15] as unknown as Row[][];

export const feed: Feed = {
  generatedAt: index.generatedAt,
  count: index.count,
  rows: joinRows(index.order, parts),
  vet402AsOf: (index as { vet402AsOf?: string }).vet402AsOf,
};

export interface Query {
  q?: string;
  status?: StatusClass | 'drift';
  page?: number;
  limit?: number;
}

export function filterRows({ q, status }: Query): Row[] {
  const needle = q?.trim().toLowerCase();
  return feed.rows.filter((r) => {
    if (status === 'drift' ? !r.priceDrift : status && statusClass(r.lastStatus) !== status) return false;
    if (!needle) return true;
    return r.url.toLowerCase().includes(needle) || (r.description ?? '').toLowerCase().includes(needle);
  });
}

export function page(rows: Row[], pageNo = 1, limit = 100) {
  const pages = Math.max(1, Math.ceil(rows.length / limit));
  const current = Math.min(Math.max(1, pageNo), pages);
  return { rows: rows.slice((current - 1) * limit, current * limit), current, pages, total: rows.length };
}

export function counts() {
  const c: Record<StatusClass | 'drift', number> = { paywalled: 0, free: 0, error: 0, down: 0, drift: 0 };
  for (const r of feed.rows) {
    c[statusClass(r.lastStatus)]++;
    if (r.priceDrift) c.drift++;
  }
  return c;
}

const NETWORKS: Record<string, string> = {
  'eip155:8453': 'Base',
  'eip155:84532': 'Base Sepolia',
  base: 'Base',
  'base-sepolia': 'Base Sepolia',
  'eip155:1': 'Ethereum',
  'eip155:137': 'Polygon',
  'eip155:43114': 'Avalanche',
  'eip155:1329': 'Sei',
};

export function networkLabel(n?: string) {
  if (!n) return '';
  if (NETWORKS[n]) return NETWORKS[n];
  if (n.startsWith('solana:')) return 'Solana';
  return n;
}

// Amounts are in the asset's smallest unit; every listed asset so far is USDC (6 decimals).
export function usd(amount?: string) {
  if (!amount) return '';
  const n = Number(amount) / 1e6;
  if (n >= 1) return `$${n.toFixed(2)}`;
  const s = n.toFixed(4).replace(/0+$/, '');
  return `$${s.length < 4 ? n.toFixed(2) : s}`; // at least two decimals: $0.10, $0.005, $0.0025
}

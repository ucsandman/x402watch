import type { Probe, Row } from './types';

// data/ is committed on every run and GitHub refuses files over 100 MiB, so history and
// latest are each split into PARTS files. An endpoint always lands in the same part, which
// keeps git deltas small. Changing PARTS means rewriting data/ and the imports in lib/data.ts.
export const PARTS = 16;

export function partOf(url: string): number {
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
  return (h >>> 0) % PARTS;
}

// [ms since the previous probe (the first one: since 1970), status, latency, price].
// Price is left off when it equals the previous probe's; null means the probe had none.
export type PackedProbe = [number, number, number, (string | null)?];

export function packProbes(probes: Probe[]): PackedProbe[] {
  let t = 0;
  let price: string | null = null;
  return probes.map((p) => {
    const at = Date.parse(p.t);
    const packed: PackedProbe = [at - t, p.s, p.ms];
    if ((p.p ?? null) !== price) packed.push((price = p.p ?? null));
    t = at;
    return packed;
  });
}

export function unpackProbes(packed: PackedProbe[]): Probe[] {
  let t = 0;
  let price: string | null = null;
  return packed.map(([dt, s, ms, p]) => {
    t += dt;
    if (p !== undefined) price = p;
    const probe: Probe = { t: new Date(t).toISOString(), s, ms };
    if (price !== null) probe.p = price;
    return probe;
  });
}

// Rows are ranked before they are split. `order` has one hex digit per row, the part that
// row went to, so joinRows restores the exact ranking, ties included.
export function splitRows(rows: Row[]): { order: string; parts: Row[][] } {
  const parts: Row[][] = Array.from({ length: PARTS }, () => []);
  let order = '';
  for (const r of rows) {
    const i = partOf(r.url);
    parts[i].push(r);
    order += i.toString(16);
  }
  return { order, parts };
}

export function joinRows(order: string, parts: Row[][]): Row[] {
  const next = parts.map(() => 0);
  return Array.from(order, (c) => {
    const i = parseInt(c, 16);
    return parts[i][next[i]++];
  });
}

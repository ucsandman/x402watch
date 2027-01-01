import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { PARTS, joinRows, packProbes, partOf, splitRows, unpackProbes } from './parts.ts';
import type { Probe, Row } from './types.ts';

test('probes survive packing: times, outages, and prices that appear, change and vanish', () => {
  const probes: Probe[] = [
    { t: '2026-12-17T05:55:43.131Z', s: 0, ms: 8001 },
    { t: '2026-12-17T13:08:14.739Z', s: 402, ms: 864, p: '3000' },
    { t: '2026-12-18T05:00:00.000Z', s: 402, ms: 12, p: '3000' },
    { t: '2026-12-18T13:00:00.001Z', s: 402, ms: 12, p: '30000' },
    { t: '2026-12-19T05:00:00.000Z', s: 500, ms: 7 },
    { t: '2026-12-19T13:00:00.000Z', s: 402, ms: 9, p: '' },
  ];
  assert.deepEqual(unpackProbes(JSON.parse(JSON.stringify(packProbes(probes)))), probes);
  assert.deepEqual(unpackProbes(packProbes([])), []);
});

test('an unchanged price is stored once', () => {
  const p = (t: string): Probe => ({ t, s: 402, ms: 5, p: '1000' });
  const packed = packProbes([p('2026-12-17T00:00:00.000Z'), p('2026-12-17T06:00:00.000Z')]);
  assert.deepEqual(packed[1], [21600000, 402, 5]);
});

test('rows come back in the order they were ranked', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ url: `https://example.com/${i}`, score: 50 }) as Row);
  const { order, parts } = splitRows(rows);
  assert.equal(parts.length, PARTS);
  assert.ok(parts.every((p) => p.length > 0));
  assert.deepEqual(joinRows(order, parts), rows);
});

test('an endpoint keeps its part between runs', () => {
  // A changed hash would orphan committed history, so pin it.
  assert.equal(partOf('https://api.onesource.io/api/chain/erc20-balance'), 8);
});

test('committed data has every part, and every row and history entry is in the right one', { skip: !existsSync('data/latest') }, () => {
  const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
  const { count, order } = read('data/latest/index.json');
  assert.equal(order.length, count);
  assert.equal(readdirSync('data/latest').length, PARTS + 1);
  assert.equal(readdirSync('data/history').length, PARTS);
  for (let i = 0; i < PARTS; i++) {
    assert.ok(read(`data/latest/${i}.json`).every((r: Row) => partOf(r.url) === i));
    assert.ok(Object.keys(read(`data/history/${i}.json`)).every((url) => partOf(url) === i));
  }
});

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Row } from './types.ts';
import { addDeliveries, deliveryKey, fetchDeliveries } from './vet402.ts';

const seller = (o = {}) => ({
  url: 'https://api.test/v1',
  method: 'GET',
  network: 'eip155:8453',
  last_delivered_at: '2026-12-30T12:00:00.000Z',
  record_url: 'https://vet402.com/observatory/e/1',
  ...o,
});
const body = (rows: unknown[], next_cursor: string | null = null) =>
  Response.json({ as_of: '2027-01-01T00:00:00.000Z', rows, next_cursor });
const row = (o: Partial<Row> = {}) => ({ url: 'https://api.test/v1', method: 'GET', network: 'base', score: 50, ...o }) as Row;

function mockFetch(t: TestContext, answers: Response[]) {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    return answers.shift()!;
  });
  return urls;
}

test('reads every page and passes the cursor on', async (t) => {
  const urls = mockFetch(t, [body([seller()], 'a/b='), body([seller({ url: 'https://b.test/x' })])]);
  const d = await fetchDeliveries();
  assert.equal(d.byKey.size, 2);
  assert.equal(d.asOf, '2027-01-01T00:00:00.000Z');
  assert.ok(urls[1].endsWith('&cursor=a%2Fb%3D'));
});

test('waits and retries after 429 and 503', async (t) => {
  const busy = (status: number) => new Response(null, { status, headers: { 'retry-after': '0' } });
  mockFetch(t, [busy(429), busy(503), body([seller()])]);
  assert.equal((await fetchDeliveries()).byKey.size, 1);
});

test('a long Retry-After fails at once, and a wait ends at the time limit', async (t) => {
  const busy = (after: string) => async () => new Response(null, { status: 429, headers: { 'retry-after': after } });
  t.mock.method(globalThis, 'fetch', busy('3600'));
  await assert.rejects(fetchDeliveries(), /exceeds 120s/);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', busy('60'));
  const t0 = Date.now();
  await assert.rejects(fetchDeliveries(50));
  assert.ok(Date.now() - t0 < 5000);
});

test('a failed page, an empty list or an unexpected body rejects the whole read', async (t) => {
  mockFetch(t, [body([seller()], 'next'), new Response(null, { status: 500 })]);
  await assert.rejects(fetchDeliveries(), /HTTP 500/);
  t.mock.restoreAll();
  mockFetch(t, [body([])]);
  await assert.rejects(fetchDeliveries(), /empty list/);
  t.mock.restoreAll();
  mockFetch(t, [Response.json({ error: 'x' })]);
  await assert.rejects(fetchDeliveries(), /unexpected response/);
});

test('a cursor that never ends is an error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => body([seller()], 'same'));
  await assert.rejects(fetchDeliveries(), /more than 50 pages/);
});

test('keeps the latest day and only links to vet402.com', async (t) => {
  mockFetch(t, [
    body([
      seller({ last_delivered_at: '2026-12-31T01:00:00.000Z', record_url: 'https://vet402.com/observatory/e/2' }),
      seller(),
      seller({ url: 'https://b.test/x', record_url: 'https://vet402.com.evil.test/e/3' }),
    ]),
  ]);
  const d = await fetchDeliveries();
  assert.deepEqual([...d.byKey.values()], [{ day: '2026-12-31', record: 'https://vet402.com/observatory/e/2' }]);
});

test('URL, method and network all have to match', () => {
  const key = deliveryKey('https://API.test/v1', 'GET', 'base');
  assert.equal(key, deliveryKey('https://api.test/v1', 'GET', 'eip155:8453'));
  assert.notEqual(key, deliveryKey('https://api.test/v1', 'POST', 'base'));
  assert.notEqual(key, deliveryKey('https://api.test/v1', 'GET', 'solana'));
  assert.notEqual(key, deliveryKey('https://api.test/V1', 'GET', 'base'));
  assert.notEqual(key, deliveryKey('https://api.test/v1?a=1', 'GET', 'base'));
});

test('a fresh list replaces old deliveries, a failed read keeps them', () => {
  const old = { day: '2026-10-01', record: 'https://vet402.com/observatory/e/old' };
  const now = { day: '2026-12-30', record: 'https://vet402.com/observatory/e/1' };
  const last = [row({ vet402: old }), row({ url: 'https://gone.test/', vet402: old })];
  const fresh = { asOf: 'x', byKey: new Map([[deliveryKey('https://api.test/v1', 'GET', 'base'), now]]) };

  const a = [row(), row({ url: 'https://gone.test/' })];
  addDeliveries(a, fresh, last);
  assert.deepEqual(a.map((r) => r.vet402), [now, undefined]);

  const b = [row(), row({ network: 'solana' })];
  addDeliveries(b, null, last);
  assert.deepEqual(b.map((r) => r.vet402), [old, undefined]);
});

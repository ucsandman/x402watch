import assert from 'node:assert/strict';
import test from 'node:test';
import { crawlBazaar } from './crawl.ts';

const limited = (hint?: string) => new Response(null, {
  status: 429, headers: hint ? { 'Retry-After': hint } : {},
});
const page = (resource: string) => Response.json({ items: [{ resource }], pagination: { total: 2 } });

test('retry only the throttled page and retain earlier targets', async (t) => {
  const replies = [page('a'), limited('0'), page('b')];
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  assert.deepEqual((await crawlBazaar(1)).map(x => x.url), ['a', 'b']);
  assert.deepEqual(fetch.mock.calls.map(c => new URL(String(c.arguments[0])).searchParams.get('offset')), ['0', '1', '1']);
});

test('persistent throttling rejects instead of publishing a partial crawl', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => limited('0'));
  await assert.rejects(crawlBazaar(), /429 offset=0 attempts=4/);
  assert.equal(fetch.mock.callCount(), 4);
});

test('do not retry other HTTP errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  await assert.rejects(crawlBazaar(), /403/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('respect server delays and back off when Retry-After is missing', async (t) => {
  const delays: number[] = [];
  t.mock.method(globalThis, 'setTimeout', (done: () => void, ms: number) => {
    delays.push(ms);
    done();
  });
  t.mock.method(Date, 'now', () => 0);
  const replies = [limited('5'), limited(new Date(9000).toUTCString()), limited(), page('a')];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  await crawlBazaar();
  assert.deepEqual(delays, [5000, 9000, 60000]);
});

test('stop if the required delay exceeds the retry budget', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => limited('121'));
  await assert.rejects(crawlBazaar(), /exceeds 120s/);
});

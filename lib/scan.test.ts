import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { crawlScan } from './crawl.ts';

const item = (resource: string, over: Record<string, unknown> = {}) => ({ resource, method: 'GET', accepts: [], ...over });

// Answers each x402scan search from `bySearch`; a number is answered as that HTTP status.
function mockScan(t: TestContext, bySearch: Record<string, unknown[] | number>) {
  t.after(() => t.mock.restoreAll());
  const asked: Array<{ search: string; limit: number }> = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const q = JSON.parse(new URL(String(input)).searchParams.get('input')!).json;
    asked.push(q);
    const a = bySearch[q.search];
    return typeof a === 'number' ? new Response('', { status: a }) : Response.json({ result: { data: { json: a } } });
  });
  return asked;
}

test('a named site outside the window is added without losing the window', async (t) => {
  const asked = mockScan(t, {
    '': [item('https://window.example/a'), item('https://window.example/b')],
    'site.example': [
      item('https://site.example/v1/x', { method: 'POST', accepts: [{ amount: '5', network: 'base', payTo: '0x1' }] }),
      item('https://sub.site.example/y'),
    ],
  });
  const targets = await crawlScan(20000, ['site.example']);
  assert.deepEqual(targets.map((x) => x.url), [
    'https://window.example/a', 'https://window.example/b', 'https://site.example/v1/x', 'https://sub.site.example/y',
  ]);
  assert.deepEqual([targets[2].method, targets[2].declaredAmount, targets[2].payTo], ['POST', '5', '0x1']);
  assert.deepEqual(asked, [{ search: '', limit: 20000 }, { search: 'site.example', limit: 1000 }]);
});

test('a site lookup skips other hosts that only mention the name, and rows the window already has', async (t) => {
  mockScan(t, {
    '': [item('https://site.example/a')],
    'site.example': [
      item('https://site.example/a'),
      item('https://notsite.example/b'),
      item('https://site.example.evil.test/c'),
      item('https://other.test/?ref=site.example'),
      item('not a url site.example'),
    ],
  });
  assert.deepEqual((await crawlScan(20000, ['site.example'])).map((x) => x.url), ['https://site.example/a']);
});

test('a failed window or site lookup rejects, so the run reuses the last list instead of a partial one', async (t) => {
  mockScan(t, { '': [item('https://window.example/a')], 'site.example': 500 });
  await assert.rejects(crawlScan(20000, ['site.example']), /x402scan 500/);
  t.mock.restoreAll();
  mockScan(t, { '': 500, 'site.example': [] });
  await assert.rejects(crawlScan(20000, ['site.example']), /x402scan 500/);
});

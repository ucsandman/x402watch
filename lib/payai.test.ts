import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { crawlPayai, lastTargets, mergeTargets } from './crawl.ts';
import { scoreAll } from './score.ts';
import type { Target } from './types.ts';

const replies = (t: TestContext, list: Response[]) => t.mock.method(globalThis, 'fetch', async () => list.shift()!);
const page = (items: unknown[], total = items.length) => Response.json({ items, pagination: { total } });
const saved = <T>(v: T): T => JSON.parse(JSON.stringify(v)); // drops undefined keys, as data/latest does

test('PayAI items are read from the bazaar extension, or from inputSchema when there is none', async (t) => {
  replies(t, [page([
    { resource: 'https://a', accepts: [{ maxAmountRequired: '7', network: 'base', description: 'v1 text' }], inputSchema: { method: 'POST', body: { q: 1 } } },
    { resource: 'https://b', description: 'own text', accepts: [{ amount: '8' }], inputSchema: { method: 'POST' }, extensions: { bazaar: { info: { input: { method: 'GET' } } } } },
  ])]);
  const [a, b] = await crawlPayai();
  assert.deepEqual([a.method, a.body, a.declaredAmount, a.description, a.hasInputExample, a.sources], ['POST', { q: 1 }, '7', 'v1 text', true, ['payai']]);
  assert.deepEqual([b.method, b.declaredAmount, b.description], ['GET', '8', 'own text']);
});

test('listings without a web address are skipped, because the page would fail on them', async (t) => {
  replies(t, [page([{ resource: 'https://a' }, { resource: 'some_tool' }, { resource: 'mcp://tool/x' }, {}])]);
  assert.deepEqual((await crawlPayai()).map((x) => x.url), ['https://a']);
});

test('a throttled PayAI page is retried like a Bazaar page', async (t) => {
  const fetch = replies(t, [page([{ resource: 'https://a' }], 2), new Response(null, { status: 429, headers: { 'Retry-After': '0' } }), page([{ resource: 'https://b' }], 2)]);
  assert.deepEqual((await crawlPayai(1)).map((x) => x.url), ['https://a', 'https://b']);
  assert.deepEqual(fetch.mock.calls.map((c) => new URL(String(c.arguments[0])).searchParams.get('offset')), ['0', '1', '1']);
});

test('a failed PayAI crawl rebuilt from the last rows keeps every field but the body', () => {
  const base = { method: 'GET', hasInputExample: false, hasOutputExample: false } as const;
  const payai: Target[] = [
    { ...base, url: 'https://only', sources: ['payai'], method: 'POST', body: { q: 1 }, hasInputExample: true, payTo: '0x1' },
    { ...base, url: 'https://both', sources: ['payai'], description: 'from payai' },
  ];
  const bazaar: Target[] = [{ ...base, url: 'https://both', sources: ['bazaar'], description: 'from bazaar', payers30d: 4 }];
  const rows = saved(scoreAll(mergeTargets(payai, bazaar), {}));
  const again = saved(scoreAll(mergeTargets(lastTargets(rows, 'payai'), bazaar), {}));
  const byUrl = (r: { url: string }, s: { url: string }) => r.url.localeCompare(s.url);
  assert.deepEqual(again.sort(byUrl), rows.sort(byUrl));
});

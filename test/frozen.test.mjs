import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { api } from '../src/worker.mjs';
import { checkFrozen } from '../scripts/frozen-check.mjs';
import { FROZEN_AT } from '../src/freeze.mjs';
import { saveSnapshot } from '../src/storage.mjs';
import { renderGovernanceTable } from '../public/governance-view.mjs';

const text = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const frozen = name => JSON.parse(text('public/frozen/' + name));

test('the banner states the frozen snapshot time in Singapore time', () => {
  const at = new Date(FROZEN_AT + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  assert.equal(frozen('page.json').frozenAt, FROZEN_AT);
  assert.equal(frozen('page.json').snapshot.collectedAt, FROZEN_AT);
  assert.match(text('public/index.html'), new RegExp(`<main>\\s*<div class="freeze-banner"[^>]*data-i18n="已于 ${at}（新加坡时间）冻结页面全部数据，看板不再更新维护。">[^<]*${at}`));
});

test('frozen files are complete and hold nothing newer than the freeze', () => {
  checkFrozen(Object.fromEntries(['page', 'exposure', 'history-1', 'history-24', 'history-168', 'history-2160'].map(n => [n + '.json', frozen(n + '.json')])));
});

test('the page says collection stopped, starts with the launch days hidden and never polls', () => {
  const html = text('public/index.html'), app = text('public/app.mjs'), css = text('public/style.css');
  assert.match(html, /<button id="hideLaunch"[^>]*aria-pressed="true"/);
  assert.match(app, /hideLaunch: toggle\.getAttribute\('aria-pressed'\) === 'true'/);
  assert.match(html, /id="executionState"[^>]*data-i18n="已停止采集"/);
  assert.match(html, /<summary data-i18n="数据来源与状态 · 全部暂停采集">/);
  assert.match(app, /el\('span', '已暂停采集' \+/);
  assert.match(app, /makePlan\(.*, snapshot\.collectedAt\)/); // with the reader's clock the hedge row would read as unavailable
  assert.match(css, /\.gov-scroll:not\(\.expanded\) \.gov-more[^}]*\{display:none\}/);
  for (const name of ['app', 'exposure', 'governance-view', 'alerts-view', 'supply-chart']) assert.doesNotMatch(text(`public/${name}.mjs`), /setInterval|Date\.now|fetch\(['"`]\/api/, name);
});

test('every name the page scripts import is exported', async () => {
  for (const [, names, file] of text('public/app.mjs').matchAll(/import \{([^}]+)\} from '\.\/([^']+)'/g)) {
    const module = await import('../public/' + file);
    for (const name of names.split(',')) assert.ok(name.trim().split(' as ')[0] in module, `${file}: ${name}`);
  }
});

test('no schedule remains and the API answers as of the freeze without collecting', async t => {
  assert.equal(worker.scheduled, undefined);
  assert.deepEqual(JSON.parse(text('wrangler.jsonc')).triggers.crons, []); // an empty list removes deployed triggers; omitting it keeps them
  t.mock.method(globalThis, 'fetch', () => { throw new Error('the frozen board must not call upstream'); });
  const native = new DatabaseSync(':memory:');
  for (const file of ['0001_snapshots', '0002_auxiliary', '0003_chain_hourly']) native.exec(text(`migrations/${file}.sql`));
  const db = { prepare(sql) { let args = []; return { bind(...a) { args = a; return this; }, run: async () => native.prepare(sql).run(...args), first: async () => native.prepare(sql).get(...args) ?? null, all: async () => ({ results: native.prepare(sql).all(...args) }) }; } };
  for (const collectedAt of [FROZEN_AT - 60000, FROZEN_AT, FROZEN_AT + 60000]) await saveSnapshot(db, { collectedAt, markets: [], rewardAccumulatorRaw: '1' });
  const get = async path => (await api(new Request('https://x' + path), db)).json();
  // Clients of these two endpoints (scripts/seed-local.mjs, tabs opened before the freeze) rely on the full governance and
  // hourly records, which the stored minute rows only summarise. No database is involved.
  for (const snapshot of [await (await api(new Request('https://x/api/live'), null)).json(), (await get('/api/latest')).snapshot]) assert.deepEqual(snapshot, frozen('page.json').snapshot);
  assert.equal(frozen('page.json').snapshot.auxiliaryAt, FROZEN_AT);
  const minute = Math.floor(FROZEN_AT / 60000) * 60000;
  assert.deepEqual((await get('/api/history?hours=1')).rows.map(r => r.collected_at), [minute - 60000, minute]);
  assert.equal((await get('/api/dividend-history')).rows.at(-1).collected_at, minute);
  assert.ok((await get('/api/exposure')).points.every(p => p[10] === 1 && p[0] <= FROZEN_AT));
  assert.equal((await get('/api/exposure?since=' + (FROZEN_AT + 1))).points.length, 0);
  assert.equal((await get('/api/archive')).rows.length, 3); // the archive still gets the rows collected after the freeze
  const csv = await (await api(new Request('https://x/api/export.csv'), db)).text();
  assert.equal(csv.trim().split('\n').length, 3); // header + the two rows up to the freeze
});

test('the timelock table keeps pending rows and the five newest rule changes, and folds the rest', t => {
  const createElement = () => ({ children: [], append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; } });
  const table = createElement();
  globalThis.document = { createElement, createTextNode: v => v, getElementById: () => table };
  t.after(() => { delete globalThis.document; });
  const op = (readyAt, selector, more = { resolvedBlock: 1, outcome: 'executed' }) => ({ id: String(readyAt), readyAt, selector, args: [], ...more });
  const builder = '54dc2a02', change = '99a88ec4';
  const ops = [op(99, builder, {}), op(98, builder), ...[90, 80, 70, 60, 50, 40].map(n => op(n, change)),
    { ...op(97, undefined), kind: 'batchScheduled', batch: [{ selector: builder }, { selector: builder }] }, { ...op(95, undefined), kind: 'batchScheduled', batch: [{ selector: builder }, { selector: change }] }];
  const counts = renderGovernanceTable({ ops, now: 0, time: String, number: String, lang: 'zh', available: true });
  assert.deepEqual(counts, { total: 10, hidden: 4, routine: 3 });
  assert.deepEqual(table.children.filter(r => !r.className.includes('gov-more')).map(r => r.children[2].textContent), ['99', '95', '90', '80', '70', '60']);
});

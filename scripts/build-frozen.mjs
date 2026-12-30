// Write public/frozen/*.json, the only data the frozen page reads. Read-only: D1 SELECTs, public APIs, archive RPC.
//   node scripts/build-frozen.mjs <older exposure-series.json>
// The older series file supplies BTC/ETH 15-minute candle opens before 2026-11-08: Hyperliquid serves only the newest
// ~5,000 candles, so the daily rebuild of the public series lost them.
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { FROZEN_AT, FROZEN_BLOCK } from '../src/freeze.mjs';
import { URLS, parseProtocolHistory } from '../src/collect.mjs';
import { readJson } from '../src/read-retry.mjs';
import { checkFrozen } from './frozen-check.mjs';
import { getDividendHistory, getHistory, latestSnapshot, loadAuxiliary } from '../src/storage.mjs';
import { GAP_RPC, relabelCall, scanGovernance, upcomingEvents } from '../src/watch.mjs';

const SERIES_URL = 'https://raw.githubusercontent.com/bibi45c/papertrade-monitor-data/main/series/exposure-series.json';
const BUCKET = 15 * 60000, HOUR = 3600000, EVENT_BLOCKS = 600000;
const run = promisify(execFile), root = fileURLToPath(new URL('../', import.meta.url));
const wrangler = fileURLToPath(import.meta.resolve('wrangler/package.json')).replace(/package\.json$/, 'bin/wrangler.js');

const literal = v => v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
async function select(sql, args) {
  let i = 0;
  const command = sql.replace(/\?(\d*)/g, (_, n) => literal(n ? args[n - 1] : args[i++])).replace(/\s+/g, ' ').trim();
  if (!/^(SELECT|WITH)\b/i.test(command)) throw new Error('Only SELECT statements may run here');
  const { stdout } = await run(process.execPath, [wrangler, 'd1', 'execute', 'papertrade-monitor', '--remote', '--json', '--command', command], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(stdout.slice(stdout.indexOf('[')))[0].results;
}
const db = { prepare(sql) { let args = []; return { bind(...a) { args = a; return this; }, all: async () => ({ results: await select(sql, args) }), first: async () => (await select(sql, args))[0] ?? null }; } };

// Hours before the snapshot's own list come from the official hourly history, cut at the freeze.
async function protocolHours(own) {
  const all = parseProtocolHistory(await readJson(URLS.paper + '/query/protocol/history?interval=1h'), Infinity).hours;
  return [...all.filter(h => h.startMs < own[0].startMs).slice(own.length - 49), ...own];
}

// Operations known at the freeze, plus the newest governance events before it, re-read from the archive node.
async function governance(operations, own) {
  const fetcher = (url, init) => {
    const { id, method } = JSON.parse(init.body);
    return method === 'eth_blockNumber' ? Promise.resolve(Response.json({ jsonrpc: '2.0', id, result: '0x' + FROZEN_BLOCK.toString(16) })) : fetch(GAP_RPC, init);
  };
  const known = operations.filter(o => o.scheduledBlock <= FROZEN_BLOCK);
  if (known.some(o => o.resolvedBlock > FROZEN_BLOCK)) throw new Error('An operation ended after the freeze; its state at the freeze must be restored first');
  const scan = await scanGovernance({ fetcher, maxGapChunks: 20, previous: { lastScannedBlock: FROZEN_BLOCK - EVENT_BLOCKS, operations: known, gaps: [], batchBackfill: 1 } });
  if (!scan.coverageComplete) throw new Error('Governance scan incomplete: ' + JSON.stringify(scan.readErrors));
  return { ...scan, at: own.at, stale: false, operations: scan.operations.map(relabelCall), recentEvents: scan.recentEvents.map(e => e.call ? { ...e, call: relabelCall(e.call) } : e) };
}

function exposure(series, older) {
  const prices = {};
  for (const coin of ['BTC', 'ETH']) {
    const list = series.prices[coin];
    prices[coin] = [...older.prices[coin].filter(([t]) => t < list[0][0]), ...list.filter(([t]) => t <= FROZEN_AT)];
  }
  const open = { 7: new Map(prices.BTC), 8: new Map(prices.ETH) };
  // Only whole buckets before the freeze; the frozen snapshot itself is the last point of the chart.
  const points = series.points.filter(p => p[0] + BUCKET <= FROZEN_AT).map(p => p.map((v, i) => v ?? open[i]?.get(p[0]) ?? null));
  return { version: 1, bucketMs: BUCKET, columns: series.columns, prices, points };
}

const [snapshot, auxiliary, series, older] = await Promise.all([latestSnapshot(db, FROZEN_AT), loadAuxiliary(db),
  readJson(SERIES_URL), readFile(process.argv[2], 'utf8').then(JSON.parse)]);
if (snapshot.collectedAt !== FROZEN_AT) throw new Error('Frozen snapshot not found');
const { rawSummary, ...page } = snapshot;
const [hours, gov, dividends, ...histories] = await Promise.all([protocolHours(snapshot.protocolHours), governance(auxiliary.governance.operations, snapshot.governance),
  getDividendHistory(db, FROZEN_AT), ...[1, 24, 168, 2160].map(h => getHistory(db, h, FROZEN_AT))]);

const fields = ['collected_at', 'paper_source_at', 'paper_supply', 'reward_accumulator', 'execution_source_at', 'execution_queued'];
const files = {
  'page.json': { frozenAt: FROZEN_AT, snapshot: { ...page, protocolHours: hours, governance: gov, events: upcomingEvents(FROZEN_AT), auxiliaryAt: FROZEN_AT }, dividendRows: dividends.rows },
  'exposure.json': exposure(series, older),
  ...Object.fromEntries(histories.map(h => [`history-${h.hours}.json`, { hours: h.hours, rows: h.rows.map(r => Object.fromEntries(fields.map(f => [f, r[f] ?? null]))) }])),
};
checkFrozen(files); // refuse to replace the files with an incomplete set
await mkdir(root + 'public/frozen', { recursive: true });
for (const [name, value] of Object.entries(files)) {
  const body = JSON.stringify(value);
  await writeFile(root + 'public/frozen/' + name, body + '\n');
  console.log(name, Math.round(body.length / 1024) + ' KB', value.rows?.length ?? value.points?.length ?? '');
}

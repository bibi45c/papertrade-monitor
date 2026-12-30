export const columns = ['collected_at', 'paper_source_at', 'paper_supply', 'staked_supply', 'pending_rewards', 'reward_accumulator', 'lp_balance', 'queue_debt', 'queue_count', 'btc_mid', 'eth_mid', 'hype_mid'];
const queueFields = { execution_source_at: 'sourceAt', execution_queued: 'queuedIntents', execution_submitted: 'submittedIntents', execution_capacity_blocks: 'capacityBlocks', execution_saturation_pct: 'saturationPct' };
// 风险监控字段同样从快照 JSON 读取，旧样本为 null；不需要迁移表结构。
const riskFields = { net_trader_notional: '$.lpRisk.netNotional', lp_up_to_cliff: '$.lpRisk.up.toCliff', lp_up_to_zero: '$.lpRisk.up.toZero', lp_down_to_cliff: '$.lpRisk.down.toCliff', lp_down_to_zero: '$.lpRisk.down.toZero',
  jump_btc_1s: '$.jumps.BTC.max1s', jump_btc_10s: '$.jumps.BTC.max10s', jump_eth_1s: '$.jumps.ETH.max1s', jump_eth_10s: '$.jumps.ETH.max10s' };
const countFields = { listing_alerts: '$.listing.alerts', gov_operations: '$.governance.operations' };
export const exportColumns = [...columns, ...Object.keys(queueFields), ...Object.keys(riskFields), ...Object.keys(countFields)];
const historySelect = [...columns, ...Object.entries(queueFields).map(([name, field]) => `CASE WHEN json_extract(payload, '$.executionQueue.available') = 1 THEN json_extract(payload, '$.executionQueue.${field}') END AS ${name}`),
  ...Object.entries(riskFields).map(([name, path]) => `json_extract(payload, '${path}') AS ${name}`),
  ...Object.entries(countFields).map(([name, path]) => `CASE WHEN json_type(payload, '${path}') = 'array' THEN json_array_length(payload, '${path}') END AS ${name}`)].join(',');

export async function saveSnapshot(db, snapshot) {
  if (!db) return false;
  const values = [Math.floor(snapshot.collectedAt / 60000) * 60000, snapshot.paperSourceAt ?? null,
    snapshot.paper?.supply ?? null, snapshot.paper?.staked ?? null, snapshot.paper?.pendingRewards ?? null, snapshot.rewardAccumulatorRaw ?? null,
    snapshot.balances?.lp ?? null, snapshot.queue?.total ?? null, snapshot.queue?.count ?? null,
    ...['BTC', 'ETH', 'HYPE'].map(coin => snapshot.markets.find(m => m.coin === coin)?.mid ?? null)];
  await db.prepare(`INSERT OR IGNORE INTO snapshots (${columns.join(',')}, payload) VALUES (${values.map(() => '?').join(',')}, ?)`).bind(...values, JSON.stringify(snapshot)).run();
  return true;
}

export async function latestSnapshot(db, now = Date.now()) {
  const row = await db.prepare('SELECT payload FROM snapshots WHERE collected_at <= ? ORDER BY collected_at DESC LIMIT 1').bind(now).first();
  return row ? JSON.parse(row.payload) : null;
}

export async function loadAuxiliary(db) {
  const row = await db.prepare("SELECT payload FROM auxiliary_state WHERE name = 'current'").first();
  return row ? JSON.parse(row.payload) : null;
}

export async function saveAuxiliary(db, state) {
  await db.prepare("INSERT INTO auxiliary_state (name, updated_at, payload) VALUES ('current', ?, ?) ON CONFLICT(name) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload WHERE excluded.updated_at > auxiliary_state.updated_at")
    .bind(state.collectedAt, JSON.stringify(state)).run();
}

// Full stored payloads, without aggregation or numeric conversion. Bounded pages
// allow the archive to keep exact raw strings and source failure information.
// D1 free plan allows 5M rows read per day. A page reads only its own rows; bounds use index-only MIN/MAX lookups.
// The window count (rows after the cursor up to `through`) is computed only when the caller asks for it, which the
// archiver does on its first page; the full-table count is never computed per page.
export async function exportSnapshots(db, { after = 0, through = Date.now(), limit = 120, withWindow = false } = {}) {
  if (![after, through, limit].every(Number.isSafeInteger) || after < 0 || through < after || limit < 1 || limit > 120) throw new RangeError('Invalid archive cursor, upper bound or limit (1-120)');
  const data = await db.prepare('SELECT collected_at, payload FROM snapshots WHERE collected_at > ? AND collected_at <= ? ORDER BY collected_at LIMIT ?').bind(after, through, limit + 1).all();
  const selected = (data.results ?? []).slice(0, limit);
  const bounds = await db.prepare('SELECT (SELECT MIN(collected_at) FROM snapshots) AS oldestAt, (SELECT MAX(collected_at) FROM snapshots WHERE collected_at <= ?) AS latestAt').bind(through).first();
  const available = { oldestAt: bounds?.oldestAt ?? null, latestAt: bounds?.latestAt ?? null, count: null };
  // 本页游标之后到 through 的行数。D1 抽稀后总数不再等于归档条数，归档端用首页的 window 校验分页是否拉全。
  const window = withWindow ? { after, count: (await db.prepare('SELECT COUNT(*) AS count FROM snapshots WHERE collected_at > ? AND collected_at <= ?').bind(after, through).first())?.count ?? null } : null;
  return { version: 1, through, available, ...(window ? { window } : {}), rows: selected.map(r => ({ collectedAt: r.collected_at, snapshot: JSON.parse(r.payload) })),
    nextAfter: selected.at(-1)?.collected_at ?? after, complete: (data.results ?? []).length <= limit };
}

export async function getHistory(db, hours = 24, now = Date.now()) {
  const bounded = Math.min(2160, Math.max(1, Number.isFinite(hours) ? hours : 24));
  const bucket = Math.max(60000, Math.ceil(bounded * 60 / 1440) * 60000);
  const rows = await db.prepare(`SELECT ${historySelect} FROM snapshots WHERE collected_at IN (SELECT MAX(collected_at) FROM snapshots WHERE collected_at >= ? AND collected_at <= ? GROUP BY CAST(collected_at / ? AS INTEGER)) ORDER BY collected_at`).bind(now - bounded * 3600000, now, bucket).all();
  const out = rows.results ?? [];
  // Buckets with no snapshot take the hourly on-chain row (0003 chain_hourly), marked source 'chain'; snapshot rows stay untouched.
  const chain = await db.prepare('SELECT * FROM chain_hourly WHERE hour_at >= ? AND hour_at <= ? ORDER BY hour_at').bind(now - bounded * 3600000, now).all().catch(() => ({ results: [] }));
  if (chain.results?.length) {
    const covered = new Set(out.map(r => Math.floor(r.collected_at / bucket)));
    const n = v => (v === null || v === undefined ? null : Number(BigInt(v)) / 1e18);
    for (const c of chain.results) {
      if (covered.has(Math.floor(c.block_at / bucket))) continue;
      out.push({ collected_at: c.block_at, paper_source_at: c.block_at, paper_supply: n(c.paper_supply), staked_supply: n(c.staked_supply), pending_rewards: n(c.pending_rewards),
        reward_accumulator: c.accumulator, lp_balance: n(c.lp_balance), source: 'chain', block: c.block });
    }
    out.sort((a, b) => a.collected_at - b.collected_at);
  }
  return { hours: bounded, bucketMs: bucket, rows: out };
}

// Small public response: exact index strings near hourly boundaries plus the latest
// sample. No payload JSON extraction or synthetic filling of missing boundaries.
// Recent exposure series for the chart, from stored minute snapshots: the first snapshot in each 15-minute bucket.
// Columns match the long-history file built from the archive: [t, lp, tvl, btcLongOi, btcShortOi, ethLongOi, ethShortOi,
// btcMid, ethMid, source (0 = snapshot), samples, traderUnrealizedPnl]. Instruments are read by symbol, not position.
export async function getExposure(db, days = 14, now = Date.now(), since = null) {
  const bounded = Math.min(14, Math.max(1, Number.isFinite(days) ? Math.floor(days) : 14)), bucket = 15 * 60000;
  const from = Math.max(now - bounded * 86400000, Number.isSafeInteger(since) ? since : 0);
  const leg = (i, f) => `CASE WHEN json_extract(payload, '$.trading.instruments[${i}].symbol') = '%S' THEN json_extract(payload, '$.trading.instruments[${i}].${f}') END`;
  const pick = (sym, f) => `COALESCE(${[0, 1, 2, 3].map(i => leg(i, f).replace('%S', sym)).join(', ')})`;
  const data = await db.prepare(`SELECT collected_at, lp_balance, json_extract(payload, '$.balances.tvl') AS tvl,
      ${pick('BTC', 'longOi')} AS btc_long, ${pick('BTC', 'shortOi')} AS btc_short, ${pick('ETH', 'longOi')} AS eth_long, ${pick('ETH', 'shortOi')} AS eth_short,
      btc_mid, eth_mid, CASE WHEN json_extract(payload, '$.sources.traderBook.ok') = 1 THEN json_extract(payload, '$.traderBook.unrealizedPnl') END AS upnl
    FROM snapshots WHERE collected_at IN (SELECT MIN(collected_at) FROM snapshots WHERE collected_at >= ? AND collected_at <= ? GROUP BY CAST(collected_at / ? AS INTEGER)) ORDER BY collected_at`)
    .bind(from, now, bucket).all();
  const points = (data.results ?? []).map(r => [Math.floor(r.collected_at / bucket) * bucket, r.lp_balance, r.tvl, r.btc_long, r.btc_short, r.eth_long, r.eth_short, r.btc_mid, r.eth_mid, 0, 1, r.upnl ?? null]);
  return { version: 1, days: bounded, bucketMs: bucket, points };
}

export async function getDividendHistory(db, now = Date.now()) {
  const endAt = Math.floor(now / 3600000) * 3600000, from = endAt - 48 * 3600000 - 120000;
  // One index range lookup per hour boundary (±2 min), plus the latest row: ~350 rows read. CROSS JOIN pins the loop order:
  // with a plain JOIN and an outer time filter SQLite scanned all 48 hours once per boundary, 150,000 rows per call on D1.
  const data = await db.prepare(`WITH RECURSIVE hours(h) AS (SELECT ?1 UNION ALL SELECT h + 3600000 FROM hours WHERE h + 3600000 <= ?2)
    SELECT s.collected_at, s.reward_accumulator FROM hours CROSS JOIN snapshots s ON s.collected_at BETWEEN hours.h - 120000 AND hours.h + 120000`).bind(endAt - 48 * 3600000, endAt).all();
  const rows = (data.results ?? []).filter(r => r.collected_at <= now); // snapshot rows stay compact; only chain-filled rows carry source and block
  const newest = await db.prepare('SELECT collected_at, reward_accumulator FROM snapshots WHERE collected_at >= ? AND collected_at <= ? ORDER BY collected_at DESC LIMIT 1').bind(from, now).all();
  for (const r of newest.results ?? []) if (!rows.some(x => x.collected_at === r.collected_at)) rows.push(r);
  // Hours without a stored snapshot use the staking contract's accumulator read at that hour's block (0003 chain_hourly).
  const chain = await db.prepare('SELECT block_at AS collected_at, accumulator AS reward_accumulator, block FROM chain_hourly WHERE hour_at >= ? AND hour_at <= ? AND accumulator IS NOT NULL ORDER BY hour_at')
    .bind(from, endAt).all().catch(() => ({ results: [] }));
  const covered = new Set(rows.filter(r => r.reward_accumulator != null).map(r => Math.round(r.collected_at / 3600000)));
  for (const r of chain.results ?? []) if (!covered.has(Math.round(r.collected_at / 3600000))) rows.push({ ...r, source: 'chain' });
  rows.sort((a, b) => a.collected_at - b.collected_at);
  return { hours: 48, endAt, boundaryToleranceMs: 120000, rows };
}

// D1 只是近期缓存：完整分钟数据由首尔服务器拉取归档（papertrade-monitor-data）。
// 分钟行保留 14 天；更早的每个 UTC 小时只留第一行，保证 90 天历史图仍可画；超过 90 天全部删除。
export const MINUTE_RETENTION_DAYS = 14, HOURLY_RETENTION_DAYS = 90;
export async function purgeExpired(db, now) {
  const minuteCutoff = now - MINUTE_RETENTION_DAYS * 86400000;
  await db.prepare('DELETE FROM snapshots WHERE collected_at < ?').bind(now - HOURLY_RETENTION_DAYS * 86400000).run();
  await db.prepare(`DELETE FROM snapshots WHERE collected_at < ?1 AND collected_at NOT IN
    (SELECT MIN(collected_at) FROM snapshots WHERE collected_at < ?1 GROUP BY collected_at / 3600000)`).bind(minuteCutoff).run();
}

export async function exportDay(db, day, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('日期必须为 YYYY-MM-DD (UTC)');
  const from = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(from) || new Date(from).toISOString().slice(0, 10) !== day) throw new Error('无效日期');
  const data = await db.prepare(`SELECT ${historySelect} FROM snapshots WHERE collected_at >= ? AND collected_at < ? ORDER BY collected_at LIMIT 1440`).bind(from, Math.min(from + 86400000, now + 1)).all();
  const escape = x => x === null || x === undefined ? '' : `"${String(x).replaceAll('"', '""')}"`;
  return exportColumns.join(',') + '\n' + (data.results ?? []).map(r => exportColumns.map(k => escape(r[k])).join(',')).join('\n') + '\n';
}

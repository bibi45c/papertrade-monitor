import { collect } from './collect.mjs';
import { saveSnapshot, latestSnapshot, getHistory, getDividendHistory, getExposure, exportDay, exportSnapshots, loadAuxiliary, saveAuxiliary } from './storage.mjs';
import { collectAuxiliary } from './auxiliary.mjs';
import { fillChainHourly } from './chain-index.mjs';
import { FROZEN_AT } from './freeze.mjs';
import frozen from '../public/frozen/page.json' with { type: 'json' };

// 全部是公开只读数据且只接受 GET（无凭据），允许任意来源读取，供 juiceless.cn 看板卡片跨域取数。
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' } });

async function cached(request, seconds, produce) {
  const cache = globalThis.caches?.default;
  if (cache) { const hit = await cache.match(request).catch(() => null); if (hit) return hit; }
  const value = await produce();
  const response = Response.json(value, { headers: { 'Cache-Control': `public, max-age=${seconds}`, 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' } });
  if (cache) await cache.put(request, response.clone()).catch(() => {});
  return response;
}

export async function api(request, db) {
  const url = new URL(request.url);
  if (request.method !== 'GET') return json({ error: 'Only GET requests are accepted' }, 405);
  if (url.pathname === '/api/health') return json({ ok: true, storage: db ? 'configured' : 'unconfigured', mode: 'frozen', frozenAt: FROZEN_AT });
  // Collection has stopped: every endpoint answers as of the freeze. The page itself reads /frozen/*.json, not these.
  // The snapshot comes from the frozen file, complete with governance and hourly statistics; the D1 row holds only a summary of them.
  if (url.pathname === '/api/live') return json(frozen.snapshot);
  if (url.pathname === '/api/latest') return json({ snapshot: frozen.snapshot });
  if (!db) return json({ error: '历史数据库尚未绑定。', storage: 'unconfigured' }, 503);
  if (url.pathname === '/api/archive') {
    const integerParam = (name, fallback) => { const value = url.searchParams.get(name); return value === null ? fallback : /^\d+$/.test(value) ? Number(value) : NaN; };
    try { return json(await exportSnapshots(db, { after: integerParam('after', 0), through: integerParam('through', Date.now()), limit: integerParam('limit', 120), withWindow: url.searchParams.get('window') === '1' })); }
    catch (error) { if (error instanceof RangeError) return json({ error: error.message }, 400); throw error; }
  }
  // Shared edge cache for the read-heavy history endpoints: every viewer within the TTL reuses one D1 read.
  if (url.pathname === '/api/history') return cached(request, 60, () => getHistory(db, Number(url.searchParams.get('hours') ?? 24), FROZEN_AT));
  if (url.pathname === '/api/dividend-history') return cached(request, 300, () => getDividendHistory(db, FROZEN_AT));
  if (url.pathname === '/api/exposure') { const since = url.searchParams.get('since'); return cached(request, 600, () => getExposure(db, Number(url.searchParams.get('days') ?? 14), FROZEN_AT, since !== null && /^\d+$/.test(since) ? Number(since) : null)); }
  if (url.pathname === '/api/export.csv') {
    const day = url.searchParams.get('day') ?? new Date(FROZEN_AT).toISOString().slice(0, 10);
    try { return new Response(await exportDay(db, day, FROZEN_AT), { headers: { 'Content-Type': 'text/csv;charset=utf-8', 'Content-Disposition': `attachment; filename="papertrade-${day}.csv"`, 'Cache-Control': 'no-store' } }); }
    catch (error) { return json({ error: error.message }, 400); }
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env.DB); }
    catch { return json({ error: '历史存储请求失败，请检查数据库迁移和服务状态。' }, 503); }
  },
};

// Not called since the freeze (no cron, no scheduled handler); kept with its tests as the record of how data was collected.
export async function runScheduled(event, db, { coreCollector = collect, auxiliaryCollector = collectAuxiliary, logger = console } = {}) {
  const start = Date.now();
  const auxiliaryRun = event.cron === '*/5 * * * *';
  const kind = auxiliaryRun ? 'auxiliary' : 'core';
  logger.log(JSON.stringify({ type: 'collection-start', kind, scheduledAt: event.scheduledTime }));
  try {
    const previous = await loadAuxiliary(db).catch(() => null);
    if (auxiliaryRun) {
      const seed = previous ?? await latestSnapshot(db);
      const state = await auxiliaryCollector({ previous: seed, checkWeb: !seed?.web || start - seed.web.at >= 3600000 });
      await saveAuxiliary(db, state);
      // Fill hour-boundary dividend indices missing from snapshots; a failure here never blocks the auxiliary state.
      // Once an hour (first auxiliary run after the hour) is enough for hour-boundary rows and keeps D1 reads low.
      if (new Date(event.scheduledTime).getUTCMinutes() < 5) {
        const index = await fillChainHourly(db, { maxHours: 96 }).catch(error => ({ error: String(error.message ?? error).slice(0, 120) }));
        logger.log(JSON.stringify({ type: 'chain-hourly', ...index }));
      }
      logger.log(JSON.stringify({ type: 'collection-saved', kind, collectedAt: state.collectedAt, durationMs: Date.now() - start, failedSources: Object.keys(state.sources).filter(k => !state.sources[k].ok) }));
    } else {
      const snapshot = await coreCollector({ previous, auxiliary: false, deriveRisk: false });
      await saveSnapshot(db, snapshot);
      logger.log(JSON.stringify({ type: 'collection-saved', kind, collectedAt: snapshot.collectedAt, durationMs: Date.now() - start, failedSources: Object.keys(snapshot.sources).filter(k => !snapshot.sources[k].ok && !snapshot.sources[k].disabled) }));
    }
  } catch (error) {
    logger.error(JSON.stringify({ type: 'collection-failed', kind, scheduledAt: event.scheduledTime, error: String(error.message ?? error).slice(0, 180) }));
    throw error;
  }
}

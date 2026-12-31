// Trader net exposure vs LP bankroll: 15-minute history (minute archive + on-chain backfill) plus the frozen snapshot as the last point.
// Values missing in the source stay missing; lines break across gaps instead of interpolating.
import { keepTogether } from './i18n.mjs';
const COLS = { t: 0, lp: 1, tvl: 2, btcL: 3, btcS: 4, ethL: 5, ethS: 6, btcPx: 7, ethPx: 8, src: 9, samples: 10, upnl: 11 };
const GAP_MS = 45 * 60000;
const fin = Number.isFinite;
// Marked events (t in UTC, text in Singapore time like the rest of the page), verified from Exchange logs and the public /query/accounts/{addr}/trades endpoint.
// 11-13: one account closed three month-old high-leverage shorts (blocks 51144536–51144540); LP paid the
// realized profit, then the account withdrew its whole balance (block 51144579). LP available only moves
// when profit is realized, so the unrealized liability built up for weeks without showing on the LP line.
export const EVENTS = Object.freeze([
  { t: Date.parse('2026-11-13T09:43:19Z'), block: 51144536,
    zh: '11-13 17:43 一个账户平掉 3 张 10 月开的高杠杆空单（ETH 250x 与 40x、BTC 145x，保证金合计 6.5 万 U），已实现盈利 2.02M 由 LP 支付；17:44 提走全部 2.14M，treasury 同步减少',
    en: '11-13 17:43 one account closed three high-leverage shorts opened in October (ETH 250x and 40x, BTC 145x; 65K U margin in total); LP paid the 2.02M realized profit, and the account withdrew its full 2.14M at 17:44, reducing treasury',
    short: { zh: '空单兑现 2.02M + 提现 2.14M', en: 'Shorts realized 2.02M + withdrew 2.14M' } },
]);

const usd = v => !fin(v) ? '—' : (v < 0 ? '−' : '') + '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(Math.abs(v));
const signedUsd = v => !fin(v) ? '—' : (v > 0 ? '+' : '') + usd(v);
const pct = (v, d = 2) => !fin(v) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%';

export function livePoint(s) {
  if (!s) return null;
  const inst = Object.fromEntries((s.trading?.instruments ?? []).map(i => [i.symbol, i]));
  const mid = Object.fromEntries((s.markets ?? []).map(m => [m.coin, m.mid]));
  const upnl = s.sources?.traderBook?.ok && Number.isFinite(s.traderBook?.unrealizedPnl) ? s.traderBook.unrealizedPnl : null;
  return [s.collectedAt, s.balances?.lp ?? null, s.balances?.tvl ?? null, inst.BTC?.longOi ?? null, inst.BTC?.shortOi ?? null, inst.ETH?.longOi ?? null, inst.ETH?.shortOi ?? null, mid.BTC ?? null, mid.ETH ?? null, 2, 1, upnl];
}

// Chain read first, official API value when the chain read failed (same order as the LP card).
export function lpThresholds(s) {
  const pick = key => s?.sources?.tokenomics?.ok && fin(s?.tokenomics?.[key]) ? s.tokenomics[key] : s?.paper?.[key] ?? null;
  return { cliff: pick('cliff'), cap: pick('cap') };
}

function derive(p) {
  const btcNet = fin(p[COLS.btcL]) && fin(p[COLS.btcS]) && fin(p[COLS.btcPx]) ? (p[COLS.btcL] - p[COLS.btcS]) * p[COLS.btcPx] : null;
  const ethNet = fin(p[COLS.ethL]) && fin(p[COLS.ethS]) && fin(p[COLS.ethPx]) ? (p[COLS.ethL] - p[COLS.ethS]) * p[COLS.ethPx] : null;
  const side = (b, e) => fin(p[b]) && fin(p[COLS.btcPx]) && fin(p[e]) && fin(p[COLS.ethPx]) ? p[b] * p[COLS.btcPx] + p[e] * p[COLS.ethPx] : null;
  return { t: p[COLS.t], lp: p[COLS.lp], tvl: p[COLS.tvl], btcPx: p[COLS.btcPx], ethPx: p[COLS.ethPx], btcNet, ethNet, total: fin(btcNet) && fin(ethNet) ? btcNet + ethNet : null,
    long: side(COLS.btcL, COLS.ethL), short: side(COLS.btcS, COLS.ethS), src: p[COLS.src], upnl: p[COLS.upnl] ?? null };
}

// Rolling median over `w` buckets on each side, never across a gap; keeps steps, drops single-bucket spikes.
function smooth(rows, key, w) {
  if (w < 1) return rows.map(r => r[key]);
  return rows.map((r, i) => {
    if (!fin(r[key])) return null;
    const vals = [];
    for (let j = i - w; j <= i + w; j++) if (rows[j] && fin(rows[j][key]) && Math.abs(rows[j].t - r.t) <= (w + 1) * 15 * 60000) vals.push(rows[j][key]);
    vals.sort((a, b) => a - b); return vals[vals.length >> 1];
  });
}
const quantile = (vals, q) => { const v = [...vals].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.max(0, Math.round(q * (v.length - 1))))]; };

// Largest BTC move within `windowMs` inside the range, with the LP change over the same window.
export function largestMove(rows, windowMs = 12 * 3600000) {
  let best = null;
  for (let i = 0; i < rows.length; i++) {
    if (!fin(rows[i].btcPx)) continue;
    for (let j = i + 1; j < rows.length && rows[j].t - rows[i].t <= windowMs; j++) {
      if (!fin(rows[j].btcPx)) continue;
      const move = rows[j].btcPx / rows[i].btcPx - 1;
      if (!best || Math.abs(move) > Math.abs(best.move)) best = { from: rows[i], to: rows[j], move };
    }
  }
  if (!best) return null;
  const inside = rows.filter(r => r.t >= best.from.t && r.t <= best.to.t && fin(r.lp));
  const lpMin = inside.length ? Math.min(...inside.map(r => r.lp)) : null;
  return { ...best, lpDelta: fin(best.to.lp) && fin(best.from.lp) ? best.to.lp - best.from.lp : null, lpMin };
}

// Points for plot(): seconds, with a null wherever the source has a hole longer than GAP_MS so the line breaks there.
const toPlot = points => points.flatMap((p, i) => { const q = [p.t / 1000, fin(p.v) ? p.v : null]; return i && p.t - points[i - 1].t > GAP_MS ? [[(points[i - 1].t + 60000) / 1000, null], q] : [q]; });

// The first three days on record hold open interest far above everything later ($6B at the peak against tens of
// millions by November), which flattens the rest of the full-range chart.
export const LAUNCH_MS = 3 * 86400000;
export function rangeStart({ points, end, rangeDays, hideLaunch }) {
  if (rangeDays > 0) return end - rangeDays * 86400000;
  return hideLaunch && points.length ? points[0][COLS.t] + LAUNCH_MS : -Infinity;
}

export function renderExposure({ series, snapshot, rangeDays, hideLaunch = false, lang, time, $ }) {
  const zh = lang === 'zh', L = (a, b) => zh ? a : keepTogether(b);
  const live = livePoint(snapshot), now = live?.[0] ?? series?.points?.at(-1)?.[0] ?? 0; // never the reader's clock
  const raw = [...(series?.points ?? [])];
  if (live && (!raw.length || live[0] > raw.at(-1)[0])) raw.push(live);
  const from = rangeStart({ points: raw, end: now, rangeDays, hideLaunch });
  const rows = raw.filter(p => p[COLS.t] >= from).map(derive);

  // Headline values come from the frozen snapshot.
  const cur = live ? derive(live) : rows.at(-1);
  const inst = Object.fromEntries((snapshot?.trading?.instruments ?? []).map(i => [i.symbol, i]));
  const mid = Object.fromEntries((snapshot?.markets ?? []).map(m => [m.coin, m.mid]));
  const legNote = s => inst[s] && fin(mid[s]) ? L(`多 ${usd(inst[s].longOi * mid[s])} / 空 ${usd(inst[s].shortOi * mid[s])} · 多空比 ${(inst[s].longOi / inst[s].shortOi).toFixed(2)}`, `Long ${usd(inst[s].longOi * mid[s])} / short ${usd(inst[s].shortOi * mid[s])} · ratio ${(inst[s].longOi / inst[s].shortOi).toFixed(2)}`) : L('不可用', 'Unavailable');
  $('expBtc').textContent = signedUsd(cur?.btcNet); $('expBtcNote').textContent = legNote('BTC');
  $('expEth').textContent = signedUsd(cur?.ethNet); $('expEthNote').textContent = legNote('ETH');
  $('expTotal').textContent = signedUsd(cur?.total);
  $('expTotalNote').textContent = fin(cur?.long) && fin(cur?.short) ? L(`总持仓 ${usd(cur.long + cur.short)}（多 ${usd(cur.long)} / 空 ${usd(cur.short)}）· 交易者整体赚钱由 LP 赔`, `Open interest ${usd(cur.long + cur.short)} (long ${usd(cur.long)} / short ${usd(cur.short)}) · paid by the LP when traders win`) : L('交易者整体赚钱由 LP 赔', 'Paid out of the LP when traders win as a whole');
  const first = rows.find(r => fin(r.lp));
  $('expLp').textContent = usd(cur?.lp);
  $('expLpNote').textContent = first && fin(cur?.lp) ? L(`区间内 ${signedUsd(cur.lp - first.lp)}（${pct(cur.lp / first.lp - 1)}）`, `${signedUsd(cur.lp - first.lp)} over range (${pct(cur.lp / first.lp - 1)})`) : '—';
  const firstTvl = rows.find(r => fin(r.tvl));
  $('expTvl').textContent = usd(cur?.tvl);
  const book = snapshot?.sources?.traderBook?.ok ? snapshot.traderBook : null;
  $('expEffLp').textContent = book && fin(cur?.lp) ? usd(cur.lp - book.unrealizedPnl) : L('不可用', 'Unavailable');
  $('expEffLpNote').textContent = book ? L(`交易者浮盈亏 ${signedUsd(book.unrealizedPnl)}（赚 ${signedUsd(book.winners)} / 亏 ${signedUsd(book.losers)}，${book.accounts} 户）· 来自官方排行榜`, `Trader unrealized PnL ${signedUsd(book.unrealizedPnl)} (winners ${signedUsd(book.winners)} / losers ${signedUsd(book.losers)}, ${book.accounts} open accounts) · official leaderboard`) : L('排行榜数据拿不到', 'Leaderboard total unavailable');
  $('expTvlNote').textContent = firstTvl && fin(cur?.tvl) ? L(`区间内 ${signedUsd(cur.tvl - firstTvl.tvl)}`, `${signedUsd(cur.tvl - firstTvl.tvl)} over range`) : '—';

  $('exposureState').textContent = !series ? L('历史数据拿不到，只显示当前值', 'History series unavailable (current values only)')
    : rows.length ? L(`${rows.length} 个点 · ${time(rows[0].t)} 起`, `${rows.length.toLocaleString('en-US')} points · from ${time(rows[0].t)}`) : L('区间内没有数据', 'No data in range');
  if (rows.length < 2) { $('exposureMove').textContent = ''; $('exposureKey').textContent = ''; plot('exposure', null); return; }
  const t0 = rows[0].t, t1 = rows.at(-1).t;

  // 1. BTC and ETH, % change from the start of the range: continuous 15m candle opens plus the live mid.
  const pctSeries = (coin, live) => {
    const pts = (series?.prices?.[coin] ?? []).filter(([t]) => t >= t0 && t <= t1).map(([t, v]) => ({ t, v }));
    if (fin(live) && cur.t > (pts.at(-1)?.t ?? 0)) pts.push({ t: cur.t, v: live });
    const base = pts.find(q => fin(q.v))?.v;
    return base ? pts.map(q => ({ t: q.t, v: q.v / base - 1 })) : [];
  };

  // 2. Total long vs total short notional (BTC + ETH); the shaded gap is the net exposure the LP carries.
  //    Rolling median sized to the range; axis up to the 99th percentile, spikes beyond it clipped.
  const w = Math.max(0, Math.round(rows.length / 400));
  const sm = { long: smooth(rows, 'long', w), short: smooth(rows, 'short', w) };
  const vals = [...sm.long, ...sm.short].filter(fin), top = (vals.length ? quantile(vals, 0.99) : 0) * 1.08 || 1;
  const clipped = vals.some(v => v > top), oi = key => toPlot(rows.map((r, i) => ({ t: r.t, v: fin(sm[key][i]) ? Math.min(top, sm[key][i]) : null })));

  // 3. LP bankroll with the current on-chain thresholds. The axis always covers the allocation threshold.
  const lps = rows.map(r => r.lp).filter(fin), { cliff, cap } = lpThresholds(snapshot);
  const span = [...lps, ...(fin(cap) ? [cap] : [])], refs = [];
  if (lps.length && fin(cap)) refs.push([cap, L(`超额分配阈值 ${usd(cap)}`, usd(cap)), '--warn']);
  if (fin(cliff) && cliff > Math.min(...span) && cliff < Math.max(...span)) refs.push([cliff, L(`${usd(cliff)} 平坦区阈值`, `${usd(cliff)} flat-zone threshold`), '--crit']);

  $('exposureKey').replaceChildren(...[['--s1', L('BTC、多头持仓、LP 可用余额', 'BTC, long OI, LP bankroll')], ['--s2', L('ETH、空头持仓', 'ETH, short OI')]].map(([c, name]) => {
    const key = document.createElement('span'); key.className = 'key'; key.style.setProperty('--k', `var(${c})`); key.append(document.createElement('i'), name); return key;
  }));
  // Hover readout: raw bucket values, not the smoothed line.
  const near = t => rows.reduce((b, r) => Math.abs(r.t - t) < Math.abs(b.t - t) ? r : b, rows[0]);
  const px = v => '$' + (fin(v) ? Math.round(v).toLocaleString('en-US') : '—');
  plot('exposure', {
    name: L('净持仓与 LP 历史', 'Exposure and LP history'), empty: L('区间内没有数据', 'No data in range'), from: t0 / 1000, to: t1 / 1000,
    marks: EVENTS.filter(e => e.t >= t0 && e.t <= t1).map(e => [e.t / 1000, e.short[zh ? 'zh' : 'en']]),
    snap: s => near(s * 1000).t / 1000, // the readout names the sample's own time, not the cursor's
    tip: s => { const r = near(s * 1000); return [['--s1', 'BTC', px(r.btcPx)], ['--s2', 'ETH', px(r.ethPx)], ['--s1', L('多', 'Long'), usd(r.long)], ['--s2', L('空', 'Short'), usd(r.short)],
      L('合计净敞口 ', 'Total net ') + signedUsd(r.total), `BTC ${signedUsd(r.btcNet)} · ETH ${signedUsd(r.ethNet)}`, 'LP ' + usd(r.lp) + ' · treasury ' + usd(r.tvl),
      ...(fin(r.upnl) ? [L('交易者浮盈 ', 'Trader UPnL ') + signedUsd(r.upnl) + L(' · 扣除后 LP ', ' · LP net ') + (fin(r.lp) ? usd(r.lp - r.upnl) : '—')] : [])]; },
    panels: [
      { name: L('涨跌幅（相对起点）', 'Price change from range start'), h: 120, end: 1, fmt: v => pct(v, 1), series: [{ name: 'BTC', color: '--s1', pts: toPlot(pctSeries('BTC', cur?.btcPx)) }, { name: 'ETH', color: '--s2', pts: toPlot(pctSeries('ETH', cur?.ethPx)) }] },
      { name: L('多空持仓，阴影是净敞口：灰青净多，靛蓝净空', 'Long and short OI; shading = net (teal long, indigo short)') + (clipped ? L('。纵轴取到 99% 分位，尖峰截掉', '; spikes above 99th percentile clipped') : ''), h: 150, gap: 1, fmt: usd, series: [{ name: 'long', color: '--s1', pts: oi('long') }, { name: 'short', color: '--s2', pts: oi('short') }] },
      { name: L('LP 可用余额', 'LP bankroll' + (lps.length && fin(cap) ? '; dashed line = excess allocation threshold' : '')), h: 120, end: 1, zero: false, fmt: usd, refs, series: [{ name: 'LP', color: '--s1', pts: toPlot(rows.map(r => ({ t: r.t, v: r.lp }))) }] },
    ],
  });

  const m = largestMove(rows);
  const events = EVENTS.filter(e => e.t >= t0 && e.t <= t1).map(e => L('标记：', 'Marked: ') + e[zh ? 'zh' : 'en'] + L(`，区块 ${e.block}。`, `, block ${e.block}.`)).join(' ');
  $('exposureMove').textContent = (m ? L(
    `区间内 12 小时最大单边：${time(m.from.t)} → ${time(m.to.t)}，BTC ${pct(m.move)}（${Math.round(m.from.btcPx).toLocaleString('en-US')} → ${Math.round(m.to.btcPx).toLocaleString('en-US')}）。起点 BTC 净持仓 ${signedUsd(m.from.btcNet)}、合计 ${signedUsd(m.from.total)}，同期 LP ${signedUsd(m.lpDelta)}，最低 ${usd(m.lpMin)}。`,
    `Largest one-way move in range (within 12h): ${time(m.from.t)} → ${time(m.to.t)}, BTC ${pct(m.move)} (${Math.round(m.from.btcPx).toLocaleString('en-US')} → ${Math.round(m.to.btcPx).toLocaleString('en-US')}). Trader BTC net at start ${signedUsd(m.from.btcNet)}, total ${signedUsd(m.from.total)}; LP ${signedUsd(m.lpDelta)} over the window, low ${usd(m.lpMin)}.`) : '') + (events ? ' ' + events : '');

}

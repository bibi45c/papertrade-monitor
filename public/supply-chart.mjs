// Dividends and dilution history: PAPER supply and cumulative dividends per 10,000 PAPER since the range start.
// Drawn by the shared chart code in index.html (plot); gaps stay open.
const fin = Number.isFinite;
const compact = v => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 3 }).format(v);

export function renderSupplyChart({ rows, lang }) {
  const L = (a, b) => lang === 'zh' ? a : b;
  const supply = rows.filter(r => fin(r.paper_supply)).map(r => ({ t: r.collected_at, v: r.paper_supply }));
  const acc = rows.filter(r => typeof r.reward_accumulator === 'string' && /^\d+$/.test(r.reward_accumulator));
  const base = acc.length ? BigInt(acc[0].reward_accumulator) : null;
  const div = acc.map(r => ({ t: r.collected_at, v: Number(BigInt(r.reward_accumulator) - base) / 1e27 * 10000 }));
  const t0 = Math.min(supply[0].t, div[0]?.t ?? Infinity), t1 = Math.max(supply.at(-1).t, div.at(-1)?.t ?? -Infinity);
  // Hourly on-chain rows fill outage periods, so a line may span up to ~65 minutes between points.
  const step = rows.length > 2 ? Math.max(60000, (t1 - t0) / rows.length) : 60000, gapMs = Math.max(step * 3.5, 65 * 60000);
  const toPlot = points => points.flatMap((p, i) => i && p.t - points[i - 1].t > gapMs ? [[(points[i - 1].t + 30000) / 1000, null], [p.t / 1000, p.v]] : [[p.t / 1000, p.v]]);
  const nearest = (list, t) => list.reduce((b, p) => !b || Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b, null);
  const growth = supply.at(-1).v / supply[0].v - 1;
  plot('supply', {
    name: L('PAPER 供应与分红历史', 'Historical PAPER supply and dividends'), from: t0 / 1000, to: t1 / 1000,
    tip: s => { const p = nearest(supply, s * 1000), d = nearest(div, s * 1000); return [['--s1', L('总供应', 'Supply'), p.v.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' PAPER'], ...(d ? [['--s2', L('累计分红', 'Cumulative dividends'), d.v.toPrecision(4) + L(' U / 万枚', ' U per 10,000')]] : [])]; },
    panels: [
      { name: L(`PAPER 总供应 · 区间 +${(growth * 100).toPrecision(3)}%`, `PAPER supply · +${(growth * 100).toPrecision(3)}% in range`), h: 120, zero: false, fmt: compact, series: [{ name: 'PAPER', color: '--s1', pts: toPlot(supply) }] },
      ...(div.length > 1 ? [{ name: L(`每万枚累计分红 · 区间 ${div.at(-1).v.toPrecision(3)} U`, `Cumulative dividends per 10,000 PAPER · ${div.at(-1).v.toPrecision(3)} U in range`), h: 100, fmt: v => +v.toPrecision(3) + ' U', series: [{ name: L('分红', 'Dividends'), color: '--s2', pts: toPlot(div) }] }] : []),
    ],
  });
}

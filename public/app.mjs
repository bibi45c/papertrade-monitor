import { makePlan, emissionRate, dividendWindow48, profitWindowSources, breakEvenGrowth, breakEvenGrowthLabel, pairHedgeCost, burnEstimate, lpDrainRisk } from './model.mjs';
import { language, initializeLanguage, displayText as t } from './i18n.mjs';
import { renderExposure } from './exposure.mjs';
import { isPending, renderGovernanceTable } from './governance-view.mjs';
import { buildAlerts, renderAlerts } from './alerts-view.mjs';
import { renderSupplyChart } from './supply-chart.mjs';
initializeLanguage();
if (language === 'zh') document.getElementById('allBoards').href = 'https://juiceless.cn/zh/boards/';
const $ = id => document.getElementById(id);
// Everything shown comes from /frozen/*.json, and every age is measured at the freeze, not at the reader's clock.
let snapshot = null, plan = null, history = [], historyFailed = false, dividendRows = [], exposureSeries = null;
const number = (value, digits = 2) => value === null || value === undefined || !Number.isFinite(value) ? '不可用' : value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const money = value => number(value) + (Number.isFinite(value) ? ' U' : '');
const PAPER_DISPLAY_QUANTITY = 10000;
const paperUnitMoney = value => money(Number.isFinite(value) ? value * PAPER_DISPLAY_QUANTITY : null);
// 小数值按有效数字显示（如每 1 万枚每小时分红约 0.0011 U），避免固定两位小数把真实数值显示成 0.00。
const precise = (value, sig = 4) => !Number.isFinite(value) ? '不可用' : Math.abs(value) >= 100 || value === 0 ? number(value) : value.toLocaleString('en-US', { maximumSignificantDigits: sig, minimumSignificantDigits: Math.min(sig, 2) });
const preciseMoney = value => precise(value) + (Number.isFinite(value) ? ' U' : '');
const paperUnitPrecise = value => preciseMoney(Number.isFinite(value) ? value * PAPER_DISPLAY_QUANTITY : null);
const compact = value => Number.isFinite(value) ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value) : '不可用';
// English dates are ISO-style (sv-SE), the same form as the freeze banner; en-GB's 04/12 could be read as April 12.
const time = value => Number.isFinite(value) ? new Date(value).toLocaleString(language === 'zh' ? 'zh-CN' : 'sv-SE', { timeZone: 'Asia/Singapore', hour12: false }) : '不可用';
const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = t(text); if (className) node.className = className; return node; };
// `words`: a headline value that is a phrase, not a number, gets the smaller size in English.
const set = (id, text) => { const node = $(id); node.textContent = t(text); if (node.classList.contains('val')) node.classList.toggle('words', /^[A-Z][a-z]/.test(node.textContent)); };
const pnlClass = value => Number.isFinite(value) && value >= 0 ? 'g-good' : 'g-crit';
function config() { const c = {}; for (const k of ['margin', 'paperLeverage', 'hedgeLeverage', 'lossBudget', 'takerFeeBps', 'exitSlippageBps', 'holdingHours']) c[k] = Number($(k).value); c.paperLong = $('direction').value === 'long'; return c; }

function render() {
  if (!snapshot) return;
  const s = snapshot, p = s.paper;
  set('updated', time(s.collectedAt)); set('supply', compact(p?.supply)); set('mintRate', number(emissionRate(p), 3)); set('pending', compact(p?.pendingRewards) + ' U'); set('lp', compact(s.balances?.lp) + ' U');
  const chainCap = s.sources.tokenomics?.ok && Number.isFinite(s.tokenomics?.cap) ? s.tokenomics.cap : null;
  // 阈值优先用链上 Tokenomics 直读；读取失败时退回官方接口值并注明来源。
  set('capNote', '超额分配阈值 ' + compact(chainCap ?? p?.cap) + ' U' + (chainCap !== null ? ' · 链上直读' : Number.isFinite(p?.cap) ? ' · 接口值（链上读取失败）' : '')); set('staked', compact(p?.staked));
  set('stakeNote', p && p.supply > 0 ? '占供应 ' + number(p.staked / p.supply * 100, 4) + '%' : '不可用');
  set('queue', s.queue ? compact(s.queue.total) + ' U' : '不可用'); set('queueNote', s.queue ? s.queue.count + ' 笔待兑付，跟下单队列无关' : '兑付状态未知');
  const q = s.executionQueue;
  $('executionSummary').textContent = !q?.available ? '' : language === 'zh' ? `已停止采集，不再更新。冻结时等待 ${number(q.queuedIntents, 0)} 笔 / 已提交 ${number(q.submittedIntents, 0)} 笔。`
    : `Collection has stopped. At the freeze: queued ${number(q.queuedIntents, 0)} / submitted ${number(q.submittedIntents, 0)}.`;
  set('notice', p?.staked === 0 ? '当前质押量为 0，待分配奖励说明不了能不能回本。PAPER 没有核实过的市价。' : 'PAPER 没有核实过的市价。收益看实际分红指数和领取记录，待分配的不算到手。');
  $('sources').replaceChildren(...Object.entries(s.sources).map(([name, source]) => { const row = el('div', undefined, 'kv'); row.append(el('span', name), el('span', '已暂停采集' + (source.at ? ' · 最后一次 ' + time(source.at) : ''))); return row; }));
  set('distribution', s.latestDistribution ? time(s.latestDistribution.at) : s.sources.paperActivity?.ok ? '暂无分配记录' : '不可用');
  set('distributionNote', s.latestDistribution ? '这次分配 ' + money(s.latestDistribution.amount) : '等待官方分配记录');
  renderPlan(); renderHistory(); renderPath(); renderRisk();
}

function drawExposure() {
  const rangeDays = Number($('exposureRange').value), toggle = $('hideLaunch');
  toggle.hidden = rangeDays !== 0; // only the full range reaches back to the launch
  try { renderExposure({ series: exposureSeries, snapshot, rangeDays, hideLaunch: toggle.getAttribute('aria-pressed') === 'true', lang: language, time, $ }); } catch (error) { $('exposureState').textContent = String(error.message ?? error); }
}
function renderRisk() {
  if (!snapshot) return;
  const s = snapshot, g = s.governance, now = s.collectedAt, pct = v => v === null || v === undefined ? '5% 内不会' : number(v * 100, 2) + '%';
  const ops = g?.operations ?? [], cap = s.paper?.cap, pending = ops.filter(o => isPending(o, cap));
  set('govCount', g ? String(pending.length) : '不可用');
  const next = pending.map(o => o.readyAt).sort((a, b) => a - b)[0];
  set('govNote', !g ? '还没有治理扫描数据' : (next ? '最早 ' + time(next) : '冻结时没有待执行的') + ' · 已扫到区块 ' + (g.lastScannedBlock ?? '—'));
  const rows = renderGovernanceTable({ ops, now, time, cap, lang: language, number, available: !!g }), open = $('govScroll').classList.contains('expanded');
  $('govToggle').hidden = !rows.hidden; $('govToggle').setAttribute('aria-expanded', String(open));
  $('govToggle').textContent = open ? (language === 'zh' ? '收起' : 'Collapse') : language === 'zh' ? `展开全部 ${rows.total} 条（含 ${rows.routine} 条 builder 批准）` : `Show all ${rows.total} (${rows.routine} builder approvals)`;
  const alerts = buildAlerts({ listing: s.listing, web: s.web, events: g?.recentEvents, lang: language, time, now });
  set('listingCount', s.listing ? String(alerts.length) : '不可用');
  set('listingNote', s.listing ? '冻结时的市场：' + s.listing.symbols.join('、') : '交易参数不可用');
  renderAlerts($('listingTable'), alerts, { lang: language, emptyText: t(s.listing ? '只有 BTC、ETH，参数和上线时一样' : '交易参数拿不到，不等于没变化') });
  const r = s.lpRisk;
  set('lpCliffMove', !r ? '不可用' : r.flatRateActive ? '已低于 200 万' : pct(r.up.toCliff));
  set('lpCliffNote', r ? `tracked LP ${compact(r.trackedLp)} U · 净持仓 ${compact(r.netNotional)} U · 下跌到 200 万：${pct(r.down.toCliff)}${r.skipped?.length ? ' · 未计入 ' + r.skipped.join('、') + '（无 Paper 报价）' : ''}` : '交易参数或报价不可用');
  $('lpRiskTable').replaceChildren(...(r ? [...r.legs.map(l => { const tr = el('tr'); [l.symbol, compact(l.net) + ' U（多 ' + compact(l.long) + ' / 空 ' + compact(l.short) + '）', '—', '—'].forEach(x => tr.append(el('td', x))); return tr; }), ...(r.skipped ?? []).map(symbol => { const tr = el('tr'); [symbol, '未计入（无 Paper 报价）', '—', '—'].forEach(x => tr.append(el('td', x))); return tr; }), (() => { const tr = el('tr', undefined, 'sum'); ['合计（同涨同跌）', compact(r.netNotional) + ' U', pct(r.up.toCliff) + ' / ' + pct(r.up.toZero), pct(r.down.toCliff) + ' / ' + pct(r.down.toZero)].forEach(x => { const td = el('td', x); if (language === 'en') td.textContent = td.textContent.replace(/ /g, '\u00a0').replace(/\/\u00a0/g, '/ '); tr.append(td); }); return tr; })()] : [(() => { const tr = el('tr'), td = el('td', '不可用'); td.colSpan = 4; tr.append(td); return tr; })()]));
  const ev = s.events?.events ?? [], first = ev[0];
  set('nextEvent', first ? (first.inWindow ? '进行中 · ' : '') + first.name : s.events?.calendarExhausted ? '日历需续表' : '不可用');
  set('nextEventNote', first ? time(first.at) + (ev[1] ? ' · 之后 ' + ev[1].name + ' ' + time(ev[1].at) : '') : 'FOMC、CPI、非农前后 30 分钟波动大');
  const level = alerts.some(a => a.level === 'critical') ? '严重：新市场可能跳空' : first?.inWindow ? '宏观事件窗口：跳空、打穿 LP 的风险上升' : r && !r.flatRateActive && r.up.toCliff !== null && r.up.toCliff < 0.01 ? 'LP 缓冲薄：涨 ' + pct(r.up.toCliff) + ' 即跌破 200 万' : alerts.length ? '有变化，需要看' : '平稳';
  set('riskState', '冻结时 · ' + level);
}

function renderPath() {
  if (!snapshot) return;
  const s = snapshot, now = s.collectedAt, rate = emissionRate(s.paper), btc = s.trading?.instruments?.find(i => i.symbol === 'BTC');
  const sources = profitWindowSources({ dividendRows, protocolHours: s.protocolHours ?? [], hourlySource: s.sources.protocolHistory, now });
  const window = dividendWindow48(sources.rows, sources.protocolHours, now);
  const sampleAt = sources.sampleAt, k = window.incomePerNewPaper;
  const missing = '样本不足';
  const freshnessNote = sampleAt ? ' · 更新于 ' + time(sampleAt) : '';
  set('profitFreshness', '统计窗口：' + time(window.startAt) + ' — ' + time(window.endAt) + ' · 有效 ' + window.validHours + '/48 小时 · 加权覆盖 ' + number(window.coverage * 100, 1) + '%' + freshnessNote);
  set('incomePerNew', k === null ? missing : paperUnitPrecise(k));
  set('incomePerNewNote', '48 小时加权：已分配收入 ÷ 新铸 PAPER，不含待分配');
  set('stakerShare', k !== null && rate !== null ? number(k * rate * 100, 1) + '%' : '不可用');
  set('paperYield', window.available ? paperUnitPrecise(window.weightedPerPaperHour) + ' / 小时' : missing);
  set('paperYieldNote', (window.estimatedHours ? '估算，缺的用小时统计补' : '实测分红指数') + ' · 实测 ' + window.measuredHours + ' / 估算 ' + window.estimatedHours + ' 小时 · 不加权均值 ' + paperUnitPrecise(window.meanPerPaperHour) + '/小时，历史不代表以后');
  const cost = btc && rate !== null ? pairHedgeCost(btc, rate, .01) : null;
  set('currentCost', paperUnitMoney(cost?.costPerPaper));
  set('currentCostNote', 'Paper 等量多空，价格动 1% 一起平的净亏 · 参数 ' + time(s.sources.trading?.at) + '；没算 gas，不是保证金或市价');
  set('supplyGrowth', window.supplyGrowth !== null ? '×' + number(window.supplyGrowth, 4) : '不可用');
  const paths = [];
  if (btc && rate !== null) {
    for (const move of [0.01, 0.005]) { const h = pairHedgeCost(btc, rate, move); paths.push(['Paper 多空对冲 · 波动 ' + move * 100 + '% 一起平', h.costPerPaper, `每轮成本 ${number(h.cost, 2)} U / 铸 ${compact(h.mintedPaper)}，没有 HL 费用和资金费`]); }
  }
  if (plan?.scenarios) {
    const prob = Number($('lossProbability').value) / 100, [loss, win] = plan.scenarios;
    if (prob > 0 && prob <= 1 && loss.mintedPaper > 0) paths.push([`HL 对冲 ${plan.config.paperLeverage}x`, Math.max(0, -(prob * loss.pnl + (1 - prob) * win.pnl)) / (prob * loss.mintedPaper), `按输入 ${number(prob * 100, 0)}% 亏损概率，两腿排队时还有敞口`]);
  }
  if (!paths.some(([name]) => name.startsWith('HL 对冲'))) paths.push(['HL 对冲', null, '参数或数据不够，没法算']);
  $('pathCompare').replaceChildren(...paths.map(([name, cost, note]) => { const tr = el('tr', undefined, name.startsWith('HL 对冲') ? 'off' : undefined); [name, paperUnitMoney(cost), note].forEach((x, i) => tr.append(el('td', x, i === 1 ? undefined : i ? 'note' : 'wrap'))); return tr; }));
  $('pathTable').replaceChildren(...paths.map(([name, cost, note]) => {
    const g = breakEvenGrowth(cost, k), tr = el('tr', undefined, name.startsWith('HL 对冲') ? 'off' : undefined);
    [name, paperUnitMoney(cost), breakEvenGrowthLabel(g), note].forEach((x, i) => { const td = el('td', x, i === 0 ? 'wrap' : i === 3 ? 'note' : undefined); if (i === 2 && g !== null) td.title = t('原始倍数：' + String(g) + '；前提是收入比率不变，不是收益预测'); tr.append(td); }); return tr;
  }));
  set('pathState', window.available ? '48 小时加权 · 12 小时半衰期 · ' + (window.estimatedHours ? '估算' : '实测') : missing + ' · 不外推');
  set('burnHeading', '1000 U · 50% 胜率 · 最小名义 ' + number(s.trading?.minimumOpenNotional, 0) + ' U');
  const burns = btc && rate !== null ? [['1000x · 亏损边爆仓', 1000, null], ['500x · 亏损边爆仓', 500, null], ['100x · 0.5% 平仓', 100, 0.005], ['50x · 1% 平仓', 50, 0.01], ['20x · 2% 平仓', 20, 0.02]].map(([name, lev, move]) => [name, burnEstimate({ instrument: btc, mintRate: rate, notional: Math.max(s.trading.minimumOpenNotional, s.trading.minimumMargin * lev), leverage: lev, move })]) : [];
  $('burnTable').replaceChildren(...(burns.length ? burns.map(([name, b]) => { const tr = el('tr'); (b ? [name, money(b.margin), number(b.distance * 100, 3) + '%', money(b.expectedLossPerTrade), paperUnitMoney(b.costPerPaper), compact(b.expectedPaper), number(b.expectedTrades, 0)] : [name, '不可用', '', '', '', '', '']).forEach(x => tr.append(el('td', x))); return tr; }) : [(() => { const tr = el('tr'), td = el('td', '等待铸币率与交易参数'); td.colSpan = 7; tr.append(td); return tr; })()]));
  const hours = s.protocolHours;
  $('protocolHours').replaceChildren(...(hours?.length ? [...hours].reverse().map(h => { const tr = el('tr'); [time(h.startMs).slice(0, -3) + (h.partial ? (language === 'zh' ? '（截至 ' : ' (through ') + time(s.sources.protocolHistory.at).slice(-8, -3) + (language === 'zh' ? '）' : ')') : ''), compact(h.revenue) + ' U', compact(h.minted), h.revenuePerNewPaper === null ? '—' : paperUnitPrecise(h.revenuePerNewPaper), h.revenuePerPaperHour === null ? '—' : paperUnitPrecise(h.revenuePerPaperHour), compact(h.traderPnl) + ' U', compact(h.liquidationNotional) + ' U'].forEach((x, i) => tr.append(el('td', x, i === 5 ? pnlClass(h.traderPnl) : undefined))); return tr; }) : [(() => { const tr = el('tr'), td = el('td', s.sources.protocolHistory?.ok ? '尚无交易小时' : '官方小时统计不可用'); td.colSpan = 7; tr.append(td); return tr; })()]));
}

function renderPlan() {
  if (!snapshot) return;
  try { plan = makePlan(snapshot, $('coin').value, config(), snapshot.collectedAt); }
  catch { plan = { ready: false, reasons: ['交易参数异常或输入无效'], warnings: [] }; }
  $('planState').className = 'plan-state' + (plan.ready ? '' : ' blocked');
  set('planState', plan.ready ? '参数检查通过 · 仅供手动评估，不代表保证盈利' : '方案阻止：' + plan.reasons.join('；'));
  $('copyPlan').disabled = !plan.ready;
  $('orderParams').replaceChildren();
  if (plan.scenarios) {
    const fields = [['匹配数量', number(plan.quantity, 5) + ' ' + plan.coin], ['Paper 名义仓位', money(plan.notional)], ['实际 Paper 保证金', money(plan.paperMargin)], ['HL 进场 VWAP', money(plan.hedgeEntry)], ['HL 初始保证金估计', money(plan.marginMinimum) + ' + 缓冲'], ['单腿每 1 bps 敞口', money(plan.latencyExposurePerBps)], ['止损 / 止盈价格变动', number(plan.stopMove * 100, 4) + '%'], ['硬清算距离估计', number(plan.bustDistance * 100, 4) + '%'], ['质押最低数量', compact(plan.staking.minimumPaper) + ' PAPER']];
    for (const [name, value] of fields) { const row = el('div'); row.append(el('dt', name), el('dd', value)); $('orderParams').append(row); }
    $('branches').replaceChildren(...plan.scenarios.map(b => { const card = el('article', undefined, 'branch'); card.append(el('h3', b.name), el('div', (b.pnl >= 0 ? '+' : '') + money(b.pnl), 'pnl ' + pnlClass(b.pnl))); for (const [name, value] of [['Paper 结算盈亏', money(b.paper.payout)], ['HL 盈亏（退出偏差已计）', money(b.hedgePnl)], ['HL 开平手续费', money(b.fees)], ['预计资金费收入', money(b.funding)], ['PAPER 数量', compact(b.mintedPaper)], ['亏损分支每 1 万枚 PAPER 成本', b.costPerPaper === null ? '未铸币' : paperUnitMoney(b.costPerPaper)]]) { const row = el('div', undefined, 'row'); row.append(el('span', name), el('span', value)); card.append(row); } return card; }));
    const prob = Number($('lossProbability').value) / 100;
    if (!(prob > 0 && prob <= 1)) set('expected', '概率必须在 1%–100% 之间。');
    else {
      const [loss, win] = plan.scenarios, mean = prob * loss.pnl + (1 - prob) * win.pnl, meanPaper = prob * loss.mintedPaper;
      const cost = Math.max(0, -mean) / meanPaper;
      const message = `在你输入的 ${number(prob * 100, 0)}% 亏损概率下，每次组合盈亏约 ${money(mean)}，每 1 万枚 PAPER 的重复试验平均成本约 ${paperUnitMoney(cost)}。这个概率尚未验证，不能当作预期收益。`;
      const validRows = history.filter(r => r.reward_accumulator !== null && r.paper_source_at !== null);
      let income = '';
      if (validRows.length >= 2) {
        const first = validRows[0], last = validRows.at(-1), delta = Number(BigInt(last.reward_accumulator) - BigInt(first.reward_accumulator)) / 1e27;
        const hours = (last.paper_source_at - first.paper_source_at) / 3600000;
        if (delta > 0 && hours > 0 && hours < 24) income = ` 分红观测仅覆盖 ${number(hours, 1)} 小时，启动分配与稀释可能变化，暂不外推现金回本时间。`;
        else if (delta > 0 && hours >= 24) income = ` 若未来分配速度等于本区间，持续质押的成本回收时间外推约 ${number(cost / (delta / hours), 1)} 小时；24 小时样本也不保证未来速度。`;
        else income = ' 本区间尚无正的分配指数增长，暂无可支持现金回本时间的观测。';
      } else income = ' 尚缺连续分红样本，现金回本时间不可用。';
      set('expected', message + income);
    }
  } else { $('branches').replaceChildren(el('p', '等待有效行情与参数。', 'subtle')); set('expected', '无法计算；缺失字段没有用零替代。'); }
  $('warnings').replaceChildren(...(plan.warnings ?? []).map(text => el('li', text)));
}

function renderHistory() {
  if (historyFailed) {
    for (const id of ['historyState', 'executionHistory']) set(id, '数据读取失败，请刷新页面');
    set('dilution', '不可用'); set('periodDividend', '不可用'); document.querySelector('[data-chart=supply]').replaceChildren(); return;
  }
  const queues = history.filter(r => Number.isFinite(r.execution_queued));
  set('executionHistory', queues.length ? `本区间 ${queues.length} 条排队记录，等待 ${number(Math.min(...queues.map(r => r.execution_queued)), 0)}–${number(Math.max(...queues.map(r => r.execution_queued)), 0)} 笔，最新 ${time(queues.at(-1).execution_source_at)}。CSV 里也有。` : '这段时间没有排队记录，不是 0 笔');
  const valid = history.filter(r => r.paper_supply !== null && Number.isFinite(r.paper_supply));
  set('historyState', history.length ? (language === 'zh' ? history.length : number(history.length, 0)) + ' 个样本 · ' + time(history[0].collected_at) + ' 起' : '暂无历史数据');
  if (valid.length >= 2) {
    const first = valid[0], last = valid.at(-1); set('dilution', first.paper_supply > 0 ? precise((last.paper_supply / first.paper_supply - 1) * 100, 3) + '%' : '不可用');
    const r = history.filter(x => x.reward_accumulator !== null);
    if (r.length >= 2) set('periodDividend', paperUnitPrecise(Number(BigInt(r.at(-1).reward_accumulator) - BigInt(r[0].reward_accumulator)) / 1e27));
    else set('periodDividend', '样本不足');
    renderSupplyChart({ rows: history, lang: language });
  } else { set('dilution', '样本不足'); set('periodDividend', '样本不足'); }
}

const read = async name => { const r = await fetch('/frozen/' + name, { signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
async function loadPage() {
  try {
    const page = await read('page.json');
    snapshot = page.snapshot; dividendRows = page.dividendRows;
    if (snapshot.lpRiskDeferred) snapshot.lpRisk = lpDrainRisk(snapshot);
    render(); drawExposure();
  } catch { $('connection').className = 'state g-crit'; set('connection', '数据读取失败，请刷新页面'); set('notice', '数据读取失败，请刷新页面'); }
}
async function loadExposure() {
  try { exposureSeries = await read('exposure.json'); drawExposure(); }
  catch { set('exposureState', '数据读取失败，请刷新页面'); }
}
let historyLoad = 0;
async function loadHistory() {
  const id = ++historyLoad, hours = $('historyHours').value; // only the newest request may update the chart
  try {
    const { rows } = await read(`history-${hours}.json`);
    if (id !== historyLoad) return;
    history = rows; historyFailed = false;
  } catch {
    if (id !== historyLoad) return;
    history = []; historyFailed = true; // never leave another range's chart under this label
  }
  renderHistory(); renderPlan(); renderPath();
}
$('config').addEventListener('input', () => { renderPlan(); renderPath(); });
$('historyHours').addEventListener('change', loadHistory);
$('exposureRange').addEventListener('change', drawExposure);
$('hideLaunch').addEventListener('click', () => { const b = $('hideLaunch'); b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); drawExposure(); });
$('govToggle').addEventListener('click', () => { $('govScroll').classList.toggle('expanded'); $('govTable').scrollTop = 0; renderRisk(); });
const updateExport = () => $('exportLink').href = '/api/export.csv?day=' + encodeURIComponent($('exportDay').value);
$('exportDay').addEventListener('change', updateExport); updateExport();
$('copyPlan').addEventListener('click', async () => {
  renderPlan(); if (!plan?.ready) return;
  const p = plan, text = [`${p.coin} 对冲方案（仅测算；确认实际成交后再匹配数量）`, `采集时间：${time(snapshot.collectedAt)}`, `Paper ${p.config.paperLong ? '多' : '空'}：${p.quantity} ${p.coin}，保证金 ${p.paperMargin.toFixed(4)} U，${p.config.paperLeverage}x，参考价 ${p.prices.paperEntry}`, `HL ${p.hedgeLong ? '多' : '空'}：${p.quantity} ${p.coin}，${p.config.hedgeLeverage}x，订单簿 VWAP ${p.hedgeEntry.toFixed(4)}，最低保证金估计 ${p.marginMinimum.toFixed(2)} U + 浮亏缓冲`, `先确认 Paper 提交/成交状态与真实入场价；HL 使用价格限制并匹配已成交数量；任何一腿失败即停止加仓，处理已有敞口。`, `止损/止盈参考价：${p.scenarios.map(b => b.exitMid.toFixed(4)).join(' / ')}；HL 平仓使用 reduce-only，数量以真实仓位为准。`, `Paper 亏损分支组合盈亏 ${p.scenarios[0].pnl.toFixed(4)} U / 铸币 ${p.scenarios[0].mintedPaper.toFixed(4)} PAPER`, `Paper 盈利分支组合盈亏 ${p.scenarios[1].pnl.toFixed(4)} U / 不铸币`, ...p.warnings].join('\n');
  try { await navigator.clipboard.writeText(t(text)); set('copyResult', '方案已复制；不会提交订单。'); } catch { set('copyResult', '浏览器禁止剪贴板，请根据上方参数手动操作。'); }
});
await Promise.allSettled([loadPage(), loadHistory(), loadExposure()]);

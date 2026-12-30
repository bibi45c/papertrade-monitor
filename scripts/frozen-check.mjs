// What public/frozen/*.json must contain. Run by build-frozen.mjs before writing and by test/frozen.test.mjs.
import assert from 'node:assert/strict';
import { FROZEN_AT, FROZEN_BLOCK } from '../src/freeze.mjs';

const MINUTE = 60000, HOUR = 60 * MINUTE;
// Rows and widest gap (minutes) per range, as collected; a shorter or patchier file means an upstream read was incomplete.
const HISTORY = { 1: [60, 1], 24: [1440, 1], 168: [1441, 7], 2160: [1344, 149] };
const widestGap = times => Math.max(...times.slice(1).map((t, i) => t - times[i]));
const steady = (times, step, name) => times.forEach((t, i) => { if (i) assert.equal(t - times[i - 1], step, `${name} breaks at ${new Date(t).toISOString()}`); });

export function checkFrozen(files) {
  for (const [hours, [count, gap]] of Object.entries(HISTORY)) {
    const { rows } = files[`history-${hours}.json`], times = rows.map(r => r.collected_at);
    assert.equal(rows.length, count, `history ${hours} rows`);
    assert.equal(times.at(-1), Math.floor(FROZEN_AT / MINUTE) * MINUTE);
    assert.ok(widestGap(times) <= gap * MINUTE, `history ${hours} gap`);
    assert.ok(times.every((t, i) => !i || t > times[i - 1]), `history ${hours} order`);
    assert.ok(rows.every(r => r.paper_supply > 0 && /^\d+$/.test(r.reward_accumulator)), `history ${hours} values`);
  }

  const { points, prices, bucketMs } = files['exposure.json'];
  assert.equal(points[0][0], Date.parse('2026-10-10T15:00:00Z'));
  assert.equal(points.at(-1)[0], Date.parse('2026-12-23T10:00:00Z')); // last whole bucket; the snapshot is the next point
  steady(points.map(p => p[0]), bucketMs, 'exposure');
  for (const p of points) assert.ok(p.slice(0, 9).every(Number.isFinite), 'exposure point ' + p[0]);
  for (const coin of ['BTC', 'ETH']) {
    const times = prices[coin].map(([t]) => t);
    assert.ok(times[0] <= points[0][0] && times.at(-1) >= points.at(-1)[0] && times.at(-1) <= FROZEN_AT, coin + ' price range');
    steady(times, bucketMs, coin + ' prices');
  }

  const { frozenAt, snapshot, dividendRows } = files['page.json'], { governance, protocolHours, sources } = snapshot;
  assert.equal(frozenAt, FROZEN_AT);
  assert.equal(snapshot.collectedAt, FROZEN_AT);
  assert.ok(Object.values(sources).length === 15 && Object.values(sources).every(s => s.ok || s.disabled), 'sources');
  assert.equal(protocolHours.length, 49);
  steady(protocolHours.map(h => h.startMs), HOUR, 'protocol hours');
  assert.equal(protocolHours.at(-1).startMs, Math.floor(FROZEN_AT / HOUR) * HOUR);
  assert.ok(dividendRows.every(r => r.collected_at <= FROZEN_AT && /^\d+$/.test(r.reward_accumulator)), 'dividend rows');
  assert.equal(new Set(dividendRows.map(r => Math.round(r.collected_at / HOUR))).size, 49, 'dividend hour boundaries');
  assert.equal(governance.operations.length, 42);
  assert.ok(governance.operations.every(o => o.scheduledBlock <= FROZEN_BLOCK && !(o.resolvedBlock > FROZEN_BLOCK)), 'operations after the freeze');
  assert.ok(governance.recentEvents.length === 20 && governance.recentEvents.every(e => e.block <= FROZEN_BLOCK), 'governance events');
  assert.ok(snapshot.events.events.length > 0 && snapshot.events.events.every(e => e.at > FROZEN_AT), 'calendar');
}

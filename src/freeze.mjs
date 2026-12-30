// The board is frozen at the last minute for which every enabled source was complete. From 18:25 (Singapore) the
// official summary schema changed and the collector could no longer read supply, LP, treasury and dividends.
// The page reads only public/frozen/*.json, written once by scripts/build-frozen.mjs; nothing is collected any more.
export const FROZEN_AT = 1798021445039; // 2026-12-23 18:24:05 Singapore, collectedAt of the frozen snapshot
// D1 keys rows by minute (UNIQUE collected_at, INSERT OR IGNORE). The row of the frozen minute is this very snapshot, checked
// 2026-12-30, and nothing writes any more, so `collected_at <= FROZEN_AT` cannot pick up a later reading of that minute.
export const FROZEN_BLOCK = 54660287;   // HyperEVM block of that snapshot's protocol summary

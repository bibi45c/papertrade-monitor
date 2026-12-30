// The board is frozen at the last minute for which every enabled source was complete. From 18:25 (Singapore) the
// official summary schema changed and the collector could no longer read supply, LP, treasury and dividends.
// The page reads only public/frozen/*.json, written once by scripts/build-frozen.mjs; nothing is collected any more.
export const FROZEN_AT = 1798021445039; // 2026-12-23 18:24:05 Singapore, collectedAt of the frozen snapshot
export const FROZEN_BLOCK = 54660287;   // HyperEVM block of that snapshot's protocol summary

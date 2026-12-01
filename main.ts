// btc-race-24h-20261201-1800 — "TWAP-10 hold" (written fresh in this session).
//
// Idea (validated in the lab before a single line was written here):
//   Being long is the edge; scalping is the cost. On this kit's dev window
//   buy-and-hold makes +$25.26, the DP hindsight ceiling is +$135.50 (diagnostic
//   only — never chased live), and every causal timing rule tested loses to a
//   plain long entry: trend-exits lose -$19..-$54, wide swing trips cost ~$1.50,
//   momentum-entry timing that looks great on the full window (+$36.52) collapses
//   walk-forward (block mean -$0.48 vs +$2.34 for this bot) — textbook overfit.
//   So this bot does the simplest robust thing: TWAP into a full long position
//   with ten $100 buys over the first ten scored bars, then holds to the end.
//   The flatten at the last close is the harness's, not ours.
//
// Why TWAP instead of one $1,000 buy: on the dev window it beats buy-and-hold
// (+$28.40 vs +$25.26, 10 trades, DD 2.03%), has the best per-240-bar-block mean
// (+$2.34 vs +$1.82 for buy-and-hold), and is neutral-to-positive on synthetic
// GBM (+$4.98 mean over 20 seeds vs +$4.23) and crash->recovery (+$2.32 vs +$2.41).
// The averaging only smooths the entry; it never tries to time a top or a bottom.
//
// Rules honoured:
//   - Long only, at most one position, at most 16 orders per reply (we send <= 1).
//   - Every buy spends exactly $100 (100_000_000 quote units), above the $1
//     minimum notional, and only while cash covers it.
//   - A buy rejected by the harness (insufficient cash, slippage, no bar) is
//     retried on the next bar: buys are counted from the fills the harness
//     reports, never from our own optimistic accounting.
//   - No order on the last scored bar (it would be rejected after_end) and none
//     while warming up.
//   - Deterministic: decisions use only the bar closes, the fills and the batch
//     sequence number. No wall clock, no environment, no randomness, no network,
//     no files. Two runs on the same data produce byte-identical action logs.
//   - All arithmetic in bigint quote units; the only division is a comparison
//     of counts, never of prices.
//
// Protocol: agent-fun/bars-replay/v1 via the kit SDK shim (vendor/makefun-bars.ts,
// byte-for-byte copy, unedited). Node 22, erasable TypeScript, stdlib only.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

// $100 in quote units (USDC, 6 decimals): the size of each TWAP slice.
const SLICE_QUOTE_UNITS = 100_000_000n;
// Ten slices = the full $1,000 of paper capital.
const SLICES = 10;
// Do not place orders on the final scored bar (after_end) — stop well before it.
const LAST_ORDER_SEQ = 1430;
// A fill may move at most 300 bps from the latest close (the harness cap the
// lab used; a 1-minute bar essentially never moves that far).
const MAX_SLIPPAGE_BPS = 300;

// How many buys have actually filled, as reported by the harness. Recomputed
// from every batch's fills so a rejection never corrupts the count.
let filledBuys = 0;

await runBars({
  // Defensive reset: a fresh execution starts with zero filled buys. (runBars
  // constructs a new state per execution, so this only guards against reuse.)
  onHello() {
    filledBuys = 0;
  },
  onBatch(state: BarsState, batch: Batch) {
    // Reconcile with what the harness says filled on the previous bar.
    for (const fill of batch.fills) {
      if (fill.status === 'filled' && fill.side === 'buy') filledBuys += 1;
    }
    if (state.warmingUp) return [];
    if (filledBuys >= SLICES) return [];
    if (batch.seq > LAST_ORDER_SEQ) return [];
    // Spend exactly one slice while the cash is there. state.cash is the
    // harness's own account figure for this batch, so a fill that landed at a
    // worse price than planned cannot overdraw us: the check is re-run here.
    if (state.cash < SLICE_QUOTE_UNITS) return [];
    return [
      {
        side: 'buy',
        symbol: 'CBBTC',
        notional_quote_units: SLICE_QUOTE_UNITS,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      },
    ];
  },
});

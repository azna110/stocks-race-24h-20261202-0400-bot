// Trend rider for tokenized stocks (bars-replay/v1).
//
// Idea: on 1-minute bars the four xStocks drift in slow multi-hour trends
// (the dev day falls ~1.4% into the early morning, then grinds up ~6% on
// NVDAX by midday) while every round trip costs ~42 bps in fees, slippage
// and impact. Short-horizon trading only pays those costs, so this bot
// trades only 2-hour breakouts: it buys when a close prints above the
// highest close of the previous 120 bars, pyramids into a rising trend in
// 125 USDC slices (a slice each +25 bps above the last buy), banks half
// the position at +100 bps over the first entry, and trails the rest with
// a stop 100 bps under the peak close.
// Long only, no leverage, no clock, no randomness: every comparison is
// exact bigint arithmetic on the bars the harness sends, so two runs on
// the same window produce byte-identical action logs.
//
// Rides are tracked from the fills the harness reports, never from the
// orders sent: a buy that is rejected leaves no ride behind, and a sell
// that is rejected is simply retried on the next bar.

import { runBars, type BarsState, type Batch, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

// --- tuned on the dev window (see README) ---------------------------------
const LOOKBACK_BARS = 120; // 2 hours of 1-minute closes
const SLICE_USDC = 125; // one pyramid slice, in USDC
const MAX_SLICES = 6; // at most 6 slices per symbol
const ADD_BPS = 25; // add a slice each +25 bps above the last buy
const TAKE_PROFIT_BPS = 100; // bank half the position at +100 bps
const TRAIL_BPS = 100; // exit the rest 100 bps under the peak close
const MAX_SLIPPAGE_BPS = 1000; // 10%: never binds on 1-minute pool bars

const BPS = 10000n;

/** Per-symbol trend state, keyed by the first entry that opened the ride. */
interface Ride {
  entry: bigint; // fill price of the first slice
  peak: bigint; // highest close seen while holding
  lastBuy: bigint; // fill price of the latest slice
  slices: number; // slices bought so far
  tpDone: boolean; // half already banked at the take-profit
}

const rides = new Map<string, Ride>();
/** Closes seen so far per symbol, oldest first (trimmed to the lookback). */
const closes = new Map<string, bigint[]>();
/** Symbols a buy was sent for on the previous batch (fill lands here). */
let pendingBuy = new Set<string>();

function pushClose(symbol: string, close: bigint): void {
  const list = closes.get(symbol) ?? [];
  list.push(close);
  if (list.length > LOOKBACK_BARS + 1) list.splice(0, list.length - LOOKBACK_BARS - 1);
  closes.set(symbol, list);
}

/** Highest close of the previous LOOKBACK_BARS bars (excluding the latest). */
function prevHigh(symbol: string): bigint | null {
  const list = closes.get(symbol);
  if (list === undefined || list.length < LOOKBACK_BARS + 1) return null;
  let hi = list[0]!;
  for (let i = 1; i < list.length - 1; i++) if (list[i]! > hi) hi = list[i]!;
  return hi;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // 1. Fold the new bars in.
    for (const bar of batch.bars) pushClose(bar.symbol, BigInt(bar.c));

    // 2. Reconcile last batch's orders against this batch's fills.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const price = BigInt(fill.price);
      const ride = rides.get(fill.symbol);
      if (fill.side === 'buy') {
        if (ride === undefined) {
          rides.set(fill.symbol, { entry: price, peak: price, lastBuy: price, slices: 1, tpDone: false });
        } else {
          ride.slices += 1;
          ride.lastBuy = price;
          if (price > ride.peak) ride.peak = price;
        }
      } else if (ride !== undefined) {
        if (!state.positions.has(fill.symbol)) rides.delete(fill.symbol);
        else ride.tpDone = true;
      }
    }
    // A ride whose position is gone and which has no buy outstanding is stale.
    for (const symbol of [...rides.keys()]) {
      if (!state.positions.has(symbol) && !pendingBuy.has(symbol)) rides.delete(symbol);
    }
    pendingBuy = new Set<string>();

    if (state.warmingUp) return [];
    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const slice = BigInt(SLICE_USDC) * 1_000_000n; // USDC -> quote units
    const orders: OrderInput[] = [];
    let spent = 0n; // buys of this reply may spend at most the cash held

    for (const { symbol } of state.hello.symbols) {
      const close = state.close(symbol);
      if (close === null) continue;
      const held = state.positions.get(symbol);
      const ride = rides.get(symbol);

      if (held !== undefined && ride !== undefined) {
        // --- managing a ride ---------------------------------------------
        if (close > ride.peak) ride.peak = close;
        if (!ride.tpDone && close * BPS >= ride.entry * BigInt(BPS + BigInt(TAKE_PROFIT_BPS))) {
          // Bank half at the take-profit.
          const half = held.qty / 2n;
          if (half > 0n && state.value(symbol, half) >= minNotional) {
            orders.push({ side: 'sell', symbol, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput);
          }
        } else if (close * BPS <= ride.peak * BigInt(BPS - BigInt(TRAIL_BPS))) {
          // Trailing stop: out of the whole position.
          orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput);
          continue;
        }
        // Pyramid: one more slice each +ADD_BPS above the last buy.
        if (ride.slices < MAX_SLICES && close * BPS >= ride.lastBuy * BigInt(BPS + BigInt(ADD_BPS))) {
          const room = state.weightRoom(symbol);
          let amount = slice < room ? slice : room;
          const cashLeft = state.cash - spent;
          if (amount > cashLeft) amount = cashLeft;
          if (amount >= minNotional && orders.length < caps.max_orders_per_bar) {
            orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies BuyInput);
            pendingBuy.add(symbol);
            spent += amount;
          }
        }
      } else if (held === undefined && !pendingBuy.has(symbol)) {
        // --- looking for a new breakout ----------------------------------
        const hi = prevHigh(symbol);
        if (hi === null || close <= hi) continue;
        const room = state.weightRoom(symbol);
        let amount = slice < room ? slice : room;
        const cashLeft = state.cash - spent;
        if (amount > cashLeft) amount = cashLeft;
        if (amount < minNotional || orders.length >= caps.max_orders_per_bar) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies BuyInput);
        pendingBuy.add(symbol);
        spent += amount;
      }
    }
    return orders;
  },
});

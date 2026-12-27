// Solana 1H Bar Paper Sprint (Dec 26) entry.
// Deterministic long-only basket bot for the bars-replay/v1 protocol:
// equal weight across every symbol the hello message lists, with the total
// exposure stepped by how far the basket index sits from its first scored
// close. Weakness is bought, strength is trimmed, and a deviation band
// keeps fee churn down. No clock, no environment, no randomness.

import { runBars } from './vendor/makefun-bars.ts';

const BASE_EXPOSURE = 0.88;
const LADDER_SLOPE = 1.2;
const LADDER_STEP = 0.04;
const MIN_EXPOSURE = 0.52;
const MAX_EXPOSURE = 1.0;
const BAND_FRACTION = 0.0125;
const STAGE_FACTORS = [0.5, 0.8];
const REBALANCE_EVERY = 2;
const LAST_TRADING_BAR = 70;
const SLIPPAGE_ALLOWANCE_BPS = 400;
const SYMBOL_CAP_FRACTION = 0.24;

const anchorClose = new Map();
let scoredBarsSeen = 0;

function basketIndex(state, symbols) {
  let logSum = 0;
  let counted = 0;
  for (const symbol of symbols) {
    const close = state.close(symbol);
    const anchor = anchorClose.get(symbol);
    if (close === null || anchor === undefined || anchor <= 0n) continue;
    logSum += Math.log(Number(close) / Number(anchor));
    counted += 1;
  }
  if (counted === 0) return 1;
  return Math.exp(logSum / counted);
}

function targetExposure(index, barNumber) {
  const raw = BASE_EXPOSURE - LADDER_SLOPE * Math.log(index);
  const stepped = Math.round(raw / LADDER_STEP) * LADDER_STEP;
  let exposure = Math.min(MAX_EXPOSURE, Math.max(MIN_EXPOSURE, stepped));
  if (barNumber < STAGE_FACTORS.length) exposure *= STAGE_FACTORS[barNumber];
  return exposure;
}

function decideOrders(state) {
  if (state.warmingUp) return [];
  const barNumber = scoredBarsSeen;
  scoredBarsSeen += 1;
  if (barNumber > LAST_TRADING_BAR) return [];

  const symbols = [...state.symbols.keys()].filter(
    (symbol) => state.close(symbol) !== null,
  );
  if (symbols.length === 0) return [];
  for (const symbol of symbols) {
    if (!anchorClose.has(symbol)) anchorClose.set(symbol, state.close(symbol));
  }

  const staging = barNumber < STAGE_FACTORS.length;
  if (!staging && barNumber % REBALANCE_EVERY !== 0) return [];

  const equity = Number(state.equity);
  const cash = Number(state.cash);
  if (!(equity > 0)) return [];
  const minNotional = Number(state.hello.fees.min_notional_quote_units);
  const band = BAND_FRACTION * equity;
  const exposure = targetExposure(basketIndex(state, symbols), barNumber);
  const perSymbolTarget = Math.min(
    (exposure * equity) / symbols.length,
    SYMBOL_CAP_FRACTION * equity,
  );

  const sells = [];
  const buys = [];
  let expectedSellProceeds = 0;
  for (const symbol of symbols) {
    const heldQty = state.positions.get(symbol)?.qty ?? 0n;
    const currentValue = Number(state.value(symbol, heldQty));
    const difference = perSymbolTarget - currentValue;
    if (!staging && Math.abs(difference) <= band) continue;
    if (difference < 0 && heldQty > 0n && currentValue > 0) {
      const sellValue = Math.min(-difference, currentValue);
      if (sellValue < minNotional) continue;
      const sellQty = (heldQty * BigInt(Math.floor(sellValue))) / BigInt(Math.floor(currentValue));
      if (sellQty <= 0n) continue;
      sells.push({
        side: 'sell',
        symbol,
        qty: sellQty,
        max_slippage_bps: SLIPPAGE_ALLOWANCE_BPS,
      });
      expectedSellProceeds += sellValue * 0.98;
    } else if (difference > 0) {
      const room = Number(state.weightRoom(symbol));
      const notional = Math.min(difference, room * 0.98);
      if (notional < minNotional) continue;
      buys.push({ symbol, notional });
    }
  }

  const spendable = cash + expectedSellProceeds;
  const wanted = buys.reduce((sum, buy) => sum + buy.notional, 0);
  const scale = wanted > spendable && wanted > 0 ? spendable / wanted : 1;
  const buyOrders = [];
  for (const buy of buys) {
    const notional = Math.floor(buy.notional * scale);
    if (notional < minNotional) continue;
    buyOrders.push({
      side: 'buy',
      symbol: buy.symbol,
      notional_quote_units: BigInt(notional),
      max_slippage_bps: SLIPPAGE_ALLOWANCE_BPS,
    });
  }

  const maxOrders = state.hello.caps.max_orders_per_bar;
  return [...sells, ...buyOrders].slice(0, maxOrders);
}

await runBars({
  onBatch(state) {
    return decideOrders(state);
  },
});

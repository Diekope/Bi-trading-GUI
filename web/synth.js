// What is left of the synthetic data: seeded so every reload shows the same thing.
// `candles` and `rng` are the fallback shown (labelled) when a feed is down; `strategies` are four example
// strategies, listed as "(demo)" until a saved one replaces them; `dataGroups` are the Builder's variable lists.
// Everything else the screens show comes from the feeds, the engine or the paper account.
export function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

export function candles(n = 300, start = 76.3, seed = 7, stepMs = 60000, t0 = Date.UTC(2026, 10, 8, 16, 0)) {
  const r = rng(seed), out = []; let p = start;
  for (let i = 0; i < n; i++) {
    const o = p, drift = (r() - 0.5) * 0.12, c = o + drift;
    const h = Math.max(o, c) + r() * 0.05, l = Math.min(o, c) - r() * 0.05;
    out.push({ t: t0 + i * stepMs, o, h, l, c, v: 20 + r() * 80 * (r() > 0.97 ? 6 : 1) });
    p = c;
  }
  return out;
}

export const strategies = [
  { venue: "Hyperliquid", name: "Volume spike", tf: "1m", pnl: null, draft: true, note: "Buys on a volume spike with a green bar.", entry: "volume > 3 * sma(volume, 20) and close > open", exit: "", short_entry: "" },
  { venue: "Polymarket", name: "Cheap side", tf: "5m", pnl: null, note: "Bets UP on a cheap UP share after a green minute.", entry: "body = close - open\nminute >= 2 and up_price < 0.4 and body > 0", short_entry: "body = close - open\nminute >= 2 and up_price > 0.6 and body < 0", exit: "pnl >= 25 or pnl <= -30 or seconds_left < 30" },
  { venue: "Polymarket", name: "Late favorite", tf: "5m", pnl: null, note: "Backs the favorite in the last minute.", entry: "minute >= 4 and up_price > 0.7", short_entry: "minute >= 4 and down_price > 0.7", exit: "" },
  { venue: "Hyperliquid", name: "Bollinger reversion", tf: "1m", pnl: null, note: "Buys when the close falls below the lower band (20 bars, 2σ).", entry: "band = bollinger_lower(close, 20, 2)\nclose < band and volume > 0", exit: "", short_entry: "" },
];

// The variables, grouped: a Polymarket rule reads the Binance candle and the share price, kept apart.
export const dataGroups = (v) => (v === "Polymarket"
  ? { "Candle · Binance": ["open", "high", "low", "close", "volume"], "Polymarket market": ["up_price", "down_price", "minute", "seconds_left", "fair", "move"] }
  : { Data: ["open", "high", "low", "close", "volume", "model_p"] });

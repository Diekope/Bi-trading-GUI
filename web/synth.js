// The Builder's variable lists, and the list of strategies the screens share (filled from the strategies file).
// Nothing synthetic: every number the screens show comes from the feeds, the engine, the data on disk or the paper account.
export const strategies = [];

// The variables, grouped: a Polymarket rule reads the Binance candle and the share price, kept apart.
export const dataGroups = (v) => (v === "Polymarket"
  ? { "Candle \u00b7 Binance": ["open", "high", "low", "close", "volume"], "Polymarket market": ["up_price", "down_price", "minute", "seconds_left", "fair", "move", "price_age"] }
  : { Data: ["open", "high", "low", "close", "volume", "model_p", "model_p_down"] });

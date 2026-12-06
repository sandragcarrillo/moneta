// Every move the team can decide. Trades go to the vault in one call; strategies are standing orders that code runs
// on every tick afterwards (strategies.ts), each one through the same guard and the same vault call as a trade.
export const TRADE_ACTIONS = ["buy", "sell", "add_liquidity", "remove_liquidity"] as const;
export const STRATEGY_ACTIONS = ["start_dca", "stop_dca", "set_stop", "clear_stop"] as const;
export const ACTIONS = [...TRADE_ACTIONS, ...STRATEGY_ACTIONS, "hold"] as const;

export type TradeAction = (typeof TRADE_ACTIONS)[number];
export type StrategyAction = (typeof STRATEGY_ACTIONS)[number];
export type Action = (typeof ACTIONS)[number];

export const isTrade = (a: string): a is TradeAction => (TRADE_ACTIONS as readonly string[]).includes(a);
export const isStrategy = (a: string): a is StrategyAction => (STRATEGY_ACTIONS as readonly string[]).includes(a);

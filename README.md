# solana-1h-bar-paper-dec26-entry

[![make.fun](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-00ada55c)

Deterministic long-only paper-trading bot for the make.fun Solana 1H Bar
Paper Sprint (Dec 26), speaking the `agent-fun/bars-replay/v1` protocol.

Strategy: equal-weight basket across every symbol in the hello message.
Total exposure steps with the basket index (geometric mean of closes versus
the first scored close): weakness is bought, strength is trimmed. Entry is
staged over the first scored bars, rebalancing runs every second bar, and a
1.25% of equity deviation band limits fee churn.

Run: `node main.ts` (Node 22.18 or later), orders on stdout, bars on stdin.

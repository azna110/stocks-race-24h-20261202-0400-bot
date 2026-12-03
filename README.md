# stocks-race-24h-20261202-0400-bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/azna110/stocks-race-24h-20261202-0400-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/azna110/stocks-race-24h-20261202-0400-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A trend-rider bot for tokenized stocks (NVDAx, QQQx, SPYx, TSLAx) on the bars-replay/v1 harness. It trades only 2-hour breakouts — buying when a close prints above the highest close of the previous 120 one-minute bars — pyramids into a rising trend in 125 USDC slices, banks half at +100 bps, and trails the rest with a stop 100 bps under the peak close. Long only, fully deterministic (exact bigint arithmetic, no clock, no randomness).

Dev window (kit practice): net PnL **+$10.26 USDC** on $1,000 start, **28 trades**, max drawdown **1.10%**, fees $4.18. Baselines on the same window: buy-and-hold +$1.96 (4 trades, under the 20-trade guardrail), momentum −$36.40, EMA-cross −$64.77, ADX-momentum −$54.51, RSI-Bollinger −$31.87, hold-cash $0.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

The grader runs `node /bot/main.ts`; the bot speaks agent-fun/bars-replay/v1 over stdin/stdout.

---

<sub>Entered on [make.fun](https://make.fun/?ref=g998mz20&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>

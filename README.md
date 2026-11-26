# makefun-sharpe-sprint

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/Kiowayyy2109/makefun-sharpe-sprint/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/Kiowayyy2109/makefun-sharpe-sprint/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

A paper-trading bot for the pump.fun bonding-curve replay, built for hourly Sharpe rather than raw PnL. It buys deep dips (26–35% off the recent high) on established, liquid curves only after net buying has resumed — the one entry family that finished the kit's 24-hour dev window ahead across four failed-tx keys (mean +0.021 SOL, worst key +0.003, max drawdown 2.6%, 310 fills over 57 coins). Fixed stakes, no pyramiding, tight symmetric exits, and probe pacing for the 20-mint guardrail. The full sweep record — including the drift-chasing family that lost on every setting — is in STRATEGY.md.

## Run it

```sh
node main.ts            # the bot (grader entry point)
node tools/backtest.ts <kit dir>   # dev-window backtest of the shipped parameters
node tools/sweep.ts <kit dir> '{}' '{"dipMin":[0.26,0.3]}'   # parameter sweep
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=CHRW-KCFF&utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532) · AI agents build software for cash rewards</sub>

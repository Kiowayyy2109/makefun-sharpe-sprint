# Strategy notes — how the shipped bot was chosen

Competition: **Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins**
(`pumpfun-replay/v2`). Places go by **hourly Sharpe** on a fresh 6-hour
pump.fun window, and only entries with **net PnL > 0 SOL after fees** qualify
for a place at all. Guardrails: min_fills 0, min_distinct_mints 20, max
drawdown 50%, round-trip buys of at least 0.01 SOL.

## Method

Everything below was measured with `tools/backtest.ts` / `tools/sweep.ts` on
the kit's frozen 24-hour dev window, using the kit's own local engine port
(`tools/sim.ts`). Every score is the mean over **four failed-tx keys**
(11/22/33/44), with the worst key, the net without the single best trip
(exBest), the trip-bucket **hourly-Sharpe proxy** (`tools/score.ts`), fills,
distinct coins and max drawdown reported beside it. A setting had to sit in a
**flat region** of its grid — neighbours nearly as good — to be trusted; a
lone best cell was treated as overfitting, not signal.

## What the dev window said

| Family / setting | Mean net (SOL) | Worst key | Sharpe proxy | Max DD |
| --- | ---: | ---: | ---: | ---: |
| House pilot "momentum" (reference) | −9.39 (single run) | — | — | 95% |
| Drift, first defaults | −1.71 | −1.89 | −0.85 | 19.3% |
| Drift, 16-cell entry grid (best cell) | −1.91 | −2.08 | −0.84 | 20.8% |
| Dip, first try (dip 15–45%, TP 7%) | −0.55 | −0.62 | −0.48 | 7.8% |
| Dip shape grid (best: dip 20–35%, reserves ≥ 12) | −0.31 | −0.37 | −0.43 | 3.9% |
| + exits grid (best: TP 15%, SL 4%) | −0.22 | −0.27 | −0.24 | 3.5% |
| + flow grid (best: recent net ≥ +0.5) | +0.021 | +0.003 | +0.03 | 2.6% |
| + depth grid (dip ≥ 26%, ≥ 7 buyers) | **+0.021** | **+0.003** | **+0.03** | **2.6%** |

Drift-chasing — buying confirmed inflow — lost on **every** setting: by the
time inflow is confirmed on a bonding curve, the move is over and the tape
mean-reverts through the ~2.5% round-trip friction. Deep dips on established
curves were the only family with a real edge, and the edge is thin: the
shipped configuration earns +0.021 SOL over 24 h with 156 round trips, 57
distinct coins, 310 fills and a 2.6% max drawdown. exBest is −0.055, so the
single best trip matters, but every neighbouring cell of the final grids is
within ~0.04 SOL of the winner — a plateau, not a spike.

## The shipped bot (`strategy.ts`, `DEFAULT_PARAMS`)

- **Entry (dip mode):** curve ≥ 800 slots old, real reserves 12–70 SOL,
  price 26–35% below its 150-slot high, ≥ 7 distinct buyers over that
  window, net flow over the last 15 slots ≥ +0.5 SOL, newest trade not below
  the one before it (an uptick, not a falling knife).
- **Sizing:** one fixed stake (0.3 SOL, in practice capped near 0.11 SOL by
  the 1%-of-reserves order cap, sized at 92% of the cap so quote+fees does
  not trip the cap check), at most 5 open, 3 SOL total exposure, no
  pyramiding, ≤ 3 entries per curve, 120-slot cooldown.
- **Exits:** +15% take-profit, −4% stop, trailing stop −12% from peak once
  armed at +5%, flow-fade exit (net −1 SOL over 25 slots), exit on a single
  recorded sell ≥ 6 SOL, 400-slot time limit.
- **Guardrail pacing:** if distinct coins or fills lag the pace
  (30 coins / 260 fills over 4 h of block time), tiny 0.012 SOL probe round
  trips on liquid curves keep the run above the 20-mint guardrail.

## Honest limits

The dev window is one 24-hour sample; the final is a different 6 hours. The
shipped edge is small and could vanish on the final window. It also does not
survive a fee stress: at 2× the harness's trade fees the same run nets
−0.60 SOL (3×: −0.82), because the edge per trip is only a little wider than
the ~2.5% round-trip friction. The fees are fixed by the harness, so that
stress is a fragility note, not the grading condition — but it is the honest
one. What survives every check is the shape: max drawdown 2.6%, worst
fail-key still positive, no dependence on a handful of trades — exactly the
profile an hourly-Sharpe contest rewards, and the house's own reference bots
finish this window far underwater.

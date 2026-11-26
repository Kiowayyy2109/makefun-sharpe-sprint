// Shared scoring for the dev-window tools: runs a parameter set across four
// failed-tx keys on the kit's local engine port (tools/sim.ts, the kit's own
// file) and summarises robustness — mean and worst net, the net without the
// single best trip (exBest, so one lucky coin cannot carry a setting), the
// guardrail counts, and an HOURLY SHARPE PROXY: each closed trip's PnL is
// bucketed into the slice of the window it closed in, and the Sharpe of
// those 24 bucket returns is computed. The final window is scored on hourly
// Sharpe of the marked equity curve, which this only approximates — but a
// parameter set that cannot produce a decent trip-bucket Sharpe has no
// business near the real thing.

import { createStrategy, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate, type SimResult } from './sim.ts';

const dsCache = new Map<string, ReturnType<typeof loadDataset>>();
const helloCache = new Map<string, ReturnType<typeof makeHello>>();

function ctx(kit: string) {
  let ds = dsCache.get(kit);
  if (ds === undefined) {
    ds = loadDataset(kit);
    dsCache.set(kit, ds);
    helloCache.set(kit, makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256)));
  }
  return { ds, hello: helloCache.get(kit)! };
}

export function hourlySharpe(r: SimResult): number {
  if (r.trips.length === 0) return 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of r.trips) {
    if (t.close < lo) lo = t.close;
    if (t.close > hi) hi = t.close;
  }
  const span = Math.max(hi - lo, 1);
  const buckets = new Array<number>(24).fill(0);
  for (const t of r.trips) {
    const idx = Math.min(23, Math.floor(((t.close - lo) / span) * 24));
    buckets[idx]! += Number(t.pnl) / 1e9;
  }
  const mean = buckets.reduce((a, b) => a + b, 0) / buckets.length;
  const varSum = buckets.reduce((a, b) => a + (b - mean) ** 2, 0) / buckets.length;
  const sd = Math.sqrt(varSum);
  return sd === 0 ? 0 : mean / sd;
}

export interface Score {
  meanNet: number;
  worst: number;
  meanSharpe: number;
  exBest: number;
  fills: number;
  coins: number;
  dd: number;
  trips: number;
  wins: number;
}

export function scoreAcrossKeys(kit: string, p: Params): Score {
  const { ds, hello } = ctx(kit);
  const keys = [11n, 22n, 33n, 44n];
  let netSum = 0;
  let worst = Infinity;
  let sharpeSum = 0;
  let exBestSum = 0;
  let fills = Infinity;
  let coins = Infinity;
  let dd = 0;
  let trips = 0;
  let wins = 0;
  for (const failKey of keys) {
    const r = simulate(ds, hello, createStrategy(p), { failKey });
    const pnl = r.trips.map((t) => Number(t.pnl) / 1e9).sort((a, b) => b - a);
    const net = Number(r.netPnl) / 1e9;
    netSum += net;
    worst = Math.min(worst, net);
    sharpeSum += hourlySharpe(r);
    exBestSum += net - (pnl[0] ?? 0);
    fills = Math.min(fills, r.fills);
    coins = Math.min(coins, r.mints);
    dd = Math.max(dd, r.maxDrawdown);
    trips = r.trips.length;
    wins = r.trips.filter((t) => t.pnl > 0n).length;
  }
  return {
    meanNet: netSum / keys.length,
    worst,
    meanSharpe: sharpeSum / keys.length,
    exBest: exBestSum / keys.length,
    fills,
    coins,
    dd,
    trips,
    wins,
  };
}

export function runOnce(kit: string, p: Params): SimResult {
  const { ds, hello } = ctx(kit);
  return simulate(ds, hello, createStrategy(p));
}

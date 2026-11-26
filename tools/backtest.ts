// Offline backtest of strategy.ts on the kit's dev window.
//
//   node tools/backtest.ts <kit dir> ['{"stakeSol":0.4}'] [--trips]
//
// Prints the four-key robustness score (see tools/score.ts) plus one
// default-key run with its reject reasons; --trips lists every round trip.

import { DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { runOnce, scoreAcrossKeys } from './score.ts';

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/backtest.ts <kit dir> [params json] [--trips]');
  process.exit(2);
}
const overrides = process.argv[3] !== undefined && process.argv[3].startsWith('{') ? (JSON.parse(process.argv[3]) as Partial<Params>) : {};
const params = { ...DEFAULT_PARAMS, ...overrides };
const s = scoreAcrossKeys(kit, params);
console.log(
  `meanNet ${s.meanNet.toFixed(3)} SOL  worst ${s.worst.toFixed(3)}  hourlySharpeProxy ${s.meanSharpe.toFixed(2)}  exBest ${s.exBest.toFixed(3)}  fills ${s.fills}  coins ${s.coins}  trips ${s.trips}  wins ${s.wins}  maxDD ${(s.dd * 100).toFixed(2)}%`,
);
const r0 = runOnce(kit, params);
console.log(`single-run (default key): net ${(Number(r0.netPnl) / 1e9).toFixed(3)} SOL  rejected ${r0.rejected} ${JSON.stringify(r0.rejectReasons)}  failed ${r0.failed}`);
if (process.argv.includes('--trips')) {
  for (const t of r0.trips) console.log(t.mint, t.open, t.close - t.open, (Number(t.pnl) / 1e9).toFixed(6));
}

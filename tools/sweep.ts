// Grid sweep of strategy parameters on the dev window.
//
//   node tools/sweep.ts <kit dir> '<base params json>' '<grid json: {"key":[v1,v2],...}>' [top N]
//
// Ranks by the hourly-Sharpe proxy first (that is what the final window
// scores), with mean net, worst-key net and exBest beside it so a Sharpe
// built on one lucky coin or one lucky fail-key draw stands out. Settings
// that miss the guardrails (200 fills / 20 coins) are marked, not hidden.

import { DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { scoreAcrossKeys } from './score.ts';

const [kit, baseJson, gridJson, topArg] = process.argv.slice(2);
if (kit === undefined || gridJson === undefined) {
  console.error("usage: node tools/sweep.ts <kit dir> '<base json>' '<grid json>' [top]");
  process.exit(2);
}
const base = { ...DEFAULT_PARAMS, ...(JSON.parse(baseJson ?? '{}') as Partial<Params>) };
const grid = JSON.parse(gridJson) as Record<string, unknown[]>;
const keys = Object.keys(grid);
const combos: Record<string, unknown>[] = [{}];
for (const k of keys) {
  const next: Record<string, unknown>[] = [];
  for (const c of combos) for (const v of grid[k]!) next.push({ ...c, [k]: v });
  combos.splice(0, combos.length, ...next);
}
const rows = combos.map((c) => ({ c, s: scoreAcrossKeys(kit, { ...base, ...c } as Params) }));
rows.sort((a, b) => b.s.meanSharpe - a.s.meanSharpe || b.s.meanNet - a.s.meanNet);
for (const { c, s } of rows.slice(0, Number(topArg ?? 25))) {
  const guard = s.fills >= 200 && s.coins >= 20 ? 'ok' : 'GUARDRAIL-MISS';
  console.log(
    `sharpe ${s.meanSharpe.toFixed(2)} meanNet ${s.meanNet.toFixed(3)} worst ${s.worst.toFixed(3)} exBest ${s.exBest.toFixed(3)} fills ${s.fills} coins ${s.coins} trips ${s.trips} wins ${s.wins} dd ${(s.dd * 100).toFixed(1)}% ${guard} ${JSON.stringify(c)}`,
  );
}

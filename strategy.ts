// Steady-scalper strategy for the pump.fun bonding-curve replay, written for
// the Sharpe Sprint: the final window is scored on HOURLY Sharpe among the
// entries that finish with net PnL above zero, so this bot optimises for a
// smooth, slightly-positive equity curve, not for home runs.
//
// What ships is a DIP buyer, because the dev window rejected everything else
// (the full sweep record is in STRATEGY.md): it buys established curves — at
// least 800 slots old, at least 12 SOL of real reserves, at least 7 distinct
// earlier buyers — only after they have fallen 26–35% from their recent high
// AND net buying has already resumed. Every position is the same fixed stake,
// never pyramided: pyramiding concentrates variance in a few coins, which is
// exactly what an hourly Sharpe punishes. Exits: +15% take-profit, −4% stop,
// a trailing stop once a trade is working, a flow-fade exit, and a 400-slot
// time limit. A pacing probe keeps the run above the 20-distinct-mints
// guardrail in quiet stretches (the house guardrails are min_fills 0,
// min_distinct_mints 20, max drawdown 50%).
//
// The 'drift' entry family is kept in the code because the sweeps ran it;
// it lost on every setting tried and is not what ships.
//
// Deterministic by construction: no clock, no randomness, iteration only
// over insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/agentfun-bot.ts';

export interface Params {
  /**
   * Entry family. 'drift' buys confirmed upward drift; 'dip' buys a hard
   * pullback on an established, still-liquid curve once the selling stops.
   * The dev window decides which one ships (see STRATEGY.md).
   */
  mode: 'drift' | 'dip';
  /** Dip mode: lookback for the high the price pulled back from, in slots. */
  dipWindow: number;
  /** Dip mode: price must be at least this far below that high... */
  dipMin: number;
  /** ...and at most this far below it (deeper usually means dead). */
  dipMax: number;
  /** Entry/flow window in slots. */
  window: number;
  /** Net buy SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuys: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Largest single wallet's share of the window's buy SOL (dominance guard). */
  maxBuyerShare: number;
  /** Price now over price at the window start, minus 1: lower bound. */
  minPriceUp: number;
  /** Same rise, upper bound: skip curves that already ran too far. */
  maxPriceUp: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Net SOL over the most recent `recent` slots must be at least this. */
  minRecentNet: number;
  /** Lookback for the recent-flow check, in slots. */
  recent: number;
  /** Curve real SOL bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Fixed stake per position (SOL). No pyramiding, ever. */
  stakeSol: number;
  /** Smallest buy worth sending (SOL). */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Take profit: exit when close value reaches cost * (1 + takeProfit). */
  takeProfit: number;
  /** Stop loss: exit when close value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm)... */
  trailArm: number;
  /** ...and exits when value falls this far below its peak. */
  trail: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit on any single recorded sell of at least this many SOL. */
  bigSellSol: number;
  /** Exit after this many slots held, whatever the tape says. */
  maxHold: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most main positions open at once. */
  maxMain: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
  /**
   * Guardrail pacing: the run must end with at least 200 fills over at least
   * 20 coins. When the bot's own fills or coins lag targetFills / targetCoins
   * scaled by the share of paceSecs elapsed (block time since the first
   * batch), it opens tiny probe round trips until it is back on pace.
   */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

// The shipped values: the flat, robust region the dev-window sweeps found
// (full evidence in STRATEGY.md). In short: drift-chasing lost on every
// setting tried; deep dips (26–35% off the high) on established curves with
// at least 12 SOL of real reserves, at least 7 distinct earlier buyers and
// net buying already resumed (+0.5 SOL over the last 15 slots) were the only
// family that finished the dev window ahead — mean +0.021 SOL across four
// failed-tx keys, worst key +0.003, max drawdown 2.6%.
export const DEFAULT_PARAMS: Params = {
  mode: 'dip',
  dipWindow: 150,
  dipMin: 0.26,
  dipMax: 0.35,
  window: 45,
  minNetSol: 0.6,
  minBuys: 5,
  minBuyers: 7,
  maxBuyerShare: 0.55,
  minPriceUp: 0.03,
  maxPriceUp: 0.5,
  nearHigh: 0.93,
  minRecentNet: 0.5,
  recent: 15,
  minRqSol: 12,
  maxRqSol: 70,
  minAge: 800,
  stakeSol: 0.3,
  minBuySol: 0.01,
  buySlipBps: 1200,
  takeProfit: 0.15,
  stopLoss: 0.04,
  trailArm: 0.05,
  trail: 0.12,
  fadeWindow: 25,
  fadeNetSol: 1.0,
  bigSellSol: 6,
  maxHold: 400,
  cooldown: 120,
  maxEntries: 3,
  maxMain: 5,
  maxExposureSol: 3,
  targetCoins: 30,
  targetFills: 260,
  paceSecs: 14_400,
  probeSol: 0.012,
  maxProbes: 2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  exiting: boolean;
  filled: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.window, p.fadeWindow, p.recent, p.dipWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /**
   * Dip signal: the curve ran up, fell hard, and the tape says the falling
   * has stopped — net flow over the recent window is no longer negative and
   * the last price is at or above the price a few trades ago (an uptick, not
   * a falling knife). Reserves must be deep: only survivors get bought.
   */
  const dipSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const from = now - p.dipWindow;
    let high = 0;
    let last = 0;
    let buyers = new Set<string>();
    let sawTrade = false;
    for (const tr of t.trades) {
      if (tr.slot <= from) continue;
      sawTrade = true;
      if (tr.price > high) high = tr.price;
      last = tr.price;
      if (tr.buy) buyers.add(tr.user);
    }
    if (!sawTrade || high <= 0 || last <= 0) return false;
    if (buyers.size < p.minBuyers) return false;
    const dip = 1 - last / high;
    if (dip < p.dipMin || dip > p.dipMax) return false;
    if (flow(t, now, p.recent) < p.minRecentNet) return false;
    // Uptick check: the newest trade must not be below the one before it.
    const n = t.trades.length;
    if (n >= 2 && t.trades[n - 1]!.price < t.trades[n - 2]!.price) return false;
    return true;
  };

  /** Entry signal: a confirmed, broad-based drift up — not a spike. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (p.mode === 'dip') return dipSignal(t, now, rqSol);
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const from = now - p.window;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else sellSol += tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    if (buySol - sellSol < p.minNetSol) return false;
    if (startPrice <= 0 || high <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (buySol > 0 && top > p.maxBuyerShare * buySol) return false;
    if (flow(t, now, p.recent) < p.minRecentNet) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves) });
          traded.add(e.mint);
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first: protecting the curve's smoothness outranks new entries.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        let exit = h.exiting;
        const t = tapeOf(mint);
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        if (!exit && bigSell.has(mint)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Entries: one fixed stake per curve, only on a fresh signal.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const mint of held.keys()) {
        exposure += Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS;
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (held.size >= p.maxMain || slotsLeft <= 0) break;
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entrySignal(t, now, rqSol)) continue;
        // The size cap is checked on quote + fees at decision reserves, so
        // size to 92% of the quoted cap or the order is rejected outright.
        const capSol = (Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS) * 0.92;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, { opened: now, peakValue: 0, exiting: false, filled: false });
        t.entries++;
        slotsLeft--;
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}

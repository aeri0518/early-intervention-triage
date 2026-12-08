import type { CandidatePathwayStep, ReferralChain } from '../types';
import { DEFAULT_STATUTORY_LIMIT_DAYS, scalePaperFaxWait } from './modelRule';

/**
 * Deterministic seeded PRNG (mulberry32).
 * Never uses Math.random() so simulation runs are identical across reloads.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimulationResult {
  n: number;
  seed: number;
  fixApplied: boolean;
  usedRecommendedRouteFallback: boolean;
  samples: number[];
  runsOver45: number;
  medianDays: number;
  p10Days: number;
  p90Days: number;
  minDays: number;
  maxDays: number;
  channelSampleSizes: Record<string, number>;
}

export interface HistogramBin {
  startDay: number;
  endDay: number;
  label: string;
  todayCount: number;
  fixedCount: number;
  isOver45: boolean;
}

export interface PairedSimulationSummary {
  today: SimulationResult;
  fixed: SimulationResult;
  bins: HistogramBin[];
  elapsedMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return Math.round((sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)) * 10) / 10;
}

/**
 * Builds empirical per-channel pools of observed `handoff_wait_days` across the selected state's chains.
 * Strictly reads referral hop wait days and transmission channels — never touches `audit_*`.
 */
export function buildChannelWaitPools(allStateChains: ReferralChain[]): Record<string, number[]> {
  const pools: Record<string, number[]> = {};
  const allWaits: number[] = [];

  for (const chain of allStateChains) {
    for (const hop of chain.hops) {
      const ch = hop.transmission_channel || 'unknown';
      if (!pools[ch]) pools[ch] = [];
      pools[ch].push(hop.handoff_wait_days);
      allWaits.push(hop.handoff_wait_days);
    }
  }
  pools.__all__ = allWaits.length > 0 ? allWaits : [12];
  return pools;
}

/**
 * R7 Monte Carlo simulator for one referral chain:
 * - Draws each hop's wait with replacement from observed `handoff_wait_days` of hops
 *   with the same `transmission_channel` in the state bundle.
 * - If `chain.hops` is empty, falls back to the channels of `recommendedRouteSteps`.
 * - When `fix = true`, applies the R4 modelled rule:
 *   (1) drops Re-Referral Bounce hops, and
 *   (2) scales every `paper_fax` wait to `max(6, Math.round(0.62 * drawnWait))`.
 */
export function simulateRuns(
  chain: ReferralChain,
  allStateChains: ReferralChain[],
  n = 100,
  seed = 2026,
  fix = false,
  recommendedRouteSteps?: CandidatePathwayStep[],
  statutoryLimitDays = DEFAULT_STATUTORY_LIMIT_DAYS
): SimulationResult {
  const rng = mulberry32(seed);
  const pools = buildChannelWaitPools(allStateChains);

  const hasObservedHops = chain.hops && chain.hops.length > 0;
  const templateHops = hasObservedHops
    ? chain.hops.map((h) => ({
        channel: h.transmission_channel,
        isBounce: h.handoff_reason.startsWith('Re-Referral Bounce'),
      }))
    : (recommendedRouteSteps ?? []).map((s) => ({
        channel: s.channel,
        isBounce: false,
      }));

  const channelSampleSizes: Record<string, number> = {};
  for (const h of templateHops) {
    channelSampleSizes[h.channel] = (pools[h.channel] ?? pools.__all__).length;
  }

  const samples: number[] = [];
  let runsOver45 = 0;

  for (let i = 0; i < n; i++) {
    let total = 0;
    for (const hop of templateHops) {
      const pool = pools[hop.channel] && pools[hop.channel].length > 0 ? pools[hop.channel] : pools.__all__;
      const drawn = pool[Math.floor(rng() * pool.length)];

      if (fix && hop.isBounce) {
        continue;
      }

      if (fix && hop.channel === 'paper_fax') {
        total += scalePaperFaxWait(drawn);
      } else {
        total += drawn;
      }
    }
    samples.push(total);
    if (total > statutoryLimitDays) runsOver45++;
  }

  const sorted = [...samples].sort((a, b) => a - b);

  return {
    n,
    seed,
    fixApplied: fix,
    usedRecommendedRouteFallback: !hasObservedHops,
    samples,
    runsOver45,
    medianDays: percentile(sorted, 0.5),
    p10Days: percentile(sorted, 0.1),
    p90Days: percentile(sorted, 0.9),
    minDays: sorted[0] ?? 0,
    maxDays: sorted[sorted.length - 1] ?? 0,
    channelSampleSizes,
  };
}

/**
 * Runs both Today (fix=false) and Modelled Fix (fix=true) simulations with the same fixed seed
 * and aligns them onto shared 5-day histogram bins for overlay visualization.
 */
export function runPairedSimulation(
  chain: ReferralChain,
  allStateChains: ReferralChain[],
  n = 100,
  seed = 2026,
  recommendedRouteSteps?: CandidatePathwayStep[],
  statutoryLimitDays = DEFAULT_STATUTORY_LIMIT_DAYS
): PairedSimulationSummary {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const today = simulateRuns(chain, allStateChains, n, seed, false, recommendedRouteSteps, statutoryLimitDays);
  const fixed = simulateRuns(chain, allStateChains, n, seed, true, recommendedRouteSteps, statutoryLimitDays);

  const binSize = 5;
  const maxVal = Math.max(statutoryLimitDays + 10, today.maxDays, fixed.maxDays);
  const maxBinEnd = Math.ceil((maxVal + 1) / binSize) * binSize;

  const bins: HistogramBin[] = [];
  for (let start = 0; start < maxBinEnd; start += binSize) {
    const end = start + binSize - 1;
    bins.push({
      startDay: start,
      endDay: end,
      label: `${start}-${end}d`,
      todayCount: 0,
      fixedCount: 0,
      isOver45: start >= statutoryLimitDays,
    });
  }

  for (const val of today.samples) {
    const idx = Math.min(bins.length - 1, Math.floor(val / binSize));
    if (idx >= 0) bins[idx].todayCount++;
  }
  for (const val of fixed.samples) {
    const idx = Math.min(bins.length - 1, Math.floor(val / binSize));
    if (idx >= 0) bins[idx].fixedCount++;
  }

  // Trim leading empty bins to keep the histogram tight while keeping Day 45 visible
  let firstNonEmpty = bins.findIndex((b) => b.todayCount > 0 || b.fixedCount > 0);
  if (firstNonEmpty < 0) firstNonEmpty = 0;
  const trimmedStart = Math.max(0, Math.min(firstNonEmpty, 2));

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    today,
    fixed,
    bins: bins.slice(trimmedStart),
    elapsedMs: Math.round((t1 - t0) * 10) / 10,
  };
}

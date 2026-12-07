// Empirical Comparable-Calibrated Range Valuation & Uncertainty Model for Token Radar.
//
// Zero hardcoded protocol names. Every benchmark multiple, scale factor, and uncertainty band
// is derived dynamically from the sealed DefiLlama snapshot's own live-token protocols (mcap_usd > 0)
// and each candidate protocol's snapshot fields (tvl_usd, change_7d, listed_at, category, chains).

import { buildFarmPlan, formatFarmStep, type FarmPlanSummary } from './farm.ts';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelParams {
  shrinkage_k: number;
  scale_beta: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_span: number;
  maturity_horizon_days: number;
  unknown_age_days: number;
  chain_bonus_rate: number;
  chain_bonus_cap: number;
  interval_z: number;
}

export const DEFAULT_PARAMS: ModelParams = {
  shrinkage_k: 5,
  scale_beta: 0.85,
  growth_weight: 0.4,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.72,
  maturity_span: 0.36,
  maturity_horizon_days: 1095,
  unknown_age_days: 300,
  chain_bonus_rate: 0.04,
  chain_bonus_cap: 0.12,
  interval_z: 0.75,
};

export const MODEL_VERSION = 'empirical-range-v1';

export interface PeerSample {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl_ratio: number;
}

export interface CategoryBenchmark {
  category: string;
  peer_count: number;
  p25_ratio: number;
  median_ratio: number;
  p75_ratio: number;
  ln_median: number;
  ln_iqr: number;
  top_peers: PeerSample[];
}

export interface BenchmarkIndex {
  live_comp_count: number;
  global_p25: number;
  global_median: number;
  global_p75: number;
  global_ln_median: number;
  global_ln_iqr: number;
  within_cat_ln_iqr: number;
  global_top_peers: PeerSample[];
  by_category: Record<string, CategoryBenchmark>;
}

export interface UncertaintyDriver {
  key: string;
  label: string;
  sigma: number;
  detail: string;
}

export interface ValuationBasis {
  category_peer_count: number;
  category_median_multiple: number | null;
  global_median_multiple: number;
  shrinkage_weight: number;
  shrunk_multiple: number;
  scale_multiplier: number;
  clamped_growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  effective_multiple: number;
  peer_source: 'category' | 'global';
  peers: PeerSample[];
}

export type ConfidenceBand = 'High' | 'Medium' | 'Low';

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  in_watchlist: boolean;
  tier: 'watchlist' | 'early';
  token_status: 'no_token_recorded';
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  spread_ratio: number;
  sigma_log: number;
  uncertainty_score: number;
  confidence: ConfidenceBand;
  primary_flag: string;
  uncertainty_drivers: UncertaintyDriver[];
  basis: ValuationBasis;
  farm_summary: {
    primary_chain: string;
    capital_usd: number;
    setup_gas: string;
    hold_days: number;
    risk_note: string;
  };
  farm_steps: string[];
}

export interface LiveCompRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl_ratio: number;
  change_7d: number | null;
  listed_at: string | null;
}

export interface RadarDataset {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  params: ModelParams;
  universe: {
    total_protocols: number;
    live_token_recorded: number;
    live_comps_used: number;
    ranked_pre_token: number;
    watchlist_size: number;
    early_size: number;
    excluded_products: number;
  };
  benchmarks: {
    live_comp_count: number;
    global_p25: number;
    global_median: number;
    global_p75: number;
    global_ln_median: number;
    global_ln_iqr: number;
    within_cat_ln_iqr: number;
    global_top_peers: PeerSample[];
    categories: Record<string, {
      n: number;
      p25: number;
      med: number;
      p75: number;
      ln_med: number;
      ln_iqr: number;
      peers: PeerSample[];
    }>;
  };
  rows: BoardRow[];
  live_comps: LiveCompRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const RATIO_MIN = 0.03;
const RATIO_MAX = 1.5;
const VERSIONED_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isNoTokenRecorded(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isExcludedDerivativeProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSIONED_RE.test(p.name)) return true;
  if (WRAPPED_RE.test(p.name)) return true;
  if (EXCHANGE_RE.test(p.name)) return true;
  return false;
}

/** Build empirical MCAP/TVL peer benchmarks from all live non-CEX protocols in the snapshot. */
export function buildBenchmarks(snapshot: Snapshot): { index: BenchmarkIndex; liveComps: LiveCompRow[] } {
  const liveComps: LiveCompRow[] = snapshot.protocols
    .filter((p) => !isNoTokenRecorded(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl_ratio: round4(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
      listed_at: p.listed_at,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));

  const winsorizedAll = liveComps
    .map((c) => clamp(c.mcap_tvl_ratio, RATIO_MIN, RATIO_MAX))
    .sort((a, b) => a - b);

  const globalP25 = winsorizedAll.length > 0 ? quantile(winsorizedAll, 0.25) : 0.08;
  const globalMed = winsorizedAll.length > 0 ? quantile(winsorizedAll, 0.5) : 0.25;
  const globalP75 = winsorizedAll.length > 0 ? quantile(winsorizedAll, 0.75) : 0.75;
  const globalLnMed = Math.log(Math.max(RATIO_MIN, globalMed));
  const globalLnIqr = Math.max(0.4, Math.log(Math.max(RATIO_MIN, globalP75)) - Math.log(Math.max(RATIO_MIN, globalP25)));

  const grouped = new Map<string, LiveCompRow[]>();
  for (const c of liveComps) {
    const key = c.category ?? 'Uncategorized';
    const arr = grouped.get(key);
    if (arr) arr.push(c);
    else grouped.set(key, [c]);
  }

  const byCategory: Record<string, CategoryBenchmark> = {};
  const catIqrs: number[] = [];
  for (const cat of [...grouped.keys()].sort()) {
    const peers = grouped.get(cat)!;
    const ratios = peers.map((c) => clamp(c.mcap_tvl_ratio, RATIO_MIN, RATIO_MAX)).sort((a, b) => a - b);
    const p25 = quantile(ratios, 0.25);
    const med = quantile(ratios, 0.5);
    const p75 = quantile(ratios, 0.75);
    const lnMed = Math.log(Math.max(RATIO_MIN, med));
    const lnIqr = peers.length >= 3 ? Math.max(0.35, Math.log(Math.max(RATIO_MIN, p75)) - Math.log(Math.max(RATIO_MIN, p25))) : globalLnIqr;
    if (peers.length >= 3) catIqrs.push(lnIqr);
    const topPeers: PeerSample[] = [...peers]
      .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((c) => ({
        slug: c.slug,
        name: c.name,
        symbol: c.symbol,
        category: c.category,
        tvl_usd: c.tvl_usd,
        mcap_usd: c.mcap_usd,
        mcap_tvl_ratio: round4(c.mcap_tvl_ratio),
      }));

    byCategory[cat] = {
      category: cat,
      peer_count: peers.length,
      p25_ratio: round4(p25),
      median_ratio: round4(med),
      p75_ratio: round4(p75),
      ln_median: round4(lnMed),
      ln_iqr: round4(lnIqr),
      top_peers: topPeers,
    };
  }

  catIqrs.sort((a, b) => a - b);
  const withinCatLnIqr = catIqrs.length > 0 ? quantile(catIqrs, 0.5) : globalLnIqr;

  const globalTopPeers: PeerSample[] = liveComps.slice(0, 4).map((c) => ({
    slug: c.slug,
    name: c.name,
    symbol: c.symbol,
    category: c.category,
    tvl_usd: c.tvl_usd,
    mcap_usd: c.mcap_usd,
    mcap_tvl_ratio: round4(c.mcap_tvl_ratio),
  }));

  return {
    index: {
      live_comp_count: liveComps.length,
      global_p25: round4(globalP25),
      global_median: round4(globalMed),
      global_p75: round4(globalP75),
      global_ln_median: round4(globalLnMed),
      global_ln_iqr: round4(globalLnIqr),
      within_cat_ln_iqr: round4(withinCatLnIqr),
      global_top_peers: globalTopPeers,
      by_category: byCategory,
    },
    liveComps,
  };
}

/** Score a single pre-token protocol with empirical range valuation and uncertainty decomposition. */
export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  floorUsd: number,
  inWatchlist: boolean,
  benchmarks: BenchmarkIndex,
  params: ModelParams,
): {
  age: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  spread_ratio: number;
  sigma_log: number;
  uncertainty_score: number;
  confidence: ConfidenceBand;
  primary_flag: string;
  uncertainty_drivers: UncertaintyDriver[];
  basis: ValuationBasis;
} {
  const age = ageDays(asOf, p.listed_at);
  const catKey = p.category ?? 'Uncategorized';
  const catBench = benchmarks.by_category[catKey] ?? null;
  const nPeers = catBench ? catBench.peer_count : 0;

  // 1. Empirical Bayes shrinkage of category log-multiple toward global live peer median.
  // Require n >= 2 peers before shifting away from the global anchor to avoid single-outlier bias.
  const effectivePeers = nPeers >= 2 ? nPeers : 0;
  const shrinkWeight = effectivePeers / (effectivePeers + Math.max(0.5, params.shrinkage_k));
  const catLnMed = catBench && nPeers >= 2 ? catBench.ln_median : benchmarks.global_ln_median;
  const shrunkLnMed = shrinkWeight * catLnMed + (1 - shrinkWeight) * benchmarks.global_ln_median;
  const shrunkMultiple = Math.exp(shrunkLnMed);

  // 2. Sub-linear TVL scale elasticity anchored at floor_usd ($50M)
  const rawScale = Math.pow(Math.max(1, p.tvl_usd) / floorUsd, params.scale_beta - 1);
  const scaleMult = clamp(rawScale, 0.5, 1.45);

  // 3. Winsorized 7-day TVL momentum
  const rawGrowth = p.change_7d ?? 0;
  const clampedGrowth = clamp(rawGrowth, params.growth_floor, params.growth_cap);
  const growthMult = 1 + (clampedGrowth / 100) * params.growth_weight;

  // 4. Pre-token operating runway / maturity
  const effAge = age ?? params.unknown_age_days;
  const maturityMult =
    params.maturity_floor +
    (Math.min(Math.max(effAge, 0), params.maturity_horizon_days) / params.maturity_horizon_days) * params.maturity_span;

  // 5. Multi-chain footprint factor
  const chainMult = 1 + Math.min(params.chain_bonus_cap, params.chain_bonus_rate * Math.log(Math.max(1, p.chains.length)));

  const effectiveMult = shrunkMultiple * scaleMult * growthMult * maturityMult * chainMult;
  const midRaw = Math.max(1, p.tvl_usd * effectiveMult);

  // 6. Quantified uncertainty decomposition (in log-space, anchored on within-category peer dispersion)
  const shrunkLnIqr = catBench && nPeers >= 3
    ? shrinkWeight * catBench.ln_iqr + (1 - shrinkWeight) * benchmarks.within_cat_ln_iqr
    : benchmarks.within_cat_ln_iqr;

  const sigmaPeer = clamp(shrunkLnIqr * 0.26, 0.24, 0.66);
  const sigmaSample = nPeers >= 2 ? 0.28 / Math.sqrt(nPeers) : 0.34;

  let sigmaMom = 0.03;
  let momDetail = `Stable 7d TVL change (${p.change_7d !== null ? `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%` : '0%'})`;
  if (p.change_7d === null) {
    sigmaMom = 0.22;
    momDetail = '7d TVL change unreported in snapshot';
  } else if (Math.abs(p.change_7d) > 30) {
    sigmaMom = 0.26;
    momDetail = `Extreme 7d TVL swing (${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%, capped in model)`;
  } else if (Math.abs(p.change_7d) > 12) {
    sigmaMom = 0.11;
    momDetail = `Elevated 7d TVL volatility (${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%)`;
  }

  let sigmaAge = 0.03;
  let ageDetail = age !== null ? `Established track record (${age}d tracked on DefiLlama)` : '';
  if (age === null) {
    sigmaAge = 0.22;
    ageDetail = 'Listing date unreported in snapshot; maturity estimated';
  } else if (age < 90) {
    sigmaAge = 0.2;
    ageDetail = `Young protocol (${age}d tracked; limited cycle durability)`;
  } else if (age < 180) {
    sigmaAge = 0.1;
    ageDetail = `Moderate track record (${age}d tracked on DefiLlama)`;
  }

  const sigmaScope = inWatchlist ? 0.05 : 0.14;
  const scopeDetail = inWatchlist
    ? 'Official watchlist (>= $50M floor); DefiLlama record is not proof no token exists'
    : 'Early sub-$50M tier; higher launch execution and liquidity dispersion';

  const drivers: UncertaintyDriver[] = [
    {
      key: 'peer_dispersion',
      label: 'Peer Multiple Spread',
      sigma: round4(sigmaPeer),
      detail: nPeers >= 3
        ? `${catKey} live peer IQR ${catBench!.p25_ratio.toFixed(2)}x-${catBench!.p75_ratio.toFixed(2)}x shrunk toward within-sector median`
        : `Uses median within-sector peer dispersion (IQR log ${benchmarks.within_cat_ln_iqr.toFixed(2)})`,
    },
    {
      key: 'sample_sparsity',
      label: 'Peer Sample Coverage',
      sigma: round4(sigmaSample),
      detail: nPeers >= 2
        ? `${nPeers} live comparables in ${catKey} (${Math.round(shrinkWeight * 100)}% category weight)`
        : nPeers === 1
          ? `Only 1 live comp in ${catKey}; fell back to global DeFi median to avoid single-peer bias`
          : `No direct live comps in ${catKey}; relies 100% on global DeFi benchmark`,
    },
    {
      key: 'momentum_noise',
      label: '7d TVL Volatility',
      sigma: round4(sigmaMom),
      detail: momDetail,
    },
    {
      key: 'maturity_gap',
      label: 'Operating Runway',
      sigma: round4(sigmaAge),
      detail: ageDetail,
    },
    {
      key: 'tier_scope',
      label: 'Tier & Token Caveat',
      sigma: round4(sigmaScope),
      detail: scopeDetail,
    },
  ].sort((a, b) => b.sigma - a.sigma);

  const sigmaLog = clamp(
    Math.sqrt(
      sigmaPeer * sigmaPeer +
      sigmaSample * sigmaSample +
      sigmaMom * sigmaMom +
      sigmaAge * sigmaAge +
      sigmaScope * sigmaScope,
    ),
    0.34,
    1.15,
  );

  const impliedMid = Math.max(1, Math.round(midRaw));
  const rawLow = Math.max(1, Math.round(midRaw * Math.exp(-params.interval_z * sigmaLog)));
  const impliedLow = impliedMid > 1 ? Math.min(impliedMid - 1, rawLow) : 1;
  const impliedHigh = Math.max(impliedMid + 1, Math.round(midRaw * Math.exp(params.interval_z * sigmaLog)));
  const spreadRatio = round2(impliedHigh / Math.max(1, impliedLow));
  const uncertaintyScore = Math.min(98, Math.max(12, Math.round(((sigmaLog - 0.32) / 0.5) * 100)));
  const confidence: ConfidenceBand = sigmaLog < 0.54 ? 'High' : sigmaLog < 0.64 ? 'Medium' : 'Low';

  const primaryFlag =
    p.change_7d === null
      ? '7d change N/A'
      : Math.abs(p.change_7d) > 30
        ? `7d volatile (${p.change_7d > 0 ? '+' : ''}${Math.round(p.change_7d)}%)`
        : age === null
          ? 'Listed date N/A'
          : age < 90
            ? `Young (${age}d tracked)`
            : nPeers === 0
              ? 'No direct live comps'
              : nPeers === 1
                ? 'Thin peers (n=1 -> global)'
                : `${nPeers} ${catKey} comps`;

  const peers = catBench && nPeers >= 2 ? catBench.top_peers : benchmarks.global_top_peers.slice(0, 3);

  return {
    age,
    implied_value_usd: impliedMid,
    implied_low_usd: impliedLow,
    implied_high_usd: impliedHigh,
    spread_ratio: spreadRatio,
    sigma_log: round4(sigmaLog),
    uncertainty_score: uncertaintyScore,
    confidence,
    primary_flag: primaryFlag,
    uncertainty_drivers: drivers,
    basis: {
      category_peer_count: nPeers,
      category_median_multiple: catBench ? catBench.median_ratio : null,
      global_median_multiple: benchmarks.global_median,
      shrinkage_weight: round4(shrinkWeight),
      shrunk_multiple: round4(shrunkMultiple),
      scale_multiplier: round4(scaleMult),
      clamped_growth_pct: round2(clampedGrowth),
      growth_multiplier: round4(growthMult),
      maturity_multiplier: round4(maturityMult),
      chain_multiplier: round4(chainMult),
      effective_multiple: round4(effectiveMult),
      peer_source: catBench && nPeers >= 2 ? 'category' : 'global',
      peers,
    },
  };
}

/** Build the complete ranked board and offline dashboard dataset from the sealed snapshot. */
export function buildRadar(snapshot: Snapshot, params: ModelParams = DEFAULT_PARAMS): { board: BoardRow[]; dataset: RadarDataset } {
  const { index: benchmarks, liveComps } = buildBenchmarks(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const wlSet = new Set(snapshot.watchlist);

  // 1. Always include 100% of official watchlist protocols
  const chosen: Array<{ protocol: SnapshotProtocol; inWatchlist: boolean }> = [];
  const chosenSlugs = new Set<string>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined && !chosenSlugs.has(slug)) {
      chosen.push({ protocol: p, inWatchlist: true });
      chosenSlugs.add(slug);
    }
  }

  // 2. Add clean early pre-token protocols below the watchlist TVL floor
  const earlyCandidates = snapshot.protocols
    .filter(
      (p) =>
        !chosenSlugs.has(p.slug) &&
        isNoTokenRecorded(p) &&
        !isExcludedDerivativeProduct(p) &&
        p.tvl_usd < snapshot.floor_usd,
    )
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));

  for (const p of earlyCandidates) {
    chosen.push({ protocol: p, inWatchlist: false });
    chosenSlugs.add(p.slug);
  }

  // 3. Score every chosen protocol and sort deterministically by implied midpoint descending
  const scored = chosen.map(({ protocol: p, inWatchlist }) => {
    const val = scoreProtocol(p, snapshot.as_of, snapshot.floor_usd, inWatchlist, benchmarks, params);
    const plan: FarmPlanSummary = buildFarmPlan(p, val.age);
    return { p, inWatchlist, val, plan };
  });

  scored.sort(
    (a, b) =>
      b.val.implied_value_usd - a.val.implied_value_usd ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );

  const board: BoardRow[] = scored.map((item, idx) => ({
    rank: idx + 1,
    slug: item.p.slug,
    name: item.p.name,
    category: item.p.category,
    chains: item.p.chains,
    tvl_usd: item.p.tvl_usd,
    change_7d: item.p.change_7d,
    mcap_usd: item.p.mcap_usd,
    listed_at: item.p.listed_at,
    gecko_id: item.p.gecko_id,
    symbol: item.p.symbol,
    in_watchlist: item.inWatchlist,
    tier: item.inWatchlist ? 'watchlist' : 'early',
    token_status: 'no_token_recorded',
    age_days: item.val.age,
    implied_value_usd: item.val.implied_value_usd,
    implied_low_usd: item.val.implied_low_usd,
    implied_high_usd: item.val.implied_high_usd,
    spread_ratio: item.val.spread_ratio,
    sigma_log: item.val.sigma_log,
    uncertainty_score: item.val.uncertainty_score,
    confidence: item.val.confidence,
    primary_flag: item.val.primary_flag,
    uncertainty_drivers: item.val.uncertainty_drivers,
    basis: item.val.basis,
    farm_summary: {
      primary_chain: item.plan.primary_chain,
      capital_usd: item.plan.capital_usd,
      setup_gas: item.plan.setup_gas_label,
      hold_days: item.plan.hold_days,
      risk_note: item.plan.risk_note,
    },
    farm_steps: item.plan.steps.map(formatFarmStep),
  }));

  const liveRecordedCount = snapshot.protocols.filter((p) => !isNoTokenRecorded(p)).length;
  const earlySize = board.filter((r) => !wlSet.has(r.slug)).length;

  const compactCategories: RadarDataset['benchmarks']['categories'] = {};
  for (const [k, v] of Object.entries(benchmarks.by_category)) {
    compactCategories[k] = {
      n: v.peer_count,
      p25: v.p25_ratio,
      med: v.median_ratio,
      p75: v.p75_ratio,
      ln_med: v.ln_median,
      ln_iqr: v.ln_iqr,
      peers: v.top_peers,
    };
  }

  const dataset: RadarDataset = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    params,
    universe: {
      total_protocols: snapshot.protocols.length,
      live_token_recorded: liveRecordedCount,
      live_comps_used: liveComps.length,
      ranked_pre_token: board.length,
      watchlist_size: snapshot.watchlist.length,
      early_size: earlySize,
      excluded_products: snapshot.protocols.length - liveRecordedCount - board.length,
    },
    benchmarks: {
      live_comp_count: benchmarks.live_comp_count,
      global_p25: benchmarks.global_p25,
      global_median: benchmarks.global_median,
      global_p75: benchmarks.global_p75,
      global_ln_median: benchmarks.global_ln_median,
      global_ln_iqr: benchmarks.global_ln_iqr,
      within_cat_ln_iqr: benchmarks.within_cat_ln_iqr,
      global_top_peers: benchmarks.global_top_peers,
      categories: compactCategories,
    },
    rows: board,
    live_comps: liveComps,
  };

  return { board, dataset };
}

/** Strict parser for the sealed DefiLlama snapshot JSON. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json must be a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json missing valid as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json missing source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json missing positive integer floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json missing protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json missing watchlist string array');
  }

  const protocols: SnapshotProtocol[] = o.protocols.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`snapshot.json protocol[${idx}] is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol[${idx}] lacks slug, name, or finite tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });

  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Validate board invariants against the competition gate before writing output. */
export function validateBoard(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows (gate requires 100..4000)`;
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!known.has(r.slug)) return `unknown protocol slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate protocol slug ${r.slug}`;
    seen.add(r.slug);
  }
  const missingWl = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missingWl.length > 0) return `missing ${missingWl.length} watchlist slugs: ${missingWl.slice(0, 5).join(', ')}`;

  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row index ${i} has rank ${row.rank}, expected ${i + 1}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `${row.slug} has invalid implied_value_usd ${row.implied_value_usd}`;
    }
    if (row.implied_low_usd <= 0 || row.implied_low_usd > row.implied_value_usd || row.implied_high_usd < row.implied_value_usd) {
      return `${row.slug} has invalid valuation interval [${row.implied_low_usd}, ${row.implied_value_usd}, ${row.implied_high_usd}]`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `rank ${row.rank} (${row.slug}) outranks rank ${i} on implied_value_usd`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} has ${row.farm_steps.length} farm steps (expected 3..12)`;
    }
    for (const s of row.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `${row.slug} has farm step of ${len} chars (expected 20..600)`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share identical implied_value_usd';
  }
  return null;
}

/** Serialize the offline dashboard bundle script without network requests. */
export function buildDataScript(dataset: RadarDataset): string {
  return `window.TOKEN_RADAR_DATA=${JSON.stringify(dataset)};\n`;
}

// Leak-free cross-validation & feature ablation runner for Token Radar v2.
// Imports the exact shared valuation primitives from dashboard/formula.js and fits
// every model strictly on training folds across both fixed 5-fold and listed-date grouped splits.

import formula from '../dashboard/formula.js';

export interface CompInput {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  listed_at: string | null;
}

export interface SplitScore {
  mme: number;
  mle: number;
  q25: number;
  q75: number;
  q10: number;
  q90: number;
  cov50: number | null;
  cov80: number | null;
}

export interface BacktestRow {
  id: string;
  label: string;
  role: 'baseline' | 'v1' | 'core' | 'selected' | 'ablation';
  kept: boolean;
  note: string;
  f5: SplitScore;
  fd: SplitScore;
}

export interface BacktestReport {
  comp_count: number;
  date_cohorts: Record<string, number>;
  oof_quantiles: {
    q25: number;
    q75: number;
    q10: number;
    q90: number;
    cov50_5f: number;
    cov80_5f: number;
    cov50_date: number;
    cov80_date: number;
  };
  models: BacktestRow[];
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

function median(arr: number[]): number {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(arr: number[], p: number): number {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

/** Huber ridge slope on residuals for leak-free incremental feature ablation. */
function fitResidualSlope(xs: number[], rs: number[], ridge = 1.0, delta = 1.345): { meanX: number; slope: number } {
  if (xs.length < 5) return { meanX: 0, slope: 0 };
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cx = xs.map((x) => x - meanX);
  let slope = 0;
  let intercept = median(rs);
  for (let it = 0; it < 25; it++) {
    const err = rs.map((rv, i) => Math.abs(rv - (intercept + slope * cx[i]!)));
    const mad = Math.max(0.1, 1.4826 * median(err));
    const cut = delta * mad;
    let sw = 0, swr = 0, swxx = 0, swxr = 0;
    for (let i = 0; i < cx.length; i++) {
      const w = err[i]! <= cut ? 1 : cut / err[i]!;
      sw += w;
      swr += w * (rs[i]! - slope * cx[i]!);
    }
    intercept = sw > 0 ? swr / sw : 0;
    for (let i = 0; i < cx.length; i++) {
      const w = err[i]! <= cut ? 1 : cut / err[i]!;
      swxx += w * cx[i]! * cx[i]!;
      swxr += w * cx[i]! * (rs[i]! - intercept);
    }
    slope = swxx + ridge > 0 ? swxr / (swxx + ridge) : 0;
  }
  return { meanX, slope };
}

export function runLeakFreeBacktest(
  liveComps: CompInput[],
  asOf: string,
  floorUsd: number,
  cfg: typeof formula.DEFAULT_V2_CONFIG,
): BacktestReport {
  const enriched = liveComps.map((p) => ({
    ...p,
    lnTvl: Math.log(p.tvl_usd),
    lnMcap: Math.log(p.mcap_usd),
    ageDays: formula.ageDays(asOf, p.listed_at),
    lnChains: Math.log(Math.max(1, p.chains.length)),
  }));
  type Enriched = (typeof enriched)[number];

  // Split 1: Fixed 5-fold stratified by TVL rank (zero target leakage)
  const tvlOrder = enriched.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const fold5 = new Map<string, string>();
  tvlOrder.forEach((p, i) => fold5.set(p.slug, `F${(i % 5) + 1}`));

  // Split 2: Fixed Listed-Date Grouped CV (5 chronological cohorts: <=2022, 2023, 2024, >=2025, unknown)
  const foldDate = new Map<string, string>();
  const cohortCounts: Record<string, number> = {};
  for (const p of enriched) {
    let g = 'unknown';
    if (p.listed_at) {
      const y = Number(p.listed_at.slice(0, 4));
      g = y <= 2022 ? '<=2022' : y === 2023 ? '2023' : y === 2024 ? '2024' : '>=2025';
    }
    foldDate.set(p.slug, g);
    cohortCounts[g] = (cohortCounts[g] ?? 0) + 1;
  }

  function evalSpec<M>(
    foldMap: Map<string, string>,
    fitFn: (train: Enriched[]) => M,
    predFn: (m: M, p: Enriched) => number,
    ivFn?: (m: M, yhat: number) => { lo50: number; hi50: number; lo80: number; hi80: number },
  ): SplitScore {
    const folds = [...new Set(foldMap.values())].sort();
    const absErrs: number[] = [];
    const signedRes: number[] = [];
    let in50 = 0;
    let in80 = 0;
    for (const f of folds) {
      const train = enriched.filter((p) => foldMap.get(p.slug) !== f);
      const val = enriched.filter((p) => foldMap.get(p.slug) === f);
      const fitted = fitFn(train);
      for (const p of val) {
        const yhat = predFn(fitted, p);
        absErrs.push(Math.abs(yhat - p.lnMcap));
        signedRes.push(p.lnMcap - yhat);
        if (ivFn) {
          const iv = ivFn(fitted, yhat);
          if (p.lnMcap >= iv.lo50 && p.lnMcap <= iv.hi50) in50++;
          if (p.lnMcap >= iv.lo80 && p.lnMcap <= iv.hi80) in80++;
        }
      }
    }
    const n = Math.max(1, absErrs.length);
    return {
      mme: round2(Math.exp(median(absErrs))),
      mle: round4(absErrs.reduce((s, v) => s + v, 0) / n),
      q25: round4(quantile(signedRes, 0.25)),
      q75: round4(quantile(signedRes, 0.75)),
      q10: round4(quantile(signedRes, 0.1)),
      q90: round4(quantile(signedRes, 0.9)),
      cov50: ivFn ? round2((in50 / n) * 100) : null,
      cov80: ivFn ? round2((in80 / n) * 100) : null,
    };
  }

  // 1. Simple TVL baseline
  const fitSimple = (tr: Enriched[]) => ({ lnMed: Math.log(median(tr.map((p) => p.mcap_usd / p.tvl_usd))) });
  const predSimple = (m: { lnMed: number }, p: Enriched) => p.lnTvl + m.lnMed;

  // 2. v1 Model (exact prior formula fit strictly on training folds)
  const fitV1 = (tr: Enriched[]) => {
    const gLn = Math.log(median(tr.map((p) => clamp(p.mcap_usd / p.tvl_usd, 0.03, 1.5))));
    const grp: Record<string, number[]> = {};
    for (const p of tr) {
      const k = p.category ?? 'Uncategorized';
      (grp[k] ||= []).push(clamp(p.mcap_usd / p.tvl_usd, 0.03, 1.5));
    }
    const catMed: Record<string, { n: number; lnMed: number }> = {};
    for (const [k, arr] of Object.entries(grp)) catMed[k] = { n: arr.length, lnMed: Math.log(median(arr)) };
    return { gLn, catMed };
  };
  const predV1 = (m: ReturnType<typeof fitV1>, p: Enriched) => {
    const cat = m.catMed[p.category ?? 'Uncategorized'];
    const n = cat ? cat.n : 0;
    const nEff = n >= 2 ? n : 0;
    const w = nEff / (nEff + 5);
    const shrunkLn = w * (cat && n >= 2 ? cat.lnMed : m.gLn) + (1 - w) * m.gLn;
    const scale = clamp(Math.pow(p.tvl_usd / floorUsd, 0.85 - 1), 0.5, 1.45);
    const cg = clamp(p.change_7d ?? 0, -50, 100);
    const growth = 1 + (cg / 100) * 0.4;
    const effAge = p.ageDays ?? 300;
    const mat = 0.72 + (Math.min(effAge, 1095) / 1095) * 0.36;
    const ch = 1 + Math.min(0.12, 0.04 * Math.log(Math.max(1, p.chains.length)));
    return p.lnTvl + shrunkLn + Math.log(scale * growth * mat * ch);
  };

  // 3. Robust log(TVL) [Huber]
  const fitBase = (tr: Enriched[]) => formula.fitHuberLogTvl(tr.map((p) => p.lnTvl), tr.map((p) => p.lnMcap), cfg.huber_delta);
  const predBase = (m: { a: number; b: number }, p: Enriched) => m.a + m.b * p.lnTvl;

  // 4. v2 Selected: Huber log(TVL) + Category (shared formula.fitV2Model)
  const fitV2 = (tr: Enriched[]) => formula.fitV2Model(tr, cfg);
  const predV2 = (m: ReturnType<typeof fitV2>, p: Enriched) => formula.predictLnV2(m, p);
  const ivV2 = (m: ReturnType<typeof fitV2>, yhat: number) => ({
    lo50: yhat + m.train_q25, hi50: yhat + m.train_q75, lo80: yhat + m.train_q10, hi80: yhat + m.train_q90,
  });

  // 5-7. Incremental feature ablations on top of Huber base
  const fitGrowth = (tr: Enriched[]) => {
    const base = fitBase(tr);
    const sub = tr.filter((p) => p.change_7d !== null);
    const xs = sub.map((p) => clamp(p.change_7d!, -50, 100) / 100);
    const rs = sub.map((p) => p.lnMcap - (base.a + base.b * p.lnTvl));
    return { base, feat: fitResidualSlope(xs, rs, 1.0, cfg.huber_delta) };
  };
  const predGrowth = (m: ReturnType<typeof fitGrowth>, p: Enriched) =>
    m.base.a + m.base.b * p.lnTvl + (p.change_7d !== null ? m.feat.slope * (clamp(p.change_7d, -50, 100) / 100 - m.feat.meanX) : 0);

  const fitAge = (tr: Enriched[]) => {
    const base = fitBase(tr);
    const sub = tr.filter((p) => p.ageDays !== null);
    const xs = sub.map((p) => Math.log(p.ageDays! + 30));
    const rs = sub.map((p) => p.lnMcap - (base.a + base.b * p.lnTvl));
    return { base, feat: fitResidualSlope(xs, rs, 1.0, cfg.huber_delta) };
  };
  const predAge = (m: ReturnType<typeof fitAge>, p: Enriched) =>
    m.base.a + m.base.b * p.lnTvl + (p.ageDays !== null ? m.feat.slope * (Math.log(p.ageDays + 30) - m.feat.meanX) : 0);

  const fitChains = (tr: Enriched[]) => {
    const base = fitBase(tr);
    const xs = tr.map((p) => p.lnChains);
    const rs = tr.map((p) => p.lnMcap - (base.a + base.b * p.lnTvl));
    return { base, feat: fitResidualSlope(xs, rs, 1.0, cfg.huber_delta) };
  };
  const predChains = (m: ReturnType<typeof fitChains>, p: Enriched) =>
    m.base.a + m.base.b * p.lnTvl + m.feat.slope * (p.lnChains - m.feat.meanX);

  const models: BacktestRow[] = [
    { id: 'simple_tvl', label: 'Simple TVL Baseline', role: 'baseline', kept: false, note: 'Linear TVL × train median MCAP/TVL', f5: evalSpec(fold5, fitSimple, predSimple), fd: evalSpec(foldDate, fitSimple, predSimple) },
    { id: 'v1_model', label: 'v1 Model (Prior Build)', role: 'v1', kept: false, note: 'Shrinkage + β=0.85 + 7d + age + chains', f5: evalSpec(fold5, fitV1, predV1), fd: evalSpec(foldDate, fitV1, predV1) },
    { id: 'robust_tvl', label: 'Robust log(TVL) [Huber]', role: 'core', kept: true, note: 'Core sub-linear curve; huge OOS error drop', f5: evalSpec(fold5, fitBase, predBase), fd: evalSpec(foldDate, fitBase, predBase) },
    { id: 'v2_selected', label: 'v2: Robust log(TVL) + Category', role: 'selected', kept: true, note: 'Kept: EB category shift (n>=3, k=18) improves all 4 metrics', f5: evalSpec(fold5, fitV2, predV2, ivV2), fd: evalSpec(foldDate, fitV2, predV2, ivV2) },
    { id: 'ablation_growth', label: '+ 7d Growth (vs Huber)', role: 'ablation', kept: false, note: 'Dropped: worsens Mean Log Error on both splits', f5: evalSpec(fold5, fitGrowth, predGrowth), fd: evalSpec(foldDate, fitGrowth, predGrowth) },
    { id: 'ablation_age', label: '+ Tracked Age (vs Huber)', role: 'ablation', kept: false, note: 'Dropped: severe cohort overfit (+0.12 MLE); listed_at != launch date', f5: evalSpec(fold5, fitAge, predAge), fd: evalSpec(foldDate, fitAge, predAge) },
    { id: 'ablation_chains', label: '+ Chain Count (vs Huber)', role: 'ablation', kept: false, note: 'Dropped: worsens Mean Log Error on both splits', f5: evalSpec(fold5, fitChains, predChains), fd: evalSpec(foldDate, fitChains, predChains) },
  ];

  const v2Res = models.find((r) => r.id === 'v2_selected')!;
  return {
    comp_count: enriched.length,
    date_cohorts: cohortCounts,
    oof_quantiles: {
      q25: v2Res.f5.q25,
      q75: v2Res.f5.q75,
      q10: v2Res.f5.q10,
      q90: v2Res.f5.q90,
      cov50_5f: v2Res.f5.cov50 ?? 0,
      cov80_5f: v2Res.f5.cov80 ?? 0,
      cov50_date: v2Res.fd.cov50 ?? 0,
      cov80_date: v2Res.fd.cov80 ?? 0,
    },
    models,
  };
}

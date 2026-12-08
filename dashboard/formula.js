// Shared empirical valuation engine for Token Radar v2.
// Loaded identically by Node (lib/model.ts, lib/backtest.ts) and the offline browser page
// (dashboard/index.html) so the generator and dashboard execute the exact same formula.

(function (root) {
  'use strict';

  const DAY_MS = 86400000;
  const DEFAULT_V2_CONFIG = {
    huber_delta: 1.345,
    cat_shrink_k: 18,
    cat_min_n: 3,
    interval_scale: 1.0,
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function round4(v) { return Math.round(v * 10000) / 10000; }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function quantile(arr, p) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const idx = (s.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (idx - lo);
  }

  function ageDays(asOf, listedAt) {
    if (!listedAt) return null;
    const a = Date.parse(asOf + 'T00:00:00Z');
    const b = Date.parse(listedAt + 'T00:00:00Z');
    return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.floor((a - b) / DAY_MS)) : null;
  }

  /** Huber IRLS 1D regression: ln(mcap_usd) = a + b * ln(tvl_usd). */
  function fitHuberLogTvl(xs, ys, delta) {
    const d = typeof delta === 'number' ? delta : DEFAULT_V2_CONFIG.huber_delta;
    const n = xs.length;
    if (!n) return { a: 0, b: 0.5 };
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) * (xs[i] - mx); }
    let b = den > 0 ? num / den : 0.5;
    let a = my - b * mx;
    for (let it = 0; it < 30; it++) {
      const absRes = new Array(n);
      for (let i = 0; i < n; i++) absRes[i] = Math.abs(ys[i] - (a + b * xs[i]));
      const cut = d * Math.max(0.1, 1.4826 * median(absRes));
      let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
      for (let i = 0; i < n; i++) {
        const w = absRes[i] <= cut ? 1 : cut / absRes[i];
        sw += w; swx += w * xs[i]; swy += w * ys[i]; swxx += w * xs[i] * xs[i]; swxy += w * xs[i] * ys[i];
      }
      const det = sw * swxx - swx * swx;
      if (Math.abs(det) < 1e-12) break;
      a = (swxx * swy - swx * swxy) / det;
      b = (sw * swxy - swx * swy) / det;
    }
    return { a: a, b: b };
  }

  /** Fit v2 model on live comparables: Huber log(TVL) + Empirical Bayes category offset (n >= cat_min_n). */
  function fitV2Model(trainComps, cfg) {
    const c = Object.assign({}, DEFAULT_V2_CONFIG, cfg || {});
    const xs = trainComps.map((p) => Math.log(p.tvl_usd));
    const ys = trainComps.map((p) => Math.log(p.mcap_usd));
    const curve = fitHuberLogTvl(xs, ys, c.huber_delta);
    const grouped = Object.create(null);
    for (let i = 0; i < trainComps.length; i++) {
      const cat = trainComps[i].category || 'Uncategorized';
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(ys[i] - (curve.a + curve.b * xs[i]));
    }
    const catOffsets = Object.create(null);
    const catStats = Object.create(null);
    Object.keys(grouped).sort().forEach((k) => {
      const arr = grouped[k];
      const rawMed = median(arr);
      const active = arr.length >= c.cat_min_n;
      const w = active ? arr.length / (arr.length + c.cat_shrink_k) : 0;
      const off = w * rawMed;
      catOffsets[k] = off;
      catStats[k] = { n: arr.length, active: active, weight: round4(w), raw_ln_med: round4(rawMed), shrunk_ln_offset: round4(off), mult: round4(Math.exp(off)) };
    });
    const res = trainComps.map((p, i) => ys[i] - (curve.a + curve.b * xs[i] + (catOffsets[p.category || 'Uncategorized'] || 0)));
    return {
      a: round4(curve.a), b: round4(curve.b),
      cat_shrink_k: c.cat_shrink_k, cat_min_n: c.cat_min_n,
      catOffsets: catOffsets, catStats: catStats,
      train_q25: round4(quantile(res, 0.25)), train_q75: round4(quantile(res, 0.75)),
      train_q10: round4(quantile(res, 0.10)), train_q90: round4(quantile(res, 0.90)),
    };
  }

  function predictLnV2(model, p) {
    return model.a + model.b * Math.log(Math.max(1, p.tvl_usd)) + (model.catOffsets[p.category || 'Uncategorized'] || 0);
  }

  /** Score one pre-token protocol with calibrated out-of-fold empirical bounds and caveats. */
  function scoreProtocolV2(p, model, oofQuantiles, inWatchlist, cfg) {
    const c = Object.assign({}, DEFAULT_V2_CONFIG, cfg || {});
    const cat = p.category || 'Uncategorized';
    const stat = model.catStats[cat] || null;
    const nPeers = stat ? stat.n : 0;
    const activeCat = !!(stat && stat.active);
    const catOff = activeCat ? stat.shrunk_ln_offset : 0;
    const lnBase = model.a + model.b * Math.log(Math.max(1, p.tvl_usd));
    const lnPred = lnBase + catOff;
    const baseVal = Math.max(1, Math.round(Math.exp(lnBase)));
    const mid = Math.max(1, Math.round(Math.exp(lnPred)));

    let widen = 1.0;
    const caveats = [];
    if (!activeCat) {
      widen += 0.1;
      caveats.push(nPeers === 0 ? 'No live comps in ' + cat + ' (0% sector shift; curve only)' : 'Only ' + nPeers + ' live comp' + (nPeers === 1 ? '' : 's') + ' in ' + cat + ' (<' + model.cat_min_n + '; curve only)');
    } else {
      caveats.push(nPeers + ' live ' + cat + ' comps (' + Math.round(stat.weight * 100) + '% weight, ' + stat.mult.toFixed(2) + 'x shift)');
    }
    if (p.change_7d === null) { widen += 0.06; caveats.push('7d TVL change unreported in snapshot'); }
    else if (Math.abs(p.change_7d) > 30) { widen += 0.08; caveats.push('Extreme 7d TVL swing (' + (p.change_7d > 0 ? '+' : '') + p.change_7d.toFixed(1) + '%; TVL may be transient)'); }
    if (p.listed_at === null) { widen += 0.05; caveats.push('DefiLlama listing date unreported'); }
    if (!inWatchlist) { widen += 0.05; caveats.push('Early sub-$50M TVL tier: wider launch dispersion'); }
    widen = clamp(widen, 1.0, 1.25);

    const qLo = Math.min(-0.25, oofQuantiles.q25) * widen * c.interval_scale;
    const qHi = Math.max(0.25, oofQuantiles.q75) * widen * c.interval_scale;
    const low = mid > 1 ? Math.min(mid - 1, Math.max(1, Math.round(Math.exp(lnPred + qLo)))) : 1;
    const high = Math.max(mid + 1, Math.round(Math.exp(lnPred + qHi)));
    const bandTier = widen <= 1.02 ? 'Benchmarked' : widen <= 1.13 ? 'Standard' : 'Wide Caveat';

    return {
      implied_value_usd: mid, implied_low_usd: low, implied_high_usd: high,
      spread_ratio: round2(high / Math.max(1, low)), band_tier: bandTier,
      widen_factor: round2(widen), effective_multiple: round4(mid / Math.max(1, p.tvl_usd)),
      basis: {
        curve_base_usd: baseVal, curve_intercept: model.a, curve_slope: model.b,
        category_peer_count: nPeers, category_active: activeCat,
        category_weight: stat ? stat.weight : 0, category_multiplier: round4(Math.exp(catOff)),
        oof_q25_ln: round4(qLo), oof_q75_ln: round4(qHi),
      },
      caveats: caveats,
    };
  }

  const api = { DEFAULT_V2_CONFIG, ageDays, fitHuberLogTvl, fitV2Model, predictLnV2, scoreProtocolV2 };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TOKEN_RADAR_FORMULA = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);

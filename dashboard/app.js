(function () {
  'use strict';
  const DATA = window.TOKEN_RADAR_DATA;
  if (!DATA || !Array.isArray(DATA.rows)) {
    const el = document.getElementById('main-view');
    if (el) el.innerHTML = '<div class="empty-state">Offline dataset (../data.js) missing. Run main.ts first.</div>';
    return;
  }

  const state = {
    tab: 'board', tier: 'all', category: 'all', chain: 'all', confidence: 'all',
    momentum: 'all', sort: 'rank', search: '', selectedSlug: null,
    compCategory: 'all', compSort: 'mcap',
    params: Object.assign({}, DATA.params),
    rows: DATA.rows.slice(),
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const r2 = (v) => Math.round(v * 100) / 100;
  const r4 = (v) => Math.round(v * 10000) / 10000;
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function fmtUsd(n) {
    if (!Number.isFinite(n)) return 'N/A';
    const a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(v) { return v == null || !Number.isFinite(v) ? 'N/A' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function confCls(c) { return c === 'High' ? 'badge-emerald' : c === 'Medium' ? 'badge-amber' : 'badge-rose'; }

  /** Client-side mirror of lib/model.ts scoreProtocol for interactive Sandbox updates. */
  function scoreProtocolClient(row, params) {
    const bm = DATA.benchmarks;
    const cat = bm.categories[row.category || 'Uncategorized'] || null;
    const nPeers = cat ? cat.n : 0;
    const effPeers = nPeers >= 2 ? nPeers : 0;
    const w = effPeers / (effPeers + Math.max(0.5, params.shrinkage_k));
    const catLn = cat && nPeers >= 2 ? cat.ln_med : bm.global_ln_median;
    const shrunkMult = Math.exp(w * catLn + (1 - w) * bm.global_ln_median);

    const scaleMult = clamp(Math.pow(Math.max(1, row.tvl_usd) / DATA.floor_usd, params.scale_beta - 1), 0.5, 1.45);
    const cg = clamp(row.change_7d == null ? 0 : row.change_7d, params.growth_floor, params.growth_cap);
    const growthMult = 1 + (cg / 100) * params.growth_weight;
    const effAge = row.age_days == null ? params.unknown_age_days : row.age_days;
    const matMult = params.maturity_floor + (Math.min(Math.max(effAge, 0), params.maturity_horizon_days) / params.maturity_horizon_days) * params.maturity_span;
    const chainMult = 1 + Math.min(params.chain_bonus_cap, params.chain_bonus_rate * Math.log(Math.max(1, row.chains.length)));
    const effMult = shrunkMult * scaleMult * growthMult * matMult * chainMult;
    const midRaw = Math.max(1, row.tvl_usd * effMult);

    const shrunkIqr = cat && nPeers >= 3 ? w * cat.ln_iqr + (1 - w) * bm.within_cat_ln_iqr : bm.within_cat_ln_iqr;
    const sp = clamp(shrunkIqr * 0.26, 0.24, 0.66);
    const ss = nPeers >= 2 ? 0.28 / Math.sqrt(nPeers) : 0.34;
    const sm = row.change_7d == null ? 0.22 : Math.abs(row.change_7d) > 30 ? 0.26 : Math.abs(row.change_7d) > 12 ? 0.11 : 0.03;
    const sa = row.age_days == null ? 0.22 : row.age_days < 90 ? 0.2 : row.age_days < 180 ? 0.1 : 0.03;
    const st = row.in_watchlist ? 0.05 : 0.14;
    const sig = clamp(Math.sqrt(sp * sp + ss * ss + sm * sm + sa * sa + st * st), 0.34, 1.15);

    const mid = Math.max(1, Math.round(midRaw));
    const low = mid > 1 ? Math.min(mid - 1, Math.max(1, Math.round(midRaw * Math.exp(-params.interval_z * sig)))) : 1;
    const high = Math.max(mid + 1, Math.round(midRaw * Math.exp(params.interval_z * sig)));
    const uScore = clamp(Math.round(((sig - 0.32) / 0.5) * 100), 12, 98);
    const conf = sig < 0.54 ? 'High' : sig < 0.64 ? 'Medium' : 'Low';

    return Object.assign({}, row, {
      implied_value_usd: mid, implied_low_usd: low, implied_high_usd: high,
      spread_ratio: r2(high / Math.max(1, low)), sigma_log: r4(sig),
      uncertainty_score: uScore, confidence: conf,
      basis: Object.assign({}, row.basis, {
        shrinkage_weight: r4(w), shrunk_multiple: r4(shrunkMult), scale_multiplier: r4(scaleMult),
        clamped_growth_pct: r2(cg), growth_multiplier: r4(growthMult),
        maturity_multiplier: r4(matMult), chain_multiplier: r4(chainMult), effective_multiple: r4(effMult),
      }),
    });
  }

  function recomputeBoard() {
    const scored = DATA.rows.map((r) => scoreProtocolClient(r, state.params));
    scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    scored.forEach((r, i) => { r.rank = i + 1; });
    state.rows = scored;
  }

  function filteredRows() {
    const q = state.search.trim().toLowerCase();
    const out = state.rows.filter((r) => {
      if (state.tier === 'watchlist' && !r.in_watchlist) return false;
      if (state.tier === 'early' && r.in_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (state.confidence !== 'all' && r.confidence !== state.confidence) return false;
      if (state.momentum === 'positive' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.momentum === 'fast' && !(r.change_7d !== null && r.change_7d >= 5)) return false;
      if (state.momentum === 'negative' && !(r.change_7d !== null && r.change_7d < 0)) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    out.sort((a, b) => {
      if (state.sort === 'high') return b.implied_high_usd - a.implied_high_usd || a.rank - b.rank;
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (state.sort === 'growth') return (b.change_7d == null ? -9999 : b.change_7d) - (a.change_7d == null ? -9999 : a.change_7d) || a.rank - b.rank;
      if (state.sort === 'uncertainty') return a.sigma_log - b.sigma_log || a.rank - b.rank;
      if (state.sort === 'age') return (b.age_days || -1) - (a.age_days || -1) || a.rank - b.rank;
      if (state.sort === 'multiple') return b.basis.effective_multiple - a.basis.effective_multiple || a.rank - b.rank;
      return a.rank - b.rank;
    });
    return out;
  }

  function scaleBounds(rows) {
    let lo = Infinity, hi = 1;
    for (const r of rows) {
      if (r.implied_low_usd < lo) lo = r.implied_low_usd;
      if (r.implied_high_usd > hi) hi = r.implied_high_usd;
    }
    return Number.isFinite(lo) && lo < hi
      ? { lo: Math.log10(Math.max(1e4, lo * 0.85)), hi: Math.log10(hi * 1.15) }
      : { lo: 5, hi: 9 };
  }
  function posPct(val, b) { return clamp(((Math.log10(Math.max(1e4, val)) - b.lo) / Math.max(0.01, b.hi - b.lo)) * 100, 1, 99); }

  function renderHeader() {
    const u = DATA.universe;
    document.getElementById('badge-version').textContent = DATA.model_version;
    document.getElementById('count-board').textContent = String(state.rows.length);
    document.getElementById('count-comps').textContent = String(DATA.live_comps.length);
    document.getElementById('meta-pills').innerHTML =
      `<span class="meta-pill">Snapshot <strong>${esc(DATA.as_of)}</strong></span>` +
      `<span class="meta-pill">Watchlist <strong>${u.watchlist_size}/${u.watchlist_size}</strong></span>` +
      `<span class="meta-pill">Universe <strong>${u.total_protocols}</strong></span>`;
  }

  function renderKpis(rows) {
    let tvl = 0, low = 0, mid = 0, high = 0, hi = 0, md = 0, lo = 0, wl = 0;
    for (const r of rows) {
      tvl += r.tvl_usd; low += r.implied_low_usd; mid += r.implied_value_usd; high += r.implied_high_usd;
      if (r.in_watchlist) wl++;
      if (r.confidence === 'High') hi++; else if (r.confidence === 'Medium') md++; else lo++;
    }
    const n = Math.max(1, rows.length);
    const scope = rows.length === state.rows.length ? 'Full Pre-Token Board' : `Filtered Slice (${rows.length}/${state.rows.length})`;
    document.getElementById('kpi-strip').innerHTML =
      `<div class="kpi-card"><div class="kpi-label">${esc(scope)}</div>` +
      `<div class="kpi-value">${rows.length} <span style="font-size:11.5px;color:var(--ink-dim);font-weight:500">protocols</span></div>` +
      `<div class="kpi-sub"><span class="badge badge-cyan">${wl} Watchlist</span><span class="badge badge-slate">${rows.length - wl} Early</span><span>TVL ${fmtUsd(tvl)}</span></div></div>` +
      `<div class="kpi-card"><div class="kpi-label">Aggregate Implied Range</div>` +
      `<div class="kpi-value" style="color:var(--cyan)">${fmtUsd(mid)} <span style="font-size:11px;color:var(--ink-dim);font-weight:500">mid</span></div>` +
      `<div class="kpi-sub mono">Bear ${fmtUsd(low)} — Bull ${fmtUsd(high)}</div></div>` +
      `<div class="kpi-card"><div class="kpi-label">Uncertainty &amp; Confidence Mix</div>` +
      `<div class="kpi-sub mono"><span style="color:var(--emerald)">High ${hi}</span> · <span style="color:var(--amber)">Med ${md}</span> · <span style="color:var(--rose)">Low ${lo}</span></div>` +
      `<div class="conf-meter"><div class="conf-seg-hi" style="width:${(hi / n * 100).toFixed(1)}%"></div><div class="conf-seg-md" style="width:${(md / n * 100).toFixed(1)}%"></div><div class="conf-seg-lo" style="width:${(lo / n * 100).toFixed(1)}%"></div></div>` +
      `<div class="kpi-sub">Peer IQR, sample n, 7d swing &amp; age</div></div>` +
      `<div class="kpi-card"><div class="kpi-label">Live Market Calibration</div>` +
      `<div class="kpi-value">${DATA.benchmarks.global_median.toFixed(2)}x <span style="font-size:11px;color:var(--ink-dim);font-weight:500">global med</span></div>` +
      `<div class="kpi-sub mono">${DATA.benchmarks.live_comp_count} live comps · IQR ${DATA.benchmarks.global_p25.toFixed(2)}x–${DATA.benchmarks.global_p75.toFixed(2)}x · β=${state.params.scale_beta.toFixed(2)}</div></div>`;
  }

  function renderActiveBar(rows) {
    const chips = [];
    if (state.tier !== 'all') chips.push('Tier: ' + (state.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'));
    if (state.category !== 'all') chips.push('Category: ' + state.category);
    if (state.chain !== 'all') chips.push('Chain: ' + state.chain);
    if (state.confidence !== 'all') chips.push('Confidence: ' + state.confidence);
    if (state.momentum !== 'all') chips.push('7d Δ: ' + state.momentum);
    if (state.search.trim()) chips.push('Query: "' + state.search.trim() + '"');
    if (state.sort !== 'rank') chips.push('Sort: ' + state.sort);

    const chipsHtml = chips.length
      ? chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')
      : '<span class="chip chip-muted">Default: all 40 watchlist + 138 early pre-token protocols ranked by empirical midpoint</span>';
    document.getElementById('active-bar').innerHTML =
      `<div class="active-chips"><strong>Showing ${rows.length} of ${state.rows.length}</strong>${chipsHtml}</div>` +
      `<div class="mono" style="font-size:10.5px;color:var(--ink-muted)">Click any row to audit valuation basis, peers, uncertainty &amp; farm plan</div>`;
  }

  function renderTable(rows) {
    const tbody = document.getElementById('board-tbody');
    const empty = document.getElementById('empty-state');
    if (!rows.length) { tbody.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    const b = scaleBounds(state.rows);
    tbody.innerHTML = rows.map((r) => {
      const loP = posPct(r.implied_low_usd, b);
      const midP = posPct(r.implied_value_usd, b);
      const hiP = posPct(r.implied_high_usd, b);
      const dCls = r.change_7d === null ? 'delta-na' : r.change_7d >= 0 ? 'delta-pos' : 'delta-neg';
      const ch = r.chains.length ? r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') : 'Multi';
      const age = r.age_days !== null ? r.age_days + 'd' : 'N/A';
      const sel = state.selectedSlug === r.slug ? ' selected' : '';
      const tier = r.in_watchlist ? '<span class="badge badge-cyan">WL</span>' : '<span class="badge badge-slate">EARLY</span>';
      return `<tr class="${sel}" data-slug="${esc(r.slug)}">` +
        `<td><div class="rank-cell"><span class="rank-num">#${r.rank}</span>${tier}</div></td>` +
        `<td><div class="proto-name" title="${esc(r.name)}">${esc(r.name)}</div>` +
        `<div class="proto-meta"><span class="cat-tag">${esc(r.category || 'Other')}</span><span>${esc(ch)} · ${esc(age)}</span></div></td>` +
        `<td class="col-num mono">${fmtUsd(r.tvl_usd)}</td>` +
        `<td class="col-num col-delta mono ${dCls}">${fmtPct(r.change_7d)}</td>` +
        `<td><div class="range-cell"><div class="range-top"><span class="range-mid">${fmtUsd(r.implied_value_usd)}</span><span class="range-mult">${r.basis.effective_multiple.toFixed(2)}x</span></div>` +
        `<div class="range-track"><div class="range-bar" style="left:${loP.toFixed(1)}%;width:${Math.max(2, hiP - loP).toFixed(1)}%"></div><div class="range-dot" style="left:${midP.toFixed(1)}%"></div></div>` +
        `<div class="range-bounds"><span>${fmtUsd(r.implied_low_usd)}</span><span>${fmtUsd(r.implied_high_usd)}</span></div></div></td>` +
        `<td class="col-unc"><div class="unc-cell"><div class="unc-top"><span class="badge ${confCls(r.confidence)}">${esc(r.confidence)}</span><span class="unc-spread">${r.spread_ratio.toFixed(2)}x band</span></div>` +
        `<div class="unc-driver" title="${esc(r.primary_flag || '')}">${esc(r.primary_flag || '')}</div></div></td>` +
        `<td class="col-farm"><div class="farm-cell"><div class="farm-mini"><strong>$${r.farm_summary.capital_usd}</strong> · ${r.farm_summary.hold_days}d<br>${esc(r.farm_summary.primary_chain)}</div>` +
        `<button type="button" class="btn-inspect">Audit →</button></div></td></tr>`;
    }).join('');
  }

  function parseStepLine(raw) {
    const m = /^([^:]+):\s*(.+?)\s+Cost:\s*(.+?)\.\s+Time:\s*(.+?)\.$/.exec(raw);
    return m ? { title: m[1], action: m[2], cost: m[3], time: m[4] } : { title: 'Step', action: raw, cost: '', time: '' };
  }

  function renderDetail() {
    const split = document.getElementById('split-body');
    const drawer = document.getElementById('detail-drawer');
    if (!state.selectedSlug) { split.classList.remove('has-detail'); drawer.hidden = true; drawer.innerHTML = ''; return; }
    const r = state.rows.find((x) => x.slug === state.selectedSlug);
    if (!r) { state.selectedSlug = null; split.classList.remove('has-detail'); drawer.hidden = true; return; }
    split.classList.add('has-detail');
    drawer.hidden = false;

    const b = r.basis;
    const loM = r.implied_low_usd / Math.max(1, r.tvl_usd);
    const hiM = r.implied_high_usd / Math.max(1, r.tvl_usd);
    const catNote = b.category_peer_count >= 2
      ? `Cat ${b.category_median_multiple ? b.category_median_multiple.toFixed(2) + 'x' : 'N/A'} (n=${b.category_peer_count}, w=${Math.round(b.shrinkage_weight * 100)}%) shrunk w/ Global ${b.global_median_multiple.toFixed(2)}x`
      : `Global median ${b.global_median_multiple.toFixed(2)}x (thin peers: n=${b.category_peer_count})`;

    const peersHtml = b.peers.map((p) =>
      `<div class="peer-card"><div class="peer-name" title="${esc(p.name)}">${esc(p.name)}${p.symbol ? ' (' + esc(p.symbol) + ')' : ''}</div>` +
      `<div class="peer-stat">TVL ${fmtUsd(p.tvl_usd)} · MC ${fmtUsd(p.mcap_usd)}</div>` +
      `<div class="peer-ratio">${p.mcap_tvl_ratio.toFixed(2)}x MCAP/TVL</div></div>`,
    ).join('');

    const driversHtml = r.uncertainty_drivers.slice(0, 4).map((d) =>
      `<div class="driver-row"><div class="driver-head"><span>${esc(d.label)}</span><span class="mono">σ=${d.sigma.toFixed(2)}</span></div>` +
      `<div class="driver-bar-bg"><div class="driver-bar-fill" style="width:${clamp((d.sigma / 0.65) * 100, 8, 100).toFixed(0)}%"></div></div>` +
      `<div class="driver-detail">${esc(d.detail)}</div></div>`,
    ).join('');

    const stepsHtml = r.farm_steps.map((txt, idx) => {
      const s = parseStepLine(txt);
      return `<li class="step-item"><span class="step-idx">${idx + 1}</span><div class="step-body">` +
        `<span class="step-title">${esc(s.title)}:</span> ${esc(s.action)}` +
        (s.cost || s.time ? `<div class="step-tags"><span class="step-pill">Cost: ${esc(s.cost)}</span><span class="step-pill time">Time: ${esc(s.time)}</span></div>` : '') +
        `</div></li>`;
    }).join('');

    drawer.innerHTML =
      `<div class="drawer-head"><div><h2 class="drawer-title">#${r.rank} ${esc(r.name)}</h2>` +
      `<div class="drawer-sub">${r.in_watchlist ? '<span class="badge badge-cyan">Watchlist ≥$50M</span>' : '<span class="badge badge-amber">Early Radar &lt;$50M</span>'}` +
      `<span class="badge badge-slate">${esc(r.category || 'Other')}</span>` +
      `<span class="mono">TVL ${fmtUsd(r.tvl_usd)}</span><span class="mono">7d ${fmtPct(r.change_7d)}</span>` +
      `<span class="mono">${r.age_days !== null ? r.age_days + 'd tracked' : 'Listed N/A'}</span>` +
      `<span>Chains: ${esc(r.chains.join(', '))}</span></div></div>` +
      `<button type="button" class="btn-close" id="btn-close-detail">✕ Close</button></div>` +

      `<div class="val-box"><div class="val-grid">` +
      `<div><div class="val-k">Bear (P25)</div><div class="val-v">${fmtUsd(r.implied_low_usd)}</div><div class="val-m">${loM.toFixed(2)}x TVL</div></div>` +
      `<div><div class="val-k">Implied Mid (P50)</div><div class="val-v mid">${fmtUsd(r.implied_value_usd)}</div><div class="val-m">${b.effective_multiple.toFixed(2)}x TVL</div></div>` +
      `<div><div class="val-k">Bull (P75)</div><div class="val-v">${fmtUsd(r.implied_high_usd)}</div><div class="val-m">${hiM.toFixed(2)}x TVL</div></div>` +
      `</div><div class="val-bar-wrap"><div class="range-track"><div class="range-bar" style="left:10%;width:80%"></div><div class="range-dot" style="left:50%"></div></div>` +
      `<div class="range-bounds"><span>Band: ${r.spread_ratio.toFixed(2)}x (Bull/Bear)</span><span>${esc(r.confidence)} Conf · σ=${r.sigma_log.toFixed(2)} · Risk ${r.uncertainty_score}/100</span></div></div></div>` +

      `<div class="drawer-cols"><div class="d-col">` +
      `<div class="d-section"><h3 class="d-title"><span>Valuation Basis &amp; Formula Audit</span><span class="mono" style="color:var(--ink-dim)">${b.peer_source === 'category' ? 'Category Peers' : 'Global Anchor'}</span></h3>` +
      `<table class="wf-table">` +
      `<tr><td>Sealed Snapshot TVL</td><td>${fmtUsd(r.tvl_usd)}</td></tr>` +
      `<tr><td>${esc(catNote)}</td><td>${b.shrunk_multiple.toFixed(3)}x</td></tr>` +
      `<tr><td>Scale Elasticity (β=${state.params.scale_beta.toFixed(2)} vs $50M)</td><td>× ${b.scale_multiplier.toFixed(3)}</td></tr>` +
      `<tr><td>7d Momentum (${fmtPct(r.change_7d)}, cap ${b.clamped_growth_pct.toFixed(1)}%)</td><td>× ${b.growth_multiplier.toFixed(3)}</td></tr>` +
      `<tr><td>Pre-Token Runway (${r.age_days !== null ? r.age_days + 'd' : 'est. 300d'})</td><td>× ${b.maturity_multiplier.toFixed(3)}</td></tr>` +
      `<tr><td>Multi-Chain Footprint (${r.chains.length} chain${r.chains.length === 1 ? '' : 's'})</td><td>× ${b.chain_multiplier.toFixed(3)}</td></tr>` +
      `<tr class="wf-total"><td>Implied Midpoint (${b.effective_multiple.toFixed(3)}x TVL)</td><td>${fmtUsd(r.implied_value_usd)}</td></tr></table>` +
      `<div class="peers-mini">${peersHtml}</div></div>` +

      `<div class="d-section"><h3 class="d-title"><span>Uncertainty Decomposition</span><span class="badge ${confCls(r.confidence)}">${esc(r.confidence)} Conf</span></h3>` +
      `<div class="driver-list">${driversHtml}</div>` +
      `<p class="caveat-note">Status: records no token in DefiLlama snapshot (${esc(DATA.as_of)}). Not proof no token exists, nor a launch-date prediction.</p></div>` +
      `</div><div class="d-col">` +

      `<div class="d-section"><h3 class="d-title"><span>Actionable Farm Plan (${r.farm_steps.length} Steps)</span><span class="mono" style="color:var(--ink-dim)">${esc(r.farm_summary.primary_chain)}</span></h3>` +
      `<div class="farm-head-grid">` +
      `<div class="farm-stat"><div class="val-k">Capital Tier</div><div class="mono">$${r.farm_summary.capital_usd}</div></div>` +
      `<div class="farm-stat"><div class="val-k">Est. Setup Gas</div><div class="mono">${esc(r.farm_summary.setup_gas)}</div></div>` +
      `<div class="farm-stat"><div class="val-k">Hold Horizon</div><div class="mono">${r.farm_summary.hold_days} days</div></div>` +
      `</div><ol class="step-list">${stepsHtml}</ol></div></div></div>`;

    document.getElementById('btn-close-detail').addEventListener('click', () => { state.selectedSlug = null; renderAll(); });
  }

  function renderComps() {
    const cats = Object.entries(DATA.benchmarks.categories).filter((kv) => kv[1].n >= 3).sort((a, b) => b[1].n - a[1].n).slice(0, 6);
    document.getElementById('bench-grid').innerHTML = cats.map(([k, v]) =>
      `<div class="bench-card"><div class="bench-cat" title="${esc(k)}">${esc(k)}</div><div class="bench-med">${v.med.toFixed(2)}x</div><div class="bench-sub">n=${v.n} · IQR ${v.p25.toFixed(2)}–${v.p75.toFixed(2)}x</div></div>`,
    ).join('');
    const list = DATA.live_comps.filter((c) => state.compCategory === 'all' || (c.category || 'Uncategorized') === state.compCategory);
    list.sort((a, b) => state.compSort === 'tvl' ? b.tvl_usd - a.tvl_usd : state.compSort === 'ratio' ? b.mcap_tvl_ratio - a.mcap_tvl_ratio : b.mcap_usd - a.mcap_usd);
    document.getElementById('comps-tbody').innerHTML = list.map((c, i) => {
      const dCls = c.change_7d === null ? 'delta-na' : c.change_7d >= 0 ? 'delta-pos' : 'delta-neg';
      return `<tr><td class="mono">${i + 1}</td><td><div class="proto-name">${esc(c.name)} <span class="badge badge-emerald">${esc(c.symbol || 'LIVE')}</span></div></td>` +
        `<td><span class="cat-tag">${esc(c.category || 'Other')}</span></td><td class="col-num mono">${fmtUsd(c.tvl_usd)}</td>` +
        `<td class="col-num mono" style="color:var(--emerald)">${fmtUsd(c.mcap_usd)}</td><td class="col-num mono" style="color:var(--cyan)">${c.mcap_tvl_ratio.toFixed(2)}x</td>` +
        `<td class="col-num mono ${dCls}">${fmtPct(c.change_7d)}</td><td style="color:var(--ink-dim);font-size:11px">${esc(c.chains.slice(0, 3).join(', '))}${c.chains.length > 3 ? ' +' + (c.chains.length - 3) : ''}</td></tr>`;
    }).join('');
  }

  function renderSandbox() {
    const specs = [
      { key: 'shrinkage_k', label: 'Empirical Bayes Prior (k)', min: 1, max: 15, step: 0.5, fmt: (v) => v.toFixed(1) + ' peers', help: `Higher k pulls thin categories toward global live median (${DATA.benchmarks.global_median.toFixed(2)}x).` },
      { key: 'scale_beta', label: 'TVL Scale Elasticity (β)', min: 0.65, max: 1.0, step: 0.01, fmt: (v) => 'β = ' + v.toFixed(2), help: '1.00 = linear TVL multiple; <1.00 reflects empirical compression on mega-TVL protocols.' },
      { key: 'growth_weight', label: '7d TVL Momentum Weight', min: 0, max: 0.8, step: 0.05, fmt: (v) => Math.round(v * 100) + '%', help: 'Weight applied to winsorized 7-day TVL change.' },
      { key: 'maturity_span', label: 'Runway Maturity Span', min: 0, max: 0.6, step: 0.02, fmt: (v) => '+' + Math.round(v * 100) + '%', help: 'Maturity factor gained over 3 years of pre-token track record.' },
      { key: 'interval_z', label: 'Range Band Multiplier (z)', min: 0.4, max: 1.25, step: 0.05, fmt: (v) => '±' + v.toFixed(2) + 'σ', help: 'Controls Bear/Bull spread around implied midpoint.' },
    ];
    const grid = document.getElementById('slider-grid');
    grid.innerHTML = specs.map((s) =>
      `<div class="slider-row"><div class="slider-top"><label for="sl-${s.key}">${esc(s.label)}</label><output>${esc(s.fmt(state.params[s.key]))}</output></div>` +
      `<input id="sl-${s.key}" type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${state.params[s.key]}" data-param="${s.key}">` +
      `<div class="slider-help">${esc(s.help)}</div></div>`,
    ).join('');
    grid.querySelectorAll('input[type="range"]').forEach((inp) => {
      inp.addEventListener('input', () => { state.params[inp.dataset.param] = Number(inp.value); recomputeBoard(); renderAll(); });
    });
    document.getElementById('sandbox-preview').innerHTML =
      '<strong style="color:var(--cyan)">Live Top 5 Under Current Parameters:</strong><div style="margin-top:5px;display:flex;flex-direction:column;gap:3px">' +
      state.rows.slice(0, 5).map((r) =>
        `<div class="mono" style="display:flex;justify-content:space-between"><span>#${r.rank} ${esc(r.name)}</span><span>${fmtUsd(r.implied_low_usd)} — <strong style="color:var(--cyan)">${fmtUsd(r.implied_value_usd)}</strong> — ${fmtUsd(r.implied_high_usd)} (${r.spread_ratio.toFixed(2)}x)</span></div>`,
      ).join('') + '</div>';
  }

  function populateDropdowns() {
    const addOpts = (selId, counts) => {
      const sel = document.getElementById(selId);
      Object.entries(counts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).forEach(([k, n]) => {
        const o = document.createElement('option'); o.value = k; o.textContent = `${k} (${n})`; sel.appendChild(o);
      });
    };
    const catM = {}, chM = {}, cCatM = {};
    DATA.rows.forEach((r) => {
      const cat = r.category || 'Uncategorized';
      catM[cat] = (catM[cat] || 0) + 1;
      r.chains.forEach((c) => { chM[c] = (chM[c] || 0) + 1; });
    });
    DATA.live_comps.forEach((c) => { const k = c.category || 'Uncategorized'; cCatM[k] = (cCatM[k] || 0) + 1; });
    addOpts('f-category', catM);
    addOpts('f-chain', chM);
    addOpts('c-category', cCatM);
  }

  function syncControls() {
    document.getElementById('f-search').value = state.search;
    document.getElementById('f-category').value = state.category;
    document.getElementById('f-chain').value = state.chain;
    document.getElementById('f-confidence').value = state.confidence;
    document.getElementById('f-momentum').value = state.momentum;
    document.getElementById('f-sort').value = state.sort;
    document.querySelectorAll('#f-tier .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.tier === state.tier));
    ['board', 'comps', 'model'].forEach((t) => {
      document.getElementById('tab-' + t).classList.toggle('active', state.tab === t);
      document.getElementById('view-' + t).hidden = state.tab !== t;
    });
  }

  function renderFooter() {
    const u = DATA.universe;
    document.getElementById('footbar').innerHTML =
      `<span>Reconciliation: ${u.ranked_pre_token} pre-token ranked (${u.watchlist_size} watchlist + ${u.early_size} early) + ${u.live_token_recorded} live-token separated + ${u.excluded_products} excluded = ${u.total_protocols} sealed protocols.</span>` +
      `<span>Sealed DefiLlama snapshot (${esc(DATA.as_of)}) · Zero network · Model ranges, not financial advice.</span>`;
  }

  function renderAll() {
    syncControls();
    renderHeader();
    const rows = filteredRows();
    renderKpis(rows);
    renderActiveBar(rows);
    renderTable(rows);
    renderDetail();
    if (state.tab === 'comps') renderComps();
    if (state.tab === 'model') renderSandbox();
    renderFooter();
  }

  function applyQuery() {
    const p = new URLSearchParams(window.location.search);
    if (p.has('tab') && ['board', 'comps', 'model'].includes(p.get('tab'))) state.tab = p.get('tab');
    if (p.has('tier') && ['all', 'watchlist', 'early'].includes(p.get('tier'))) state.tier = p.get('tier');
    ['category', 'chain', 'confidence', 'momentum', 'sort'].forEach((k) => { if (p.has(k)) state[k] = p.get(k); });
    if (p.has('q')) state.search = p.get('q');
    if (p.has('detail')) state.selectedSlug = p.get('detail');
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; renderAll(); }));
    document.querySelectorAll('#f-tier .seg-btn').forEach((b) => b.addEventListener('click', () => { state.tier = b.dataset.tier; renderAll(); }));
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    ['category', 'chain', 'confidence', 'momentum', 'sort'].forEach((k) => {
      document.getElementById('f-' + k).addEventListener('change', (e) => { state[k] = e.target.value; renderAll(); });
    });
    document.getElementById('btn-reset').addEventListener('click', () => {
      Object.assign(state, { tier: 'all', category: 'all', chain: 'all', confidence: 'all', momentum: 'all', sort: 'rank', search: '' });
      renderAll();
    });
    document.getElementById('board-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      state.selectedSlug = state.selectedSlug === tr.dataset.slug ? null : tr.dataset.slug;
      renderAll();
    });
    document.getElementById('c-category').addEventListener('change', (e) => { state.compCategory = e.target.value; renderComps(); });
    document.getElementById('c-sort').addEventListener('change', (e) => { state.compSort = e.target.value; renderComps(); });
    document.getElementById('btn-model-reset').addEventListener('click', () => { state.params = Object.assign({}, DATA.params); recomputeBoard(); renderAll(); });
  }

  populateDropdowns();
  applyQuery();
  bindEvents();
  renderAll();
})();

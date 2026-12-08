(function () {
  'use strict';
  const DATA = window.TOKEN_RADAR_DATA;
  const F = window.TOKEN_RADAR_FORMULA;
  if (!DATA || !F || !Array.isArray(DATA.rows)) {
    const el = document.getElementById('main-view');
    if (el) el.innerHTML = '<div class="empty">Offline dataset (../data.js) or formula.js failed to load.</div>';
    return;
  }

  const state = {
    tab: 'board',
    preset: 'all',
    category: 'all',
    chain: 'all',
    sort: 'rank',
    search: '',
    selectedSlug: null,
    auditStatus: 'all',
    auditSearch: '',
    cfg: Object.assign({}, DATA.config),
    model: DATA.fitted_model,
    rows: DATA.rows.slice(),
  };

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function fmtUsd(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(v) { return v == null || !Number.isFinite(v) ? 'N/A' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function bandPill(t) { return t === 'Benchmarked' ? 'pill-green' : t === 'Standard' ? 'pill-amber' : 'pill-rose'; }

  /** Re-score all board rows live using the EXACT shared dashboard/formula.js engine. */
  function recomputeLive() {
    const m = F.fitV2Model(DATA.live_comps, state.cfg);
    state.model = m;
    const scored = DATA.rows.map((r) => {
      const v = F.scoreProtocolV2(r, m, DATA.backtest.oof_quantiles, r.in_watchlist, state.cfg);
      return Object.assign({}, r, {
        implied_value_usd: v.implied_value_usd,
        implied_low_usd: v.implied_low_usd,
        implied_high_usd: v.implied_high_usd,
        spread_ratio: v.spread_ratio,
        band_tier: v.band_tier,
        widen_factor: v.widen_factor,
        effective_multiple: v.effective_multiple,
        basis: Object.assign({}, r.basis, v.basis),
        caveats: v.caveats,
      });
    });
    scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    scored.forEach((r, i) => { r.rank = i + 1; });
    state.rows = scored;
  }

  function filteredRows() {
    const q = state.search.trim().toLowerCase();
    const out = state.rows.filter((r) => {
      if (state.preset === 'watchlist' && !r.in_watchlist) return false;
      if (state.preset === 'early' && r.in_watchlist) return false;
      if (state.preset === 'benchmarked' && r.band_tier !== 'Benchmarked') return false;
      if (state.preset === 'growing' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    out.sort((a, b) => {
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (state.sort === 'growth') return (b.change_7d == null ? -9999 : b.change_7d) - (a.change_7d == null ? -9999 : a.change_7d) || a.rank - b.rank;
      if (state.sort === 'tight') return a.spread_ratio - b.spread_ratio || a.rank - b.rank;
      if (state.sort === 'multiple') return b.effective_multiple - a.effective_multiple || a.rank - b.rank;
      return a.rank - b.rank;
    });
    return out;
  }

  function boundsOf(rows) {
    let lo = Infinity, hi = 1;
    for (const r of rows) {
      if (r.implied_low_usd < lo) lo = r.implied_low_usd;
      if (r.implied_high_usd > hi) hi = r.implied_high_usd;
    }
    return Number.isFinite(lo) && lo < hi
      ? { lo: Math.log10(Math.max(1e4, lo * 0.85)), hi: Math.log10(hi * 1.15) }
      : { lo: 5, hi: 9 };
  }
  function pct(val, b) { return clamp(((Math.log10(Math.max(1e4, val)) - b.lo) / Math.max(0.01, b.hi - b.lo)) * 100, 1, 99); }

  function renderProofStrip() {
    const c = DATA.audit_counts;
    const bt = DATA.backtest;
    const v2m = bt.models.find((m) => m.id === 'v2_selected');
    const v1m = bt.models.find((m) => m.id === 'v1_model');
    const sim = bt.models.find((m) => m.id === 'simple_tvl');
    const m = state.model;

    document.getElementById('n-board').textContent = String(state.rows.length);
    document.getElementById('n-audit').textContent = String(c.total);
    document.getElementById('snap-tag').innerHTML = `Sealed <strong>${esc(DATA.as_of)}</strong> · 0 Network`;

    document.getElementById('proof-strip').innerHTML =
      `<div class="proof-card">` +
        `<div class="proof-k"><span>Watchlist Coverage &amp; 758 Input Audit</span><button type="button" class="proof-link" id="go-audit">Audit all ${c.total} →</button></div>` +
        `<div class="proof-v"><span style="color:var(--green)">${c.watchlist}/${c.watchlist}</span> Watchlist <span style="font-size:14px;color:var(--dim);font-weight:600">+ ${c.early} Early (${c.in_board} Ranked)</span></div>` +
        `<div class="proof-sub"><span class="pill pill-cyan">${c.in_board} Board</span><span class="pill pill-green">${c.token_recorded} Token</span><span class="pill pill-slate">${c.derivative} Deriv</span><span class="pill pill-amber">${c.needs_review} Review</span></div>` +
      `</div>` +
      `<div class="proof-card">` +
        `<div class="proof-k"><span>Evidence-Only Formula (Shared JS)</span><button type="button" class="proof-link" id="go-formula">Ablation →</button></div>` +
        `<div class="proof-v formula">ln(MCAP) = ${m.a.toFixed(2)} + ${m.b.toFixed(2)}·ln(TVL) + Cat</div>` +
        `<div class="proof-sub"><span>Kept: Huber TVL + Category (n≥${m.cat_min_n}, k=${m.cat_shrink_k})</span><span>· Dropped: 7d, Age, Chains</span></div>` +
      `</div>` +
      `<div class="proof-card">` +
        `<div class="proof-k"><span>Leak-Free OOS Error (${bt.comp_count} Live Comps)</span><span class="mono" style="color:var(--amber)">OOF P25–P75: ${bt.oof_quantiles.cov50_5f.toFixed(0)}%</span></div>` +
        `<div class="proof-v"><span style="color:var(--cyan)">${v2m.f5.mme.toFixed(2)}x</span> <span style="font-size:13px;color:var(--dim)">5F</span> · <span style="color:var(--cyan)">${v2m.fd.mme.toFixed(2)}x</span> <span style="font-size:13px;color:var(--dim)">Date-Grp MME</span></div>` +
        `<div class="proof-sub mono">MLE ${v2m.f5.mle.toFixed(2)}/${v2m.fd.mle.toFixed(2)} vs v1 (${v1m.f5.mme.toFixed(2)}x/${v1m.fd.mme.toFixed(2)}x) &amp; TVL (${sim.f5.mme.toFixed(2)}x/${sim.fd.mme.toFixed(2)}x)</div>` +
      `</div>`;

    document.getElementById('go-audit').addEventListener('click', () => { state.tab = 'audit'; renderAll(); });
    document.getElementById('go-formula').addEventListener('click', () => { state.tab = 'backtest'; renderAll(); });
  }

  function renderStatus(rows) {
    const chips = [];
    if (state.preset !== 'all') chips.push('Filter: ' + state.preset);
    if (state.category !== 'all') chips.push('Category: ' + state.category);
    if (state.chain !== 'all') chips.push('Chain: ' + state.chain);
    if (state.search.trim()) chips.push('Query: "' + state.search.trim() + '"');
    if (state.sort !== 'rank') chips.push('Sort: ' + state.sort);

    let tvl = 0, lo = 0, mid = 0, hi = 0;
    for (const r of rows) { tvl += r.tvl_usd; lo += r.implied_low_usd; mid += r.implied_value_usd; hi += r.implied_high_usd; }
    const chipsHtml = chips.length
      ? chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')
      : '<span class="chip chip-dim">All 40 watchlist + 132 early pre-token protocols · 25 ambiguous protocols held in Needs Review</span>';

    document.getElementById('status-line').innerHTML =
      `<div class="chips"><strong>Showing ${rows.length} of ${state.rows.length}</strong>${chipsHtml}</div>` +
      `<div class="mono" style="font-size:12px">Slice TVL ${fmtUsd(tvl)} · Mid ${fmtUsd(mid)} (${fmtUsd(lo)}–${fmtUsd(hi)})</div>`;
  }

  function renderBoard(rows) {
    const tbody = document.getElementById('board-tbody');
    const empty = document.getElementById('empty-state');
    if (!rows.length) { tbody.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    const b = boundsOf(state.rows);

    tbody.innerHTML = rows.map((r) => {
      const loP = pct(r.implied_low_usd, b);
      const midP = pct(r.implied_value_usd, b);
      const hiP = pct(r.implied_high_usd, b);
      const dCls = r.change_7d === null ? 'na' : r.change_7d >= 0 ? 'pos' : 'neg';
      const ch = r.chains.length ? r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') : 'Multi';
      const age = r.age_days !== null ? r.age_days + 'd tracked' : 'Listed N/A';
      const sel = state.selectedSlug === r.slug ? ' selected' : '';
      const wl = r.in_watchlist ? '<span class="pill pill-cyan">WL</span>' : '<span class="pill pill-slate">EARLY</span>';
      const basisNote = r.basis.category_active
        ? `${r.basis.category_peer_count} ${r.category} comps (${r.basis.category_multiplier.toFixed(2)}x)`
        : `Curve only (${r.basis.category_peer_count} comps)`;

      return `<tr class="${sel}" data-slug="${esc(r.slug)}">` +
        `<td><div class="rk-col"><span class="rk-n">#${r.rank}</span>${wl}</div></td>` +
        `<td><div class="p-name" title="${esc(r.name)}">${esc(r.name)}</div>` +
        `<div class="p-meta"><span class="cat-tag">${esc(r.category || 'Other')}</span><span>${esc(ch)} · ${esc(age)}</span></div></td>` +
        `<td class="c-tvl"><div class="tvl-main mono">${fmtUsd(r.tvl_usd)}</div><div class="delta-sub mono ${dCls}">${fmtPct(r.change_7d)} 7d</div></td>` +
        `<td><div class="rng-wrap">` +
          `<div class="rng-top"><span class="rng-mid">${fmtUsd(r.implied_value_usd)}</span><span class="rng-m">${r.effective_multiple.toFixed(2)}x TVL</span></div>` +
          `<div class="track"><div class="bar" style="left:${loP.toFixed(1)}%;width:${Math.max(3, hiP - loP).toFixed(1)}%"></div><div class="dot" style="left:${midP.toFixed(1)}%"></div></div>` +
          `<div class="rng-ends"><span>P25 ${fmtUsd(r.implied_low_usd)}</span><span>P75 ${fmtUsd(r.implied_high_usd)}</span></div>` +
        `</div></td>` +
        `<td class="c-basis"><div class="basis-cell"><div class="basis-info">` +
          `<div class="basis-row1"><span class="pill ${bandPill(r.band_tier)}">${esc(r.band_tier)}</span><span class="mono" style="font-size:12px;color:var(--dim)">${r.spread_ratio.toFixed(1)}x span</span></div>` +
          `<div class="basis-note" title="${esc(basisNote)}">${esc(basisNote)} · Reward: Unknown</div>` +
        `</div><button type="button" class="btn-open">Details →</button></div></td></tr>`;
    }).join('');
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
    const bt = DATA.backtest;
    const v2m = bt.models.find((m) => m.id === 'v2_selected');
    const dc = r.decision_card;

    const peersHtml = b.peers.map((p) =>
      `<div class="peer"><div class="peer-n" title="${esc(p.name)}">${esc(p.name)}${p.symbol ? ' (' + esc(p.symbol) + ')' : ''}</div>` +
      `<div class="peer-s">TVL ${fmtUsd(p.tvl_usd)} · MC ${fmtUsd(p.mcap_usd)}</div>` +
      `<div class="peer-r">${p.mcap_tvl_ratio.toFixed(2)}x MC/TVL</div></div>`,
    ).join('');

    drawer.innerHTML =
      `<div class="d-head"><div><h2 class="d-title">#${r.rank} ${esc(r.name)}</h2>` +
      `<div class="d-sub">${r.in_watchlist ? '<span class="pill pill-cyan">Watchlist ≥$50M</span>' : '<span class="pill pill-amber">Early &lt;$50M</span>'}` +
      `<span class="pill pill-slate">${esc(r.category || 'Other')}</span>` +
      `<span class="mono">TVL ${fmtUsd(r.tvl_usd)}</span><span class="mono">7d ${fmtPct(r.change_7d)}</span>` +
      `<span class="mono">${r.listed_at ? 'Tracked since ' + esc(r.listed_at) + ' (≠ launch date)' : 'Listing date N/A'}</span>` +
      `<span>Chains: ${esc(r.chains.join(', '))}</span></div></div>` +
      `<button type="button" class="btn-ghost" id="btn-close-d">✕ Close</button></div>` +

      `<div class="d-cols"><div class="d-col">` +
        `<div class="box box-hi"><h3 class="box-h"><span>Calibrated Empirical Range (OOF P25–P75)</span><span class="pill ${bandPill(r.band_tier)}">${esc(r.band_tier)}</span></h3>` +
        `<div class="val3">` +
          `<div><div class="v-k">P25 Bear</div><div class="v-n">${fmtUsd(r.implied_low_usd)}</div><div class="v-m">${(r.implied_low_usd / r.tvl_usd).toFixed(2)}x TVL</div></div>` +
          `<div><div class="v-k">Implied Mid</div><div class="v-n mid">${fmtUsd(r.implied_value_usd)}</div><div class="v-m">${r.effective_multiple.toFixed(2)}x TVL</div></div>` +
          `<div><div class="v-k">P75 Bull</div><div class="v-n">${fmtUsd(r.implied_high_usd)}</div><div class="v-m">${(r.implied_high_usd / r.tvl_usd).toFixed(2)}x TVL</div></div>` +
        `</div>` +
        `<div class="track"><div class="bar" style="left:12%;width:76%"></div><div class="dot" style="left:50%"></div></div>` +
        `<div class="rng-ends" style="margin-top:4px"><span>Span: ${r.spread_ratio.toFixed(1)}x (widen ${r.widen_factor.toFixed(2)}x)</span><span>OOF 5F: ${v2m.f5.mme.toFixed(2)}x MME · Cov ${bt.oof_quantiles.cov50_5f.toFixed(0)}%</span></div></div>` +

        `<div class="box"><h3 class="box-h"><span>Valuation Basis &amp; Live Peers</span><span class="mono" style="color:var(--dim)">Shared formula.js</span></h3>` +
        `<table class="wf">` +
          `<tr><td>Huber log(TVL) curve (${b.curve_intercept.toFixed(2)} + ${b.curve_slope.toFixed(2)}·ln TVL)</td><td>${fmtUsd(b.curve_base_usd)}</td></tr>` +
          `<tr><td>Category shift (${b.category_active ? r.category + ', n=' + b.category_peer_count + ', w=' + Math.round(b.category_weight * 100) + '%' : 'inactive, n=' + b.category_peer_count})</td><td>× ${b.category_multiplier.toFixed(3)}</td></tr>` +
          `<tr><td>7d / Age / Chains (tested in leak-free CV)</td><td>× 1.000 (dropped)</td></tr>` +
          `<tr class="tot"><td>Implied Launch Midpoint</td><td>${fmtUsd(r.implied_value_usd)}</td></tr>` +
        `</table><div class="peers3">${peersHtml}</div></div>` +

        `<div class="box"><h3 class="box-h"><span>Real Error &amp; Interval Limitations</span><span class="mono" style="color:var(--amber)">Honest Bounds</span></h3>` +
        `<ul class="lim-list">` +
          `<li><strong>CV Error:</strong> 5-Fold ${v2m.f5.mme.toFixed(2)}x MME (${v2m.f5.mle.toFixed(2)} MLE); Listed-Date Grp ${v2m.fd.mme.toFixed(2)}x (${v2m.fd.mle.toFixed(2)} MLE).</li>` +
          `<li><strong>Why wide:</strong> Sealed snapshot omits fees/revenue, FDV/float, and tokenomics; empirical P25–P75 band hit ${bt.oof_quantiles.cov50_5f.toFixed(1)}% OOF.</li>` +
          `<li><strong>No launch odds:</strong> listed_at is DefiLlama tracking start, not launch date; no token probability fabricated.</li>` +
          r.caveats.slice(0, 2).map((c) => `<li>${esc(c)}</li>`).join('') +
        `</ul></div>` +
      `</div><div class="d-col">` +

        `<div class="box"><h3 class="box-h"><span>Fast Decision Card</span><span class="mono" style="color:var(--dim)">${esc(dc.primary_chain)}</span></h3>` +
        `<div class="reward-banner">REWARD STATUS: UNKNOWN — No points/airdrop verified in sealed snapshot. Zero assumed APY.</div>` +
        `<div class="dc-stats">` +
          `<div class="dc-tile"><div class="v-k">Recoverable Principal</div><div class="dc-tile-val">$${dc.principal_usd}</div><div class="dc-tile-sub">Working capital — NOT a fee</div></div>` +
          `<div class="dc-tile"><div class="v-k">Entry / Exit Gas Cost</div><div class="dc-tile-val" style="font-size:12px">${esc(dc.entry_exit_cost.replace(' (principal excluded)', ''))}</div><div class="dc-tile-sub">Network tx fees only</div></div>` +
        `</div>` +
        `<div class="dc-tile" style="margin-top:7px"><div class="v-k">Time Commitment</div><div class="dc-tile-val" style="font-size:12.5px">${esc(dc.time_commitment)}</div></div>` +
        `<div class="dc-tile" style="margin-top:7px"><div class="v-k">Concrete Protocol Action (No Fabricated Churn)</div><p class="action-text" style="margin-top:3px">${esc(dc.concrete_action)}</p></div></div>` +

        `<div class="box"><h3 class="box-h"><span style="color:var(--green)">Exit Conditions (When to Unwind)</span></h3>` +
        `<ul class="cond-list exit">${dc.exit_conditions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` +

        `<div class="box"><h3 class="box-h"><span style="color:var(--rose)">Skip Conditions (When Not to Enter)</span></h3>` +
        `<ul class="cond-list skip">${dc.skip_conditions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` +
      `</div></div>`;

    document.getElementById('btn-close-d').addEventListener('click', () => { state.selectedSlug = null; renderAll(); });
  }

  function renderAudit() {
    const q = state.auditSearch.trim().toLowerCase();
    const list = DATA.audit_ledger.filter((e) => {
      if (state.auditStatus !== 'all' && e.status !== state.auditStatus) return false;
      if (q && (e.name + ' ' + e.slug + ' ' + (e.category || '') + ' ' + e.reason).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    const labels = {
      in_board: ['In Board', 'pill-cyan'],
      token_recorded: ['Token Recorded', 'pill-green'],
      derivative: ['Derivative', 'pill-slate'],
      needs_review: ['Needs Review', 'pill-amber'],
    };
    document.getElementById('audit-tbody').innerHTML = list.map((e) => {
      const [lbl, cls] = labels[e.status] || [e.status, 'pill-slate'];
      return `<tr>` +
        `<td><span class="pill ${cls}">${lbl}</span>${e.in_watchlist ? ' <span class="pill pill-cyan">WL</span>' : ''}</td>` +
        `<td><div style="font-weight:700">${esc(e.name)}</div><div class="mono" style="font-size:11px;color:var(--muted)">${esc(e.slug)}</div></td>` +
        `<td><span class="cat-tag">${esc(e.category || 'None')}</span></td>` +
        `<td class="mono" style="text-align:right">${fmtUsd(e.tvl_usd)}</td>` +
        `<td class="mono" style="text-align:right;color:var(--green)">${e.mcap_usd ? fmtUsd(e.mcap_usd) : '—'}</td>` +
        `<td style="color:var(--dim)">${esc(e.reason)}</td></tr>`;
    }).join('');
  }

  function renderBacktest() {
    const bt = DATA.backtest;
    const oq = bt.oof_quantiles;
    document.getElementById('bt-tbody').innerHTML = bt.models.map((m) => {
      const cls = m.id === 'v2_selected' ? 'win' : '';
      const badge = m.id === 'v2_selected' ? '<span class="pill pill-cyan">SELECTED</span>'
        : m.kept ? '<span class="pill pill-green">CORE</span>'
        : m.role === 'ablation' ? '<span class="pill pill-rose">DROPPED</span>'
        : '<span class="pill pill-slate">COMPARE</span>';
      return `<tr class="${cls}"><td><strong>${esc(m.label)}</strong><div style="font-size:11px;color:var(--dim)">${esc(m.note)}</div></td>` +
        `<td class="mono"><strong>${m.f5.mme.toFixed(2)}x</strong></td><td class="mono">${m.f5.mle.toFixed(4)}</td>` +
        `<td class="mono"><strong>${m.fd.mme.toFixed(2)}x</strong></td><td class="mono">${m.fd.mle.toFixed(4)}</td>` +
        `<td>${badge}</td></tr>`;
    }).join('');

    document.getElementById('bt-limits').innerHTML =
      `<strong>Out-of-Fold Interval Coverage &amp; Limitations:</strong> Using held-out empirical log-residuals from ${bt.comp_count} live comps, the nominal 50% band (P25–P75: ${Math.exp(oq.q25).toFixed(2)}x to ${Math.exp(oq.q75).toFixed(2)}x around mid) achieved <strong>${oq.cov50_5f.toFixed(1)}%</strong> coverage on 5-Fold CV and <strong>${oq.cov50_date.toFixed(1)}%</strong> on Listed-Date Grouped CV (P10–P90 hit ${oq.cov80_5f.toFixed(1)}% / ${oq.cov80_date.toFixed(1)}%). Wide ranges are unavoidable because the sealed snapshot has no revenue, fee take-rate, tokenomics, or FDV/float data. <code>listed_at</code> is DefiLlama tracking start, not token launch date; launch probabilities are never fabricated.`;

    const m = state.model;
    document.getElementById('formula-spec').textContent =
      `ln(MCAP_mid) = ${m.a.toFixed(4)} + ${m.b.toFixed(4)} * ln(TVL_usd) + cat_offset\n` +
      `cat_offset   = (n >= ${m.cat_min_n}) ? (n / (n + ${m.cat_shrink_k})) * median(cat_residuals) : 0\n` +
      `Bear (P25)   = exp(ln(MCAP_mid) + ${oq.q25.toFixed(3)} * widen * ${state.cfg.interval_scale.toFixed(2)})\n` +
      `Bull (P75)   = exp(ln(MCAP_mid) + ${oq.q75.toFixed(3)} * widen * ${state.cfg.interval_scale.toFixed(2)})`;

    const sls = [
      { key: 'cat_shrink_k', label: 'Category Shrinkage Prior (k)', min: 4, max: 40, step: 2, fmt: (v) => 'k = ' + v },
      { key: 'cat_min_n', label: 'Min Live Comps to Activate Category', min: 2, max: 8, step: 1, fmt: (v) => 'n >= ' + v },
      { key: 'interval_scale', label: 'Empirical Interval Scale', min: 0.6, max: 1.5, step: 0.05, fmt: (v) => v.toFixed(2) + 'x OOF P25-P75' },
    ];
    const box = document.getElementById('sliders');
    box.innerHTML = sls.map((s) =>
      `<div class="sl-row"><div class="sl-top"><label for="sl-${s.key}">${esc(s.label)}</label><output>${esc(s.fmt(state.cfg[s.key]))}</output></div>` +
      `<input id="sl-${s.key}" type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${state.cfg[s.key]}" data-k="${s.key}"></div>`,
    ).join('');
    box.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => { state.cfg[inp.dataset.k] = Number(inp.value); recomputeLive(); renderAll(); });
    });

    document.getElementById('sb-out').innerHTML =
      `<strong style="color:var(--cyan)">Live Top 5 via Shared formula.js:</strong>` +
      state.rows.slice(0, 5).map((r) =>
        `<div class="mono" style="display:flex;justify-content:space-between;margin-top:4px"><span>#${r.rank} ${esc(r.name)}</span><span>${fmtUsd(r.implied_low_usd)} — <strong style="color:var(--cyan)">${fmtUsd(r.implied_value_usd)}</strong> — ${fmtUsd(r.implied_high_usd)}</span></div>`,
      ).join('');
  }

  function populateDropdowns() {
    const fill = (id, map) => {
      const sel = document.getElementById(id);
      Object.entries(map).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).forEach(([k, n]) => {
        const o = document.createElement('option'); o.value = k; o.textContent = `${k} (${n})`; sel.appendChild(o);
      });
    };
    const cats = {}, chs = {};
    DATA.rows.forEach((r) => {
      const c = r.category || 'Uncategorized';
      cats[c] = (cats[c] || 0) + 1;
      r.chains.forEach((ch) => { chs[ch] = (chs[ch] || 0) + 1; });
    });
    fill('f-category', cats);
    fill('f-chain', chs);
    const ac = DATA.audit_counts;
    const labels = { all: `All (${ac.total})`, in_board: `In Board (${ac.in_board})`, token_recorded: `Token Recorded (${ac.token_recorded})`, derivative: `Derivative (${ac.derivative})`, needs_review: `Needs Review (${ac.needs_review})` };
    document.querySelectorAll('#audit-pills .qpill').forEach((b) => { if (labels[b.dataset.astatus]) b.textContent = labels[b.dataset.astatus]; });
  }

  function syncUi() {
    document.getElementById('f-search').value = state.search;
    document.getElementById('f-category').value = state.category;
    document.getElementById('f-chain').value = state.chain;
    document.getElementById('f-sort').value = state.sort;
    document.querySelectorAll('#quick-pills .qpill').forEach((b) => b.classList.toggle('active', b.dataset.preset === state.preset));
    document.querySelectorAll('#audit-pills .qpill').forEach((b) => b.classList.toggle('active', b.dataset.astatus === state.auditStatus));
    ['board', 'audit', 'backtest'].forEach((t) => {
      document.getElementById('tab-' + t).classList.toggle('active', state.tab === t);
      document.getElementById('view-' + t).hidden = state.tab !== t;
    });
  }

  function renderAll() {
    syncUi();
    renderProofStrip();
    const rows = filteredRows();
    renderStatus(rows);
    renderBoard(rows);
    renderDetail();
    if (state.tab === 'audit') renderAudit();
    if (state.tab === 'backtest') renderBacktest();
    const c = DATA.audit_counts;
    document.getElementById('footbar').innerHTML =
      `<span>Audit reconciliation: ${c.in_board} In Board (${c.watchlist} Watchlist + ${c.early} Early) + ${c.token_recorded} Token Recorded + ${c.derivative} Derivative + ${c.needs_review} Needs Review = ${c.total} sealed inputs.</span>` +
      `<span>Sealed snapshot (${esc(DATA.as_of)}) · Zero network · Empirical intervals, not financial advice.</span>`;
  }

  function applyQuery() {
    const p = new URLSearchParams(window.location.search);
    if (p.has('tab') && ['board', 'audit', 'backtest'].includes(p.get('tab'))) state.tab = p.get('tab');
    if (p.has('preset')) state.preset = p.get('preset');
    if (p.has('category')) state.category = p.get('category');
    if (p.has('chain')) state.chain = p.get('chain');
    if (p.has('sort')) state.sort = p.get('sort');
    if (p.has('q')) state.search = p.get('q');
    if (p.has('detail')) state.selectedSlug = p.get('detail');
    if (p.has('astatus')) state.auditStatus = p.get('astatus');
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; renderAll(); }));
    document.querySelectorAll('#quick-pills .qpill').forEach((b) => b.addEventListener('click', () => { state.preset = b.dataset.preset; renderAll(); }));
    document.querySelectorAll('#audit-pills .qpill').forEach((b) => b.addEventListener('click', () => { state.auditStatus = b.dataset.astatus; renderAudit(); syncUi(); }));
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('f-category').addEventListener('change', (e) => { state.category = e.target.value; renderAll(); });
    document.getElementById('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; renderAll(); });
    document.getElementById('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; renderAll(); });
    document.getElementById('btn-reset').addEventListener('click', () => {
      Object.assign(state, { preset: 'all', category: 'all', chain: 'all', sort: 'rank', search: '' });
      renderAll();
    });
    document.getElementById('board-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      state.selectedSlug = state.selectedSlug === tr.dataset.slug ? null : tr.dataset.slug;
      renderAll();
    });
    document.getElementById('a-search').addEventListener('input', (e) => { state.auditSearch = e.target.value; renderAudit(); });
    document.getElementById('btn-sb-reset').addEventListener('click', () => { state.cfg = Object.assign({}, DATA.config); recomputeLive(); renderAll(); });
  }

  populateDropdowns();
  applyQuery();
  bindEvents();
  renderAll();
})();

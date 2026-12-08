// Token Radar v2 Model & 758-Protocol Universe Audit Engine.
// Uses dashboard/formula.js as the single shared valuation & leak-free CV engine
// so Node generation and the offline browser page run the exact same math.

import formula from '../dashboard/formula.js';
import { runLeakFreeBacktest, type BacktestReport } from './backtest.ts';
import { buildDecisionCard, decisionCardToSteps, type DecisionCard } from './farm.ts';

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

export type AuditStatus = 'in_board' | 'token_recorded' | 'derivative' | 'needs_review';

export interface AuditEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  symbol: string | null;
  status: AuditStatus;
  in_watchlist: boolean;
  reason: string;
}

export interface PeerSample {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl_ratio: number;
}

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
  band_tier: 'Benchmarked' | 'Standard' | 'Wide Caveat';
  widen_factor: number;
  effective_multiple: number;
  basis: {
    curve_base_usd: number;
    curve_intercept: number;
    curve_slope: number;
    category_peer_count: number;
    category_active: boolean;
    category_weight: number;
    category_multiplier: number;
    oof_q25_ln: number;
    oof_q75_ln: number;
    peers: PeerSample[];
  };
  caveats: string[];
  decision_card: DecisionCard;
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

export interface RadarDatasetV2 {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  config: {
    huber_delta: number;
    cat_shrink_k: number;
    cat_min_n: number;
    interval_scale: number;
  };
  fitted_model: ReturnType<typeof formula.fitV2Model>;
  backtest: BacktestReport;
  audit_counts: {
    total: number;
    in_board: number;
    watchlist: number;
    early: number;
    token_recorded: number;
    live_comps: number;
    derivative: number;
    needs_review: number;
  };
  rows: BoardRow[];
  audit_ledger: AuditEntry[];
  live_comps: LiveCompRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'v2-robust-logtvl';

const VERSIONED_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const DERIVATIVE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const REVIEW_CATEGORIES = new Set([
  'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper', 'Crypto Card Issuer', 'CeDeFi',
]);

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Classify every single protocol of the 758-row sealed snapshot with an explicit, non-padded reason. */
export function classifyUniverse(snapshot: Snapshot): AuditEntry[] {
  const wlSet = new Set(snapshot.watchlist);
  return snapshot.protocols.map((p): AuditEntry => {
    const inWl = wlSet.has(p.slug);
    const hasToken = p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;

    if (hasToken) {
      const isComp = p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX';
      const tokLabel = p.symbol ? `${p.symbol}` : p.gecko_id ? `${p.gecko_id}` : 'market cap recorded';
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'token_recorded', in_watchlist: inWl,
        reason: isComp
          ? `Token recorded (${tokLabel}); used as live empirical valuation comp`
          : `Token recorded (${tokLabel}); excluded from comps (${p.category === 'CEX' ? 'CEX' : 'no mcap_usd'})`,
      };
    }

    if (inWl) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'in_board', in_watchlist: true,
        reason: 'Official watchlist (>= $50M floor, no token recorded, independent protocol)',
      };
    }

    if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'derivative', in_watchlist: false,
        reason: `Excluded category (${p.category}): bridge, CEX, or liquid/restaked wrapper`,
      };
    }
    if (VERSIONED_RE.test(p.name)) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'derivative', in_watchlist: false,
        reason: 'Versioned pool/deployment suffix (V2/2.0 etc.) of an existing protocol family',
      };
    }
    if (WRAPPED_RE.test(p.name)) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'derivative', in_watchlist: false,
        reason: 'Wrapped/staked/staking token derivative rather than standalone pre-token protocol',
      };
    }
    if (EXCHANGE_RE.test(p.name)) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'derivative', in_watchlist: false,
        reason: 'Centralized exchange product prefix',
      };
    }

    if (p.tvl_usd >= snapshot.floor_usd) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'needs_review', in_watchlist: false,
        reason: 'TVL >= $50M but omitted from official watchlist (likely parent-protocol product; verify manually)',
      };
    }
    if (p.category !== null && REVIEW_CATEGORIES.has(p.category)) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'needs_review', in_watchlist: false,
        reason: `Wrapper/CeFi-adjacent category (${p.category}) below $50M: verify independent token eligibility`,
      };
    }
    if (p.listed_at === null && p.change_7d === null) {
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, symbol: p.symbol,
        status: 'needs_review', in_watchlist: false,
        reason: 'Missing both DefiLlama listing date and 7d TVL history: held out for manual check',
      };
    }

    return {
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
      listed_at: p.listed_at, symbol: p.symbol,
      status: 'in_board', in_watchlist: false,
      reason: 'Early pre-token candidate (< $50M TVL, no token recorded, passes derivative/review filters)',
    };
  });
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; dataset: RadarDatasetV2 } {
  const auditLedger = classifyUniverse(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const liveComps: LiveCompRow[] = snapshot.protocols
    .filter((p) => (p.mcap_usd !== null && p.mcap_usd > 0) && p.tvl_usd > 0 && p.category !== 'CEX')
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

  // Build peer samples by category (and global fallback)
  const peersByCat = new Map<string, PeerSample[]>();
  for (const c of liveComps) {
    const k = c.category ?? 'Uncategorized';
    const arr = peersByCat.get(k);
    const sample: PeerSample = {
      slug: c.slug, name: c.name, symbol: c.symbol, category: c.category,
      tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, mcap_tvl_ratio: c.mcap_tvl_ratio,
    };
    if (arr) arr.push(sample);
    else peersByCat.set(k, [sample]);
  }
  for (const arr of peersByCat.values()) {
    arr.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  }
  const globalPeers: PeerSample[] = [...liveComps]
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 3)
    .map((c) => ({
      slug: c.slug, name: c.name, symbol: c.symbol, category: c.category,
      tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, mcap_tvl_ratio: c.mcap_tvl_ratio,
    }));

  // 1. Run fixed, zero-leakage 5-fold and listed-date grouped CV
  const cfg = { ...formula.DEFAULT_V2_CONFIG };
  const backtest = runLeakFreeBacktest(liveComps, snapshot.as_of, snapshot.floor_usd, cfg);
  // 2. Fit v2 model on all 119 live comparables using exact same shared function
  const fittedModel = formula.fitV2Model(liveComps, cfg);

  // 3. Score every protocol classified as in_board
  const boardEntries = auditLedger.filter((e) => e.status === 'in_board');
  const scored = boardEntries.map((entry) => {
    const p = bySlug.get(entry.slug)!;
    const age = formula.ageDays(snapshot.as_of, p.listed_at);
    const val = formula.scoreProtocolV2(p, fittedModel, backtest.oof_quantiles, entry.in_watchlist, cfg);
    const card = buildDecisionCard(p, age);
    const catKey = p.category ?? 'Uncategorized';
    const catPeers = peersByCat.get(catKey);
    const peers = catPeers && catPeers.length >= cfg.cat_min_n ? catPeers.slice(0, 3) : globalPeers;
    return { p, entry, age, val, card, peers };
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
    in_watchlist: item.entry.in_watchlist,
    tier: item.entry.in_watchlist ? 'watchlist' : 'early',
    token_status: 'no_token_recorded',
    age_days: item.age,
    implied_value_usd: item.val.implied_value_usd,
    implied_low_usd: item.val.implied_low_usd,
    implied_high_usd: item.val.implied_high_usd,
    spread_ratio: item.val.spread_ratio,
    band_tier: item.val.band_tier as BoardRow['band_tier'],
    widen_factor: item.val.widen_factor,
    effective_multiple: item.val.effective_multiple,
    basis: {
      ...item.val.basis,
      peers: item.peers,
    },
    caveats: item.val.caveats,
    decision_card: item.card,
    farm_steps: decisionCardToSteps(item.card),
  }));

  const wlCount = board.filter((r) => r.in_watchlist).length;
  const counts = {
    total: auditLedger.length,
    in_board: board.length,
    watchlist: wlCount,
    early: board.length - wlCount,
    token_recorded: auditLedger.filter((e) => e.status === 'token_recorded').length,
    live_comps: liveComps.length,
    derivative: auditLedger.filter((e) => e.status === 'derivative').length,
    needs_review: auditLedger.filter((e) => e.status === 'needs_review').length,
  };

  // Sort audit ledger by TVL descending for clean browsing
  const sortedLedger = [...auditLedger].sort(
    (a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );

  const dataset: RadarDatasetV2 = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    config: cfg,
    fitted_model: fittedModel,
    backtest,
    audit_counts: counts,
    rows: board,
    audit_ledger: sortedLedger,
    live_comps: liveComps,
  };

  return { board, dataset };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not valid JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json must be a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json missing valid as_of');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json missing source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json missing floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json missing protocols');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json missing watchlist');

  const protocols: SnapshotProtocol[] = o.protocols.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new SnapshotError(`protocol[${idx}] is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol[${idx}] lacks slug, name, or finite tvl_usd`);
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

export function validateBoard(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows (gate requires 100..4000)`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
  }
  const missingWl = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missingWl.length > 0) return `missing ${missingWl.length} watchlist slugs: ${missingWl.slice(0, 5).join(', ')}`;

  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i} has rank ${row.rank}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `${row.slug} invalid implied_value_usd ${row.implied_value_usd}`;
    }
    if (row.implied_low_usd <= 0 || row.implied_low_usd > row.implied_value_usd || row.implied_high_usd < row.implied_value_usd) {
      return `${row.slug} invalid interval [${row.implied_low_usd}, ${row.implied_value_usd}, ${row.implied_high_usd}]`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `rank ${row.rank} outranks rank ${i}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm_steps`;
    for (const s of row.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `${row.slug} step length ${len}`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share identical implied_value_usd';
  }
  return null;
}

export function buildDataScript(dataset: RadarDatasetV2): string {
  return `window.TOKEN_RADAR_DATA=${JSON.stringify(dataset)};\n`;
}

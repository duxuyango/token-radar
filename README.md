# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/duxuyango/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/duxuyango/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Offline pre-token launch radar built from the sealed DefiLlama snapshot (`snapshot.json`). Ranks 178 clean pre-token protocols — covering all 40/40 official watchlist protocols (`TVL >= $50M`) plus 138 sub-`$50M` early candidates — using empirical peer-calibrated valuation ranges (`Bear P25 — Implied Mid P50 — Bull P75`), explicit formula basis and live peer comps, five-factor uncertainty decomposition, and chain-aware 6-step farm plans.

## Highlights

- **Strict Pre-Token Separation**: Covers 100% of the official watchlist (40) and 138 clean sub-`$50M` pre-token protocols while isolating all 416 token-recording protocols (119 non-CEX live protocols with market cap calibrate the empirical benchmarks).
- **Peer-Calibrated Valuation Ranges**: Computes category `MCAP/TVL` multiples via Empirical Bayes shrinkage (`n >= 2` threshold) combined with sub-linear TVL scale elasticity (`beta = 0.85`), winsorized 7d TVL momentum, pre-token operating runway, and multi-chain footprint.
- **Transparent Evidence & Uncertainty**: Every protocol detail audit displays Bear / Mid / Bull dollar bounds, multiplier waterfall, named live peers from the same sealed snapshot, quantified uncertainty drivers (`sigma_log`, confidence tier), and an explicit data-honesty caveat.
- **Zero-Network Static Dashboard**: Runs completely offline with zero external requests, includes sortable/filterable board, protocol audit drawer, `Live Peer Comps (119)` tab, and an interactive `Model & Sandbox` recalculation tab.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Then open `out/dashboard/index.html` locally in any modern browser (requires Node.js 22.18+, standard library only, zero npm install).

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

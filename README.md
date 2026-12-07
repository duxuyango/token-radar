# Token Radar (Local Build — `token-radar-01`)

An offline-first pre-token launch radar built exclusively from the sealed DefiLlama snapshot (`snapshot.json`).

## Highlights
- **Full Watchlist + Early Coverage**: Ranks **178** clean pre-token protocols — covering all **40/40** official watchlist protocols (`TVL >= $50M`) plus **138** clean sub-`$50M` early candidates, while keeping all **416** token-recording protocols strictly separated.
- **Empirical Range Valuations (No Hardcoded Names)**: Derives category `MCAP/TVL` multiples via Empirical Bayes shrinkage over the snapshot's **119** non-CEX live comparables, combined with sub-linear TVL scale elasticity (`beta = 0.85`), winsorized 7-day TVL momentum, pre-token operating runway, and multi-chain footprint.
- **Transparent Basis & Uncertainty Decomposition**: Every protocol shows a **Bear (P25) — Implied Mid (P50) — Bull (P75)** valuation interval, multiplier waterfall, named live peers from the same snapshot, and a quantified uncertainty score driven by peer dispersion, sample coverage, 7d volatility, listing maturity, and tier scope.
- **Chain-Aware Farm Plans**: Each protocol carries 6 concrete farming steps with capital sizing, chain-calibrated gas costs, hold windows, and risk checks.

## Run Locally (Offline, Node.js >= 22.18)

```bash
node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out
```

Open `out/dashboard/index.html` in any local browser (zero network requests required).

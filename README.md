# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/duxuyango/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/duxuyango/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Offline pre-token launch radar (`v2`) built solely from the sealed DefiLlama snapshot (`snapshot.json`). Audits all 758 protocols explicitly (`172` In Board = `40/40` official watchlist + `132` clean early `<$50M`, `416` Token Recorded, `145` Derivative/Infra, `25` Needs Review — zero padding), scores with a shared leak-free CV-validated Huber `log(TVL)` + Empirical Bayes category model (`dashboard/formula.js`), reports real out-of-sample errors & interval limitations, and generates fast Go/Skip operational decision cards.

## Model Evidence (Leak-Free CV, n = 119 Live Non-CEX Comps)

| Model | 5-Fold MME | 5-Fold MLE | Listed-Date Grp MME | Listed-Date Grp MLE | Status |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Simple TVL Baseline | 4.88x | 1.7704 | 4.91x | 1.7720 | Baseline |
| v1 Model | 4.39x | 1.7089 | 3.80x | 1.7022 | Prior |
| Robust `log(TVL)` [Huber] | 3.44x | 1.5644 | 3.25x | 1.5716 | Core |
| **v2: Huber `log(TVL)` + Category (`n>=3, k=18`)** | **3.18x** | **1.5420** | **3.14x** | **1.5674** | **Selected** |
| + 7d Growth / + Tracked Age / + Chain Count | 3.26x–3.51x | 1.5649–1.5709 | 3.30x–3.89x | 1.5743–1.6867 | Dropped |

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Then open `out/dashboard/index.html` locally in any browser (Node.js 22.18+, standard library only, zero network).

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

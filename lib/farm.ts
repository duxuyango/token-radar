// Fast-decision operational plan generator for Token Radar v2.
// Strictly separates recoverable principal from entry/exit network gas costs,
// marks unverified token/points rewards as Unknown, avoids fabricated yields or
// churn trades, and provides concrete Exit & Skip decision rules.

export interface ProtocolFacts {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
}

export interface DecisionCard {
  reward_status: string;
  primary_chain: string;
  concrete_action: string;
  principal_usd: number;
  principal_note: string;
  entry_exit_cost: string;
  time_commitment: string;
  review_days: number;
  exit_conditions: string[];
  skip_conditions: string[];
}

interface ChainCost {
  tier: 'mainnet' | 'btc' | 'low-fee' | 'l2';
  entryExitGas: string;
  setupTime: string;
  minPrincipalUsd: number;
}

const LOW_FEE_CHAINS = new Set([
  'solana', 'sui', 'algorand', 'stellar', 'ripple', 'tron', 'noble', 'aptos', 'near', 'ton', 'sei', 'bittensor',
]);
const BTC_CHAINS = new Set(['bitcoin', 'bsquared', 'mezo', 'core', 'babylon genesis', 'rootstock', 'stacks']);

export function chainCostProfile(chain: string): ChainCost {
  const key = chain.trim().toLowerCase();
  if (key === 'ethereum') {
    return {
      tier: 'mainnet',
      entryExitGas: '$6-$18 entry + $6-$18 exit gas (off-peak UTC; principal excluded)',
      setupTime: '10-15 min setup; 5 min/wk check',
      minPrincipalUsd: 500,
    };
  }
  if (BTC_CHAINS.has(key)) {
    return {
      tier: 'btc',
      entryExitGas: '$4-$12 entry + $4-$12 exit network fee (principal excluded)',
      setupTime: '20-40 min incl. confirmations; 5 min/wk check',
      minPrincipalUsd: 300,
    };
  }
  if (LOW_FEE_CHAINS.has(key)) {
    return {
      tier: 'low-fee',
      entryExitGas: 'under $0.05 entry + under $0.05 exit tx fee (principal excluded)',
      setupTime: '5-10 min setup; 5 min/wk check',
      minPrincipalUsd: 100,
    };
  }
  return {
    tier: 'l2',
    entryExitGas: '$0.15-$1.00 entry + $0.15-$1.00 exit gas (principal excluded)',
    setupTime: '8-12 min setup; 5 min/wk check',
    minPrincipalUsd: 150,
  };
}

function protocolActionSpec(p: ProtocolFacts, principal: number, chain: string): {
  action: string;
  exitSpecific: string;
  skipSpecific: string;
} {
  const cat = (p.category ?? '').toLowerCase();
  const n = p.name;

  if (cat.includes('curator') || cat.includes('allocator')) {
    return {
      action: `Deposit $${principal} USDC (or chain-native blue chip) into a single flagship ${n} vault on ${chain} and hold the vault receipt shares.`,
      exitSpecific: `Unwind if ${n}'s curator fee changes, withdrawal queue exceeds 7 days, or 7d TVL drops >25%.`,
      skipSpecific: `Skip if vault deposit caps are full, instant redemption is disabled, or curator mandates are undisclosed.`,
    };
  }
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    return {
      action: `Supply $${principal} USDC as single-sided collateral on ${n} (${chain}); avoid leverage unless you actively monitor liquidation health.`,
      exitSpecific: `Withdraw if utilization nears 95% (liquidity crunch), borrow-market bad debt appears, or 7d TVL falls >25%.`,
      skipSpecific: `Skip if isolated pool liquidity is thin or smart-contract audit disclosures are missing.`,
    };
  }
  if (cat.includes('dex') || cat.includes('liquidity manager')) {
    return {
      action: `Provide $${principal} liquidity to a single correlated or high-volume pool on ${n} (${chain}); avoid artificial wash-swap churn.`,
      exitSpecific: `Exit LP if pool volume dries up, peg diverges >1%, or impermanent loss exceeds your risk tolerance.`,
      skipSpecific: `Skip if only volatile thin pairs are available or entry/exit slippage exceeds 0.5%.`,
    };
  }
  if (cat.includes('derivative') || cat.includes('perpetual') || cat.includes('basis')) {
    return {
      action: `Deposit $${principal} USDC into ${n}'s margin or basis vault on ${chain} with <=1x unlevered or hedged exposure (no speculative leverage).`,
      exitSpecific: `Close and withdraw if funding turns persistently negative, withdrawal delays exceed 48h, or TVL drops >25%.`,
      skipSpecific: `Skip if participation requires high-leverage trading fees or jurisdiction blocks apply.`,
    };
  }
  if (cat.includes('rwa') || cat.includes('stablecoin')) {
    return {
      action: `Acquire or mint $${principal} of ${n}'s yield-bearing RWA or stable asset on ${chain} only after confirming redemption terms, and hold in self-custody.`,
      exitSpecific: `Redeem if secondary-market discount exceeds 1%, redemption T+N settlement stalls, or reserve attestation lapses.`,
      skipSpecific: `Skip if KYC/accreditation blocks your wallet or minimum redemption size exceeds your $${principal} principal.`,
    };
  }
  if (cat.includes('yield') || cat.includes('farm') || cat.includes('governance')) {
    return {
      action: `Deposit $${principal} into ${n}'s primary non-locked strategy on ${chain} and retain the receipt token in the same wallet.`,
      exitSpecific: `Unwind if underlying strategy contracts change, withdrawal fees rise, or 7d TVL drops >25%.`,
      skipSpecific: `Skip if deposit requires multi-month hard lockups or unverified third-party wrappers.`,
    };
  }
  if (cat.includes('restak') || cat.includes('staking')) {
    return {
      action: `Delegate $${principal} of the native asset through ${n} on ${chain} only after checking unbonding duration, keeping the receipt token.`,
      exitSpecific: `Start unbonding if operator downtime/slashing risk appears or 7d TVL contracts >25%.`,
      skipSpecific: `Skip if unbonding lockup exceeds your liquidity horizon or slashing terms are unclear.`,
    };
  }
  if (cat.includes('insurance')) {
    return {
      action: `Commit $${principal} to a single short-term underwriting pool on ${n} (${chain}) with explicit claim-cap disclosures.`,
      exitSpecific: `Withdraw at epoch end if active claim disputes escalate or pool utilization spikes unexpectedly.`,
      skipSpecific: `Skip if capital lockup exceeds 60 days or covered-protocol risk cannot be audited.`,
    };
  }
  return {
    action: `Use ${n}'s primary deposit or custody product on ${chain} with $${principal} working principal; avoid fabricated churn transactions.`,
    exitSpecific: `Withdraw if protocol liquidity falls >25% over 7d, contracts pause, or review horizon ends with no verified program.`,
    skipSpecific: `Skip if official documentation does not verify contract addresses or withdrawal paths.`,
  };
}

export function buildDecisionCard(p: ProtocolFacts, ageDays: number | null): DecisionCard {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'primary chain';
  const cost = chainCostProfile(chain);
  const tvlScaled = p.tvl_usd >= 500_000_000 ? 300 : p.tvl_usd >= 50_000_000 ? 200 : 100;
  const principal = Math.max(cost.minPrincipalUsd, tvlScaled);
  const reviewDays = ageDays !== null && ageDays < 180 ? 45 : 30;
  const spec = protocolActionSpec(p, principal, chain);

  const exitConditions = [
    spec.exitSpecific,
    `Re-evaluate after ${reviewDays} days: unwind if opportunity cost outweighs unverified reward potential.`,
  ];

  const skipConditions = [
    `Skip if round-trip gas exceeds 2% of your $${principal} principal (gas is fee; principal stays recoverable).`,
    spec.skipSpecific,
  ];
  if (p.change_7d !== null && p.change_7d <= -10) {
    skipConditions.unshift(`Caution/Skip trigger: 7d TVL already fell ${p.change_7d.toFixed(1)}% — verify cause of outflows before depositing.`);
  }
  if (p.listed_at === null) {
    skipConditions.push('DefiLlama listing date is unreported: verify contract deployment age manually before committing capital.');
  }
  skipConditions.push('Skip if manual check shows a live token already trades outside DefiLlama metadata.');

  return {
    reward_status: 'Unknown (no points/airdrop campaign verified in sealed snapshot)',
    primary_chain: chain,
    concrete_action: spec.action,
    principal_usd: principal,
    principal_note: `$${principal} recoverable principal (NOT a fee; no yield/APR assumed)`,
    entry_exit_cost: cost.entryExitGas,
    time_commitment: `${cost.setupTime}; ${reviewDays}d review horizon`,
    review_days: reviewDays,
    exit_conditions: exitConditions,
    skip_conditions: skipConditions.slice(0, 4),
  };
}

/** Serialize decision card into 6 compliant gate strings (20..600 chars each). */
export function decisionCardToSteps(card: DecisionCard): string[] {
  const raw = [
    `Reward Status — ${card.reward_status}. Confirm official documentation before committing capital; never assume an airdrop or yield.`,
    `Concrete Action (${card.primary_chain}) — ${card.concrete_action}`,
    `Principal vs Entry/Exit Cost — Working capital: ${card.principal_note}. Network fees only: ${card.entry_exit_cost}.`,
    `Time Commitment — ${card.time_commitment}. Log entry/exit transaction hashes to track net fee drag.`,
    `Exit Conditions — ${card.exit_conditions.join(' ')}`,
    `Skip Conditions — ${card.skip_conditions.slice(0, 3).join(' ')}`,
  ];
  return raw.map((line) => {
    let s = line.trim();
    if (s.length > 600) s = `${s.slice(0, 596)}...`;
    if (s.length < 20) s = `${s} Verify official protocol documentation.`;
    return s;
  });
}

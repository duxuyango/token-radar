// Chain-aware and category-specific farm plan generator for Token Radar.
// Every step is derived strictly from the protocol's sealed snapshot fields
// (category, chains, tvl_usd, change_7d, age_days) with explicit cost and time.

export interface ProtocolFacts {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
}

export interface FarmStepDetail {
  title: string;
  action: string;
  cost: string;
  time: string;
}

export interface FarmPlanSummary {
  primary_chain: string;
  secondary_chain: string | null;
  capital_usd: number;
  setup_gas_label: string;
  weekly_gas_label: string;
  hold_days: number;
  risk_note: string;
  steps: FarmStepDetail[];
}

interface GasProfile {
  tier: 'mainnet' | 'btc' | 'low-fee' | 'l2';
  setupGas: string;
  weeklyGas: string;
  setupTime: string;
  feeNote: string;
}

const LOW_FEE_CHAINS = new Set([
  'solana', 'sui', 'algorand', 'stellar', 'ripple', 'tron', 'noble', 'aptos', 'near', 'ton', 'sei', 'bittensor',
]);

const BTC_CHAINS = new Set(['bitcoin', 'bsquared', 'mezo', 'core', 'babylon genesis', 'rootstock', 'stacks']);

export function chainGasProfile(chain: string): GasProfile {
  const key = chain.trim().toLowerCase();
  if (key === 'ethereum') {
    return {
      tier: 'mainnet',
      setupGas: '$8-$18 gas (batch off-peak UTC)',
      weeklyGas: '$4-$9/wk gas',
      setupTime: '15 min',
      feeNote: 'Ethereum mainnet fees require larger sizing so gas stays under 3% of principal.',
    };
  }
  if (BTC_CHAINS.has(key)) {
    return {
      tier: 'btc',
      setupGas: '$4-$12 network fee',
      weeklyGas: '$2-$6/wk network fee',
      setupTime: '25-40 min incl. confirmations',
      feeNote: 'Account for slower block confirmation windows before rebalancing.',
    };
  }
  if (LOW_FEE_CHAINS.has(key)) {
    return {
      tier: 'low-fee',
      setupGas: 'under $0.10 tx fee',
      weeklyGas: 'under $0.05/wk tx fee',
      setupTime: '8-10 min',
      feeNote: 'Sub-cent network fees make frequent weekly activity cheap to sustain.',
    };
  }
  return {
    tier: 'l2',
    setupGas: '$0.20-$1.50 gas',
    weeklyGas: '$0.10-$0.60/wk gas',
    setupTime: '10-12 min',
    feeNote: 'Low L2/alt-EVM gas allows multi-epoch activity without fee drag.',
  };
}

export function suggestedCapitalUsd(p: ProtocolFacts, gasTier: GasProfile['tier']): number {
  let base = 75;
  if (p.tvl_usd >= 1_000_000_000) base = 300;
  else if (p.tvl_usd >= 250_000_000) base = 200;
  else if (p.tvl_usd >= 50_000_000) base = 150;
  else if (p.tvl_usd >= 20_000_000) base = 100;
  if (gasTier === 'mainnet' && base < 250) return 250;
  if (gasTier === 'btc' && base < 150) return 150;
  return base;
}

export function suggestedHoldDays(ageDays: number | null, tvlUsd: number): number {
  if (ageDays === null) return 45;
  if (ageDays < 150) return 60;
  if (ageDays < 365 || tvlUsd < 50_000_000) return 45;
  return 30;
}

function categoryAction(p: ProtocolFacts, capital: number, chain: string): {
  coreAction: string;
  weeklyAction: string;
  riskNote: string;
} {
  const cat = (p.category ?? '').toLowerCase();
  const n = p.name;

  if (cat.includes('curator') || cat.includes('allocator')) {
    return {
      coreAction: `Deposit $${capital} of USDC or blue-chip collateral into a flagship ${n} curated vault on ${chain} and retain the vault receipt shares.`,
      weeklyAction: `Verify vault utilization and curator allocation on ${n} weekly; add a small top-up or claim accrued vault yield to refresh on-chain activity.`,
      riskNote: 'Check vault withdrawal queue and underlying lending market caps before depositing.',
    };
  }
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    return {
      coreAction: `Supply $${capital} of USDC or major collateral into ${n} on ${chain}, and optionally borrow at <=35% LTV to qualify for dual-side activity.`,
      weeklyAction: `Check health factor (>2.0) on ${n} once a week and perform one small repay, top-up, or interest claim transaction.`,
      riskNote: 'Keep LTV conservative to avoid liquidation during sharp market drawdowns.',
    };
  }
  if (cat.includes('dex') || cat.includes('liquidity manager')) {
    return {
      coreAction: `Execute 2 organic swaps on ${n} on ${chain}, then provide $${capital} of liquidity to a high-volume stable or major pair.`,
      weeklyAction: `Route one modest swap weekly and rebalance or collect LP fees on ${n} every 14 days to sustain active LP duration.`,
      riskNote: 'Favor correlated or high-volume pairs to keep impermanent loss controlled.',
    };
  }
  if (cat.includes('derivative') || cat.includes('perpetual') || cat.includes('basis')) {
    return {
      coreAction: `Deposit $${capital} of USDC margin or mint the yield-bearing basis position on ${n} on ${chain} using low leverage (<=2x) or delta-neutral hedging.`,
      weeklyAction: `Generate one hedged trade or funding settlement touchpoint on ${n} each week without over-churning taker fees.`,
      riskNote: 'Monitor funding-rate inversions and avoid high leverage that risks forced liquidation.',
    };
  }
  if (cat.includes('rwa') || cat.includes('stablecoin')) {
    return {
      coreAction: `Mint or acquire $${capital} of ${n}'s yield-bearing RWA or stable wrapper on ${chain} after checking eligibility, and hold it in self-custody.`,
      weeklyAction: `Verify yield accrual or deploy a slice of the ${n} receipt token into a whitelisted ecosystem pool if supported on ${chain}.`,
      riskNote: 'Confirm redemption settlement T+N timing and any jurisdiction/allowlist gates first.',
    };
  }
  if (cat.includes('yield') || cat.includes('farm') || cat.includes('governance')) {
    return {
      coreAction: `Deposit $${capital} into ${n}'s primary yield strategy or incentive pool on ${chain} and keep the receipt tokens unstaked only if required by points rules.`,
      weeklyAction: `Harvest, compound, or cast a governance/gauge action on ${n} once a week to build multi-epoch consistency.`,
      riskNote: 'Inspect strategy smart-contract dependencies and withdraw fees before compounding.',
    };
  }
  if (cat.includes('restak') || cat.includes('staking') || cat.includes('btc')) {
    return {
      coreAction: `Stake or delegate $${capital} of the native asset through ${n} on ${chain} and keep the staking receipt in the same wallet.`,
      weeklyAction: `Verify validator/operator status on ${n} weekly and make one small restake or reward-checkpoint interaction.`,
      riskNote: 'Review unbonding cooldown days and slashing rules prior to locking principal.',
    };
  }
  if (cat.includes('prediction')) {
    return {
      coreAction: `Fund $${capital} on ${n} on ${chain} and place balanced positions across 2-3 high-liquidity markets with clear resolution dates.`,
      weeklyAction: `Claim resolved positions and open one fresh measured market position on ${n} weekly to build steady volume.`,
      riskNote: 'Avoid illiquid binary markets where spread slippage exceeds expected rewards.',
    };
  }
  if (cat.includes('insurance')) {
    return {
      coreAction: `Commit $${capital} as underwriting liquidity or purchase an active cover policy on ${n} on ${chain} for one full epoch.`,
      weeklyAction: `Review active pool utilization or renew cover status on ${n} weekly so your wallet stays active across snapshots.`,
      riskNote: 'Understand claim-assessment rules and capital lockup duration before underwriting.',
    };
  }
  return {
    coreAction: `Deposit $${capital} of USDC or the primary supported asset into ${n}'s core product on ${chain} and keep the position active.`,
    weeklyAction: `Complete one genuine protocol interaction on ${n} each week (deposit adjustment, transfer, or reward check) to maintain epoch presence.`,
    riskNote: 'Start with a small test transaction and verify contract addresses on the official app.',
  };
}

export function buildFarmPlan(p: ProtocolFacts, ageDays: number | null): FarmPlanSummary {
  const primaryChain = p.chains.length > 0 ? p.chains[0]! : 'its primary chain';
  const secondaryChain = p.chains.length > 1 ? p.chains[1]! : null;
  const gas = chainGasProfile(primaryChain);
  const capital = suggestedCapitalUsd(p, gas.tier);
  const holdDays = suggestedHoldDays(ageDays, p.tvl_usd);
  const playbook = categoryAction(p, capital, primaryChain);

  const volWarning =
    p.change_7d !== null && p.change_7d <= -10
      ? `7d TVL fell ${p.change_7d.toFixed(1)}%: check outflow drivers before committing full size.`
      : p.change_7d !== null && p.change_7d >= 30
        ? `7d TVL surged +${p.change_7d.toFixed(1)}%: watch for mercenary incentive dilution.`
        : playbook.riskNote;

  const multiChainNote = secondaryChain
    ? ` Optional: mirror 20% of activity on ${secondaryChain} if ${p.name} tracks cross-chain usage.`
    : '';

  const steps: FarmStepDetail[] = [
    {
      title: 'Wallet & Gas Funding',
      action: `Prepare a dedicated farming wallet on ${primaryChain} funded with $${capital} principal plus gas buffer; keep the recovery phrase offline.`,
      cost: `$${capital} working capital + ${gas.setupGas}`,
      time: '5-8 min',
    },
    {
      title: 'Core Protocol Position',
      action: `${playbook.coreAction}${multiChainNote}`,
      cost: `$${capital} deployed + ${gas.setupGas}`,
      time: gas.setupTime,
    },
    {
      title: 'Weekly Epoch Cadence',
      action: playbook.weeklyAction,
      cost: gas.weeklyGas,
      time: '10 min/week',
    },
    {
      title: 'Time-Weighted Hold Window',
      action: `Maintain the active position on ${p.name} for at least ${holdDays} consecutive days across multiple snapshot windows rather than farming in one burst.`,
      cost: `$${capital} opportunity cost (principal remains withdrawable)`,
      time: `${holdDays} days continuous hold`,
    },
    {
      title: 'Risk & Snapshot Verification',
      action: `${volWarning} Before unwinding, verify points or eligibility strictly through ${p.name}'s official interface and never pay third-party claim fees.`,
      cost: '$0 verification fee (avoid approval-phishing links)',
      time: '10 min prior to exit',
    },
    {
      title: 'Audit Trail & Clean Unwind',
      action: `Record wallet address, deposit/withdraw transaction hashes, chain gas spent, and snapshot dates in a local ledger to measure net return.`,
      cost: '$0 bookkeeping + standard exit gas',
      time: '5 min at entry & exit',
    },
  ];

  return {
    primary_chain: primaryChain,
    secondary_chain: secondaryChain,
    capital_usd: capital,
    setup_gas_label: gas.setupGas,
    weekly_gas_label: gas.weeklyGas,
    hold_days: holdDays,
    risk_note: volWarning,
    steps,
  };
}

/** Serialize one structured step into the gate's 20..600 character plain-text step requirement. */
export function formatFarmStep(step: FarmStepDetail): string {
  let line = `${step.title}: ${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (line.length > 600) line = `${line.slice(0, 596)}...`;
  if (line.length < 20) line = `${line} Hold position and verify on official app.`;
  return line;
}

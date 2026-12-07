import { getDb, getMeta, setMeta } from '../db/database.js';
import { readBundledTaxTablesJson } from '../db/taxLoader.js';
import { computeDebtAnalytics, computeInsights, computeNetWorthSummary, type AccountRow } from './insights.js';

export type RewardsMap = Record<string, number>;

export function parseRewardsJson(raw: string | null | undefined): RewardsMap {
  if (!raw) return { default: 1 };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: RewardsMap = { default: 1 };
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) out[k] = n;
    }
    return out;
  } catch {
    return { default: 1 };
  }
}

function getRateForCategory(rewards: RewardsMap, category: string): number {
  const lowerCat = category.toLowerCase();
  for (const [k, v] of Object.entries(rewards)) {
    if (k === 'default') continue;
    if (lowerCat === k.toLowerCase() || lowerCat.includes(k.toLowerCase()) || k.toLowerCase().includes(lowerCat)) {
      return v;
    }
  }
  return rewards.default ?? 1;
}

// 1. Credit Card Rewards & Cashback Optimizer
export function computeRewardsOptimization() {
  const db = getDb();
  const cards = db
    .prepare("SELECT * FROM accounts WHERE type = 'credit'")
    .all() as unknown as Array<AccountRow & { rewards_json: string | null }>;

  const cardRates = cards.map((c) => ({
    id: c.id,
    name: c.name,
    mask: c.mask,
    color: c.color,
    rewards: parseRewardsJson(c.rewards_json),
  }));

  const txs = db
    .prepare(`
      SELECT t.id, t.account_id, t.date, t.amount, t.direction, t.store_name, t.category, t.is_isolated,
             a.name as account_name, a.color as account_color, a.type as account_type
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE t.direction = 'debit' AND t.is_isolated = 0
        AND t.category NOT IN ('Payment', 'Card Payment', 'Transfer', 'Income')
    `)
    .all() as unknown as Array<{
    id: string;
    account_id: string;
    date: string;
    amount: number;
    store_name: string;
    category: string;
    account_name: string;
    account_color: string;
    account_type: string;
  }>;

  let actualRewards = 0;
  let optimalRewards = 0;

  const oppMap = new Map<
    string,
    {
      category: string;
      usedCard: string;
      usedRate: number;
      bestCard: string;
      bestCardColor: string;
      bestRate: number;
      spend: number;
      missed: number;
      txCount: number;
    }
  >();

  const cardTotals = new Map<
    string,
    { id: string; name: string; mask: string | null; color: string; spend: number; earned: number; optimal: number; rewards: RewardsMap }
  >();
  for (const c of cardRates) {
    cardTotals.set(c.id, {
      id: c.id,
      name: c.name,
      mask: c.mask,
      color: c.color,
      spend: 0,
      earned: 0,
      optimal: 0,
      rewards: c.rewards,
    });
  }

  for (const tx of txs) {
    if (cardRates.length === 0) break;
    const used = cardRates.find((c) => c.id === tx.account_id);
    const usedRate = used ? getRateForCategory(used.rewards, tx.category) : 0;

    let best = cardRates[0];
    let bestRate = getRateForCategory(best.rewards, tx.category);
    for (const c of cardRates.slice(1)) {
      const r = getRateForCategory(c.rewards, tx.category);
      if (r > bestRate) {
        best = c;
        bestRate = r;
      }
    }

    const earned = (tx.amount * usedRate) / 100;
    const opt = (tx.amount * bestRate) / 100;
    actualRewards += earned;
    optimalRewards += opt;

    if (used) {
      const ct = cardTotals.get(used.id)!;
      ct.spend += tx.amount;
      ct.earned += earned;
      ct.optimal += opt;
    }

    if (bestRate > usedRate + 0.05 && best.id !== tx.account_id) {
      const key = `${tx.category}::${tx.account_name}::${best.name}`;
      const prev = oppMap.get(key) || {
        category: tx.category,
        usedCard: tx.account_name,
        usedRate,
        bestCard: best.name,
        bestCardColor: best.color,
        bestRate,
        spend: 0,
        missed: 0,
        txCount: 0,
      };
      prev.spend += tx.amount;
      prev.missed += opt - earned;
      prev.txCount += 1;
      oppMap.set(key, prev);
    }
  }

  const opportunities = Array.from(oppMap.values())
    .map((o) => ({
      ...o,
      spend: Number(o.spend.toFixed(2)),
      missed: Number(o.missed.toFixed(2)),
      annualizedMissed: Number((o.missed * 6).toFixed(2)),
    }))
    .sort((a, b) => b.missed - a.missed);

  const missedRewards = Number(Math.max(0, optimalRewards - actualRewards).toFixed(2));

  return {
    actualRewards: Number(actualRewards.toFixed(2)),
    optimalRewards: Number(optimalRewards.toFixed(2)),
    missedRewards,
    annualizedMissedRewards: Number((missedRewards * 6).toFixed(2)),
    efficiencyPct:
      optimalRewards > 0 ? Number(((actualRewards / optimalRewards) * 100).toFixed(1)) : 100,
    opportunities,
    cards: Array.from(cardTotals.values()).map((c) => ({
      ...c,
      spend: Number(c.spend.toFixed(2)),
      earned: Number(c.earned.toFixed(2)),
      effectiveRate: c.spend > 0 ? Number(((c.earned / c.spend) * 100).toFixed(2)) : 0,
    })),
  };
}

// 2. 0% APR Promo & Payment-Plan Expiration Alerts
export function computePromoAlerts() {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT t.*, a.name as account_name, a.mask as account_mask, a.color as account_color, a.apr as standard_apr
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE t.is_isolated = 1
      ORDER BY COALESCE(t.plan_promo_end, '9999-12-31') ASC
    `)
    .all() as unknown as Array<{
    id: string;
    date: string;
    amount: number;
    store_name: string;
    plan_label: string | null;
    plan_total_months: number | null;
    plan_current_month: number | null;
    plan_apr: number | null;
    plan_promo_end: string | null;
    sinking_fund_id: string | null;
    account_name: string;
    account_mask: string | null;
    account_color: string;
    standard_apr: number | null;
  }>;

  const todayMs = Date.now();
  return rows.map((r) => {
    const totalMo = r.plan_total_months || 1;
    const currMo = r.plan_current_month || 1;
    const remainingMonthsByPlan = Math.max(1, totalMo - currMo + 1);
    const estRemainingBalance =
      r.plan_total_months && r.plan_total_months > 1
        ? Number(((r.amount * Math.max(0, totalMo - (currMo - 1))) / totalMo).toFixed(2))
        : r.amount;

    let daysUntilPromoEnd: number | null = null;
    let monthsUntilPromoEnd = remainingMonthsByPlan;
    if (r.plan_promo_end) {
      const endMs = new Date(r.plan_promo_end).getTime();
      daysUntilPromoEnd = Math.ceil((endMs - todayMs) / (86400 * 1000));
      monthsUntilPromoEnd = Math.max(1, Math.ceil(daysUntilPromoEnd / 30));
    }

    const requiredMonthlyToBeatPromo = Number(
      (estRemainingBalance / Math.max(1, monthsUntilPromoEnd)).toFixed(2)
    );
    const deferredInterestRisk = Number(
      (r.amount * ((r.standard_apr || 24.99) / 100) * (totalMo / 12)).toFixed(2)
    );

    const urgency: 'critical' | 'warning' | 'on_track' =
      daysUntilPromoEnd !== null && daysUntilPromoEnd <= 45
        ? 'critical'
        : daysUntilPromoEnd !== null && daysUntilPromoEnd <= 90
          ? 'warning'
          : 'on_track';

    return {
      ...r,
      estRemainingBalance,
      daysUntilPromoEnd,
      monthsUntilPromoEnd,
      requiredMonthlyToBeatPromo,
      deferredInterestRisk,
      urgency,
    };
  });
}

// 3. Credit Card Statement Cycle & Utilization-Drop Simulator
export function computeStatementCycles() {
  const db = getDb();
  const cards = db
    .prepare("SELECT * FROM accounts WHERE type = 'credit' ORDER BY balance DESC")
    .all() as unknown as Array<
    AccountRow & { statement_day: number | null; due_day: number | null }
  >;

  const now = new Date();
  const nextOccurrence = (dayOfMonth: number | null): { date: string; daysUntil: number } | null => {
    if (!dayOfMonth || dayOfMonth < 1 || dayOfMonth > 28) return null;
    const candidate = new Date(now.getFullYear(), now.getMonth(), dayOfMonth);
    if (candidate.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
      candidate.setMonth(candidate.getMonth() + 1);
    }
    const diff = Math.ceil(
      (candidate.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
        (86400 * 1000)
    );
    return { date: candidate.toISOString().slice(0, 10), daysUntil: diff };
  };

  return cards.map((c) => {
    const limit = c.credit_limit || 0;
    const bal = Math.abs(c.balance);
    const util = limit > 0 ? Number(((bal / limit) * 100).toFixed(1)) : 0;
    const payFor30 = limit > 0 ? Number(Math.max(0, bal - limit * 0.29).toFixed(2)) : 0;
    const payFor10 = limit > 0 ? Number(Math.max(0, bal - limit * 0.09).toFixed(2)) : 0;
    const nextClose = nextOccurrence(c.statement_day);
    const nextDue = nextOccurrence(c.due_day);

    return {
      id: c.id,
      name: c.name,
      mask: c.mask,
      color: c.color,
      balance: bal,
      credit_limit: limit,
      apr: c.apr,
      min_payment: c.min_payment,
      utilization: util,
      statement_day: c.statement_day,
      due_day: c.due_day,
      nextStatementClose: nextClose,
      nextPaymentDue: nextDue,
      payBeforeCloseFor30Pct: payFor30,
      payBeforeCloseFor10Pct: payFor10,
    };
  });
}

// 4. Smart Category Budgets & Sinking Funds
export function computeBudgetsAndFunds() {
  const db = getDb();
  const insights = computeInsights(false); // Automatically excludes isolated plans & unpacks Amazon/retailer items!

  const budgets = db
    .prepare('SELECT * FROM budgets ORDER BY category ASC')
    .all() as unknown as Array<{ id: string; category: string; monthly_limit: number; updated_at: string }>;

  const spendByCat = new Map<string, number>();
  for (const c of insights.trueCategories) {
    spendByCat.set(c.category.toLowerCase(), c.amount);
  }

  // Approximate monthly spend from multi-month span
  const monthCount = Math.max(1, insights.monthlySpend.length);

  const budgetRows = budgets.map((b) => {
    const totalCatSpend = spendByCat.get(b.category.toLowerCase()) || 0;
    const monthlyAvgSpend = Number((totalCatSpend / monthCount).toFixed(2));
    const pct = b.monthly_limit > 0 ? Number(((monthlyAvgSpend / b.monthly_limit) * 100).toFixed(1)) : 0;
    return {
      ...b,
      totalCatSpend: Number(totalCatSpend.toFixed(2)),
      monthlyAvgSpend,
      remaining: Number((b.monthly_limit - monthlyAvgSpend).toFixed(2)),
      pctUsed: pct,
      status: pct >= 100 ? 'over' : pct >= 80 ? 'near' : 'healthy',
    };
  });

  const funds = db
    .prepare('SELECT * FROM sinking_funds ORDER BY created_at DESC')
    .all() as unknown as Array<{
    id: string;
    name: string;
    target_amount: number;
    current_saved: number;
    monthly_contribution: number;
    target_date: string | null;
    color: string;
    notes: string | null;
  }>;

  const linkedTxs = db
    .prepare('SELECT id, sinking_fund_id, store_name, amount, date, plan_label FROM transactions WHERE sinking_fund_id IS NOT NULL')
    .all() as unknown as Array<{
    id: string;
    sinking_fund_id: string;
    store_name: string;
    amount: number;
    date: string;
    plan_label: string | null;
  }>;

  const fundRows = funds.map((f) => {
    const linked = linkedTxs.filter((t) => t.sinking_fund_id === f.id);
    const pct = f.target_amount > 0 ? Math.min(100, Number(((f.current_saved / f.target_amount) * 100).toFixed(1))) : 0;
    let monthsLeft: number | null = null;
    let neededPerMonth: number | null = null;
    if (f.target_date) {
      const diffDays = Math.max(1, Math.ceil((new Date(f.target_date).getTime() - Date.now()) / (86400 * 1000)));
      monthsLeft = Math.max(1, Math.ceil(diffDays / 30));
      neededPerMonth = Number((Math.max(0, f.target_amount - f.current_saved) / monthsLeft).toFixed(2));
    }
    return {
      ...f,
      pctFunded: pct,
      monthsLeft,
      neededPerMonth,
      linkedPurchases: linked,
    };
  });

  return {
    monthCount,
    budgets: budgetRows,
    sinkingFunds: fundRows,
    availableCategories: insights.trueCategories.map((c) => c.category),
  };
}

// 5. Subscription Price-Creep Detector
export function detectPriceCreep() {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT store_name, date, amount, category
      FROM transactions
      WHERE direction = 'debit' AND is_isolated = 0
        AND category IN ('Subscriptions', 'Utilities', 'Health & Fitness')
      ORDER BY date ASC
    `)
    .all() as unknown as Array<{ store_name: string; date: string; amount: number; category: string }>;

  const byStore = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = byStore.get(r.store_name) || [];
    arr.push(r);
    byStore.set(r.store_name, arr);
  }

  const alerts: Array<{
    storeName: string;
    previousAmount: number;
    latestAmount: number;
    delta: number;
    pctIncrease: number;
    annualImpact: number;
    latestDate: string;
  }> = [];

  for (const [storeName, list] of byStore.entries()) {
    if (list.length < 2) continue;
    const earliest = list[0].amount;
    const latest = list[list.length - 1].amount;
    if (latest > earliest + 0.5) {
      const delta = Number((latest - earliest).toFixed(2));
      const pct = Number(((delta / Math.max(0.01, earliest)) * 100).toFixed(1));
      alerts.push({
        storeName,
        previousAmount: earliest,
        latestAmount: latest,
        delta,
        pctIncrease: pct,
        annualImpact: Number((delta * 12).toFixed(2)),
        latestDate: list[list.length - 1].date,
      });
    }
  }
  return alerts.sort((a, b) => b.annualImpact - a.annualImpact);
}

// 6. Comprehensive Tax Liability Estimator (Federal, All 50 States + DC, State Payroll/PFML,
//    Local/City, FICA/SE, Additional Medicare, Capital Gains/NIIT, Property Tax), Cash Tips & Updatable Rules

export interface StateTaxRule {
  name: string;
  type: 'none' | 'flat' | 'progressive';
  estRatePct: number;
  topRatePct: number;
  payrollTaxPct: number;
  payrollLabel: string | null;
  note: string;
}

export interface TaxTablesBundle {
  schemaVersion: number;
  rulesVersion: string;
  taxYear: number;
  updatedAt: string;
  releaseNotes: string;
  federal: {
    standardDeduction: Record<'single' | 'married_joint' | 'head_of_household', number>;
    saltCap: number;
    brackets: Record<'single' | 'married_joint' | 'head_of_household', Array<[number | null, number]>>;
    ltcgThresholds: Record<
      'single' | 'married_joint' | 'head_of_household',
      { zeroMax: number; fifteenMax: number }
    >;
  };
  payroll: {
    socialSecurityRate: number;
    socialSecurityWageCap: number;
    medicareRate: number;
    seNetEarningsFactor: number;
    seSocialSecurityRate: number;
    seMedicareRate: number;
    additionalMedicareRate: number;
    additionalMedicareThreshold: Record<'single' | 'married_joint' | 'head_of_household', number>;
    niitRate: number;
    niitThreshold: Record<'single' | 'married_joint' | 'head_of_household', number>;
  };
  localPresets: Array<{ id: string; label: string; ratePct: number }>;
  states: Record<string, StateTaxRule>;
}

let cachedTaxTables: TaxTablesBundle | null = null;

export function loadTaxTables(forceReload = false): TaxTablesBundle {
  if (!forceReload) {
    const customJson = getMeta('cached_tax_tables_json');
    if (customJson) {
      try {
        const parsed = JSON.parse(customJson) as TaxTablesBundle;
        if (parsed && parsed.federal && parsed.states) return parsed;
      } catch {
        // fall through to bundled tables
      }
    }
    if (cachedTaxTables) return cachedTaxTables;
  }

  try {
    const raw = readBundledTaxTablesJson();
    if (raw) {
      const parsed = JSON.parse(raw) as TaxTablesBundle;
      if (parsed && parsed.federal && parsed.states) {
        cachedTaxTables = parsed;
        return parsed;
      }
    }
  } catch {
    // fall back below
  }

  // Minimal safe fallback if file missing
  return {
    schemaVersion: 1,
    rulesVersion: '2026.1-fallback',
    taxYear: 2026,
    updatedAt: '2026-12-05',
    releaseNotes: 'Built-in 2026 U.S. Federal baseline tax rules.',
    federal: {
      standardDeduction: { single: 15000, married_joint: 30000, head_of_household: 22500 },
      saltCap: 10000,
      brackets: {
        single: [[11925, 0.1], [48475, 0.12], [103350, 0.22], [197300, 0.24], [250525, 0.32], [626350, 0.35], [null, 0.37]],
        married_joint: [[23850, 0.1], [96950, 0.12], [206700, 0.22], [394600, 0.24], [501050, 0.32], [751600, 0.35], [null, 0.37]],
        head_of_household: [[17000, 0.1], [64850, 0.12], [103350, 0.22], [197300, 0.24], [250500, 0.32], [626350, 0.35], [null, 0.37]],
      },
      ltcgThresholds: {
        single: { zeroMax: 48350, fifteenMax: 533400 },
        married_joint: { zeroMax: 96700, fifteenMax: 600050 },
        head_of_household: { zeroMax: 64750, fifteenMax: 566700 },
      },
    },
    payroll: {
      socialSecurityRate: 0.062,
      socialSecurityWageCap: 176100,
      medicareRate: 0.0145,
      seNetEarningsFactor: 0.9235,
      seSocialSecurityRate: 0.124,
      seMedicareRate: 0.029,
      additionalMedicareRate: 0.009,
      additionalMedicareThreshold: { single: 200000, married_joint: 250000, head_of_household: 200000 },
      niitRate: 0.038,
      niitThreshold: { single: 200000, married_joint: 250000, head_of_household: 200000 },
    },
    localPresets: [{ id: 'none', label: 'None (0%)', ratePct: 0 }],
    states: {},
  };
}

export function saveUpdatedTaxTables(bundle: TaxTablesBundle): TaxTablesBundle {
  if (!bundle || !bundle.federal || !bundle.states || !bundle.rulesVersion) {
    throw new Error('Invalid tax-tables.json format.');
  }
  setMeta('cached_tax_tables_json', JSON.stringify(bundle));
  cachedTaxTables = bundle;
  return bundle;
}

export interface TaxObligationSettings {
  filingStatus: 'single' | 'married_joint' | 'head_of_household';
  filingMode: 'w2_tipped' | 'self_employed';
  stateCode: string;
  stateRatePct: number;
  stateRateIsCustom: boolean;
  localRatePct: number;
  w2WithheldOverride: number | null;
  annualCapitalGains: number;
  annualPropertyTax: number;
}

export function getTaxSettings(): TaxObligationSettings {
  const raw = getMeta('tax_obligation_settings');
  const defaults: TaxObligationSettings = {
    filingStatus: 'single',
    filingMode: 'w2_tipped',
    stateCode: '',
    stateRatePct: 5,
    stateRateIsCustom: false,
    localRatePct: 0,
    w2WithheldOverride: null,
    annualCapitalGains: 0,
    annualPropertyTax: 0,
  };
  if (!raw) return defaults;
  try {
    const p = JSON.parse(raw) as Partial<TaxObligationSettings>;
    return {
      filingStatus:
        p.filingStatus === 'married_joint' || p.filingStatus === 'head_of_household'
          ? p.filingStatus
          : 'single',
      filingMode: p.filingMode === 'self_employed' ? 'self_employed' : 'w2_tipped',
      stateCode: typeof p.stateCode === 'string' ? p.stateCode.toUpperCase().slice(0, 2) : '',
      stateRatePct:
        typeof p.stateRatePct === 'number' && Number.isFinite(p.stateRatePct)
          ? Math.max(0, Math.min(15, p.stateRatePct))
          : 5,
      stateRateIsCustom: Boolean(p.stateRateIsCustom),
      localRatePct:
        typeof p.localRatePct === 'number' && Number.isFinite(p.localRatePct)
          ? Math.max(0, Math.min(10, p.localRatePct))
          : 0,
      w2WithheldOverride:
        typeof p.w2WithheldOverride === 'number' && Number.isFinite(p.w2WithheldOverride) && p.w2WithheldOverride >= 0
          ? Number(p.w2WithheldOverride.toFixed(2))
          : null,
      annualCapitalGains:
        typeof p.annualCapitalGains === 'number' && Number.isFinite(p.annualCapitalGains) && p.annualCapitalGains >= 0
          ? Number(p.annualCapitalGains.toFixed(2))
          : 0,
      annualPropertyTax:
        typeof p.annualPropertyTax === 'number' && Number.isFinite(p.annualPropertyTax) && p.annualPropertyTax >= 0
          ? Number(p.annualPropertyTax.toFixed(2))
          : 0,
    };
  } catch {
    return defaults;
  }
}

export function saveTaxSettings(input: Partial<TaxObligationSettings>): TaxObligationSettings {
  const current = getTaxSettings();
  const tables = loadTaxTables();

  const nextStateCode =
    input.stateCode !== undefined ? String(input.stateCode || '').toUpperCase().slice(0, 2) : current.stateCode;
  const stateRule = nextStateCode ? tables.states[nextStateCode] : undefined;

  let nextStateRatePct = current.stateRatePct;
  let nextStateRateIsCustom = current.stateRateIsCustom;

  if (input.stateCode !== undefined && input.stateRatePct === undefined) {
    // User switched states: auto-fill that state's official rate!
    if (stateRule) {
      nextStateRatePct = stateRule.estRatePct;
      nextStateRateIsCustom = false;
    }
  } else if (input.stateRatePct !== undefined && Number.isFinite(Number(input.stateRatePct))) {
    nextStateRatePct = Math.max(0, Math.min(15, Number(input.stateRatePct)));
    nextStateRateIsCustom = stateRule ? Math.abs(nextStateRatePct - stateRule.estRatePct) > 0.001 : true;
  }

  const next: TaxObligationSettings = {
    filingStatus:
      input.filingStatus === 'married_joint' ||
      input.filingStatus === 'head_of_household' ||
      input.filingStatus === 'single'
        ? input.filingStatus
        : current.filingStatus,
    filingMode:
      input.filingMode === 'self_employed'
        ? 'self_employed'
        : input.filingMode === 'w2_tipped'
          ? 'w2_tipped'
          : current.filingMode,
    stateCode: nextStateCode,
    stateRatePct: nextStateRatePct,
    stateRateIsCustom: nextStateRateIsCustom,
    localRatePct:
      input.localRatePct !== undefined && Number.isFinite(Number(input.localRatePct))
        ? Math.max(0, Math.min(10, Number(input.localRatePct)))
        : current.localRatePct,
    w2WithheldOverride:
      input.w2WithheldOverride === null
        ? null
        : input.w2WithheldOverride !== undefined && Number.isFinite(Number(input.w2WithheldOverride)) && Number(input.w2WithheldOverride) >= 0
          ? Number(Number(input.w2WithheldOverride).toFixed(2))
          : current.w2WithheldOverride,
    annualCapitalGains:
      input.annualCapitalGains !== undefined && Number.isFinite(Number(input.annualCapitalGains))
        ? Math.max(0, Number(Number(input.annualCapitalGains).toFixed(2)))
        : current.annualCapitalGains,
    annualPropertyTax:
      input.annualPropertyTax !== undefined && Number.isFinite(Number(input.annualPropertyTax))
        ? Math.max(0, Number(Number(input.annualPropertyTax).toFixed(2)))
        : current.annualPropertyTax,
  };
  setMeta('tax_obligation_settings', JSON.stringify(next));
  return next;
}

function calcProgressiveFederalTax(
  taxableIncome: number,
  status: TaxObligationSettings['filingStatus'],
  tables: TaxTablesBundle
): { tax: number; marginalRatePct: number } {
  if (taxableIncome <= 0) return { tax: 0, marginalRatePct: 10 };
  const brackets = tables.federal.brackets[status] || tables.federal.brackets.single;
  let tax = 0;
  let prev = 0;
  let marginal = 10;
  for (const [rawCap, rate] of brackets) {
    const cap = rawCap === null ? Infinity : rawCap;
    if (taxableIncome > prev) {
      const slice = Math.min(taxableIncome, cap) - prev;
      tax += slice * rate;
      marginal = Math.round(rate * 100);
      prev = cap;
    } else {
      break;
    }
  }
  return { tax: Number(tax.toFixed(2)), marginalRatePct: marginal };
}

function calcLongTermCapitalGainsTax(
  ordinaryTaxable: number,
  ltcgAmount: number,
  status: TaxObligationSettings['filingStatus'],
  tables: TaxTablesBundle
): number {
  if (ltcgAmount <= 0) return 0;
  const t = tables.federal.ltcgThresholds[status] || tables.federal.ltcgThresholds.single;
  let rem = ltcgAmount;
  let cursor = ordinaryTaxable;
  let tax = 0;

  if (cursor < t.zeroMax) {
    const zeroRoom = Math.min(rem, t.zeroMax - cursor);
    rem -= zeroRoom;
    cursor += zeroRoom;
  }
  if (rem > 0 && cursor < t.fifteenMax) {
    const fifteenRoom = Math.min(rem, t.fifteenMax - cursor);
    tax += fifteenRoom * 0.15;
    rem -= fifteenRoom;
    cursor += fifteenRoom;
  }
  if (rem > 0) {
    tax += rem * 0.2;
  }
  return Number(tax.toFixed(2));
}

function getNextIrsQuarterlyDeadline() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const y = today.getFullYear();
  const candidates = [
    { quarter: 'Q4', label: `Jan 15, ${y}`, date: new Date(y, 0, 15) },
    { quarter: 'Q1', label: `Apr 15, ${y}`, date: new Date(y, 3, 15) },
    { quarter: 'Q2', label: `Jun 15, ${y}`, date: new Date(y, 5, 15) },
    { quarter: 'Q3', label: `Sep 15, ${y}`, date: new Date(y, 8, 15) },
    { quarter: 'Q4', label: `Jan 15, ${y + 1}`, date: new Date(y + 1, 0, 15) },
  ];
  const next = candidates.find((c) => c.date.getTime() >= today.getTime()) || candidates[candidates.length - 1];
  const daysUntil = Math.max(0, Math.round((next.date.getTime() - today.getTime()) / (86400 * 1000)));
  const iso = `${next.date.getFullYear()}-${String(next.date.getMonth() + 1).padStart(2, '0')}-${String(next.date.getDate()).padStart(2, '0')}`;
  return { quarter: next.quarter, label: next.label, date: iso, daysUntil };
}

export function computeTaxReport(tagFilter?: string) {
  const db = getDb();
  const tables = loadTaxTables();
  const settings = getTaxSettings();
  const selectedStateRule: StateTaxRule | null = settings.stateCode
    ? tables.states[settings.stateCode] || null
    : null;
  const effectiveStateRatePct =
    selectedStateRule && !settings.stateRateIsCustom
      ? selectedStateRule.estRatePct
      : settings.stateRatePct;
  const statePayrollRatePct = selectedStateRule?.payrollTaxPct || 0;
  const statePayrollLabel = selectedStateRule?.payrollLabel || null;

  // Pull ALL transactions so we inspect every income stream, cash tip, deduction, and tax payment
  const allRows = db
    .prepare(`
      SELECT t.*, a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      ORDER BY t.date DESC
    `)
    .all() as unknown as Array<{
    id: string;
    date: string;
    amount: number;
    direction: 'debit' | 'credit';
    store_name: string;
    raw_name: string;
    category: string;
    tax_tag: string | null;
    notes: string | null;
    account_name: string;
    account_mask: string | null;
    account_color: string;
  }>;

  const taggedRows = allRows.filter((r) => r.tax_tag && r.tax_tag.trim() !== '');
  const INCOME_TAGS = new Set(['Cash Tips (Taxable)', '1099 / Side Income']);
  const filtered = tagFilter ? taggedRows.filter((r) => r.tax_tag === tagFilter) : taggedRows;
  const byTag = new Map<string, { tag: string; count: number; total: number; kind: 'income' | 'payment' | 'expense' }>();

  const currentYear = String(tables.taxYear || new Date().getFullYear());
  const currentMonth = new Date().toISOString().slice(0, 7);

  let w2PayrollIncome = 0;
  let cashTipsTotal = 0;
  let cashTipsCount = 0;
  let cashTipsThisMonth = 0;
  let sideIncomeTotal = 0;
  let deductibleExpensesTotal = 0;
  let hsaMedicalTotal = 0;
  let estimatedTaxPaid = 0;
  const incomeMonthsSeen = new Set<string>();
  const monthlyTipsMap = new Map<string, { month: string; cashTips: number; sideIncome: number; w2Income: number; shiftCount: number }>();

  for (const r of allRows) {
    const absAmt = Math.abs(Number(r.amount) || 0);
    const ym = r.date.slice(0, 7);
    const tag = (r.tax_tag || '').trim();
    const combinedText = `${r.store_name || ''} ${r.raw_name || ''} ${r.notes || ''}`.toLowerCase();

    if (tag) {
      const isIncomeTag = INCOME_TAGS.has(tag);
      const isTaxPaymentTag = tag === 'Estimated Tax Payment';
      const kind: 'income' | 'payment' | 'expense' = isIncomeTag
        ? 'income'
        : isTaxPaymentTag
          ? 'payment'
          : 'expense';

      const prev = byTag.get(tag) || { tag, count: 0, total: 0, kind };
      prev.count += 1;
      prev.total += isIncomeTag || isTaxPaymentTag ? absAmt : r.direction === 'credit' ? -absAmt : absAmt;
      byTag.set(tag, prev);
    }

    const isTipTx =
      tag === 'Cash Tips (Taxable)' ||
      (!tag && r.category === 'Income' && /\b(cash\s+)?tips?\b/i.test(combinedText));

    if (isTipTx) {
      cashTipsTotal += absAmt;
      cashTipsCount += 1;
      if (ym) incomeMonthsSeen.add(ym);
      if (ym === currentMonth) cashTipsThisMonth += absAmt;
      const mRec = monthlyTipsMap.get(ym) || { month: ym, cashTips: 0, sideIncome: 0, w2Income: 0, shiftCount: 0 };
      mRec.cashTips += absAmt;
      mRec.shiftCount += 1;
      monthlyTipsMap.set(ym, mRec);
    } else if (tag === '1099 / Side Income') {
      sideIncomeTotal += absAmt;
      if (ym) incomeMonthsSeen.add(ym);
      const mRec = monthlyTipsMap.get(ym) || { month: ym, cashTips: 0, sideIncome: 0, w2Income: 0, shiftCount: 0 };
      mRec.sideIncome += absAmt;
      monthlyTipsMap.set(ym, mRec);
    } else if (r.category === 'Income') {
      w2PayrollIncome += absAmt;
      if (ym) incomeMonthsSeen.add(ym);
      const mRec = monthlyTipsMap.get(ym) || { month: ym, cashTips: 0, sideIncome: 0, w2Income: 0, shiftCount: 0 };
      mRec.w2Income += absAmt;
      monthlyTipsMap.set(ym, mRec);
    } else if (tag === 'Tax Deductible') {
      deductibleExpensesTotal += r.direction === 'credit' ? -absAmt : absAmt;
    } else if (tag === 'HSA / Medical') {
      hsaMedicalTotal += r.direction === 'credit' ? -absAmt : absAmt;
    } else if (tag === 'Estimated Tax Payment') {
      estimatedTaxPaid += absAmt;
    }
  }

  // Inspect accounts for mortgage interest deduction estimate
  const allAccounts = db.prepare('SELECT * FROM accounts').all() as unknown as AccountRow[];
  let estAnnualMortgageInterest = 0;
  for (const a of allAccounts) {
    const sub = (a.subtype || '').toLowerCase();
    const nm = (a.name || '').toLowerCase();
    const isMort =
      sub.includes('mortgage') ||
      nm.includes('mortgage') ||
      (a.type === 'loan' && Math.abs(a.balance) >= 80000 && (a.apr == null || Number(a.apr) <= 9.5));
    if (isMort && Math.abs(a.balance) > 0) {
      const apr = Number(a.apr) || 6.25;
      estAnnualMortgageInterest += Math.abs(a.balance) * (apr / 100);
    }
  }

  deductibleExpensesTotal = Math.max(0, Number(deductibleExpensesTotal.toFixed(2)));
  hsaMedicalTotal = Math.max(0, Number(hsaMedicalTotal.toFixed(2)));

  const totalUntaxedIncome = Number((cashTipsTotal + sideIncomeTotal).toFixed(2));
  const totalGrossIncomeLogged = Number((w2PayrollIncome + totalUntaxedIncome).toFixed(2));

  const monthsTracked = Math.max(1, Math.min(12, incomeMonthsSeen.size || 1));
  const annualizeFactor = 12 / monthsTracked;
  const estAnnualGrossIncome = Number((totalGrossIncomeLogged * annualizeFactor).toFixed(2));
  const estAnnualW2Income = Number((w2PayrollIncome * annualizeFactor).toFixed(2));
  const estAnnualCashTips = Number((cashTipsTotal * annualizeFactor).toFixed(2));
  const estAnnualSideIncome = Number((sideIncomeTotal * annualizeFactor).toFixed(2));
  const estAnnualDeductions = Number((deductibleExpensesTotal * annualizeFactor).toFixed(2));

  // 1. FICA, Self-Employment, Additional Medicare (0.9%) & State Payroll/PFML/SDI Taxes
  const pr = tables.payroll;
  const netAnnual1099 = Math.max(0, estAnnualSideIncome - estAnnualDeductions);
  const annualSeTaxBase =
    settings.filingMode === 'self_employed'
      ? Math.max(0, estAnnualGrossIncome - estAnnualDeductions) * pr.seNetEarningsFactor
      : netAnnual1099 * pr.seNetEarningsFactor;
  const annualSeSocialSec = Math.min(annualSeTaxBase, pr.socialSecurityWageCap) * pr.seSocialSecurityRate;
  const annualSeMedicare = annualSeTaxBase * pr.seMedicareRate;
  const annualSeTax = Number((annualSeSocialSec + annualSeMedicare).toFixed(2));
  const annualHalfSeDeduction = Number((annualSeTax * 0.5).toFixed(2));

  const annualFicaWages =
    settings.filingMode === 'self_employed' ? 0 : estAnnualW2Income + estAnnualCashTips;
  const annualEmployeeFica = Number(
    (
      Math.min(annualFicaWages, pr.socialSecurityWageCap) * pr.socialSecurityRate +
      annualFicaWages * pr.medicareRate
    ).toFixed(2)
  );

  // Additional Medicare Surtax (0.9% over $200k Single/HOH or $250k MFJ)
  const addMedThreshold = pr.additionalMedicareThreshold[settings.filingStatus] || 200000;
  const totalEarnedForAddMed = annualFicaWages + annualSeTaxBase;
  const annualAdditionalMedicare = Number(
    (Math.max(0, totalEarnedForAddMed - addMedThreshold) * pr.additionalMedicareRate).toFixed(2)
  );

  // Mandatory State Payroll / Paid Leave / Disability Tax (e.g., CA SDI, WA PFML, NY PFL, NJ FLI)
  const annualStatePayrollTax = Number((estAnnualGrossIncome * (statePayrollRatePct / 100)).toFixed(2));

  const annualTotalFicaSe = Number((annualSeTax + annualEmployeeFica + annualAdditionalMedicare).toFixed(2));

  // 2. Standard vs. Itemized Deduction (includes Mortgage Interest + SALT up to $10k incl. State/Local/Property Tax)
  const standardDeduction = tables.federal.standardDeduction[settings.filingStatus] || 15000;
  const estStateAndLocalForSalt =
    estAnnualGrossIncome * ((effectiveStateRatePct + settings.localRatePct) / 100) + settings.annualPropertyTax;
  const saltDeduction = Math.min(tables.federal.saltCap, estStateAndLocalForSalt);
  const itemizedCandidate = Number(
    (
      estAnnualMortgageInterest +
      saltDeduction +
      (settings.filingMode === 'w2_tipped' ? estAnnualDeductions : 0)
    ).toFixed(2)
  );
  const deductionApplied = Math.max(standardDeduction, itemizedCandidate);
  const deductionMethod: 'standard' | 'itemized' =
    itemizedCandidate > standardDeduction ? 'itemized' : 'standard';

  // 3. Annual Federal Income, State Income, Local/City Income, Capital Gains & NIIT
  const annualAgi = Math.max(
    0,
    estAnnualGrossIncome -
      (settings.filingMode === 'self_employed' ? estAnnualDeductions : Math.min(estAnnualSideIncome, estAnnualDeductions)) -
      annualHalfSeDeduction -
      hsaMedicalTotal
  );
  const annualOrdinaryTaxable = Math.max(0, annualAgi - deductionApplied);
  const fedAnnual = calcProgressiveFederalTax(annualOrdinaryTaxable, settings.filingStatus, tables);
  const stateAnnual = Number((annualOrdinaryTaxable * (effectiveStateRatePct / 100)).toFixed(2));
  const localAnnual = Number((estAnnualGrossIncome * (settings.localRatePct / 100)).toFixed(2));

  // Long-Term Capital Gains (0%/15%/20%) + NIIT (3.8% above $200k/$250k MAGI)
  const annualLtcgTax = calcLongTermCapitalGainsTax(
    annualOrdinaryTaxable,
    settings.annualCapitalGains,
    settings.filingStatus,
    tables
  );
  const niitThreshold = pr.niitThreshold[settings.filingStatus] || 200000;
  const magiWithGains = annualAgi + settings.annualCapitalGains;
  const annualNiitTax =
    settings.annualCapitalGains > 0 && magiWithGains > niitThreshold
      ? Number((Math.min(settings.annualCapitalGains, magiWithGains - niitThreshold) * pr.niitRate).toFixed(2))
      : 0;

  const annualOtherTaxesTotal = Number(
    (localAnnual + annualStatePayrollTax + annualLtcgTax + annualNiitTax + settings.annualPropertyTax).toFixed(2)
  );

  const annualIncomeAndPayrollTax = Number(
    (fedAnnual.tax + stateAnnual + annualTotalFicaSe + localAnnual + annualStatePayrollTax + annualLtcgTax + annualNiitTax).toFixed(2)
  );
  const annualTotalTaxLiability = Number((annualIncomeAndPayrollTax + settings.annualPropertyTax).toFixed(2));

  const effectiveTotalRatePct =
    estAnnualGrossIncome + settings.annualCapitalGains > 0
      ? Number(((annualIncomeAndPayrollTax / (estAnnualGrossIncome + settings.annualCapitalGains)) * 100).toFixed(1))
      : 0;

  // 4. Scale down to YTD / Logged Period
  const ytdFedTax = Number((fedAnnual.tax / annualizeFactor).toFixed(2));
  const ytdStateTax = Number((stateAnnual / annualizeFactor).toFixed(2));
  const ytdLocalTax = Number((localAnnual / annualizeFactor).toFixed(2));
  const ytdStatePayrollTax = Number((annualStatePayrollTax / annualizeFactor).toFixed(2));
  const ytdFicaSeTax = Number((annualTotalFicaSe / annualizeFactor).toFixed(2));
  const ytdAdditionalMedicare = Number((annualAdditionalMedicare / annualizeFactor).toFixed(2));
  const ytdInvestTax = Number(((annualLtcgTax + annualNiitTax) / annualizeFactor).toFixed(2));
  const ytdTotalTaxLiability = Number((annualIncomeAndPayrollTax / annualizeFactor).toFixed(2));

  // Estimate W-2 withholding on regular payroll paychecks (unless user enters exact paystub YTD)
  const w2ShareOfGross = totalGrossIncomeLogged > 0 ? w2PayrollIncome / totalGrossIncomeLogged : 0;
  const autoEstW2Withheld =
    settings.filingMode === 'w2_tipped' && w2PayrollIncome > 0
      ? Number((ytdTotalTaxLiability * w2ShareOfGross).toFixed(2))
      : 0;
  const estW2WithheldUsed =
    settings.w2WithheldOverride !== null ? settings.w2WithheldOverride : autoEstW2Withheld;

  const remainingTaxObligation = Number(
    Math.max(0, ytdTotalTaxLiability - estW2WithheldUsed - estimatedTaxPaid).toFixed(2)
  );

  const tipPayrollRate = settings.filingMode === 'self_employed' ? 14.13 : 7.65;
  const setAsidePer100 = Number(
    (
      (estAnnualGrossIncome > 0 ? fedAnnual.marginalRatePct : 12) +
      effectiveStateRatePct +
      statePayrollRatePct +
      settings.localRatePct +
      tipPayrollRate
    ).toFixed(2)
  );
  const avgTipPerShift = cashTipsCount > 0 ? Number((cashTipsTotal / cashTipsCount).toFixed(2)) : 0;
  const nextQuarterly = getNextIrsQuarterlyDeadline();

  const monthlyTipsBreakdown = Array.from(monthlyTipsMap.values())
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((m) => {
      const untaxed = Number((m.cashTips + m.sideIncome).toFixed(2));
      const estSetAside = Number((untaxed * (setAsidePer100 / 100)).toFixed(2));
      return {
        month: m.month,
        w2Income: Number(m.w2Income.toFixed(2)),
        cashTips: Number(m.cashTips.toFixed(2)),
        sideIncome: Number(m.sideIncome.toFixed(2)),
        totalUntaxed: untaxed,
        shiftCount: m.shiftCount,
        estTaxSetAside: estSetAside,
      };
    });

  const grandTotal = Number(
    filtered
      .reduce((s, r) => {
        const absAmt = Math.abs(Number(r.amount) || 0);
        const tag = r.tax_tag || '';
        if (INCOME_TAGS.has(tag) || tag === 'Estimated Tax Payment') return s + absAmt;
        return s + (r.direction === 'credit' ? -absAmt : absAmt);
      }, 0)
      .toFixed(2)
  );

  return {
    summaryByTag: Array.from(byTag.values()).map((x) => ({
      ...x,
      total: Number(x.total.toFixed(2)),
    })),
    grandTotal,
    transactions: filtered,
    taxObligations: {
      taxYear: currentYear,
      rulesMeta: {
        rulesVersion: tables.rulesVersion,
        taxYear: tables.taxYear,
        updatedAt: tables.updatedAt,
        releaseNotes: tables.releaseNotes,
      },
      statesCatalog: Object.entries(tables.states)
        .map(([code, rule]) => ({ code, ...rule }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      localPresets: tables.localPresets,
      selectedStateRule: selectedStateRule
        ? { code: settings.stateCode, ...selectedStateRule }
        : null,
      disclaimer:
        'ESTIMATE ONLY — For personal planning purposes, not formal tax or legal advice. Covers estimated Federal, State, State Payroll/PFML, Local/City, FICA/Self-Employment, Additional Medicare, Capital Gains/NIIT, and Property Tax based on your logged data and selected rates. Actual tax owed depends on W-2 withholdings, tax credits (EITC, Child Tax Credit, etc.), state-specific deductions, and current IRS/state laws. Consult a licensed CPA or tax professional when filing.',
      settings: {
        ...settings,
        effectiveStateRatePct,
        statePayrollRatePct,
        statePayrollLabel,
        marginalFederalRatePct: fedAnnual.marginalRatePct,
        effectiveTotalRatePct,
        ficaOrSeRatePct: tipPayrollRate,
      },
      w2PayrollIncome: Number(w2PayrollIncome.toFixed(2)),
      cashTipsTotal: Number(cashTipsTotal.toFixed(2)),
      cashTipsCount,
      cashTipsThisMonth: Number(cashTipsThisMonth.toFixed(2)),
      avgTipPerShift,
      sideIncomeTotal: Number(sideIncomeTotal.toFixed(2)),
      totalUntaxedIncome,
      totalGrossIncomeLogged,
      monthsTracked,
      estAnnualGrossIncome,
      annualTotalTaxLiability,
      annualIncomeAndPayrollTax,
      annualOtherTaxesTotal,
      annualLtcgTax,
      annualNiitTax,
      annualPropertyTax: settings.annualPropertyTax,
      deductionApplied: Number(deductionApplied.toFixed(2)),
      deductionMethod,
      estAnnualMortgageInterest: Number(estAnnualMortgageInterest.toFixed(2)),
      deductibleExpensesTotal,
      hsaMedicalTotal,
      ytdFedTax,
      ytdStateTax,
      ytdLocalTax,
      ytdStatePayrollTax,
      ytdFicaSeTax,
      ytdAdditionalMedicare,
      ytdInvestTax,
      totalEstimatedTaxOwed: ytdTotalTaxLiability,
      estW2WithheldUsed: Number(estW2WithheldUsed.toFixed(2)),
      w2WithheldIsAuto: settings.w2WithheldOverride === null,
      estimatedTaxPaid: Number(estimatedTaxPaid.toFixed(2)),
      remainingTaxObligation,
      setAsidePer100,
      nextQuarterlyDeadline: nextQuarterly,
      monthlyTipsBreakdown,
    },
  };
}

export function buildTaxCsv(tagFilter?: string): string {
  const report = computeTaxReport(tagFilter);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['Date', 'Tag', 'Store', 'Account', 'Category', 'Direction', 'Amount', 'Notes'].join(',');
  const lines = report.transactions.map((t) =>
    [
      t.date,
      t.tax_tag,
      t.store_name,
      `${t.account_name}${t.account_mask ? ` ••${t.account_mask}` : ''}`,
      t.category,
      t.direction,
      t.direction === 'credit' ? -t.amount : t.amount,
      t.notes || '',
    ]
      .map(esc)
      .join(',')
  );
  return [header, ...lines].join('\n');
}

// 7. "Can I Afford This?" Purchase & Payment-Plan Planner
export interface AffordabilityInput {
  itemName: string;
  price: number;
  paymentMode: 'cash' | 'card' | 'plan';
  accountId?: string;
  planMonths?: number;
  planApr?: number;
  downPayment?: number;
  sinkingFundId?: string;
  monthlyIncomeOverride?: number;
}

export function computeAffordabilityAnalysis(input: AffordabilityInput) {
  const db = getDb();
  const netWorth = computeNetWorthSummary();
  const debt = computeDebtAnalytics(0);
  const insights = computeInsights(false);
  const promos = computePromoAlerts();

  const price = Math.max(0, Number(input.price || 0));
  const downPayment = Math.min(price, Math.max(0, Number(input.downPayment || 0)));
  const planMonths = Math.max(1, Math.min(120, Math.round(Number(input.planMonths || 12))));
  const planApr = Math.max(0, Math.min(45, Number(input.planApr ?? 0)));

  // Sinking fund offset if selected
  let sinkingFundApplied = 0;
  let sinkingFundName: string | null = null;
  if (input.sinkingFundId) {
    const sf = db
      .prepare('SELECT name, current_saved FROM sinking_funds WHERE id = ?')
      .get(input.sinkingFundId) as { name: string; current_saved: number } | undefined;
    if (sf) {
      sinkingFundName = sf.name;
      sinkingFundApplied = Math.min(price, Math.max(0, sf.current_saved));
    }
  }

  const netPriceAfterFund = Math.max(0, price - sinkingFundApplied);

  // Estimate monthly cashflow baseline
  const activeMonths = Math.max(1, insights.monthlySpend.length);
  const estMonthlyEverydaySpend = Number((insights.totalSpending / activeMonths).toFixed(2));
  const detectedMonthlyIncome =
    insights.totalIncome > 0 ? Number((insights.totalIncome / Math.max(1, Math.min(2, activeMonths))).toFixed(2)) : 0;
  const monthlyIncome =
    input.monthlyIncomeOverride && input.monthlyIncomeOverride > 0
      ? Number(input.monthlyIncomeOverride)
      : detectedMonthlyIncome > 0
        ? detectedMonthlyIncome
        : Math.max(4500, Math.round(estMonthlyEverydaySpend * 1.45));

  const existingDebtMinimums = Number(
    [...debt.creditCards, ...debt.loans]
      .reduce((s, a) => s + (a.min_payment || 0), 0)
      .toFixed(2)
  );
  const existingPlanMonthly = Number(
    promos.reduce((s, p) => s + p.requiredMonthlyToBeatPromo, 0).toFixed(2)
  );
  const currentMonthlySurplus = Number(
    (monthlyIncome - estMonthlyEverydaySpend - existingDebtMinimums - existingPlanMonthly).toFixed(2)
  );

  // Purchase cost structure by mode
  let upfrontCash = 0;
  let financedAmount = 0;
  let newMonthlyPayment = 0;
  let totalInterestCost = 0;

  if (input.paymentMode === 'cash') {
    upfrontCash = netPriceAfterFund;
  } else if (input.paymentMode === 'card') {
    upfrontCash = Math.min(downPayment, netPriceAfterFund);
    financedAmount = Math.max(0, netPriceAfterFund - upfrontCash);
    newMonthlyPayment = financedAmount; // Best practice: pay card in full next statement
  } else {
    upfrontCash = Math.min(downPayment, netPriceAfterFund);
    financedAmount = Math.max(0, netPriceAfterFund - upfrontCash);
    if (planApr <= 0.001) {
      newMonthlyPayment = Number((financedAmount / planMonths).toFixed(2));
    } else {
      const r = planApr / 100 / 12;
      const pmt = (financedAmount * (r * Math.pow(1 + r, planMonths))) / (Math.pow(1 + r, planMonths) - 1);
      newMonthlyPayment = Number(pmt.toFixed(2));
      totalInterestCost = Number(Math.max(0, newMonthlyPayment * planMonths - financedAmount).toFixed(2));
    }
  }

  const cashAfterUpfront = Number((netWorth.liquidCash - upfrontCash).toFixed(2));
  const monthlyCoreExpenses = Math.max(500, estMonthlyEverydaySpend + existingDebtMinimums);
  const emergencyMonthsBefore = Number((netWorth.liquidCash / monthlyCoreExpenses).toFixed(1));
  const emergencyMonthsAfter = Number((Math.max(0, cashAfterUpfront) / monthlyCoreExpenses).toFixed(1));
  const surplusAfterPurchase = Number(
    (currentMonthlySurplus - (input.paymentMode === 'plan' ? newMonthlyPayment : 0)).toFixed(2)
  );
  const pctOfSurplusUsed =
    currentMonthlySurplus > 0 && input.paymentMode === 'plan'
      ? Number(((newMonthlyPayment / currentMonthlySurplus) * 100).toFixed(1))
      : 0;

  // Credit card utilization impact (if paying via card or card payment plan)
  let cardImpact: {
    accountId: string;
    accountName: string;
    color: string;
    limit: number;
    utilBefore: number;
    utilAfter: number;
    overallUtilBefore: number;
    overallUtilAfter: number;
  } | null = null;

  if ((input.paymentMode === 'card' || input.paymentMode === 'plan') && input.accountId) {
    const card = debt.creditCards.find((c) => c.id === input.accountId);
    if (card && card.credit_limit) {
      const balAfter = Math.abs(card.balance) + financedAmount;
      const utilAfter = Number(((balAfter / card.credit_limit) * 100).toFixed(1));
      const overallAfter =
        debt.totalCreditLimit > 0
          ? Number((((debt.creditCardDebt + financedAmount) / debt.totalCreditLimit) * 100).toFixed(1))
          : 0;
      cardImpact = {
        accountId: card.id,
        accountName: card.name,
        color: card.color,
        limit: card.credit_limit,
        utilBefore: card.utilization,
        utilAfter,
        overallUtilBefore: debt.overallUtilization,
        overallUtilAfter: overallAfter,
      };
    }
  }

  // Score calculation (0-100) + transparent reasons
  let score = 92;
  const reasons: Array<{ type: 'good' | 'warn' | 'risk'; text: string }> = [];

  if (sinkingFundApplied > 0) {
    reasons.push({
      type: 'good',
      text: `${sinkingFundName} covers $${sinkingFundApplied.toLocaleString()} of this purchase, leaving $${netPriceAfterFund.toLocaleString()} out-of-pocket.`,
    });
  }

  if (cashAfterUpfront < 0) {
    score -= 55;
    reasons.push({
      type: 'risk',
      text: `Upfront cost ($${upfrontCash.toLocaleString()}) exceeds your liquid cash ($${netWorth.liquidCash.toLocaleString()}).`,
    });
  } else if (emergencyMonthsAfter < 2) {
    score -= 35;
    reasons.push({
      type: 'risk',
      text: `Emergency cash reserve drops from ${emergencyMonthsBefore} mo to ${emergencyMonthsAfter} mo (recommended: 3+ months).`,
    });
  } else if (emergencyMonthsAfter < 3.5) {
    score -= 15;
    reasons.push({
      type: 'warn',
      text: `Liquid reserve stays positive ($${cashAfterUpfront.toLocaleString()}), leaving ${emergencyMonthsAfter} months of runway.`,
    });
  } else {
    reasons.push({
      type: 'good',
      text: `Strong cash cushion remains ($${cashAfterUpfront.toLocaleString()} = ${emergencyMonthsAfter} months of expenses).`,
    });
  }

  if (input.paymentMode === 'plan') {
    if (surplusAfterPurchase < 0) {
      score -= 40;
      reasons.push({
        type: 'risk',
        text: `The $${newMonthlyPayment.toFixed(2)}/mo installment pushes your monthly cashflow negative ($${surplusAfterPurchase.toFixed(2)}/mo).`,
      });
    } else if (pctOfSurplusUsed > 35) {
      score -= 22;
      reasons.push({
        type: 'warn',
        text: `Uses ${pctOfSurplusUsed}% of your free monthly surplus ($${currentMonthlySurplus.toFixed(0)}/mo) on top of $${existingPlanMonthly.toFixed(0)}/mo in existing plans.`,
      });
    } else {
      reasons.push({
        type: 'good',
        text: `Installment ($${newMonthlyPayment.toFixed(2)}/mo) uses only ${pctOfSurplusUsed}% of your $${currentMonthlySurplus.toFixed(0)}/mo cashflow surplus.`,
      });
    }

    if (totalInterestCost > 0) {
      score -= Math.min(20, Math.round((totalInterestCost / Math.max(1, price)) * 60));
      reasons.push({
        type: 'warn',
        text: `Financing at ${planApr}% APR adds $${totalInterestCost.toFixed(2)} in extra interest over ${planMonths} months.`,
      });
    } else {
      reasons.push({
        type: 'good',
        text: `0% APR plan costs $0 in interest if paid off in full within ${planMonths} months.`,
      });
    }
  }

  if (cardImpact) {
    if (cardImpact.utilAfter > 50) {
      score -= 28;
      reasons.push({
        type: 'risk',
        text: `Pushes ${cardImpact.accountName} utilization from ${cardImpact.utilBefore}% → ${cardImpact.utilAfter}% (hurts credit score).`,
      });
    } else if (cardImpact.utilAfter > 30) {
      score -= 14;
      reasons.push({
        type: 'warn',
        text: `Raises ${cardImpact.accountName} utilization from ${cardImpact.utilBefore}% → ${cardImpact.utilAfter}% (above 30% guideline).`,
      });
    } else {
      reasons.push({
        type: 'good',
        text: `${cardImpact.accountName} utilization stays healthy (${cardImpact.utilBefore}% → ${cardImpact.utilAfter}%).`,
      });
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const verdict: 'comfortable' | 'stretch' | 'high_risk' =
    score >= 72 ? 'comfortable' : score >= 45 ? 'stretch' : 'high_risk';

  const saveMonthlyTarget = Math.max(100, Math.round(Math.max(0, currentMonthlySurplus) * 0.4));
  const monthsToSaveCash =
    netPriceAfterFund > 0 ? Math.max(1, Math.ceil(netPriceAfterFund / saveMonthlyTarget)) : 0;

  return {
    itemName: input.itemName || 'Planned Purchase',
    price,
    paymentMode: input.paymentMode,
    sinkingFundApplied,
    netPriceAfterFund,
    upfrontCash: Number(upfrontCash.toFixed(2)),
    financedAmount: Number(financedAmount.toFixed(2)),
    planMonths,
    planApr,
    newMonthlyPayment,
    totalInterestCost,
    totalCostWithInterest: Number((price + totalInterestCost).toFixed(2)),
    score,
    verdict,
    baseline: {
      monthlyIncome,
      incomeWasEstimated: detectedMonthlyIncome <= 0 && !input.monthlyIncomeOverride,
      estMonthlyEverydaySpend,
      existingDebtMinimums,
      existingPlanMonthly,
      currentMonthlySurplus,
      surplusAfterPurchase,
      pctOfSurplusUsed,
      liquidCashBefore: netWorth.liquidCash,
      cashAfterUpfront,
      emergencyMonthsBefore,
      emergencyMonthsAfter,
    },
    cardImpact,
    saveInstead: {
      suggestedMonthlySave: saveMonthlyTarget,
      monthsToSaveCash,
    },
    reasons,
  };
}

// 8. Dedicated Recurring Charges & Subscriptions Detector + Manager
const NON_RECURRING_CATEGORIES = new Set([
  'Groceries',
  'Dining',
  'Dining & Coffee',
  'Restaurants',
  'Fast Food',
  'Coffee',
  'Gas',
  'Gas & Fuel',
  'Fuel',
  'Travel',
  'Airlines',
  'Hotels',
  'Rideshare',
  'Shopping',
  'Retail',
  'Home Improvement',
  'Entertainment',
  'ATM',
  'Cash',
  'Transfer',
  'Peer-to-Peer',
  'Payment',
  'Card Payment',
  'Income',
  'Fees',
  'Medical & Pharmacy',
]);

const NON_RECURRING_STORE_RE =
  /\b(starbucks|dunkin|chipotle|mcdonald|chick-fil-a|panera|subway|taco\s*bell|wendy|burger\s*king|target|walmart|trader\s*joe|whole\s*foods|kroger|safeway|publix|aldi|wegmans|heb\b|shell\b|chevron|exxon|mobil|bp\s|sunoco|marathon|7-eleven|wawa|sheetz|lyft|grubhub|venmo|zelle|cash\s*app|home\s*depot|lowe'?s|cvs|walgreens|best\s*buy|ikea|sephora|ulta|marshalls|tj\s*maxx|ross\s+stores)\b/i;

const KNOWN_SUBSCRIPTION_RE =
  /\b(netflix|spotify|hulu|disney\+|disney\s*plus|hbo|max\.com|apple\.com\/bill|icloud|apple\s*(?:one|music|tv|arcade|news)|youtube\s*(?:premium|tv|music)|amazon\s*prime|prime\s*video|audible|kindle\s*unlimited|paramount\+|peacock|crunchyroll|chatgpt|openai|claude|anthropic|microsoft\s*365|adobe|dropbox|google\s*(?:one|storage|fi|fiber)|notion|github|peloton|planet\s*fitness|equinox|la\s*fitness|orangetheory|24\s*hour\s*fitness|ymca|at&t|verizon|t-mobile|mint\s*mobile|comcast|xfinity|spectrum|cox\s+comm|geico|progressive|state\s*farm|allstate|lemonade|usaa\s*ins|rent\b|mortgage|electric|water\s*(?:bill|util)|gas\s*util|sewer|trash|hoa\b|nytimes|new\s*york\s*times|wsj|wall\s*street\s*journal|patreon|substack|dashpass|uber\s*one|instacart\+|costco\s*membership|gym|fitness|insurance|internet|wireless|cellular|siriusxm|ring\s*protect|simplisafe|adt\b|nordvpn|1password|bitwarden|icloud\+)\b/i;

function computeMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function computeRecurringSubscriptions() {
  const db = getDb();

  const txs = db
    .prepare(`
      SELECT t.id, t.date, t.amount, t.store_name, t.raw_name, t.category, t.account_id,
             a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE t.direction = 'debit' AND t.is_isolated = 0
        AND t.category NOT IN ('Payment', 'Card Payment', 'Transfer', 'Income')
      ORDER BY t.date ASC
    `)
    .all() as unknown as Array<{
    id: string;
    date: string;
    amount: number;
    store_name: string;
    raw_name: string;
    category: string;
    account_id: string;
    account_name: string;
    account_mask: string | null;
    account_color: string;
  }>;

  const overrides = db
    .prepare('SELECT * FROM recurring_overrides')
    .all() as unknown as Array<{
    store_name: string;
    status: 'active' | 'dismissed' | 'manual';
    cadence: string | null;
    custom_amount: number | null;
    billing_day: number | null;
    account_id: string | null;
    category: string | null;
    notes: string | null;
  }>;

  const overrideMap = new Map(overrides.map((o) => [o.store_name.toLowerCase(), o]));
  const accountsById = new Map(
    (
      db.prepare('SELECT id, name, mask, color FROM accounts').all() as unknown as Array<{
        id: string;
        name: string;
        mask: string | null;
        color: string;
      }>
    ).map((a) => [a.id, a])
  );

  const byStore = new Map<string, typeof txs>();
  for (const t of txs) {
    const arr = byStore.get(t.store_name) || [];
    arr.push(t);
    byStore.set(t.store_name, arr);
  }

  interface RecurringEntry {
    storeName: string;
    category: string;
    cadence: 'weekly' | 'biweekly' | 'monthly' | 'annual';
    latestAmount: number;
    monthlyCost: number;
    annualCost: number;
    occurrences: number;
    lastDate: string;
    nextEstimatedDate: string;
    daysUntilNext: number;
    accountId: string | null;
    accountName: string;
    accountMask: string | null;
    accountColor: string;
    source: 'detected' | 'manual';
    notes: string | null;
    detectionReason: string;
    confidence: 'high' | 'medium';
    priceChange: {
      previousAmount: number;
      delta: number;
      pctIncrease: number;
      annualImpact: number;
    } | null;
    history: Array<{ date: string; amount: number; rawName?: string }>;
  }

  const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const subscriptions: RecurringEntry[] = [];
  const dismissed: Array<{ storeName: string; category: string; latestAmount: number; occurrences: number }> = [];
  const seenLower = new Set<string>();

  const SUB_CATEGORIES = new Set(['Subscriptions', 'Utilities', 'Health & Fitness', 'Insurance', 'Housing', 'Phone & Internet']);
  const UTILITY_CATEGORIES = new Set(['Utilities', 'Insurance', 'Housing', 'Phone & Internet']);

  for (const [storeName, rawList] of byStore.entries()) {
    const lower = storeName.toLowerCase();
    const ov = overrideMap.get(lower);

    // Deduplicate same-day or <5-day duplicate charges so two coffees in a weekend never look like a billing cycle
    const list: typeof rawList = [];
    for (const item of rawList) {
      if (list.length === 0) {
        list.push(item);
      } else {
        const prevMs = new Date(list[list.length - 1].date).getTime();
        const curMs = new Date(item.date).getTime();
        const diffDays = Math.round((curMs - prevMs) / (86400 * 1000));
        if (diffDays >= 5) {
          list.push(item);
        }
      }
    }

    if (list.length < 2 && ov?.status !== 'active') continue;

    const latest = list[list.length - 1];
    const combinedText = `${storeName} ${latest.raw_name || ''}`;
    const isKnownSub = KNOWN_SUBSCRIPTION_RE.test(combinedText);
    const isExcludedRetail =
      !isKnownSub &&
      (NON_RECURRING_STORE_RE.test(combinedText) ||
        (/^amazon$/i.test(storeName.trim()) && !/prime|music|kindle|audible|aws/i.test(combinedText)) ||
        (/^uber$/i.test(storeName.trim()) && !/uber\s*one|pass/i.test(combinedText)) ||
        (/^doordash$/i.test(storeName.trim()) && !/dashpass/i.test(combinedText)));
    const isExcludedCategory = !isKnownSub && list.every((x) => NON_RECURRING_CATEGORIES.has(x.category));

    // Skip everyday retail/food/gas/P2P unless user explicitly activated it
    if (ov?.status !== 'active' && (isExcludedRetail || isExcludedCategory)) {
      continue;
    }

    const amounts = list.map((x) => Math.abs(x.amount));
    const medAmt = computeMedian(amounts);
    const isSubCat = list.some((x) => SUB_CATEGORIES.has(x.category));
    const isUtility = list.some((x) => UTILITY_CATEGORIES.has(x.category));

    // Tight amount consistency (utilities can vary up to ±30%, known subs ±15%, unknown merchants strict ±5% / $1.50)
    const amtTolerance = isUtility
      ? Math.max(8, medAmt * 0.3)
      : isKnownSub || isSubCat
        ? Math.max(3, medAmt * 0.15)
        : Math.max(1.5, medAmt * 0.05);
    const consistentAmt = amounts.every((a) => Math.abs(a - medAmt) <= amtTolerance);

    // Compute exact billing interval regularity across consecutive billing cycles
    const gaps: number[] = [];
    for (let i = 1; i < list.length; i++) {
      const d1 = new Date(list[i - 1].date).getTime();
      const d2 = new Date(list[i].date).getTime();
      const g = Math.round((d2 - d1) / (86400 * 1000));
      if (g > 0) gaps.push(g);
    }

    if (gaps.length === 0 && ov?.status !== 'active') continue;

    const medGap = computeMedian(gaps);
    const maxGapDev = gaps.length > 0 ? Math.max(...gaps.map((g) => Math.abs(g - medGap))) : 0;

    let detectedCadence: 'weekly' | 'biweekly' | 'monthly' | 'annual' | null = null;
    if (medGap >= 25 && medGap <= 36 && maxGapDev <= 8) {
      detectedCadence = 'monthly';
    } else if (medGap >= 12 && medGap <= 16 && maxGapDev <= 4) {
      detectedCadence = 'biweekly';
    } else if (medGap >= 6 && medGap <= 8 && maxGapDev <= 2 && (isKnownSub || isSubCat || list.length >= 4)) {
      detectedCadence = 'weekly';
    } else if (medGap >= 345 && medGap <= 385 && maxGapDev <= 15) {
      detectedCadence = 'annual';
    }

    // Recency guard: ignore stale cancelled charges (unless annual or explicitly active)
    const daysSinceLast = Math.round((todayMs - new Date(latest.date).getTime()) / (86400 * 1000));
    const maxStaleDays =
      detectedCadence === 'weekly'
        ? 24
        : detectedCadence === 'biweekly'
          ? 38
          : detectedCadence === 'annual'
            ? 400
            : 70;
    const isRecent = daysSinceLast <= maxStaleDays;

    const meetsUnknownThreshold = list.length >= 3 && consistentAmt && detectedCadence !== null && isRecent;
    const meetsKnownThreshold = (isKnownSub || isSubCat) && list.length >= 2 && consistentAmt && detectedCadence !== null && isRecent;

    const looksRecurring = ov?.status === 'active' || meetsKnownThreshold || meetsUnknownThreshold;
    if (!looksRecurring) continue;

    seenLower.add(lower);

    if (ov?.status === 'dismissed') {
      dismissed.push({
        storeName,
        category: latest.category,
        latestAmount: latest.amount,
        occurrences: list.length,
      });
      continue;
    }

    const cadence: 'weekly' | 'biweekly' | 'monthly' | 'annual' =
      ov?.cadence === 'weekly' || ov?.cadence === 'biweekly' || ov?.cadence === 'annual' || ov?.cadence === 'monthly'
        ? ov.cadence
        : detectedCadence || 'monthly';

    const latestAmt = ov?.custom_amount ?? latest.amount;
    const monthlyMult = cadence === 'weekly' ? 52 / 12 : cadence === 'biweekly' ? 26 / 12 : cadence === 'annual' ? 1 / 12 : 1;
    const monthlyCost = Number((latestAmt * monthlyMult).toFixed(2));
    const annualCost = Number((monthlyCost * 12).toFixed(2));

    // Estimate next charge date by stepping forward from last charge
    const stepDays = cadence === 'weekly' ? 7 : cadence === 'biweekly' ? 14 : cadence === 'annual' ? 365 : 30;
    const nextDate = new Date(latest.date);
    nextDate.setDate(nextDate.getDate() + stepDays);
    while (nextDate.getTime() < todayMs) {
      nextDate.setDate(nextDate.getDate() + stepDays);
    }
    const nextIso = nextDate.toISOString().slice(0, 10);
    const daysUntilNext = Math.max(0, Math.round((nextDate.getTime() - todayMs) / (86400 * 1000)));

    // Price creep detection (only when amount genuinely increased vs earliest charge on same cadence)
    const earliestAmt = list[0].amount;
    let priceChange: RecurringEntry['priceChange'] = null;
    if (list.length >= 2 && latestAmt > earliestAmt + 0.49 && !isUtility) {
      const delta = Number((latestAmt - earliestAmt).toFixed(2));
      const pct = Number(((delta / Math.max(0.01, earliestAmt)) * 100).toFixed(1));
      if (pct <= 100) {
        priceChange = {
          previousAmount: earliestAmt,
          delta,
          pctIncrease: pct,
          annualImpact: Number((delta * monthlyMult * 12).toFixed(2)),
        };
      }
    }

    const detectionReason =
      ov?.status === 'active'
        ? 'Confirmed recurring by you'
        : `${list.length} ${cadence} charges (~${Math.round(medGap)}d apart)${isKnownSub ? ' · Known subscription/bill' : ''}`;

    subscriptions.push({
      storeName,
      category: ov?.category || (isKnownSub && latest.category === 'Uncategorized' ? 'Subscriptions' : latest.category),
      cadence,
      latestAmount: latestAmt,
      monthlyCost,
      annualCost,
      occurrences: list.length,
      lastDate: latest.date,
      nextEstimatedDate: nextIso,
      daysUntilNext,
      accountId: latest.account_id,
      accountName: latest.account_name,
      accountMask: latest.account_mask,
      accountColor: latest.account_color,
      source: 'detected',
      notes: ov?.notes ?? null,
      detectionReason,
      confidence: isKnownSub || list.length >= 3 ? 'high' : 'medium',
      priceChange,
      history: list.map((x) => ({ date: x.date, amount: x.amount, rawName: x.raw_name })).reverse(),
    });
  }

  // Include user-added manual subscriptions (e.g., annual Amazon Prime, Costco, Insurance)
  for (const ov of overrides) {
    if (ov.status !== 'manual' || seenLower.has(ov.store_name.toLowerCase())) continue;
    const amt = ov.custom_amount || 0;
    const cadence =
      ov.cadence === 'weekly' || ov.cadence === 'biweekly' || ov.cadence === 'annual'
        ? ov.cadence
        : 'monthly';
    const monthlyMult = cadence === 'weekly' ? 52 / 12 : cadence === 'biweekly' ? 26 / 12 : cadence === 'annual' ? 1 / 12 : 1;
    const monthlyCost = Number((amt * monthlyMult).toFixed(2));
    const annualCost = Number((monthlyCost * 12).toFixed(2));

    const now = new Date();
    const bDay = Math.max(1, Math.min(28, ov.billing_day || 1));
    const nextD = new Date(now.getFullYear(), now.getMonth(), bDay);
    if (nextD.getTime() < todayMs) nextD.setMonth(nextD.getMonth() + 1);
    const nextIso = nextD.toISOString().slice(0, 10);
    const daysUntilNext = Math.max(0, Math.round((nextD.getTime() - todayMs) / (86400 * 1000)));
    const acct = ov.account_id ? accountsById.get(ov.account_id) : undefined;

    subscriptions.push({
      storeName: ov.store_name,
      category: ov.category || 'Subscriptions',
      cadence,
      latestAmount: amt,
      monthlyCost,
      annualCost,
      occurrences: 0,
      lastDate: 'Manual',
      nextEstimatedDate: nextIso,
      daysUntilNext,
      accountId: acct?.id ?? null,
      accountName: acct?.name || 'Manual / Unlinked',
      accountMask: acct?.mask ?? null,
      accountColor: acct?.color || '#6366f1',
      source: 'manual',
      notes: ov.notes ?? null,
      detectionReason: 'Added manually by you',
      confidence: 'high',
      priceChange: null,
      history: [],
    });
  }

  subscriptions.sort((a, b) => b.annualCost - a.annualCost);

  const totalMonthly = Number(subscriptions.reduce((s, x) => s + x.monthlyCost, 0).toFixed(2));
  const totalAnnual = Number(subscriptions.reduce((s, x) => s + x.annualCost, 0).toFixed(2));
  const priceCreepAnnualTotal = Number(
    subscriptions.reduce((s, x) => s + (x.priceChange?.annualImpact || 0), 0).toFixed(2)
  );
  const upcoming14 = subscriptions.filter((s) => s.daysUntilNext <= 14);
  const upcoming14Total = Number(upcoming14.reduce((s, x) => s + x.latestAmount, 0).toFixed(2));

  return {
    totalMonthly,
    totalAnnual,
    priceCreepAnnualTotal,
    priceCreepCount: subscriptions.filter((s) => s.priceChange !== null).length,
    upcomingNext14Days: {
      count: upcoming14.length,
      total: upcoming14Total,
    },
    subscriptions,
    dismissed,
  };
}

// 9. Free 3-Bureau Credit Score Hub + Utilization Impact Estimator
export function computeCreditScoreHub() {
  const db = getDb();
  const debt = computeDebtAnalytics(0);

  const scores = db
    .prepare('SELECT * FROM credit_scores ORDER BY recorded_date DESC, created_at DESC')
    .all() as unknown as Array<{
    id: string;
    score: number;
    bureau: string;
    model: string;
    source: string | null;
    recorded_date: string;
    notes: string | null;
  }>;

  const latestByBureau: Record<string, (typeof scores)[0]> = {};
  for (const s of scores) {
    if (!latestByBureau[s.bureau]) latestByBureau[s.bureau] = s;
  }

  const bureauVals = Object.values(latestByBureau);
  const averageScore =
    bureauVals.length > 0
      ? Math.round(bureauVals.reduce((sum, x) => sum + x.score, 0) / bureauVals.length)
      : null;

  const getTier = (sc: number | null) => {
    if (sc === null) return { label: 'Not Logged Yet', color: '#94a3b8' };
    if (sc >= 800) return { label: 'Exceptional', color: '#10b981' };
    if (sc >= 740) return { label: 'Very Good', color: '#34d399' };
    if (sc >= 670) return { label: 'Good', color: '#67e8f9' };
    if (sc >= 580) return { label: 'Fair', color: '#fbbf24' };
    return { label: 'Needs Work', color: '#fda4af' };
  };

  // Compute actionable utilization-based score boost tips from live credit cards
  const tips: Array<{ title: string; detail: string; estImpact: string }> = [];
  const highUtilCards = debt.creditCards.filter((c) => c.utilization >= 30);
  for (const c of highUtilCards) {
    const payNeeded = Math.ceil(Math.abs(c.balance) - (c.credit_limit || 0) * 0.29);
    tips.push({
      title: `Drop ${c.name} below 30% utilization`,
      detail: `Currently at ${c.utilization}% (${Math.abs(c.balance).toLocaleString()} / ${(c.credit_limit || 0).toLocaleString()}). Paying ~$${payNeeded.toLocaleString()} before its statement closing date lowers reported utilization into the healthy zone.`,
      estImpact: '+12 to +28 pts',
    });
  }
  if (debt.overallUtilization > 10 && debt.totalCreditLimit > 0) {
    const payTo10 = Math.ceil(debt.creditCardDebt - debt.totalCreditLimit * 0.09);
    tips.push({
      title: `Reach single-digit (<10%) overall utilization`,
      detail: `Your total utilization is ${debt.overallUtilization}%. Paying ~$${payTo10.toLocaleString()} across cards puts you in the top scoring bracket (1–9% utilization).`,
      estImpact: '+8 to +20 pts',
    });
  }
  if (tips.length === 0 && debt.creditCards.length > 0) {
    tips.push({
      title: 'Credit utilization is in the optimal zone',
      detail: `Overall utilization is ${debt.overallUtilization}% with no individual card above 30%. Keep balances reporting low before statement close dates.`,
      estImpact: 'Optimal',
    });
  }

  // Chronological chart points (deduped by date, averaged if multiple bureaus on same date)
  const chronological = [...scores].reverse();
  const byDate = new Map<string, number[]>();
  const historyByBureau: Record<
    string,
    Array<{ id: string; date: string; score: number; model: string; source: string | null }>
  > = { Experian: [], TransUnion: [], Equifax: [] };

  const companyGroups = new Map<
    string,
    {
      key: string;
      name: string;
      bureau: string;
      model: string;
      history: Array<{ id: string; date: string; score: number; model: string; source: string | null }>;
    }
  >();

  for (const s of chronological) {
    const arr = byDate.get(s.recorded_date) || [];
    arr.push(s.score);
    byDate.set(s.recorded_date, arr);

    if (!historyByBureau[s.bureau]) historyByBureau[s.bureau] = [];
    historyByBureau[s.bureau].push({
      id: s.id,
      date: s.recorded_date,
      score: s.score,
      model: s.model,
      source: s.source,
    });

    const compName = (s.source && s.source.trim()) || s.bureau;
    const compKey = `${compName.toLowerCase()}::${s.bureau.toLowerCase()}`;
    const existing = companyGroups.get(compKey) || {
      key: compKey,
      name: compName,
      bureau: s.bureau,
      model: s.model,
      history: [],
    };
    existing.model = s.model;
    existing.history.push({
      id: s.id,
      date: s.recorded_date,
      score: s.score,
      model: s.model,
      source: s.source,
    });
    companyGroups.set(compKey, existing);
  }

  const history = Array.from(byDate.entries()).map(([date, vals]) => ({
    date,
    score: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
  }));

  const companies = Array.from(companyGroups.values())
    .map((g) => {
      const first = g.history[0];
      const latest = g.history[g.history.length - 1];
      const prev = g.history.length >= 2 ? g.history[g.history.length - 2] : null;
      const allVals = g.history.map((h) => h.score);
      return {
        key: g.key,
        name: g.name,
        bureau: g.bureau,
        model: g.model,
        latestScore: latest.score,
        latestDate: latest.date,
        firstScore: first.score,
        firstDate: first.date,
        deltaFromFirst: latest.score - first.score,
        deltaFromPrev: prev ? latest.score - prev.score : null,
        high: Math.max(...allVals),
        low: Math.min(...allVals),
        count: g.history.length,
        history: g.history,
      };
    })
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate));

  return {
    averageScore,
    tier: getTier(averageScore),
    latestByBureau,
    scores,
    history,
    historyByBureau,
    companies,
    overallUtilization: debt.overallUtilization,
    totalCreditLimit: debt.totalCreditLimit,
    creditCardDebt: debt.creditCardDebt,
    tips,
  };
}

// 10. Upcoming Bills Due & Payment Reminders Engine
export interface BillReminderItem {
  id: string;
  billKey: string;
  name: string;
  source: 'custom' | 'card_due' | 'recurring';
  amount: number;
  dueDate: string;
  daysUntilDue: number;
  periodKey: string;
  isPaid: boolean;
  autopay: boolean;
  remindDaysBefore: number;
  category: string;
  accountId: string | null;
  accountName: string | null;
  accountColor: string;
  notes: string | null;
  urgency: 'paid' | 'overdue' | 'due_today' | 'due_soon' | 'upcoming';
}

function getPaidBillsMap(): Record<string, string> {
  const raw = getMeta('bill_paid_map');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function toggleBillReminderPaid(billKey: string, periodKey: string, paid: boolean): void {
  const map = getPaidBillsMap();
  if (paid) {
    map[billKey] = periodKey;
  } else {
    delete map[billKey];
  }
  setMeta('bill_paid_map', JSON.stringify(map));
}

function resolveDueDateForMonthlyDay(dayOfMonth: number, today: Date): { dueDate: string; daysUntil: number; periodKey: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const lastThisMonth = new Date(y, m + 1, 0).getDate();
  const thisMonthDt = new Date(y, m, Math.min(Math.max(1, dayOfMonth), lastThisMonth));
  const diffThis = Math.round((thisMonthDt.getTime() - today.getTime()) / (86400 * 1000));

  // If the due day was within the last 5 days, still surface it as overdue for this month unless paid;
  // otherwise roll forward to next month.
  let chosen = thisMonthDt;
  if (diffThis < -5) {
    const lastNext = new Date(y, m + 2, 0).getDate();
    chosen = new Date(y, m + 1, Math.min(Math.max(1, dayOfMonth), lastNext));
  }
  const fy = chosen.getFullYear();
  const fm = String(chosen.getMonth() + 1).padStart(2, '0');
  const fd = String(chosen.getDate()).padStart(2, '0');
  const daysUntil = Math.round((chosen.getTime() - today.getTime()) / (86400 * 1000));
  return { dueDate: `${fy}-${fm}-${fd}`, daysUntil, periodKey: `${fy}-${fm}` };
}

export function computeBillReminders() {
  const db = getDb();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const paidMap = getPaidBillsMap();

  const accounts = db.prepare('SELECT * FROM accounts').all() as unknown as AccountRow[];
  const acctById = new Map(accounts.map((a) => [a.id, a]));

  const items: BillReminderItem[] = [];
  const seenNames = new Set<string>();

  const calcUrgency = (
    isPaid: boolean,
    daysUntil: number,
    remindDaysBefore: number
  ): BillReminderItem['urgency'] => {
    if (isPaid) return 'paid';
    if (daysUntil < 0) return 'overdue';
    if (daysUntil === 0) return 'due_today';
    if (daysUntil <= Math.max(3, remindDaysBefore)) return 'due_soon';
    return 'upcoming';
  };

  // 1. Custom Bill Reminders from `bill_reminders` table
  const customRows = db
    .prepare('SELECT * FROM bill_reminders ORDER BY created_at DESC')
    .all() as unknown as Array<{
    id: string;
    name: string;
    amount: number;
    due_day: number | null;
    due_date: string | null;
    cadence: string;
    category: string;
    account_id: string | null;
    autopay: number;
    remind_days_before: number;
    notes: string | null;
  }>;

  for (const r of customRows) {
    let dueDate: string;
    let daysUntil: number;
    let periodKey: string;

    if (r.cadence === 'once' && r.due_date) {
      dueDate = r.due_date;
      const dt = new Date(`${r.due_date}T00:00:00`);
      daysUntil = Math.round((dt.getTime() - today.getTime()) / (86400 * 1000));
      periodKey = r.due_date.slice(0, 7);
    } else {
      const resolved = resolveDueDateForMonthlyDay(r.due_day || 1, today);
      dueDate = resolved.dueDate;
      daysUntil = resolved.daysUntil;
      periodKey = resolved.periodKey;
    }

    const billKey = `custom:${r.id}`;
    const isPaid = paidMap[billKey] === periodKey;
    const acct = r.account_id ? acctById.get(r.account_id) : undefined;
    const lead = Number(r.remind_days_before || 5);

    seenNames.add(r.name.trim().toLowerCase());
    items.push({
      id: r.id,
      billKey,
      name: r.name,
      source: 'custom',
      amount: Number(Math.abs(r.amount).toFixed(2)),
      dueDate,
      daysUntilDue: daysUntil,
      periodKey,
      isPaid,
      autopay: r.autopay === 1,
      remindDaysBefore: lead,
      category: r.category || 'Bills & Utilities',
      accountId: r.account_id,
      accountName: acct ? `${acct.name}${acct.mask ? ` ••${acct.mask}` : ''}` : null,
      accountColor: acct?.color || '#6366f1',
      notes: r.notes,
      urgency: calcUrgency(isPaid, daysUntil, lead),
    });
  }

  // 2. Credit Card & Loan Payment Due Dates
  for (const a of accounts) {
    const isDebt = a.is_liability === 1 || a.type === 'credit' || a.type === 'loan';
    const bal = Math.abs(Number(a.balance) || 0);
    const dueDay = (a as AccountRow & { due_day?: number | null }).due_day;
    if (!isDebt || bal <= 0.01 || !dueDay) continue;

    const resolved = resolveDueDateForMonthlyDay(dueDay, today);
    const billKey = `card:${a.id}`;
    const isPaid = paidMap[billKey] === resolved.periodKey;
    const minPmt = Number(a.min_payment) || Number(Math.max(25, bal * 0.025).toFixed(2));
    const displayName = `${a.name}${a.mask ? ` ••${a.mask}` : ''} Payment`;

    if (seenNames.has(displayName.toLowerCase())) continue;
    seenNames.add(displayName.toLowerCase());

    items.push({
      id: `card-${a.id}`,
      billKey,
      name: displayName,
      source: 'card_due',
      amount: Number(Math.min(bal, minPmt).toFixed(2)),
      dueDate: resolved.dueDate,
      daysUntilDue: resolved.daysUntil,
      periodKey: resolved.periodKey,
      isPaid,
      autopay: false,
      remindDaysBefore: 5,
      category: a.type === 'credit' ? 'Credit Card Payment' : 'Loan Payment',
      accountId: a.id,
      accountName: `${a.name}${a.mask ? ` ••${a.mask}` : ''}`,
      accountColor: a.color || '#f59e0b',
      notes: `Min due on ${a.name} (Current balance: $${bal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
      urgency: calcUrgency(isPaid, resolved.daysUntil, 5),
    });
  }

  // 3. Auto-Detected & Manual Recurring Subscriptions / Bills
  const rec = computeRecurringSubscriptions();
  for (const sub of rec.subscriptions) {
    if (seenNames.has(sub.storeName.trim().toLowerCase())) continue;
    seenNames.add(sub.storeName.trim().toLowerCase());

    const periodKey = sub.nextEstimatedDate.slice(0, 7);
    const billKey = `rec:${sub.storeName.trim().toLowerCase()}`;
    const isPaid = paidMap[billKey] === periodKey;

    items.push({
      id: `rec-${sub.storeName}`,
      billKey,
      name: sub.storeName,
      source: 'recurring',
      amount: Number(sub.latestAmount.toFixed(2)),
      dueDate: sub.nextEstimatedDate,
      daysUntilDue: sub.daysUntilNext,
      periodKey,
      isPaid,
      autopay: true,
      remindDaysBefore: 5,
      category: sub.category || 'Subscriptions',
      accountId: sub.accountId,
      accountName: sub.accountName ? `${sub.accountName}${sub.accountMask ? ` ••${sub.accountMask}` : ''}` : null,
      accountColor: sub.accountColor || '#10b981',
      notes: sub.notes || `${sub.cadence} recurring bill`,
      urgency: calcUrgency(isPaid, sub.daysUntilNext, 5),
    });
  }

  // Sort: unpaid overdue/soonest first, then paid at bottom
  items.sort((a, b) => {
    if (a.isPaid !== b.isPaid) return a.isPaid ? 1 : -1;
    return a.daysUntilDue - b.daysUntilDue;
  });

  const unpaid = items.filter((i) => !i.isPaid);
  const overdue = unpaid.filter((i) => i.daysUntilDue < 0);
  const due7 = unpaid.filter((i) => i.daysUntilDue <= 7);
  const due30 = unpaid.filter((i) => i.daysUntilDue <= 30);
  const paidItems = items.filter((i) => i.isPaid);

  return {
    overdueCount: overdue.length,
    overdueTotal: Number(overdue.reduce((s, i) => s + i.amount, 0).toFixed(2)),
    dueWithin7DaysCount: due7.length,
    dueWithin7DaysTotal: Number(due7.reduce((s, i) => s + i.amount, 0).toFixed(2)),
    dueWithin30DaysCount: due30.length,
    dueWithin30DaysTotal: Number(due30.reduce((s, i) => s + i.amount, 0).toFixed(2)),
    paidThisMonthCount: paidItems.length,
    paidThisMonthTotal: Number(paidItems.reduce((s, i) => s + i.amount, 0).toFixed(2)),
    nextUrgentBill: due7[0] || unpaid[0] || null,
    bills: items,
  };
}

import { getDb } from '../db/database.js';

export interface AccountRow {
  id: string;
  provider: string;
  institution: string;
  name: string;
  mask: string | null;
  type: string;
  subtype: string | null;
  color: string;
  balance: number;
  credit_limit: number | null;
  apr: number | null;
  min_payment: number | null;
  currency: string;
  is_liability: number;
  last_synced: string | null;
}

export function computeNetWorthSummary() {
  const db = getDb();
  const accounts = db
    .prepare('SELECT * FROM accounts ORDER BY is_liability ASC, balance DESC')
    .all() as unknown as AccountRow[];

  let totalAssets = 0;
  let totalLiabilities = 0;
  let creditCardDebt = 0;
  let totalCreditLimit = 0;
  let liquidCash = 0;
  let investments = 0;
  let otherAssets = 0;
  let loansDebt = 0;

  for (const a of accounts) {
    const bal = Math.abs(Number(a.balance) || 0);
    if (a.is_liability === 1 || a.type === 'credit' || a.type === 'loan') {
      totalLiabilities += bal;
      if (a.type === 'credit') {
        creditCardDebt += bal;
        totalCreditLimit += Number(a.credit_limit) || 0;
      } else {
        loansDebt += bal;
      }
    } else {
      totalAssets += bal;
      if (
        a.type === 'depository' ||
        a.type === 'cash' ||
        a.subtype === 'checking' ||
        a.subtype === 'savings' ||
        a.subtype === 'cash' ||
        a.subtype === 'p2p'
      ) {
        liquidCash += bal;
      } else if (a.type === 'investment' || a.type === 'retirement' || a.type === 'crypto') {
        investments += bal;
      } else {
        otherAssets += bal;
      }
    }
  }

  const netWorth = Number((totalAssets - totalLiabilities).toFixed(2));
  const utilization =
    totalCreditLimit > 0 ? Number(((creditCardDebt / totalCreditLimit) * 100).toFixed(1)) : 0;

  const history = db
    .prepare('SELECT * FROM net_worth_snapshots ORDER BY snapshot_date ASC')
    .all() as Array<{
    id: string;
    snapshot_date: string;
    total_assets: number;
    total_liabilities: number;
    net_worth: number;
    credit_card_debt: number;
  }>;

  // --- Future Net Worth Projection Engine (Savings + Sinking Funds + Investments + Debt Paydown) ---
  const txRows = db
    .prepare('SELECT date, amount, direction, category, is_isolated FROM transactions')
    .all() as unknown as Array<{
    date: string;
    amount: number;
    direction: 'debit' | 'credit';
    category: string;
    is_isolated: number;
  }>;

  const NON_SPEND = new Set(['Payment', 'Card Payment', 'Transfer', 'Income']);
  const monthBuckets = new Map<string, { income: number; spend: number }>();
  for (const tx of txRows) {
    const ym = tx.date.slice(0, 7);
    if (!ym || ym.length !== 7) continue;
    const amt = Math.abs(Number(tx.amount) || 0);
    const cur = monthBuckets.get(ym) || { income: 0, spend: 0 };
    if (tx.category === 'Income') {
      cur.income += amt;
    } else if (!NON_SPEND.has(tx.category) && tx.is_isolated !== 1) {
      cur.spend += tx.direction === 'credit' ? -amt : amt;
    }
    monthBuckets.set(ym, cur);
  }

  const monthsArr = Array.from(monthBuckets.values());
  const incomeMonths = monthsArr.filter((m) => m.income > 0);
  const spendMonths = monthsArr.filter((m) => m.spend > 0);
  const avgMonthlyIncome =
    incomeMonths.length > 0
      ? Number((incomeMonths.reduce((s, m) => s + m.income, 0) / incomeMonths.length).toFixed(2))
      : 0;
  const avgMonthlySpend =
    spendMonths.length > 0
      ? Number((spendMonths.reduce((s, m) => s + m.spend, 0) / spendMonths.length).toFixed(2))
      : 0;

  // Sinking funds monthly contributions
  const sfRow = db
    .prepare('SELECT COALESCE(SUM(monthly_contribution), 0) as total FROM sinking_funds')
    .get() as { total: number };
  const sinkingFundMonthly = Number((sfRow?.total || 0).toFixed(2));

  // Debt service & per-account amortization (mortgages, installment loans, and credit cards)
  const liabilityAccounts = accounts.filter(
    (a) => a.is_liability === 1 || a.type === 'credit' || a.type === 'loan'
  );

  function est30YrMortgagePI(balance: number, aprPct: number): number {
    if (balance <= 0) return 0;
    const r = aprPct / 100 / 12;
    const n = 360;
    if (r <= 0) return Number((balance / n).toFixed(2));
    return Number(((balance * (r * Math.pow(1 + r, n))) / (Math.pow(1 + r, n) - 1)).toFixed(2));
  }

  interface SimLiability {
    id: string;
    name: string;
    isMortgage: boolean;
    isCreditCard: boolean;
    balance: number;
    apr: number;
    monthlyPayment: number;
  }

  const initialSimDebts: SimLiability[] = liabilityAccounts
    .map((a) => {
      const bal = Math.abs(Number(a.balance) || 0);
      const sub = (a.subtype || '').toLowerCase();
      const nm = (a.name || '').toLowerCase();
      const isMortgage =
        sub.includes('mortgage') ||
        nm.includes('mortgage') ||
        nm.includes('home loan') ||
        (a.type === 'loan' && bal >= 80000 && (a.apr == null || Number(a.apr) <= 9.5));
      const isCreditCard = a.type === 'credit';
      const apr = Number(a.apr) || (isMortgage ? 6.25 : isCreditCard ? 21.99 : 6.75);
      let monthlyPayment = Number(a.min_payment) || 0;
      if (monthlyPayment <= 0 && bal > 0) {
        if (isMortgage) monthlyPayment = est30YrMortgagePI(bal, apr);
        else if (isCreditCard) monthlyPayment = Math.max(25, Number((bal * 0.025).toFixed(2)));
        else monthlyPayment = Math.max(50, Number((bal / 60 + (bal * apr) / 100 / 12).toFixed(2)));
      }
      return {
        id: a.id,
        name: a.name,
        isMortgage,
        isCreditCard,
        balance: bal,
        apr,
        monthlyPayment,
      };
    })
    .filter((d) => d.balance > 0);

  let totalMinPayments = 0;
  let weightedDebtAprNumerator = 0;
  let mortgageBalanceNow = 0;
  let monthlyMortgagePayment = 0;
  let monthlyMortgageInterestNow = 0;
  let monthlyMortgagePrincipalNow = 0;
  let monthlyOtherDebtPrincipalNow = 0;
  let mortgageCount = 0;

  for (const d of initialSimDebts) {
    totalMinPayments += d.monthlyPayment;
    weightedDebtAprNumerator += d.balance * d.apr;
    const mInt = (d.balance * (d.apr / 100)) / 12;
    const mPrin = Math.max(0, Math.min(d.balance, d.monthlyPayment - mInt));
    if (d.isMortgage) {
      mortgageCount++;
      mortgageBalanceNow += d.balance;
      monthlyMortgagePayment += d.monthlyPayment;
      monthlyMortgageInterestNow += mInt;
      monthlyMortgagePrincipalNow += mPrin;
    } else {
      monthlyOtherDebtPrincipalNow += mPrin;
    }
  }
  const weightedDebtApr =
    totalLiabilities > 0 ? Number((weightedDebtAprNumerator / totalLiabilities).toFixed(2)) : 0;

  // Historical net worth monthly velocity (fallback if no income transactions yet)
  let historicalMonthlyVelocity = 0;
  if (history.length >= 2) {
    const first = history[0];
    const last = history[history.length - 1];
    const d1 = new Date(`${first.snapshot_date}T00:00:00`).getTime();
    const d2 = new Date(`${last.snapshot_date}T00:00:00`).getTime();
    const monthsSpan = Math.max(1, (d2 - d1) / (30.4375 * 86400 * 1000));
    historicalMonthlyVelocity = Number(((last.net_worth - first.net_worth) / monthsSpan).toFixed(2));
  }

  // Determine projected monthly savings (cashflow surplus + sinking funds or historical velocity)
  const cashflowSurplus =
    avgMonthlyIncome > 0 ? Number((avgMonthlyIncome - avgMonthlySpend).toFixed(2)) : 0;
  const estMonthlySavings =
    avgMonthlyIncome > 0
      ? Number(Math.max(cashflowSurplus, sinkingFundMonthly).toFixed(2))
      : sinkingFundMonthly > 0
        ? sinkingFundMonthly
        : Number(Math.max(0, historicalMonthlyVelocity).toFixed(2));

  const investAnnualRatePct = 7.0;
  const cashAnnualRatePct = 3.0;
  const otherAnnualRatePct = 2.0;

  // Simulate 60 months forward month-by-month with per-account mortgage/loan amortization
  let simCash = liquidCash;
  let simInvest = investments;
  let simOther = otherAssets;
  const simDebts: SimLiability[] = initialSimDebts.map((d) => ({ ...d }));
  let cumMortgagePrincipalPaid = 0;

  const nowDate = new Date();
  const baseYear = nowDate.getFullYear();
  const baseMonth = nowDate.getMonth();

  const monthlySeries: Array<{
    monthOffset: number;
    snapshot_date: string;
    label: string;
    net_worth: number;
    total_assets: number;
    total_liabilities: number;
    liquid_cash: number;
    investments: number;
    other_assets: number;
    mortgage_balance: number;
    cum_mortgage_principal_paid: number;
  }> = [
    {
      monthOffset: 0,
      snapshot_date: nowDate.toISOString().slice(0, 10),
      label: 'Now',
      net_worth: netWorth,
      total_assets: Number(totalAssets.toFixed(2)),
      total_liabilities: Number(totalLiabilities.toFixed(2)),
      liquid_cash: Number(liquidCash.toFixed(2)),
      investments: Number(investments.toFixed(2)),
      other_assets: Number(otherAssets.toFixed(2)),
      mortgage_balance: Number(mortgageBalanceNow.toFixed(2)),
      cum_mortgage_principal_paid: 0,
    },
  ];

  const monthlyDebtInterestNow = Number(
    initialSimDebts.reduce((s, d) => s + (d.balance * (d.apr / 100)) / 12, 0).toFixed(2)
  );
  const monthlyInvestGrowthNow = Number(((simInvest * (investAnnualRatePct / 100)) / 12).toFixed(2));
  const monthlyCashYieldNow = Number(((simCash * (cashAnnualRatePct / 100)) / 12).toFixed(2));

  for (let m = 1; m <= 60; m++) {
    // 1. Compound existing assets
    simInvest += simInvest * (investAnnualRatePct / 100 / 12);
    simCash += simCash * (cashAnnualRatePct / 100 / 12);
    simOther += simOther * (otherAnnualRatePct / 100 / 12);

    // 2. Amortize each mortgage, installment loan, and credit card individually
    for (const d of simDebts) {
      if (d.balance <= 0.01) continue;
      const interest = d.balance * (d.apr / 100 / 12);
      const totalOwed = d.balance + interest;
      const payment = Math.min(totalOwed, d.monthlyPayment);
      const principalReduction = Math.max(0, payment - interest);
      d.balance = Math.max(0, totalOwed - payment);
      if (d.isMortgage) {
        cumMortgagePrincipalPaid += principalReduction;
      }
    }

    // 3. Allocate monthly savings: accelerate high-APR non-mortgage debt first (35%), then invest & save
    let remainingSavings = estMonthlySavings;
    const highAprDebts = simDebts
      .filter((d) => !d.isMortgage && d.balance > 0.01 && d.apr >= 9)
      .sort((a, b) => b.apr - a.apr);

    if (remainingSavings > 0 && highAprDebts.length > 0) {
      let extraPool = remainingSavings * 0.35;
      let spentOnDebt = 0;
      for (const d of highAprDebts) {
        if (extraPool <= 0.01) break;
        const pay = Math.min(d.balance, extraPool);
        d.balance = Math.max(0, d.balance - pay);
        extraPool -= pay;
        spentOnDebt += pay;
      }
      remainingSavings -= spentOnDebt;
    }

    if (remainingSavings >= 0) {
      const toInvest = investments > 0 ? remainingSavings * 0.6 : remainingSavings * 0.35;
      const toCash = remainingSavings - toInvest;
      simInvest += toInvest;
      simCash += toCash;
    } else {
      simCash = Math.max(0, simCash + remainingSavings);
    }

    const simDebtTotal = simDebts.reduce((s, d) => s + d.balance, 0);
    const simMortgageTotal = simDebts
      .filter((d) => d.isMortgage)
      .reduce((s, d) => s + d.balance, 0);
    const totalA = simCash + simInvest + simOther;
    const nw = totalA - simDebtTotal;
    const futureDt = new Date(baseYear, baseMonth + m, 1);
    const fy = futureDt.getFullYear();
    const fm = String(futureDt.getMonth() + 1).padStart(2, '0');
    const shortLbl = futureDt.toLocaleString('en-US', { month: 'short', year: '2-digit' });

    monthlySeries.push({
      monthOffset: m,
      snapshot_date: `${fy}-${fm}-01`,
      label: shortLbl,
      net_worth: Number(nw.toFixed(2)),
      total_assets: Number(totalA.toFixed(2)),
      total_liabilities: Number(simDebtTotal.toFixed(2)),
      liquid_cash: Number(simCash.toFixed(2)),
      investments: Number(simInvest.toFixed(2)),
      other_assets: Number(simOther.toFixed(2)),
      mortgage_balance: Number(simMortgageTotal.toFixed(2)),
      cum_mortgage_principal_paid: Number(cumMortgagePrincipalPaid.toFixed(2)),
    });
  }

  const projection = {
    assumptions: {
      avgMonthlyIncome,
      avgMonthlySpend,
      cashflowSurplus,
      sinkingFundMonthly,
      estMonthlySavings,
      investAnnualRatePct,
      cashAnnualRatePct,
      otherAnnualRatePct,
      weightedDebtApr,
      totalMinPayments: Number(totalMinPayments.toFixed(2)),
      monthlyInvestGrowthNow,
      monthlyCashYieldNow,
      monthlyDebtInterestNow,
      historicalMonthlyVelocity,
      mortgageCount,
      mortgageBalanceNow: Number(mortgageBalanceNow.toFixed(2)),
      monthlyMortgagePayment: Number(monthlyMortgagePayment.toFixed(2)),
      monthlyMortgagePrincipalNow: Number(monthlyMortgagePrincipalNow.toFixed(2)),
      monthlyMortgageInterestNow: Number(monthlyMortgageInterestNow.toFixed(2)),
      monthlyOtherDebtPrincipalNow: Number(monthlyOtherDebtPrincipalNow.toFixed(2)),
    },
    milestones: {
      in6Months: monthlySeries[6]?.net_worth ?? netWorth,
      in1Year: monthlySeries[12]?.net_worth ?? netWorth,
      in3Years: monthlySeries[36]?.net_worth ?? netWorth,
      in5Years: monthlySeries[60]?.net_worth ?? netWorth,
      mortgagePrincipal1Y: monthlySeries[12]?.cum_mortgage_principal_paid ?? 0,
      mortgagePrincipal5Y: monthlySeries[60]?.cum_mortgage_principal_paid ?? 0,
    },
    series: monthlySeries,
  };

  return {
    netWorth,
    totalAssets: Number(totalAssets.toFixed(2)),
    totalLiabilities: Number(totalLiabilities.toFixed(2)),
    creditCardDebt: Number(creditCardDebt.toFixed(2)),
    loansDebt: Number(loansDebt.toFixed(2)),
    totalCreditLimit: Number(totalCreditLimit.toFixed(2)),
    creditUtilization: utilization,
    liquidCash: Number(liquidCash.toFixed(2)),
    investments: Number(investments.toFixed(2)),
    otherAssets: Number(otherAssets.toFixed(2)),
    accounts,
    history,
    projection,
  };
}

interface PayoffAccountInput {
  id: string;
  name: string;
  balance: number;
  apr: number;
  minPayment: number;
}

function runPayoffSimulation(
  debts: PayoffAccountInput[],
  extraMonthly: number,
  strategy: 'avalanche' | 'snowball'
) {
  const working = debts
    .filter((d) => d.balance > 0.01)
    .map((d) => ({ ...d, balance: d.balance }));

  if (working.length === 0) {
    return {
      strategy,
      months: 0,
      totalInterest: 0,
      totalPaid: 0,
      payoffOrder: [] as Array<{ id: string; name: string; paidOffMonth: number }>,
      timeline: [] as Array<{ month: number; remainingDebt: number; cumulativeInterest: number }>,
    };
  }

  let month = 0;
  let totalInterest = 0;
  let totalPaid = 0;
  const payoffOrder: Array<{ id: string; name: string; paidOffMonth: number }> = [];
  const timeline: Array<{ month: number; remainingDebt: number; cumulativeInterest: number }> = [
    {
      month: 0,
      remainingDebt: Number(working.reduce((s, d) => s + d.balance, 0).toFixed(2)),
      cumulativeInterest: 0,
    },
  ];

  const maxMonths = 360;
  while (month < maxMonths && working.some((d) => d.balance > 0.01)) {
    month++;
    for (const d of working) {
      if (d.balance <= 0.01) continue;
      const interest = d.balance * (d.apr / 100 / 12);
      d.balance += interest;
      totalInterest += interest;
    }

    let freedBudget = Math.max(0, extraMonthly);
    for (const d of working) {
      if (d.balance <= 0.01) {
        freedBudget += d.minPayment;
        continue;
      }
      const pay = Math.min(d.balance, Math.max(d.minPayment, 25));
      d.balance -= pay;
      totalPaid += pay;
      if (d.balance <= 0.01) {
        d.balance = 0;
        if (!payoffOrder.some((p) => p.id === d.id)) {
          payoffOrder.push({ id: d.id, name: d.name, paidOffMonth: month });
        }
      }
    }

    const active = working.filter((d) => d.balance > 0.01);
    active.sort((a, b) =>
      strategy === 'avalanche'
        ? b.apr - a.apr || a.balance - b.balance
        : a.balance - b.balance || b.apr - a.apr
    );

    for (const target of active) {
      if (freedBudget <= 0.01) break;
      const extraPay = Math.min(target.balance, freedBudget);
      target.balance -= extraPay;
      freedBudget -= extraPay;
      totalPaid += extraPay;
      if (target.balance <= 0.01) {
        target.balance = 0;
        if (!payoffOrder.some((p) => p.id === target.id)) {
          payoffOrder.push({ id: target.id, name: target.name, paidOffMonth: month });
        }
      }
    }

    const rem = working.reduce((s, d) => s + d.balance, 0);
    if (month <= 36 || month % 3 === 0 || rem <= 0.01) {
      timeline.push({
        month,
        remainingDebt: Number(rem.toFixed(2)),
        cumulativeInterest: Number(totalInterest.toFixed(2)),
      });
    }
  }

  return {
    strategy,
    months: month,
    totalInterest: Number(totalInterest.toFixed(2)),
    totalPaid: Number(totalPaid.toFixed(2)),
    payoffOrder,
    timeline,
  };
}

export function computeDebtAnalytics(extraMonthlyPayment = 300) {
  const db = getDb();
  const liabilities = db
    .prepare(
      "SELECT * FROM accounts WHERE is_liability = 1 OR type IN ('credit', 'loan') ORDER BY apr DESC, balance DESC"
    )
    .all() as unknown as AccountRow[];

  const creditCards = liabilities.filter((a) => a.type === 'credit');
  const loans = liabilities.filter((a) => a.type !== 'credit');

  const totalDebt = liabilities.reduce((s, a) => s + Math.abs(a.balance), 0);
  const creditCardDebt = creditCards.reduce((s, a) => s + Math.abs(a.balance), 0);
  const totalCreditLimit = creditCards.reduce((s, a) => s + (a.credit_limit || 0), 0);
  const weightedApr =
    totalDebt > 0
      ? liabilities.reduce((s, a) => s + Math.abs(a.balance) * (a.apr || 0), 0) / totalDebt
      : 0;
  const monthlyInterestBurn = liabilities.reduce(
    (s, a) => s + Math.abs(a.balance) * ((a.apr || 0) / 100 / 12),
    0
  );

  const debtInputs: PayoffAccountInput[] = liabilities.map((a) => ({
    id: a.id,
    name: a.name,
    balance: Math.abs(a.balance),
    apr: a.apr ?? (a.type === 'credit' ? 22.99 : 6.5),
    minPayment: a.min_payment ?? Math.max(35, Number((Math.abs(a.balance) * 0.025).toFixed(2))),
  }));

  const baseline = runPayoffSimulation(debtInputs, 0, 'avalanche');
  const avalanche = runPayoffSimulation(debtInputs, extraMonthlyPayment, 'avalanche');
  const snowball = runPayoffSimulation(debtInputs, extraMonthlyPayment, 'snowball');

  return {
    totalDebt: Number(totalDebt.toFixed(2)),
    creditCardDebt: Number(creditCardDebt.toFixed(2)),
    totalCreditLimit: Number(totalCreditLimit.toFixed(2)),
    overallUtilization:
      totalCreditLimit > 0 ? Number(((creditCardDebt / totalCreditLimit) * 100).toFixed(1)) : 0,
    weightedApr: Number(weightedApr.toFixed(2)),
    monthlyInterestBurn: Number(monthlyInterestBurn.toFixed(2)),
    annualInterestBurn: Number((monthlyInterestBurn * 12).toFixed(2)),
    creditCards: creditCards.map((c) => ({
      ...c,
      utilization: c.credit_limit
        ? Number(((Math.abs(c.balance) / c.credit_limit) * 100).toFixed(1))
        : 0,
      monthlyInterest: Number((Math.abs(c.balance) * ((c.apr || 0) / 100 / 12)).toFixed(2)),
    })),
    loans,
    extraMonthlyPayment,
    simulations: {
      baseline,
      avalanche,
      snowball,
      avalancheVsSnowballSavings: Number((snowball.totalInterest - avalanche.totalInterest).toFixed(2)),
      extraPaymentInterestSaved: Number((baseline.totalInterest - avalanche.totalInterest).toFixed(2)),
      monthsSaved: Math.max(0, baseline.months - avalanche.months),
    },
  };
}

export interface InsightItem {
  id: string;
  severity: 'info' | 'positive' | 'warning' | 'alert';
  tag: string;
  title: string;
  summary: string;
  metric?: string;
}

export function computeInsights(includeIsolated = false) {
  const db = getDb();
  const netWorth = computeNetWorthSummary();
  const debt = computeDebtAnalytics(300);

  const allTxs = db
    .prepare(`
      SELECT t.*, a.name as account_name, a.mask as account_mask, a.color as account_color,
             a.institution as account_institution, a.type as account_type,
             m.order_id as matched_order_id, m.confidence as match_confidence
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN amazon_matches m ON m.transaction_id = t.id
      ORDER BY t.date DESC
    `)
    .all() as Array<{
    id: string;
    date: string;
    amount: number;
    direction: 'debit' | 'credit';
    store_name: string;
    raw_name: string;
    category: string;
    is_amazon: number;
    is_isolated: number;
    plan_label: string | null;
    plan_total_months: number | null;
    plan_current_month: number | null;
    plan_apr: number | null;
    account_id: string;
    account_name: string;
    account_mask: string | null;
    account_color: string;
    account_institution: string;
    account_type: string;
    matched_order_id: string | null;
  }>;

  const amzItems = db.prepare('SELECT * FROM amazon_items').all() as Array<{
    order_id: string;
    title: string;
    category: string;
    item_total: number;
  }>;

  const itemsByOrder = new Map<string, typeof amzItems>();
  for (const it of amzItems) {
    const arr = itemsByOrder.get(it.order_id) || [];
    arr.push(it);
    itemsByOrder.set(it.order_id, arr);
  }

  const NON_SPEND_CATEGORIES = new Set(['Payment', 'Transfer', 'Income', 'Card Payment']);

  // Separate isolated / planned purchases
  const isolatedTxs = allTxs.filter((t) => t.is_isolated === 1);
  const isolatedTotal = isolatedTxs.reduce(
    (sum, t) => sum + (t.direction === 'credit' ? -Math.abs(t.amount) : Math.abs(t.amount)),
    0
  );

  // Active spending pool (respects includeIsolated toggle)
  const txs = includeIsolated ? allTxs : allTxs.filter((t) => t.is_isolated === 0);

  const categoryTotals = new Map<string, number>();
  let amazonUnpackedCount = 0;
  let amazonUnmatchedCount = 0;
  let totalDebits = 0;
  let totalCredits = 0;
  let totalCardPayments = 0;
  let totalIncome = 0;

  for (const tx of txs) {
    const absAmt = Math.abs(tx.amount);
    if (tx.category === 'Income') {
      totalIncome += absAmt;
      continue;
    }
    if (NON_SPEND_CATEGORIES.has(tx.category)) {
      if (tx.category === 'Payment' || tx.category === 'Card Payment') {
        totalCardPayments += absAmt;
      }
      continue;
    }

    const signedSpend = tx.direction === 'credit' ? -absAmt : absAmt;
    if (tx.direction === 'credit') {
      totalCredits += absAmt;
    } else {
      totalDebits += absAmt;
    }

    if (tx.direction === 'debit' && tx.matched_order_id && itemsByOrder.has(tx.matched_order_id)) {
      amazonUnpackedCount++;
      const items = itemsByOrder.get(tx.matched_order_id)!;
      const sumItems = items.reduce((s, x) => s + x.item_total, 0) || 1;
      for (const it of items) {
        const share = (it.item_total / sumItems) * absAmt;
        categoryTotals.set(it.category, (categoryTotals.get(it.category) || 0) + share);
      }
    } else {
      if (tx.direction === 'debit' && tx.is_amazon === 1) amazonUnmatchedCount++;
      categoryTotals.set(tx.category, (categoryTotals.get(tx.category) || 0) + signedSpend);
    }
  }

  const netSpending = Number((totalDebits - totalCredits).toFixed(2));

  const trueCategories = Array.from(categoryTotals.entries())
    .filter(([, amt]) => amt > 0.01)
    .map(([category, amount]) => ({
      category,
      amount: Number(amount.toFixed(2)),
      pct: netSpending > 0 ? Number(((amount / netSpending) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  // Per-account spend summary (so dashboard clearly shows breakdown by CC!)
  const acctSpendMap = new Map<
    string,
    {
      accountId: string;
      accountName: string;
      mask: string | null;
      color: string;
      type: string;
      debits: number;
      credits: number;
      net: number;
      count: number;
    }
  >();
  for (const tx of txs) {
    if (NON_SPEND_CATEGORIES.has(tx.category)) continue;
    const prev = acctSpendMap.get(tx.account_id) || {
      accountId: tx.account_id,
      accountName: tx.account_name,
      mask: tx.account_mask,
      color: tx.account_color,
      type: tx.account_type,
      debits: 0,
      credits: 0,
      net: 0,
      count: 0,
    };
    const absAmt = Math.abs(tx.amount);
    if (tx.direction === 'credit') {
      prev.credits += absAmt;
      prev.net -= absAmt;
    } else {
      prev.debits += absAmt;
      prev.net += absAmt;
    }
    prev.count += 1;
    acctSpendMap.set(tx.account_id, prev);
  }
  const spendByAccount = Array.from(acctSpendMap.values())
    .map((a) => ({
      ...a,
      debits: Number(a.debits.toFixed(2)),
      credits: Number(a.credits.toFixed(2)),
      net: Number(a.net.toFixed(2)),
    }))
    .sort((a, b) => b.net - a.net);

  // Top stores rollup (net of credits/refunds)
  const storeMap = new Map<string, { count: number; debits: number; credits: number; net: number }>();
  for (const tx of txs) {
    if (NON_SPEND_CATEGORIES.has(tx.category)) continue;
    const prev = storeMap.get(tx.store_name) || { count: 0, debits: 0, credits: 0, net: 0 };
    const absAmt = Math.abs(tx.amount);
    prev.count += 1;
    if (tx.direction === 'credit') {
      prev.credits += absAmt;
      prev.net -= absAmt;
    } else {
      prev.debits += absAmt;
      prev.net += absAmt;
    }
    storeMap.set(tx.store_name, prev);
  }
  const topStores = Array.from(storeMap.entries())
    .filter(([, v]) => v.net > 0)
    .map(([storeName, v]) => ({
      storeName,
      count: v.count,
      debits: Number(v.debits.toFixed(2)),
      credits: Number(v.credits.toFixed(2)),
      total: Number(v.net.toFixed(2)),
      avg: Number((v.net / Math.max(1, v.count)).toFixed(2)),
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  // Recurring subscription detection (debits only, excluding isolated)
  const txByStore = new Map<string, typeof txs>();
  for (const tx of txs) {
    if (tx.direction !== 'debit' || NON_SPEND_CATEGORIES.has(tx.category)) continue;
    const arr = txByStore.get(tx.store_name) || [];
    arr.push(tx);
    txByStore.set(tx.store_name, arr);
  }
  const recurring: Array<{
    storeName: string;
    amount: number;
    occurrences: number;
    annualEstimate: number;
    lastDate: string;
  }> = [];

  // Pull dismissed overrides & apply strict cadence + category accuracy matching Recurring tab
  const dismissedOverrides = new Set(
    (
      db
        .prepare("SELECT store_name FROM recurring_overrides WHERE status = 'dismissed'")
        .all() as unknown as Array<{ store_name: string }>
    ).map((r) => r.store_name.toLowerCase())
  );
  const activeOverrides = new Set(
    (
      db
        .prepare("SELECT store_name FROM recurring_overrides WHERE status = 'active'")
        .all() as unknown as Array<{ store_name: string }>
    ).map((r) => r.store_name.toLowerCase())
  );
  const EXCLUDED_REC_CATS = new Set([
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
  const EXCLUDED_REC_STORES =
    /\b(starbucks|dunkin|chipotle|mcdonald|chick-fil-a|panera|subway|taco\s*bell|wendy|burger\s*king|target|walmart|trader\s*joe|whole\s*foods|kroger|safeway|publix|aldi|wegmans|shell\b|chevron|exxon|mobil|bp\s|sunoco|7-eleven|wawa|lyft|grubhub|venmo|zelle|cash\s*app|home\s*depot|lowe'?s|cvs|walgreens|best\s*buy)\b/i;
  const KNOWN_SUB_STORES =
    /\b(netflix|spotify|hulu|disney\+|disney\s*plus|hbo|max\.com|apple\.com\/bill|icloud|apple\s*(?:one|music|tv)|youtube\s*(?:premium|tv)|amazon\s*prime|audible|paramount\+|peacock|chatgpt|openai|claude|anthropic|microsoft\s*365|adobe|dropbox|google\s*(?:one|fi|fiber)|peloton|planet\s*fitness|equinox|la\s*fitness|ymca|at&t|verizon|t-mobile|comcast|xfinity|spectrum|geico|progressive|state\s*farm|allstate|lemonade|rent\b|mortgage|electric|water|insurance|internet|wireless|nytimes|patreon|substack|dashpass|uber\s*one)\b/i;
  const todayRecMs = new Date(new Date().toISOString().slice(0, 10)).getTime();

  for (const [storeName, rawList] of txByStore.entries()) {
    const lower = storeName.toLowerCase();
    if (dismissedOverrides.has(lower)) continue;

    // Sort ascending & deduplicate <5 day clusters
    const asc = [...rawList].sort((a, b) => a.date.localeCompare(b.date));
    const list: typeof asc = [];
    for (const item of asc) {
      if (list.length === 0) list.push(item);
      else {
        const diff = Math.round(
          (new Date(item.date).getTime() - new Date(list[list.length - 1].date).getTime()) / (86400 * 1000)
        );
        if (diff >= 5) list.push(item);
      }
    }
    if (list.length < 2 && !activeOverrides.has(lower)) continue;

    const isKnown = KNOWN_SUB_STORES.test(storeName);
    const isSubCat = list.some(
      (x) =>
        x.category === 'Subscriptions' ||
        x.category === 'Health & Fitness' ||
        x.category === 'Utilities' ||
        x.category === 'Insurance' ||
        x.category === 'Housing'
    );
    if (!activeOverrides.has(lower) && !isKnown) {
      if (EXCLUDED_REC_STORES.test(storeName) || /^amazon$|^uber$|^doordash$/i.test(storeName.trim())) continue;
      if (list.every((x) => EXCLUDED_REC_CATS.has(x.category))) continue;
    }

    const amounts = list.map((x) => Math.abs(x.amount)).sort((a, b) => a - b);
    const medAmt = amounts[Math.floor(amounts.length / 2)];
    const tol = isKnown || isSubCat ? Math.max(3, medAmt * 0.15) : Math.max(1.5, medAmt * 0.05);
    const consistent = amounts.every((a) => Math.abs(a - medAmt) <= tol);

    const gaps: number[] = [];
    for (let i = 1; i < list.length; i++) {
      gaps.push(
        Math.round((new Date(list[i].date).getTime() - new Date(list[i - 1].date).getTime()) / (86400 * 1000))
      );
    }
    const sortedGaps = [...gaps].sort((a, b) => a - b);
    const medGap = sortedGaps[Math.floor(sortedGaps.length / 2)] || 0;
    const maxDev = gaps.length > 0 ? Math.max(...gaps.map((g) => Math.abs(g - medGap))) : 999;
    const isMonthly = medGap >= 25 && medGap <= 36 && maxDev <= 8;
    const isBiweekly = medGap >= 12 && medGap <= 16 && maxDev <= 4;
    const isAnnual = medGap >= 345 && medGap <= 385 && maxDev <= 15;
    const daysSinceLast = Math.round((todayRecMs - new Date(list[list.length - 1].date).getTime()) / (86400 * 1000));
    const recent = isAnnual ? daysSinceLast <= 400 : isBiweekly ? daysSinceLast <= 38 : daysSinceLast <= 70;

    const valid =
      activeOverrides.has(lower) ||
      (consistent &&
        recent &&
        (isMonthly || isBiweekly || isAnnual) &&
        ((isKnown || isSubCat) ? list.length >= 2 : list.length >= 3));

    if (valid) {
      const latestAmt = Math.abs(list[list.length - 1].amount);
      const mult = isBiweekly ? 26 : isAnnual ? 1 : 12;
      recurring.push({
        storeName,
        amount: Number(latestAmt.toFixed(2)),
        occurrences: list.length,
        annualEstimate: Number((latestAmt * mult).toFixed(2)),
        lastDate: list[list.length - 1].date,
      });
    }
  }
  recurring.sort((a, b) => b.annualEstimate - a.annualEstimate);

  // Monthly net spend trend
  const monthMap = new Map<string, { debits: number; credits: number; net: number }>();
  for (const tx of txs) {
    if (NON_SPEND_CATEGORIES.has(tx.category)) continue;
    const ym = tx.date.slice(0, 7);
    const prev = monthMap.get(ym) || { debits: 0, credits: 0, net: 0 };
    const absAmt = Math.abs(tx.amount);
    if (tx.direction === 'credit') {
      prev.credits += absAmt;
      prev.net -= absAmt;
    } else {
      prev.debits += absAmt;
      prev.net += absAmt;
    }
    monthMap.set(ym, prev);
  }
  const monthlySpend = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      debits: Number(v.debits.toFixed(2)),
      credits: Number(v.credits.toFixed(2)),
      total: Number(v.net.toFixed(2)),
    }));

  // Actionable insights
  const cards: InsightItem[] = [];

  const highUtilCards = debt.creditCards.filter((c) => c.utilization >= 30);
  if (highUtilCards.length > 0) {
    const worst = highUtilCards.sort((a, b) => b.utilization - a.utilization)[0];
    cards.push({
      id: 'ins-util',
      severity: worst.utilization >= 50 ? 'alert' : 'warning',
      tag: 'Credit Health',
      title: `${worst.name} is at ${worst.utilization}% utilization`,
      summary: `Keeping card utilization under 30% protects your credit score. Paying down $${Math.ceil(Math.abs(worst.balance) - (worst.credit_limit || 0) * 0.29).toLocaleString()} brings it into the healthy zone.`,
      metric: `${worst.utilization}% used`,
    });
  } else if (debt.creditCards.length > 0) {
    cards.push({
      id: 'ins-util-ok',
      severity: 'positive',
      tag: 'Credit Health',
      title: `Healthy ${debt.overallUtilization}% overall credit utilization`,
      summary: `Your total credit card debt ($${debt.creditCardDebt.toLocaleString()}) is comfortably under 30% of your $${debt.totalCreditLimit.toLocaleString()} credit limit.`,
      metric: `${debt.overallUtilization}% used`,
    });
  }

  if (isolatedTxs.length > 0) {
    cards.push({
      id: 'ins-isolated',
      severity: 'info',
      tag: 'Planned / Isolated',
      title: `${isolatedTxs.length} planned purchase(s) isolated ($${isolatedTotal.toLocaleString()})`,
      summary: `Payment-plan and one-off planned buys are ring-fenced from your everyday spending baseline so your monthly trends stay accurate.`,
      metric: `$${isolatedTotal.toLocaleString()}`,
    });
  }

  if (debt.monthlyInterestBurn > 15) {
    cards.push({
      id: 'ins-interest',
      severity: 'warning',
      tag: 'Debt Optimization',
      title: `Paying ~$${debt.monthlyInterestBurn.toFixed(0)}/mo in estimated debt interest`,
      summary: `Adding $300/mo with the Avalanche strategy saves $${debt.simulations.extraPaymentInterestSaved.toLocaleString()} in interest and cuts ${debt.simulations.monthsSaved} months off payoff.`,
      metric: `$${debt.annualInterestBurn.toFixed(0)}/yr`,
    });
  }

  if (amazonUnpackedCount > 0) {
    const topCat = trueCategories[0];
    cards.push({
      id: 'ins-amazon',
      severity: 'positive',
      tag: 'Amazon Reconciliation',
      title: `${amazonUnpackedCount} Amazon charges unpacked to exact items`,
      summary: `Vague "Amazon" charges were replaced with real product categories. Your #1 true category is ${topCat?.category || 'General'} ($${topCat?.amount.toLocaleString() || '0'}).`,
      metric: `${amazonUnpackedCount} matched`,
    });
  }
  if (amazonUnmatchedCount > 0) {
    cards.push({
      id: 'ins-amazon-gap',
      severity: 'info',
      tag: 'Action Needed',
      title: `${amazonUnmatchedCount} Amazon charge(s) awaiting item match`,
      summary: `Import your latest Amazon order history CSV in Amazon Items to see exact products bought.`,
      metric: `${amazonUnmatchedCount} unmatched`,
    });
  }

  if (totalCredits > 0) {
    cards.push({
      id: 'ins-credits',
      severity: 'positive',
      tag: 'Credits & Refunds',
      title: `$${totalCredits.toFixed(2)} in refunds & statement credits tracked`,
      summary: `Refunds and cashback credits are automatically netted against store debits so you see true out-of-pocket spend.`,
      metric: `+$${totalCredits.toFixed(2)}`,
    });
  }

  if (recurring.length > 0) {
    const annualSubs = recurring.reduce((s, r) => s + r.annualEstimate, 0);
    cards.push({
      id: 'ins-subs',
      severity: 'info',
      tag: 'Recurring Spend',
      title: `${recurring.length} recurring charges (~$${(annualSubs / 12).toFixed(0)}/mo)`,
      summary: `Estimated $${annualSubs.toLocaleString()}/year across ${recurring.slice(0, 3).map((r) => r.storeName).join(', ')}${recurring.length > 3 ? ` + ${recurring.length - 3} more` : ''}.`,
      metric: `$${annualSubs.toFixed(0)}/yr`,
    });
  }

  return {
    includeIsolated,
    totalDebits: Number(totalDebits.toFixed(2)),
    totalCredits: Number(totalCredits.toFixed(2)),
    totalSpending: netSpending,
    totalCardPayments: Number(totalCardPayments.toFixed(2)),
    totalIncome: Number(totalIncome.toFixed(2)),
    isolatedSummary: {
      count: isolatedTxs.length,
      total: Number(isolatedTotal.toFixed(2)),
      items: isolatedTxs.map((t) => ({
        id: t.id,
        date: t.date,
        amount: t.amount,
        direction: t.direction,
        store_name: t.store_name,
        account_name: t.account_name,
        account_mask: t.account_mask,
        account_color: t.account_color,
        plan_label: t.plan_label,
        plan_total_months: t.plan_total_months,
        plan_current_month: t.plan_current_month,
        plan_apr: t.plan_apr,
      })),
    },
    spendByAccount,
    trueCategories,
    topStores,
    recurring,
    monthlySpend,
    cards,
  };
}

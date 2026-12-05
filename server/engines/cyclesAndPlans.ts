import crypto from 'node:crypto';
import { getDb, getMeta, setMeta } from '../db/database.js';
import { computeDebtAnalytics, computeInsights, computeNetWorthSummary } from './insights.js';
import { computePromoAlerts } from './advanced.js';

export interface SpendingCycleRow {
  id: string;
  name: string;
  mode: 'monthly_day' | 'biweekly' | 'custom_days';
  start_day: number | null;
  anchor_date: string | null;
  length_days: number | null;
  is_active: number;
  created_at: string;
}

export function ensureDefaultCycles(): SpendingCycleRow[] {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM spending_cycles ORDER BY is_active DESC, created_at ASC')
    .all() as unknown as SpendingCycleRow[];

  if (existing.length > 0) {
    if (!existing.some((c) => c.is_active === 1)) {
      db.prepare('UPDATE spending_cycles SET is_active = 1 WHERE id = ?').run(existing[0].id);
      existing[0].is_active = 1;
    }
    return existing;
  }

  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO spending_cycles (id, name, mode, start_day, anchor_date, length_days, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  ins.run('cyc-calendar', 'Calendar Month (1st – End)', 'monthly_day', 1, null, 30, 1, now);
  ins.run('cyc-midmonth', 'Mid-Month Pay Cycle (15th – 14th)', 'monthly_day', 15, null, 30, 0, now);

  return db
    .prepare('SELECT * FROM spending_cycles ORDER BY is_active DESC, created_at ASC')
    .all() as unknown as SpendingCycleRow[];
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function clampDay(year: number, monthIndex: number, day: number): Date {
  const lastOfMonth = new Date(year, monthIndex + 1, 0).getDate();
  return new Date(year, monthIndex, Math.min(day, lastOfMonth));
}

function buildCycleWindows(cycle: SpendingCycleRow, count = 6): Array<{ start: string; end: string; label: string }> {
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const windows: Array<{ start: string; end: string; label: string }> = [];

  if (cycle.mode === 'monthly_day') {
    const startDay = Math.max(1, Math.min(28, cycle.start_day || 1));
    // Find current cycle start month
    let curYear = todayLocal.getFullYear();
    let curMonth = todayLocal.getMonth();
    if (todayLocal.getDate() < startDay) {
      curMonth -= 1;
      if (curMonth < 0) {
        curMonth = 11;
        curYear -= 1;
      }
    }

    for (let offset = count - 1; offset >= 0; offset--) {
      const mTotal = curYear * 12 + curMonth - offset;
      const y = Math.floor(mTotal / 12);
      const m = ((mTotal % 12) + 12) % 12;
      const startDate = clampDay(y, m, startDay);
      const nextMonthDate = clampDay(m === 11 ? y + 1 : y, (m + 1) % 12, startDay);
      const endDate = addDays(nextMonthDate, -1);
      const sIso = isoDate(startDate);
      const eIso = isoDate(endDate);
      const shortMonth = startDate.toLocaleString('en-US', { month: 'short' });
      const endShortMonth = endDate.toLocaleString('en-US', { month: 'short' });
      const label =
        startDay === 1
          ? `${shortMonth} ${y}`
          : `${shortMonth} ${startDate.getDate()} – ${endShortMonth} ${endDate.getDate()}`;
      windows.push({ start: sIso, end: eIso, label });
    }
    return windows;
  }

  // Biweekly (14d) or custom_days anchored to anchor_date
  const len = cycle.mode === 'biweekly' ? 14 : Math.max(7, Math.min(90, cycle.length_days || 30));
  const anchorRaw = cycle.anchor_date || isoDate(addDays(todayLocal, -14));
  const [ay, am, ad] = anchorRaw.split('-').map(Number);
  const anchor = new Date(ay || todayLocal.getFullYear(), (am || 1) - 1, ad || 1);
  const diffDays = Math.floor((todayLocal.getTime() - anchor.getTime()) / (86400 * 1000));
  const periodIdx = Math.floor(diffDays / len);

  for (let offset = count - 1; offset >= 0; offset--) {
    const idx = periodIdx - offset;
    const startDate = addDays(anchor, idx * len);
    const endDate = addDays(startDate, len - 1);
    const sMonth = startDate.toLocaleString('en-US', { month: 'short' });
    const eMonth = endDate.toLocaleString('en-US', { month: 'short' });
    windows.push({
      start: isoDate(startDate),
      end: isoDate(endDate),
      label: `${sMonth} ${startDate.getDate()} – ${eMonth} ${endDate.getDate()}`,
    });
  }
  return windows;
}

export interface CycleTargets {
  expectedIncome: number | null;
  spendBudget: number | null;
}

export function getCycleTargets(cycleId: string): CycleTargets {
  const raw = getMeta(`cycle_targets_${cycleId}`);
  if (!raw) return { expectedIncome: null, spendBudget: null };
  try {
    const parsed = JSON.parse(raw) as Partial<CycleTargets>;
    return {
      expectedIncome:
        typeof parsed.expectedIncome === 'number' && parsed.expectedIncome > 0
          ? Number(parsed.expectedIncome.toFixed(2))
          : null,
      spendBudget:
        typeof parsed.spendBudget === 'number' && parsed.spendBudget > 0
          ? Number(parsed.spendBudget.toFixed(2))
          : null,
    };
  } catch {
    return { expectedIncome: null, spendBudget: null };
  }
}

export function saveCycleTargets(cycleId: string, targets: CycleTargets): CycleTargets {
  const clean: CycleTargets = {
    expectedIncome:
      targets.expectedIncome != null && Number.isFinite(targets.expectedIncome) && targets.expectedIncome > 0
        ? Number(targets.expectedIncome.toFixed(2))
        : null,
    spendBudget:
      targets.spendBudget != null && Number.isFinite(targets.spendBudget) && targets.spendBudget > 0
        ? Number(targets.spendBudget.toFixed(2))
        : null,
  };
  setMeta(`cycle_targets_${cycleId}`, JSON.stringify(clean));
  return clean;
}

export interface CycleDailyRow {
  date: string;
  dayNumber: number;
  dayLabel: string;
  weekday: string;
  isPast: boolean;
  isToday: boolean;
  isFuture: boolean;
  actualSpend: number;
  debits: number;
  credits: number;
  projectedSpend: number;
  recommendedSpend: number;
  budgetedSpend: number;
  dailyDiffVsBudget: number;
  actualIncome: number;
  projectedIncome: number;
  cumulativeSpend: number;
  cumulativeBudget: number;
  cumulativeProjectedIncome: number;
  spendLeftAfterDay: number;
  txCount: number;
}

export function computeCycleAnalytics(includeIsolated = false) {
  const db = getDb();
  const cycles = ensureDefaultCycles();
  const activeCycle = cycles.find((c) => c.is_active === 1) || cycles[0];
  const windows = buildCycleWindows(activeCycle, 6);

  const txs = db
    .prepare('SELECT id, date, amount, direction, category, is_isolated FROM transactions')
    .all() as unknown as Array<{
    id: string;
    date: string;
    amount: number;
    direction: 'debit' | 'credit';
    category: string;
    is_isolated: number;
  }>;

  const NON_SPEND = new Set(['Payment', 'Card Payment', 'Transfer', 'Income']);

  const periods = windows.map((w) => {
    let debits = 0;
    let credits = 0;
    let income = 0;
    let isolatedTotal = 0;
    let txCount = 0;

    for (const tx of txs) {
      if (tx.date < w.start || tx.date > w.end) continue;
      const amt = Math.abs(tx.amount);
      if (tx.category === 'Income') {
        income += amt;
        continue;
      }
      if (NON_SPEND.has(tx.category)) continue;

      if (tx.is_isolated === 1) {
        isolatedTotal += tx.direction === 'credit' ? -amt : amt;
        if (!includeIsolated) continue;
      }

      txCount++;
      if (tx.direction === 'credit') credits += amt;
      else debits += amt;
    }

    const netSpend = Number((debits - credits).toFixed(2));
    return {
      ...w,
      debits: Number(debits.toFixed(2)),
      credits: Number(credits.toFixed(2)),
      netSpend,
      income: Number(income.toFixed(2)),
      surplus: Number((income - netSpend).toFixed(2)),
      isolatedTotal: Number(isolatedTotal.toFixed(2)),
      txCount,
    };
  });

  const current = periods[periods.length - 1];
  const previous = periods.length >= 2 ? periods[periods.length - 2] : null;

  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const todayIso = isoDate(todayLocal);
  const startDt = new Date(`${current.start}T00:00:00`);
  const endDt = new Date(`${current.end}T00:00:00`);
  const daysTotal = Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / (86400 * 1000)) + 1);
  const daysElapsed = Math.max(
    1,
    Math.min(daysTotal, Math.round((todayLocal.getTime() - startDt.getTime()) / (86400 * 1000)) + 1)
  );
  const daysRemaining = Math.max(0, daysTotal - daysElapsed);
  const pctElapsed = Number(((daysElapsed / daysTotal) * 100).toFixed(1));
  const dailyBurnRate = Number((current.netSpend / daysElapsed).toFixed(2));
  const projectedEndOfCycleSpend = Number((dailyBurnRate * daysTotal).toFixed(2));
  const deltaVsPrevPct =
    previous && previous.netSpend > 0
      ? Number((((projectedEndOfCycleSpend - previous.netSpend) / previous.netSpend) * 100).toFixed(1))
      : null;

  // --- Projected Income, Cycle Budget, Spend Left & Daily Pace vs Budget ---
  const customTargets = getCycleTargets(activeCycle.id);

  // Historical cycle income (prior completed cycles with income > 0)
  const priorIncomePeriods = periods.slice(0, -1).filter((p) => p.income > 0);
  const avgPriorIncome =
    priorIncomePeriods.length > 0
      ? Number(
          (priorIncomePeriods.reduce((sum, p) => sum + p.income, 0) / priorIncomePeriods.length).toFixed(2)
        )
      : 0;

  let autoProjectedIncome = 0;
  let projectedIncomeSource: 'custom' | 'historical_avg' | 'logged_income' | 'none' = 'none';
  if (customTargets.expectedIncome && customTargets.expectedIncome > 0) {
    autoProjectedIncome = customTargets.expectedIncome;
    projectedIncomeSource = 'custom';
  } else if (avgPriorIncome > 0) {
    autoProjectedIncome = Number(Math.max(current.income, avgPriorIncome).toFixed(2));
    projectedIncomeSource = 'historical_avg';
  } else if (current.income > 0) {
    autoProjectedIncome = Number(current.income.toFixed(2));
    projectedIncomeSource = 'logged_income';
  }

  const projectedCycleIncome = autoProjectedIncome;
  const projectedIncomePerDay = Number((projectedCycleIncome / daysTotal).toFixed(2));
  const actualIncomePerDay = Number((current.income / daysElapsed).toFixed(2));
  const remainingProjectedIncome = Number(Math.max(0, projectedCycleIncome - current.income).toFixed(2));

  // Total monthly category budgets (scaled if biweekly or custom cycle length)
  const budgetRow = db
    .prepare('SELECT COALESCE(SUM(monthly_limit), 0) as total, COUNT(*) as cnt FROM budgets')
    .get() as { total: number; cnt: number };
  const totalMonthlyCategoryBudget = Number((budgetRow?.total || 0).toFixed(2));
  const categoryBudgetCount = budgetRow?.cnt || 0;
  const scaledCategoryBudget =
    totalMonthlyCategoryBudget > 0
      ? activeCycle.mode === 'monthly_day'
        ? totalMonthlyCategoryBudget
        : Number(((totalMonthlyCategoryBudget / 30) * daysTotal).toFixed(2))
      : 0;

  let cycleBudget = 0;
  let budgetSource: 'custom' | 'category_budgets' | 'projected_income' | 'none' = 'none';
  if (customTargets.spendBudget && customTargets.spendBudget > 0) {
    cycleBudget = customTargets.spendBudget;
    budgetSource = 'custom';
  } else if (scaledCategoryBudget > 0) {
    cycleBudget = scaledCategoryBudget;
    budgetSource = 'category_budgets';
  } else if (projectedCycleIncome > 0) {
    cycleBudget = projectedCycleIncome;
    budgetSource = 'projected_income';
  }

  const budgetedSpendPerDay = Number((cycleBudget / daysTotal).toFixed(2));
  const budgetExpectedToDate = Number((budgetedSpendPerDay * daysElapsed).toFixed(2));
  const currentSpendLeft = Number((cycleBudget - current.netSpend).toFixed(2));
  const remainingSpendPerDay =
    daysRemaining > 0
      ? Number((currentSpendLeft / daysRemaining).toFixed(2))
      : currentSpendLeft;
  const dailySpendVsBudget = Number((dailyBurnRate - budgetedSpendPerDay).toFixed(2));
  const dailySpendVsBudgetPct =
    budgetedSpendPerDay > 0
      ? Number((((dailyBurnRate - budgetedSpendPerDay) / budgetedSpendPerDay) * 100).toFixed(1))
      : null;
  const cumulativePaceVariance = Number((current.netSpend - budgetExpectedToDate).toFixed(2));
  const budgetUsedPct =
    cycleBudget > 0 ? Number(((current.netSpend / cycleBudget) * 100).toFixed(1)) : 0;

  const projectedCycleSurplus = Number((projectedCycleIncome - projectedEndOfCycleSpend).toFixed(2));
  const projectedSurplusPerDay = Number((projectedIncomePerDay - dailyBurnRate).toFixed(2));

  // --- Day-by-Day Breakdown across entire active cycle ---
  const dayMap = new Map<
    string,
    { debits: number; credits: number; income: number; txCount: number }
  >();
  for (const tx of txs) {
    if (tx.date < current.start || tx.date > current.end) continue;
    const amt = Math.abs(tx.amount);
    const entry = dayMap.get(tx.date) || { debits: 0, credits: 0, income: 0, txCount: 0 };
    if (tx.category === 'Income') {
      entry.income += amt;
      dayMap.set(tx.date, entry);
      continue;
    }
    if (NON_SPEND.has(tx.category)) continue;
    if (tx.is_isolated === 1 && !includeIsolated) continue;
    entry.txCount++;
    if (tx.direction === 'credit') entry.credits += amt;
    else entry.debits += amt;
    dayMap.set(tx.date, entry);
  }

  const dailyBreakdown: CycleDailyRow[] = [];
  let cumulativeSpend = 0;
  let cumulativeBudget = 0;
  let cumulativeProjectedIncome = 0;
  const recommendedFutureDaily = Number(Math.max(0, remainingSpendPerDay).toFixed(2));

  for (let i = 0; i < daysTotal; i++) {
    const dt = addDays(startDt, i);
    const dIso = isoDate(dt);
    const isToday = dIso === todayIso;
    const isFuture = dIso > todayIso;
    const isPast = dIso < todayIso;
    const stats = dayMap.get(dIso) || { debits: 0, credits: 0, income: 0, txCount: 0 };
    const actualSpend = Number((stats.debits - stats.credits).toFixed(2));
    const actualIncome = Number(stats.income.toFixed(2));
    const projectedSpend = isFuture ? dailyBurnRate : actualSpend;
    const recommendedSpend = isFuture ? recommendedFutureDaily : budgetedSpendPerDay;

    cumulativeSpend = Number((cumulativeSpend + projectedSpend).toFixed(2));
    cumulativeBudget = Number((cumulativeBudget + budgetedSpendPerDay).toFixed(2));
    cumulativeProjectedIncome = Number((cumulativeProjectedIncome + projectedIncomePerDay).toFixed(2));

    const spendLeftAfterDay = Number((cycleBudget - cumulativeSpend).toFixed(2));
    const dailyDiffVsBudget = Number((projectedSpend - budgetedSpendPerDay).toFixed(2));

    dailyBreakdown.push({
      date: dIso,
      dayNumber: i + 1,
      dayLabel: dt.toLocaleString('en-US', { month: 'short', day: 'numeric' }),
      weekday: dt.toLocaleString('en-US', { weekday: 'short' }),
      isPast,
      isToday,
      isFuture,
      actualSpend,
      debits: Number(stats.debits.toFixed(2)),
      credits: Number(stats.credits.toFixed(2)),
      projectedSpend,
      recommendedSpend,
      budgetedSpend: budgetedSpendPerDay,
      dailyDiffVsBudget,
      actualIncome,
      projectedIncome: projectedIncomePerDay,
      cumulativeSpend,
      cumulativeBudget,
      cumulativeProjectedIncome,
      spendLeftAfterDay,
      txCount: stats.txCount,
    });
  }

  return {
    cycles,
    activeCycle,
    includeIsolated,
    customTargets,
    currentPeriod: {
      ...current,
      daysTotal,
      daysElapsed,
      daysRemaining,
      pctElapsed,
      dailyBurnRate,
      projectedEndOfCycleSpend,
      previousNetSpend: previous?.netSpend ?? 0,
      deltaVsPrevPct,
      // Income projections
      projectedCycleIncome,
      projectedIncomePerDay,
      actualIncomePerDay,
      remainingProjectedIncome,
      projectedIncomeSource,
      // Budget & spend-left pace metrics
      cycleBudget,
      budgetSource,
      categoryBudgetCount,
      budgetedSpendPerDay,
      budgetExpectedToDate,
      currentSpendLeft,
      remainingSpendPerDay,
      dailySpendVsBudget,
      dailySpendVsBudgetPct,
      cumulativePaceVariance,
      budgetUsedPct,
      // Projected surplus
      projectedCycleSurplus,
      projectedSurplusPerDay,
    },
    dailyBreakdown,
    history: periods,
  };
}

// ---------- BALANCE TRANSFER & PAYMENT-PLAN ADVISOR WITH FISCAL RESPONSIBILITY RATINGS ----------

function letterGrade(score: number): { grade: string; color: string; label: string } {
  if (score >= 90) return { grade: 'A+', color: '#10b981', label: 'Fiscally Optimal' };
  if (score >= 82) return { grade: 'A', color: '#34d399', label: 'Highly Responsible' };
  if (score >= 72) return { grade: 'B', color: '#67e8f9', label: 'Solid & Manageable' };
  if (score >= 58) return { grade: 'C', color: '#fbbf24', label: 'Use With Caution' };
  if (score >= 42) return { grade: 'D', color: '#fb923c', label: 'Financially Stretched' };
  return { grade: 'F', color: '#fda4af', label: 'High Risk — Avoid' };
}

function calcAmortized(principal: number, aprPct: number, months: number) {
  if (principal <= 0) return { monthly: 0, interest: 0 };
  if (aprPct <= 0.001) {
    return { monthly: Number((principal / months).toFixed(2)), interest: 0 };
  }
  const r = aprPct / 100 / 12;
  const pmt = (principal * (r * Math.pow(1 + r, months))) / (Math.pow(1 + r, months) - 1);
  const monthly = Number(pmt.toFixed(2));
  const interest = Number(Math.max(0, monthly * months - principal).toFixed(2));
  return { monthly, interest };
}

export function computeTransferAndPlanAdvisor(params?: {
  selectedTxIds?: string[];
  customAmount?: number;
}) {
  const db = getDb();
  const netWorth = computeNetWorthSummary();
  const debt = computeDebtAnalytics(0);
  const insights = computeInsights(false);
  const cycleData = computeCycleAnalytics(false);
  const promos = computePromoAlerts();

  const flaggedRows = db
    .prepare(`
      SELECT t.id, t.date, t.amount, t.direction, t.store_name, t.raw_name, t.category,
             t.plan_intent, t.is_isolated, t.plan_label,
             a.id as account_id, a.name as account_name, a.mask as account_mask,
             a.color as account_color, a.apr as account_apr, a.credit_limit as account_limit, a.balance as account_balance
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE t.plan_intent IN ('balance_transfer', 'payment_plan')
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
    plan_intent: 'balance_transfer' | 'payment_plan';
    is_isolated: number;
    plan_label: string | null;
    account_id: string;
    account_name: string;
    account_mask: string | null;
    account_color: string;
    account_apr: number | null;
    account_limit: number | null;
    account_balance: number;
  }>;

  const activeSelection =
    params?.selectedTxIds && params.selectedTxIds.length > 0
      ? flaggedRows.filter((r) => params.selectedTxIds!.includes(r.id))
      : flaggedRows;

  const targetAmount =
    params?.customAmount && params.customAmount > 0
      ? Number(params.customAmount)
      : Number(activeSelection.reduce((s, r) => s + Math.abs(r.amount), 0).toFixed(2));

  // Estimate weighted current APR of flagged transactions
  const weightedCurrentApr =
    activeSelection.length > 0
      ? Number(
          (
            activeSelection.reduce((s, r) => s + Math.abs(r.amount) * (r.account_apr ?? 24.99), 0) /
            Math.max(1, activeSelection.reduce((s, r) => s + Math.abs(r.amount), 0))
          ).toFixed(2)
        )
      : debt.weightedApr > 0
        ? debt.weightedApr
        : 24.99;

  const sourceCardIds = new Set(activeSelection.map((r) => r.account_id));

  // User's real cashflow profile from their active cycle & accounts
  const activeMonths = Math.max(1, insights.monthlySpend.length);
  const estMonthlySpend =
    cycleData.currentPeriod.projectedEndOfCycleSpend > 0
      ? Number(
          (
            (cycleData.currentPeriod.projectedEndOfCycleSpend * 0.5) +
            ((insights.totalSpending / activeMonths) * 0.5)
          ).toFixed(2)
        )
      : Number((insights.totalSpending / activeMonths).toFixed(2));

  const detectedMonthlyIncome =
    insights.totalIncome > 0
      ? Number((insights.totalIncome / Math.max(1, Math.min(2, activeMonths))).toFixed(2))
      : Math.max(4800, Math.round(estMonthlySpend * 1.45));

  const existingDebtMinimums = Number(
    [...debt.creditCards, ...debt.loans].reduce((s, a) => s + (a.min_payment || 0), 0).toFixed(2)
  );
  const existingPlanMonthly = Number(
    promos.reduce((s, p) => s + p.requiredMonthlyToBeatPromo, 0).toFixed(2)
  );
  const freeMonthlySurplus = Number(
    (detectedMonthlyIncome - estMonthlySpend - existingDebtMinimums - existingPlanMonthly).toFixed(2)
  );
  const coreMonthlyExpenses = Math.max(600, estMonthlySpend + existingDebtMinimums);
  const emergencyMonthsNow = Number((netWorth.liquidCash / coreMonthlyExpenses).toFixed(1));
  const existingPlanBurdenPct =
    detectedMonthlyIncome > 0
      ? Number(((existingPlanMonthly / detectedMonthlyIncome) * 100).toFixed(1))
      : 0;

  // Baseline: Carrying targetAmount on current card over 12 months
  const keepCurrent = calcAmortized(targetAmount, weightedCurrentApr, 12);

  // Open account analysis: find open cards NOT among source cards (or lowest APR open card with headroom)
  const openCardCandidates = debt.creditCards
    .map((c) => {
      const limit = c.credit_limit || 0;
      const bal = Math.abs(c.balance);
      const availableCredit = Math.max(0, limit - bal);
      const utilAfter = limit > 0 ? Number((((bal + targetAmount) / limit) * 100).toFixed(1)) : 100;
      return {
        id: c.id,
        name: c.name,
        mask: c.mask,
        color: c.color,
        apr: c.apr ?? 22.99,
        limit,
        balance: bal,
        availableCredit: Number(availableCredit.toFixed(2)),
        utilBefore: c.utilization,
        utilAfter,
        fits: availableCredit >= targetAmount,
        isSource: sourceCardIds.has(c.id),
      };
    })
    .sort((a, b) => a.apr - b.apr || a.utilAfter - b.utilAfter);

  const bestOpenDestCard =
    openCardCandidates.find((c) => !c.isSource && c.fits) ||
    openCardCandidates.find((c) => c.fits) ||
    null;

  interface StrategyOption {
    id: string;
    category: 'cash' | 'open_card' | 'balance_transfer_0apr' | 'issuer_plan' | 'keep_current';
    title: string;
    subtitle: string;
    recommended: boolean;
    fiscalScore: number;
    fiscalGrade: string;
    fiscalColor: string;
    fiscalLabel: string;
    monthlyPayment: number;
    termMonths: number;
    upfrontFee: number;
    totalInterest: number;
    totalCost: number;
    savingsVsCurrent: number;
    surplusSharePct: number;
    targetAccountName?: string;
    targetAccountColor?: string;
    pros: string[];
    risks: string[];
  }

  const options: StrategyOption[] = [];

  if (targetAmount > 0) {
    // OPTION 1: Pay Directly From Liquid Cash
    const cashAfter = netWorth.liquidCash - targetAmount;
    const runwayAfter = Number((Math.max(0, cashAfter) / coreMonthlyExpenses).toFixed(1));
    let cashScore = 96;
    if (cashAfter < 0) cashScore = 18;
    else if (runwayAfter < 2) cashScore = 44;
    else if (runwayAfter < 3.5) cashScore = 76;
    else if (runwayAfter >= 5) cashScore = 98;
    const gCash = letterGrade(cashScore);
    options.push({
      id: 'opt-cash',
      category: 'cash',
      title: 'Pay Off Immediately With Cash Reserves',
      subtitle:
        cashAfter >= 0
          ? `Leaves $${cashAfter.toLocaleString()} liquid (${runwayAfter} mo emergency runway)`
          : `Insufficient liquid cash ($${netWorth.liquidCash.toLocaleString()} available)`,
      recommended: false,
      fiscalScore: cashScore,
      fiscalGrade: gCash.grade,
      fiscalColor: gCash.color,
      fiscalLabel: gCash.label,
      monthlyPayment: 0,
      termMonths: 1,
      upfrontFee: 0,
      totalInterest: 0,
      totalCost: targetAmount,
      savingsVsCurrent: keepCurrent.interest,
      surplusSharePct: 0,
      pros: [
        `Saves $${keepCurrent.interest.toFixed(2)} in interest and $0 in transfer/plan fees`,
        'Immediately lowers credit utilization and removes monthly payment drag',
      ],
      risks:
        cashAfter < 0
          ? ['Exceeds your current checking & savings balance — cannot pay in full today.']
          : runwayAfter < 3
            ? [`Reduces emergency fund to ${runwayAfter} months (aim for 3–6 months).`]
            : ['Zero debt risk — emergency cushion remains strong.'],
    });

    // OPTION 2: 0% APR Balance Transfer (15 months @ 3% typical BT fee)
    const btMonths = 15;
    const btFee = Number((targetAmount * 0.03).toFixed(2));
    const btTotal = Number((targetAmount + btFee).toFixed(2));
    const btMonthly = Number((btTotal / btMonths).toFixed(2));
    const btSurplusPct =
      freeMonthlySurplus > 0 ? Number(((btMonthly / freeMonthlySurplus) * 100).toFixed(1)) : 120;
    const btSavings = Number((keepCurrent.interest - btFee).toFixed(2));

    let btScore = 86;
    if (btSavings <= 0) btScore -= 25;
    if (freeMonthlySurplus < btMonthly) btScore -= 38;
    else if (btSurplusPct > 35) btScore -= 18;
    else if (btSurplusPct <= 18) btScore += 5;
    if (existingPlanBurdenPct > 20) btScore -= 12;
    if (bestOpenDestCard && bestOpenDestCard.utilAfter > 30) btScore -= 8;
    btScore = Math.max(15, Math.min(96, btScore));
    const gBt = letterGrade(btScore);

    options.push({
      id: 'opt-bt-0apr',
      category: 'balance_transfer_0apr',
      title: '0% APR Balance Transfer (15-Mo Promo · 3% Fee)',
      subtitle: bestOpenDestCard
        ? `Check 0% BT promos on ${bestOpenDestCard.name} (has $${bestOpenDestCard.availableCredit.toLocaleString()} headroom) or a dedicated 0% BT card`
        : 'Move to a 0% intro APR balance transfer offer (15–18 mo, 3% fee)',
      recommended: false,
      fiscalScore: btScore,
      fiscalGrade: gBt.grade,
      fiscalColor: gBt.color,
      fiscalLabel: gBt.label,
      monthlyPayment: btMonthly,
      termMonths: btMonths,
      upfrontFee: btFee,
      totalInterest: 0,
      totalCost: btTotal,
      savingsVsCurrent: btSavings,
      surplusSharePct: btSurplusPct,
      targetAccountName: bestOpenDestCard?.name,
      targetAccountColor: bestOpenDestCard?.color,
      pros: [
        btSavings > 0
          ? `Net savings of $${btSavings.toFixed(2)} vs carrying at ${weightedCurrentApr}% APR (even after the $${btFee.toFixed(2)} 3% fee)`
          : `Locks 0% APR for ${btMonths} months`,
        `Manageable $${btMonthly.toFixed(2)}/mo payoff (${btSurplusPct}% of free monthly surplus)`,
      ],
      risks: [
        `Must pay $${btMonthly.toFixed(2)}/mo on autopilot to clear before month ${btMonths} or regular APR kicks in`,
        ...(existingPlanBurdenPct > 15
          ? [`You already allocate ${existingPlanBurdenPct}% of income to existing plans — avoid adding new debt.`]
          : []),
      ],
    });

    // OPTION 3: Issuer Fixed-Fee Payment Plan (12 mo — e.g. My Chase Plan / Amex Plan It ~0.65%/mo fee)
    const planMonths = 12;
    const estPlanFeeTotal = Number((targetAmount * 0.0065 * planMonths).toFixed(2));
    const planTotal = Number((targetAmount + estPlanFeeTotal).toFixed(2));
    const planMonthly = Number((planTotal / planMonths).toFixed(2));
    const planSurplusPct =
      freeMonthlySurplus > 0 ? Number(((planMonthly / freeMonthlySurplus) * 100).toFixed(1)) : 120;
    const planSavings = Number((keepCurrent.interest - estPlanFeeTotal).toFixed(2));

    let planScore = 76;
    if (freeMonthlySurplus < planMonthly) planScore -= 38;
    else if (planSurplusPct > 35) planScore -= 18;
    if (planSavings <= 0) planScore -= 15;
    if (existingPlanBurdenPct > 20) planScore -= 12;
    planScore = Math.max(15, Math.min(90, planScore));
    const gPlan = letterGrade(planScore);

    options.push({
      id: 'opt-issuer-plan',
      category: 'issuer_plan',
      title: 'Card Issuer Payment Plan (12-Mo Fixed Installment)',
      subtitle: 'My Chase Plan / Amex Plan It / Citi Flex Plan — no hard credit pull required',
      recommended: false,
      fiscalScore: planScore,
      fiscalGrade: gPlan.grade,
      fiscalColor: gPlan.color,
      fiscalLabel: gPlan.label,
      monthlyPayment: planMonthly,
      termMonths: planMonths,
      upfrontFee: estPlanFeeTotal,
      totalInterest: 0,
      totalCost: planTotal,
      savingsVsCurrent: planSavings,
      surplusSharePct: planSurplusPct,
      pros: [
        'Zero new credit inquiry — activates right on your existing open card',
        planSavings > 0
          ? `Saves ~$${planSavings.toFixed(2)} vs revolving at ${weightedCurrentApr}% APR`
          : 'Predictable fixed payoff date with zero compounding APR',
      ],
      risks: [
        `Estimated fixed monthly plan fees total ~$${estPlanFeeTotal.toFixed(2)} (~7.8% effective cost)`,
        'Keep the transaction flagged as Isolated so it does not skew everyday monthly budgets',
      ],
    });

    // OPTION 4: Move to Best Existing Open Lower-APR Card (No New Application)
    if (bestOpenDestCard && bestOpenDestCard.apr < weightedCurrentApr - 1) {
      const openTransferFee = Number((targetAmount * 0.03).toFixed(2));
      const openAmort = calcAmortized(targetAmount + openTransferFee, bestOpenDestCard.apr, 12);
      const openTotal = Number((targetAmount + openTransferFee + openAmort.interest).toFixed(2));
      const openSavings = Number((keepCurrent.interest - (openTransferFee + openAmort.interest)).toFixed(2));
      const openSurplusPct =
        freeMonthlySurplus > 0 ? Number(((openAmort.monthly / freeMonthlySurplus) * 100).toFixed(1)) : 120;

      let openScore = 66;
      if (bestOpenDestCard.utilAfter <= 30) openScore += 8;
      else if (bestOpenDestCard.utilAfter > 50) openScore -= 20;
      if (openSavings <= 0) openScore -= 18;
      if (freeMonthlySurplus < openAmort.monthly) openScore -= 30;
      openScore = Math.max(15, Math.min(86, openScore));
      const gOpen = letterGrade(openScore);

      options.push({
        id: 'opt-open-card',
        category: 'open_card',
        title: `Transfer to Open Card: ${bestOpenDestCard.name} (${bestOpenDestCard.apr}% APR)`,
        subtitle: `Uses $${targetAmount.toLocaleString()} of $${bestOpenDestCard.availableCredit.toLocaleString()} available limit (${bestOpenDestCard.utilBefore}% → ${bestOpenDestCard.utilAfter}% util)`,
        recommended: false,
        fiscalScore: openScore,
        fiscalGrade: gOpen.grade,
        fiscalColor: gOpen.color,
        fiscalLabel: gOpen.label,
        monthlyPayment: openAmort.monthly,
        termMonths: 12,
        upfrontFee: openTransferFee,
        totalInterest: openAmort.interest,
        totalCost: openTotal,
        savingsVsCurrent: openSavings,
        surplusSharePct: openSurplusPct,
        targetAccountName: bestOpenDestCard.name,
        targetAccountColor: bestOpenDestCard.color,
        pros: [
          `Already open in your vault — lowest APR card (${bestOpenDestCard.apr}% vs ${weightedCurrentApr}%)`,
          `Utilization stays at ${bestOpenDestCard.utilAfter}% on ${bestOpenDestCard.name}`,
        ],
        risks: [
          openSavings > 0
            ? `Still incurs $${openAmort.interest.toFixed(2)} interest unless ${bestOpenDestCard.name} has a 0% promo BT offer`
            : 'Without a 0% BT offer, the 3% transfer fee offsets the APR reduction — only do this if the issuer offers a 0% promo.',
        ],
      });
    }

    // OPTION 5: Baseline — Leave on Current Card at Regular APR
    const keepSurplusPct =
      freeMonthlySurplus > 0 ? Number(((keepCurrent.monthly / freeMonthlySurplus) * 100).toFixed(1)) : 120;
    const keepScore = weightedCurrentApr >= 22 ? 28 : weightedCurrentApr >= 15 ? 48 : 65;
    const gKeep = letterGrade(keepScore);
    options.push({
      id: 'opt-keep',
      category: 'keep_current',
      title: `Leave on Current Card (${weightedCurrentApr}% APR · 12-Mo Payoff)`,
      subtitle: 'Baseline comparison if you carry this balance without a transfer or plan',
      recommended: false,
      fiscalScore: keepScore,
      fiscalGrade: gKeep.grade,
      fiscalColor: gKeep.color,
      fiscalLabel: gKeep.label,
      monthlyPayment: keepCurrent.monthly,
      termMonths: 12,
      upfrontFee: 0,
      totalInterest: keepCurrent.interest,
      totalCost: Number((targetAmount + keepCurrent.interest).toFixed(2)),
      savingsVsCurrent: 0,
      surplusSharePct: keepSurplusPct,
      pros: ['No transfer fee or setup step required'],
      risks: [
        `Costs $${keepCurrent.interest.toFixed(2)} in avoidable high-APR interest over 12 months`,
        'Compounding interest slows down debt freedom and increases utilization drag',
      ],
    });

    // Rank highest Fiscal Responsibility Score first and tag winner
    options.sort((a, b) => b.fiscalScore - a.fiscalScore);
    if (options.length > 0) options[0].recommended = true;
  }

  return {
    flaggedTransactions: flaggedRows,
    targetAmount,
    weightedCurrentApr,
    openCards: openCardCandidates,
    fiscalProfile: {
      activeCycleName: cycleData.activeCycle.name,
      monthlyIncome: detectedMonthlyIncome,
      estMonthlySpend,
      existingDebtMinimums,
      existingPlanMonthly,
      freeMonthlySurplus,
      liquidCash: netWorth.liquidCash,
      emergencyMonthsNow,
      existingPlanBurdenPct,
      overallUtilization: debt.overallUtilization,
    },
    options,
  };
}

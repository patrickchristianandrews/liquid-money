import { getDb, getMeta, logAudit } from '../db/database.js';
import { computeRecurringSubscriptions } from './advanced.js';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function safeNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function makeId(prefix: string): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 10)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  return `${prefix}-${rand}`;
}

function localYearMonth(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function runTx<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back
    }
    throw err;
  }
}

export function normalizeCadenceToMonthly(amount: number, cadence: string, oneTimeDate?: string | null): number {
  const val = Math.max(0, safeNum(amount, 0));
  switch ((cadence || 'monthly').toLowerCase()) {
    case 'weekly':
      return (val * 52) / 12;
    case 'biweekly':
      return (val * 26) / 12;
    case 'semimonthly':
      return val * 2;
    case 'monthly':
      return val;
    case 'quarterly':
      return val / 3;
    case 'annual':
    case 'yearly':
      return val / 12;
    case 'once': {
      if (!oneTimeDate) return 0;
      return oneTimeDate.slice(0, 7) === localYearMonth() ? val : 0;
    }
    default:
      return val;
  }
}

// ============================================================================
// 1. RETIREMENT & INVESTMENTS ENGINE (401k, IRA, Roth IRA, HSA, 529, Brokerage)
// ============================================================================

// Official 2026 IRS Contribution Limits (IRS Notice 2025-67 & Rev. Proc. 2025-19)
export const RETIREMENT_ACCOUNT_TYPES: Record<
  string,
  {
    label: string;
    defaultIrsLimit2026: number | null;
    employerCountsTowardLimit: boolean;
    accountTableType: 'retirement' | 'investment';
    color: string;
  }
> = {
  '401k': {
    label: '401(k)',
    defaultIrsLimit2026: 24500,
    employerCountsTowardLimit: false,
    accountTableType: 'retirement',
    color: '#10b981',
  },
  roth_ira: {
    label: 'Roth IRA',
    defaultIrsLimit2026: 7500,
    employerCountsTowardLimit: false,
    accountTableType: 'retirement',
    color: '#06b6d4',
  },
  trad_ira: {
    label: 'Traditional IRA',
    defaultIrsLimit2026: 7500,
    employerCountsTowardLimit: false,
    accountTableType: 'retirement',
    color: '#3b82f6',
  },
  '403b': {
    label: '403(b) / 457',
    defaultIrsLimit2026: 24500,
    employerCountsTowardLimit: false,
    accountTableType: 'retirement',
    color: '#8b5cf6',
  },
  hsa: {
    label: 'HSA (Health Savings)',
    defaultIrsLimit2026: 4400,
    employerCountsTowardLimit: true, // IRS rule: employer HSA contributions count toward annual HSA cap
    accountTableType: 'retirement',
    color: '#14b8a6',
  },
  '529': {
    label: '529 Education Plan',
    defaultIrsLimit2026: null,
    employerCountsTowardLimit: false,
    accountTableType: 'investment',
    color: '#f59e0b',
  },
  brokerage: {
    label: 'Taxable Brokerage',
    defaultIrsLimit2026: null,
    employerCountsTowardLimit: false,
    accountTableType: 'investment',
    color: '#6366f1',
  },
  pension: {
    label: 'Pension / Cash Balance',
    defaultIrsLimit2026: null,
    employerCountsTowardLimit: false,
    accountTableType: 'retirement',
    color: '#ec4899',
  },
  other: {
    label: 'Other Investment',
    defaultIrsLimit2026: null,
    employerCountsTowardLimit: false,
    accountTableType: 'investment',
    color: '#64748b',
  },
};

export interface RetirementPlanRow {
  id: string;
  account_id: string | null;
  name: string;
  account_type: string;
  institution: string | null;
  balance: number;
  monthly_contribution: number;
  employer_match_monthly: number;
  employer_match_pct: number;
  annual_salary: number;
  expected_return_pct: number;
  annual_irs_limit: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface RetirementProjectionPoint {
  year: number;
  startingPrincipal: number;
  employeeContributions: number;
  employerMatch: number;
  investmentGrowth: number;
  totalBalance: number;
}

export function projectRetirementGrowth(
  plans: Array<{
    balance: number;
    monthlyEmployee: number;
    monthlyEmployer: number;
    expectedReturnPct: number;
  }>,
  years = 30,
  inflationPct = 0
): RetirementProjectionPoint[] {
  const safeYears = Math.max(1, Math.min(50, Math.round(years)));
  const startingPrincipal = plans.reduce((s, p) => s + Math.max(0, safeNum(p.balance, 0)), 0);
  const infl = Math.max(0, Math.min(0.15, safeNum(inflationPct, 0) / 100));

  const balances = plans.map((p) => Math.max(0, safeNum(p.balance, 0)));
  const empCum = plans.map(() => 0);
  const matchCum = plans.map(() => 0);

  const points: RetirementProjectionPoint[] = [
    {
      year: 0,
      startingPrincipal: round2(startingPrincipal),
      employeeContributions: 0,
      employerMatch: 0,
      investmentGrowth: 0,
      totalBalance: round2(startingPrincipal),
    },
  ];

  for (let y = 1; y <= safeYears; y++) {
    for (let m = 0; m < 12; m++) {
      for (let idx = 0; idx < plans.length; idx++) {
        const p = plans[idx];
        const nominalAnnual = Math.max(-0.5, Math.min(0.3, safeNum(p.expectedReturnPct, 0) / 100));
        // Exact Fisher real rate when adjusting for inflation, compounded at true effective monthly rate
        const effectiveAnnual = infl > 0 ? (1 + nominalAnnual) / (1 + infl) - 1 : nominalAnnual;
        const monthlyRate = Math.pow(1 + effectiveAnnual, 1 / 12) - 1;
        const emp = Math.max(0, safeNum(p.monthlyEmployee, 0));
        const match = Math.max(0, safeNum(p.monthlyEmployer, 0));
        balances[idx] = balances[idx] * (1 + monthlyRate) + emp + match;
        empCum[idx] += emp;
        matchCum[idx] += match;
      }
    }
    const totalBal = balances.reduce((s, v) => s + v, 0);
    const totalEmp = empCum.reduce((s, v) => s + v, 0);
    const totalMatch = matchCum.reduce((s, v) => s + v, 0);
    const growth = totalBal - startingPrincipal - totalEmp - totalMatch;
    points.push({
      year: y,
      startingPrincipal: round2(startingPrincipal),
      employeeContributions: round2(totalEmp),
      employerMatch: round2(totalMatch),
      investmentGrowth: round2(growth),
      totalBalance: round2(totalBal),
    });
  }

  return points;
}

function computeEffectiveEmployerMatch(row: {
  monthly_contribution: number;
  employer_match_monthly: number;
  employer_match_pct: number;
  annual_salary: number;
}): number {
  const direct = Math.max(0, safeNum(row.employer_match_monthly, 0));
  if (direct > 0) return direct;
  const empMonthly = Math.max(0, safeNum(row.monthly_contribution, 0));
  const pct = Math.max(0, safeNum(row.employer_match_pct, 0));
  const salary = Math.max(0, safeNum(row.annual_salary, 0));
  // Standard employer match requires employee contribution (capped at employee contribution for 1:1 match)
  if (pct > 0 && salary > 0 && empMonthly > 0) {
    return Math.min(empMonthly, (salary * (pct / 100)) / 12);
  }
  return 0;
}

export function computeRetirementHub() {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM retirement_plans ORDER BY balance DESC, created_at ASC')
    .all() as unknown as RetirementPlanRow[];

  const linkedAccountIds = new Set(rows.map((r) => r.account_id).filter(Boolean));
  const unlinkedAccounts = db
    .prepare(
      `SELECT id, institution, name, type, subtype, balance
       FROM accounts
       WHERE is_liability = 0 AND type IN ('retirement', 'investment')
       ORDER BY balance DESC`
    )
    .all() as unknown as Array<{
    id: string;
    institution: string;
    name: string;
    type: string;
    subtype: string | null;
    balance: number;
  }>;

  const unlinked = unlinkedAccounts.filter((a) => !linkedAccountIds.has(a.id));

  const plans = rows.map((r) => {
    const meta = RETIREMENT_ACCOUNT_TYPES[r.account_type] || RETIREMENT_ACCOUNT_TYPES.other;
    const balance = Math.max(0, safeNum(r.balance, 0));
    const monthlyEmployee = Math.max(0, safeNum(r.monthly_contribution, 0));
    const monthlyEmployer = round2(computeEffectiveEmployerMatch(r));
    const monthlyTotal = round2(monthlyEmployee + monthlyEmployer);
    const annualEmployee = round2(monthlyEmployee * 12);
    const annualEmployer = round2(monthlyEmployer * 12);
    const annualTotal = round2(monthlyTotal * 12);
    const expectedReturn = safeNum(r.expected_return_pct, 7.0);
    const irsLimit =
      r.annual_irs_limit != null && safeNum(r.annual_irs_limit, 0) > 0
        ? safeNum(r.annual_irs_limit, 0)
        : meta.defaultIrsLimit2026;
    // IRS rule: HSA annual cap includes BOTH employee + employer contributions; 401(k)/403(b) deferral cap is employee-only
    const irsCountedAnnual = meta.employerCountsTowardLimit ? annualTotal : annualEmployee;
    const irsPct = irsLimit ? Math.min(200, round2((irsCountedAnnual / irsLimit) * 100)) : null;
    const irsRemaining = irsLimit ? round2(Math.max(0, irsLimit - irsCountedAnnual)) : null;

    const proj = projectRetirementGrowth(
      [
        {
          balance,
          monthlyEmployee,
          monthlyEmployer,
          expectedReturnPct: expectedReturn,
        },
      ],
      30
    );

    return {
      ...r,
      typeLabel: meta.label,
      color: meta.color,
      expected_return_pct: round2(expectedReturn),
      balance: round2(balance),
      monthlyEmployee: round2(monthlyEmployee),
      monthlyEmployer,
      monthlyTotal,
      annualEmployee,
      annualEmployer,
      annualTotal,
      irsCountedAnnual,
      employerCountsTowardLimit: meta.employerCountsTowardLimit,
      irsLimit,
      irsPct,
      irsRemaining,
      projected5y: proj[5]?.totalBalance ?? round2(balance),
      projected10y: proj[10]?.totalBalance ?? round2(balance),
      projected20y: proj[20]?.totalBalance ?? round2(balance),
      projected30y: proj[30]?.totalBalance ?? round2(balance),
    };
  });

  const totalBalance = round2(plans.reduce((s, p) => s + p.balance, 0));
  const totalMonthlyEmployee = round2(plans.reduce((s, p) => s + p.monthlyEmployee, 0));
  const totalMonthlyEmployer = round2(plans.reduce((s, p) => s + p.monthlyEmployer, 0));
  const totalMonthlyCombined = round2(totalMonthlyEmployee + totalMonthlyEmployer);
  const totalAnnualEmployee = round2(totalMonthlyEmployee * 12);
  const totalAnnualEmployer = round2(totalMonthlyEmployer * 12);
  const totalAnnualCombined = round2(totalMonthlyCombined * 12);

  // Weight return by balance + 1 year of contributions so $0-balance newly opened accounts still reflect their rate
  const totalWeight = plans.reduce((s, p) => s + p.balance + p.annualTotal, 0);
  const weightedReturnPct =
    totalWeight > 0
      ? round2(plans.reduce((s, p) => s + (p.balance + p.annualTotal) * p.expected_return_pct, 0) / totalWeight)
      : plans.length > 0
      ? round2(plans.reduce((s, p) => s + p.expected_return_pct, 0) / plans.length)
      : 7.0;

  const projInput = plans.map((p) => ({
    balance: p.balance,
    monthlyEmployee: p.monthlyEmployee,
    monthlyEmployer: p.monthlyEmployer,
    expectedReturnPct: p.expected_return_pct,
  }));
  const projectionSeries = projectRetirementGrowth(projInput, 30, 0);
  const realProjectionSeries = projectRetirementGrowth(projInput, 30, 3.0);

  // Aggregate 2026 IRS buckets, honoring per-plan custom limits (e.g. Family HSA $8,750 or Age 50+ catch-up)
  const k401Plans = plans.filter((p) => p.account_type === '401k' || p.account_type === '403b');
  const k401EmployeeAnnual = round2(k401Plans.reduce((s, p) => s + p.annualEmployee, 0));
  const k401Limit = Math.max(24500, ...k401Plans.map((p) => p.irsLimit ?? 0));

  const iraPlans = plans.filter((p) => p.account_type === 'roth_ira' || p.account_type === 'trad_ira');
  const iraEmployeeAnnual = round2(iraPlans.reduce((s, p) => s + p.annualEmployee, 0));
  const iraLimit = Math.max(7500, ...iraPlans.map((p) => p.irsLimit ?? 0));

  const hsaPlans = plans.filter((p) => p.account_type === 'hsa');
  const hsaCombinedAnnual = round2(hsaPlans.reduce((s, p) => s + p.annualEmployee + p.annualEmployer, 0));
  const hsaLimit = Math.max(4400, ...hsaPlans.map((p) => p.irsLimit ?? 0));

  return {
    plans,
    unlinkedAccounts: unlinked,
    summary: {
      totalBalance,
      totalMonthlyEmployee,
      totalMonthlyEmployer,
      totalMonthlyCombined,
      totalAnnualEmployee,
      totalAnnualEmployer,
      totalAnnualCombined,
      weightedReturnPct,
      projected5y: projectionSeries[5]?.totalBalance ?? totalBalance,
      projected10y: projectionSeries[10]?.totalBalance ?? totalBalance,
      projected20y: projectionSeries[20]?.totalBalance ?? totalBalance,
      projected30y: projectionSeries[30]?.totalBalance ?? totalBalance,
    },
    irsLimits2026: {
      employerPlans: {
        label: '401(k) / 403(b) Employee Deferral',
        contributed: k401EmployeeAnnual,
        limit: k401Limit,
        pct: round2(Math.min(200, (k401EmployeeAnnual / k401Limit) * 100)),
        remaining: round2(Math.max(0, k401Limit - k401EmployeeAnnual)),
      },
      ira: {
        label: 'Roth + Traditional IRA Combined',
        contributed: iraEmployeeAnnual,
        limit: iraLimit,
        pct: round2(Math.min(200, (iraEmployeeAnnual / iraLimit) * 100)),
        remaining: round2(Math.max(0, iraLimit - iraEmployeeAnnual)),
      },
      hsa: {
        label: 'HSA (You + Employer Combined)',
        contributed: hsaCombinedAnnual,
        limit: hsaLimit,
        pct: round2(Math.min(200, (hsaCombinedAnnual / hsaLimit) * 100)),
        remaining: round2(Math.max(0, hsaLimit - hsaCombinedAnnual)),
      },
    },
    projectionSeries,
    realProjectionSeries,
  };
}

export function upsertRetirementPlan(input: {
  id?: string;
  accountId?: string | null;
  name?: string;
  accountType?: string;
  institution?: string;
  balance?: number;
  monthlyContribution?: number;
  employerMatchMonthly?: number;
  employerMatchPct?: number;
  annualSalary?: number;
  expectedReturnPct?: number;
  annualIrsLimit?: number | null;
  notes?: string | null;
  syncAccount?: boolean;
}) {
  return runTx(() => {
    const db = getDb();
    const now = new Date().toISOString();

    const existing = input.id
      ? (db.prepare('SELECT * FROM retirement_plans WHERE id = ?').get(input.id) as unknown as
          | RetirementPlanRow
          | undefined)
      : undefined;

    if (input.id && !existing) {
      throw new Error('Retirement account not found.');
    }

    const rawType = input.accountType ?? existing?.account_type ?? '401k';
    const accountType = RETIREMENT_ACCOUNT_TYPES[rawType] ? rawType : 'other';
    const meta = RETIREMENT_ACCOUNT_TYPES[accountType];
    const name = (input.name !== undefined ? String(input.name) : existing?.name || meta.label).trim() || meta.label;
    const institution = (
      input.institution !== undefined ? String(input.institution) : existing?.institution || 'Employer Plan'
    ).trim();
    const balance = Math.max(0, round2(input.balance !== undefined ? safeNum(input.balance, 0) : existing?.balance ?? 0));
    const monthlyContribution = Math.max(
      0,
      round2(
        input.monthlyContribution !== undefined
          ? safeNum(input.monthlyContribution, 0)
          : existing?.monthly_contribution ?? 0
      )
    );
    const employerMatchMonthly = Math.max(
      0,
      round2(
        input.employerMatchMonthly !== undefined
          ? safeNum(input.employerMatchMonthly, 0)
          : existing?.employer_match_monthly ?? 0
      )
    );
    const employerMatchPct = Math.max(
      0,
      Math.min(
        100,
        round2(
          input.employerMatchPct !== undefined
            ? safeNum(input.employerMatchPct, 0)
            : existing?.employer_match_pct ?? 0
        )
      )
    );
    const annualSalary = Math.max(
      0,
      round2(input.annualSalary !== undefined ? safeNum(input.annualSalary, 0) : existing?.annual_salary ?? 0)
    );
    const expectedReturnPct = Math.max(
      0,
      Math.min(
        25,
        round2(
          input.expectedReturnPct !== undefined
            ? safeNum(input.expectedReturnPct, 7.0)
            : existing?.expected_return_pct ?? 7.0
        )
      )
    );
    const annualIrsLimit =
      input.annualIrsLimit !== undefined
        ? input.annualIrsLimit != null && safeNum(input.annualIrsLimit, 0) > 0
          ? round2(safeNum(input.annualIrsLimit, 0))
          : meta.defaultIrsLimit2026
        : existing?.annual_irs_limit ?? meta.defaultIrsLimit2026;
    const notes = input.notes !== undefined ? input.notes : existing?.notes ?? null;

    const prevAccountId = existing?.account_id ?? null;
    let accountId = input.accountId !== undefined ? input.accountId : prevAccountId;

    // Clean up orphaned auto-created acc-ret-* if user relinked to another account or turned off syncing
    if (
      prevAccountId &&
      prevAccountId.startsWith('acc-ret-') &&
      (accountId !== prevAccountId || input.syncAccount === false)
    ) {
      const txCount = db
        .prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?')
        .get(prevAccountId) as { c: number };
      if ((txCount?.c || 0) === 0) {
        db.prepare('DELETE FROM accounts WHERE id = ?').run(prevAccountId);
      }
      if (input.syncAccount === false) accountId = null;
    }

    if (input.syncAccount !== false) {
      if (accountId) {
        const existsAcc = db.prepare('SELECT id FROM accounts WHERE id = ?').get(accountId);
        if (existsAcc) {
          db.prepare(
            `UPDATE accounts SET name = ?, institution = ?, type = ?, subtype = ?, balance = ?, is_liability = 0, last_synced = ?
             WHERE id = ?`
          ).run(name, institution, meta.accountTableType, accountType, balance, now, accountId);
        } else {
          accountId = null;
        }
      }
      if (!accountId) {
        accountId = makeId('acc-ret');
        db.prepare(
          `INSERT INTO accounts (id, provider, institution, name, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
           VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, 'USD', 0, ?, ?)`
        ).run(accountId, institution, name, meta.accountTableType, accountType, meta.color, balance, now, now);
      }
    }

    if (existing) {
      db.prepare(
        `UPDATE retirement_plans
         SET account_id = ?, name = ?, account_type = ?, institution = ?, balance = ?,
             monthly_contribution = ?, employer_match_monthly = ?, employer_match_pct = ?,
             annual_salary = ?, expected_return_pct = ?, annual_irs_limit = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        accountId,
        name,
        accountType,
        institution,
        balance,
        monthlyContribution,
        employerMatchMonthly,
        employerMatchPct,
        annualSalary,
        expectedReturnPct,
        annualIrsLimit,
        notes,
        now,
        existing.id
      );
      logAudit('RETIREMENT_UPDATED', `Updated ${meta.label} "${name}" ($${balance.toFixed(2)})`);
      return { id: existing.id, accountId };
    }

    const id = makeId('ret');
    db.prepare(
      `INSERT INTO retirement_plans (
        id, account_id, name, account_type, institution, balance,
        monthly_contribution, employer_match_monthly, employer_match_pct,
        annual_salary, expected_return_pct, annual_irs_limit, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      accountId,
      name,
      accountType,
      institution,
      balance,
      monthlyContribution,
      employerMatchMonthly,
      employerMatchPct,
      annualSalary,
      expectedReturnPct,
      annualIrsLimit,
      notes,
      now,
      now
    );
    logAudit('RETIREMENT_CREATED', `Added ${meta.label} "${name}" ($${balance.toFixed(2)})`);
    return { id, accountId };
  });
}

export function deleteRetirementPlan(id: string) {
  runTx(() => {
    const db = getDb();
    const row = db.prepare('SELECT account_id, name FROM retirement_plans WHERE id = ?').get(id) as unknown as
      | { account_id: string | null; name: string }
      | undefined;
    db.prepare('DELETE FROM retirement_plans WHERE id = ?').run(id);
    if (row?.account_id && row.account_id.startsWith('acc-ret-')) {
      const txCount = db
        .prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?')
        .get(row.account_id) as { c: number };
      if ((txCount?.c || 0) === 0) {
        db.prepare('DELETE FROM accounts WHERE id = ?').run(row.account_id);
      }
    }
    logAudit('RETIREMENT_DELETED', `Deleted retirement account "${row?.name || id}"`);
  });
}

// ============================================================================
// 2. MORTGAGE & HOME LOAN AMORTIZATION ENGINE
// ============================================================================

export interface MortgageRow {
  id: string;
  account_id: string | null;
  property_account_id: string | null;
  name: string;
  lender: string | null;
  home_value: number;
  original_balance: number;
  balance: number;
  interest_rate: number;
  maturity_date: string | null;
  term_months: number;
  monthly_pi: number;
  monthly_tax_escrow: number;
  monthly_insurance: number;
  monthly_pmi?: number;
  monthly_pmi_hoa: number;
  due_day: number;
  extra_monthly_principal: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function calculateStandardMonthlyPI(balance: number, annualRatePct: number, remainingMonths: number): number {
  const P = Math.max(0, safeNum(balance, 0));
  const N = Math.max(1, Math.round(safeNum(remainingMonths, 360)));
  const r = Math.max(0, safeNum(annualRatePct, 0)) / 100 / 12;
  if (P <= 0) return 0;
  if (r <= 0) return round2(P / N);
  const factor = Math.pow(1 + r, N);
  return round2((P * (r * factor)) / (factor - 1));
}

export function monthsBetweenNowAndMaturity(maturityDate?: string | null, fallbackMonths = 360): number {
  const fallback = Math.max(1, Math.min(600, Math.round(safeNum(fallbackMonths, 360))));
  if (!maturityDate) return fallback;
  const match = maturityDate.trim().match(/^(\d{4})-(\d{2})/);
  if (!match) return fallback;
  const now = new Date();
  const targetYear = Number(match[1]);
  const targetMonth = Number(match[2]) - 1;
  const diff = (targetYear - now.getFullYear()) * 12 + (targetMonth - now.getMonth());
  if (diff <= 0) return fallback; // Ignore past maturity dates instead of collapsing to 1 month
  return Math.max(1, Math.min(600, diff));
}

function addMonthsToDate(year: number, monthZeroIdx: number, add: number): string {
  const d = new Date(Date.UTC(year, monthZeroIdx + add, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface MortgageScheduleRow {
  monthIndex: number;
  date: string;
  scheduledPI: number;
  interestPaid: number;
  scheduledPrincipal: number;
  extraPrincipal: number;
  totalPrincipal: number;
  endingBalance: number;
}

export interface MortgageAnnualRow {
  year: number;
  principalPaid: number;
  extraPrincipalPaid: number;
  interestPaid: number;
  endingBalance: number;
}

export interface MortgageSimulationResult {
  negativeAmortization: boolean;
  paidOff: boolean;
  monthsToPayoff: number;
  yearsToPayoff: number;
  payoffDate: string | null;
  totalInterestPaid: number;
  totalPrincipalPaid: number;
  totalPaid: number;
  totalPmiPaid: number;
  pmiDropOffDate: string | null;
  pmiRequest80Date: string | null;
  next24Months: MortgageScheduleRow[];
  annualSchedule: MortgageAnnualRow[];
  balanceCurve: Array<{ monthIndex: number; date: string; balance: number }>;
}

export function simulateMortgageAmortization(params: {
  balance: number;
  interestRatePct: number;
  monthlyPI: number;
  extraMonthlyPrincipal?: number;
  extraAnnualLumpSum?: number;
  oneTimeLumpSum?: number;
  homeValue?: number;
  monthlyPmi?: number;
  startYear?: number;
  startMonthZeroIdx?: number;
}): MortgageSimulationResult {
  const now = new Date();
  const startYear = params.startYear ?? now.getFullYear();
  const startMonthZeroIdx = params.startMonthZeroIdx ?? now.getMonth();

  const initialBalance = Math.max(0, safeNum(params.balance, 0));
  const monthlyRate = Math.max(0, safeNum(params.interestRatePct, 0)) / 100 / 12;
  const scheduledPI = Math.max(0, safeNum(params.monthlyPI, 0));
  const extraMonthly = Math.max(0, safeNum(params.extraMonthlyPrincipal, 0));
  const extraAnnual = Math.max(0, safeNum(params.extraAnnualLumpSum, 0));
  const oneTime = Math.max(0, safeNum(params.oneTimeLumpSum, 0));
  const homeVal = Math.max(0, safeNum(params.homeValue, 0));
  const pmiMonthly = Math.max(0, safeNum(params.monthlyPmi, 0));
  const pmiAutoDropThreshold = homeVal > 0 ? homeVal * 0.78 : 0;
  const pmiRequestThreshold = homeVal > 0 ? homeVal * 0.8 : 0;

  const startYm = addMonthsToDate(startYear, startMonthZeroIdx, 0);
  if (initialBalance <= 0) {
    return {
      negativeAmortization: false,
      paidOff: true,
      monthsToPayoff: 0,
      yearsToPayoff: 0,
      payoffDate: startYm,
      totalInterestPaid: 0,
      totalPrincipalPaid: 0,
      totalPaid: 0,
      totalPmiPaid: 0,
      pmiDropOffDate: null,
      pmiRequest80Date: null,
      next24Months: [],
      annualSchedule: [],
      balanceCurve: [{ monthIndex: 0, date: startYm, balance: 0 }],
    };
  }

  const appliedOneTime = Math.min(initialBalance, oneTime);
  let bal = Math.max(0, initialBalance - appliedOneTime);
  const firstMonthInterest = bal * monthlyRate;
  const negativeAmortization = bal > 0 && scheduledPI + extraMonthly + extraAnnual / 12 <= firstMonthInterest + 0.005;

  const next24Months: MortgageScheduleRow[] = [];
  const annualMap = new Map<number, MortgageAnnualRow>();
  const balanceCurve: Array<{ monthIndex: number; date: string; balance: number }> = [
    { monthIndex: 0, date: startYm, balance: round2(initialBalance) },
  ];
  if (appliedOneTime > 0 && bal > 0.01) {
    balanceCurve.push({ monthIndex: 0, date: startYm, balance: round2(bal) });
  }

  let totalInterestPaid = 0;
  let totalPrincipalPaid = appliedOneTime;
  let totalCashPaid = appliedOneTime;
  let totalPmiPaid = 0;
  let pmiDropOffDate: string | null = pmiMonthly > 0 && homeVal > 0 && bal <= pmiAutoDropThreshold ? startYm : null;
  let pmiRequest80Date: string | null = pmiMonthly > 0 && homeVal > 0 && bal <= pmiRequestThreshold ? startYm : null;
  let monthIdx = 0;
  const maxMonths = negativeAmortization ? 360 : 600;

  if (bal <= 0.01) {
    return {
      negativeAmortization: false,
      paidOff: true,
      monthsToPayoff: 0,
      yearsToPayoff: 0,
      payoffDate: startYm,
      totalInterestPaid: 0,
      totalPrincipalPaid: round2(totalPrincipalPaid),
      totalPaid: round2(totalCashPaid),
      totalPmiPaid: 0,
      pmiDropOffDate: pmiMonthly > 0 ? startYm : null,
      pmiRequest80Date: pmiMonthly > 0 ? startYm : null,
      next24Months: [],
      annualSchedule: [
        {
          year: startYear,
          principalPaid: 0,
          extraPrincipalPaid: round2(appliedOneTime),
          interestPaid: 0,
          endingBalance: 0,
        },
      ],
      balanceCurve: [
        { monthIndex: 0, date: startYm, balance: round2(initialBalance) },
        { monthIndex: 1, date: addMonthsToDate(startYear, startMonthZeroIdx, 1), balance: 0 },
      ],
    };
  }

  // Unified cash waterfall: pay accrued interest first, capitalize any shortfall, apply remainder to principal.
  while (bal > 0.01 && monthIdx < maxMonths) {
    monthIdx += 1;
    const ym = addMonthsToDate(startYear, startMonthZeroIdx, monthIdx - 1);
    const calYear = Number(ym.slice(0, 4));
    if (pmiMonthly > 0 && (homeVal <= 0 || bal > pmiAutoDropThreshold)) {
      totalPmiPaid += pmiMonthly;
    }

    const interest = bal * monthlyRate;
    const annualBonus = extraAnnual > 0 && monthIdx % 12 === 0 ? extraAnnual : 0;
    const monthOneTime = monthIdx === 1 ? appliedOneTime : 0;
    const desiredCash = scheduledPI + extraMonthly + annualBonus;

    // Total needed to pay off in full this month
    const payoffNeed = bal + interest;
    const actualCash = Math.min(desiredCash, payoffNeed);
    const interestCovered = Math.min(actualCash, interest);
    const interestShortfall = Math.max(0, interest - actualCash);
    const totalPrincipalReduction = Math.max(0, actualCash - interestCovered);

    // Split principal reduction between scheduled P&I portion and extra portion
    const schedPortionAfterInterest = Math.max(0, Math.min(scheduledPI, actualCash) - interestCovered);
    let actualSchedPrincipal = Math.min(totalPrincipalReduction, schedPortionAfterInterest);
    const actualExtraPrincipal = Math.max(0, totalPrincipalReduction - actualSchedPrincipal);

    bal = Math.max(0, bal + interestShortfall - totalPrincipalReduction);

    // Fold tiny final-month rounding dust ($2–$5 from 2-decimal rounded P&I) into final payment
    let dustPaid = 0;
    if (interestShortfall === 0 && bal > 0 && bal <= Math.max(5, scheduledPI * 0.01)) {
      dustPaid = bal;
      actualSchedPrincipal += dustPaid;
      bal = 0;
    }

    if (pmiMonthly > 0 && homeVal > 0) {
      if (!pmiRequest80Date && bal <= pmiRequestThreshold) pmiRequest80Date = ym;
      if (!pmiDropOffDate && bal <= pmiAutoDropThreshold) pmiDropOffDate = ym;
    }

    const monthPrincipal = actualSchedPrincipal + actualExtraPrincipal;
    totalInterestPaid += interestCovered;
    totalPrincipalPaid += monthPrincipal;
    totalCashPaid += actualCash + dustPaid;

    if (monthIdx <= 24) {
      next24Months.push({
        monthIndex: monthIdx,
        date: ym,
        scheduledPI: round2(Math.min(scheduledPI, actualCash) + dustPaid),
        interestPaid: round2(interestCovered),
        scheduledPrincipal: round2(actualSchedPrincipal),
        extraPrincipal: round2(actualExtraPrincipal + monthOneTime),
        totalPrincipal: round2(monthPrincipal + monthOneTime),
        endingBalance: round2(bal),
      });
    }

    const yr = annualMap.get(calYear) || {
      year: calYear,
      principalPaid: 0,
      extraPrincipalPaid: 0,
      interestPaid: 0,
      endingBalance: round2(bal),
    };
    yr.principalPaid = round2(yr.principalPaid + actualSchedPrincipal);
    yr.extraPrincipalPaid = round2(yr.extraPrincipalPaid + actualExtraPrincipal + monthOneTime);
    yr.interestPaid = round2(yr.interestPaid + interestCovered);
    yr.endingBalance = round2(bal);
    annualMap.set(calYear, yr);

    if (monthIdx % 12 === 0 || bal <= 0.01) {
      balanceCurve.push({ monthIndex: monthIdx, date: ym, balance: round2(bal) });
    }
  }

  const paidOff = bal <= 0.01;
  const payoffDate = paidOff ? addMonthsToDate(startYear, startMonthZeroIdx, Math.max(0, monthIdx - 1)) : null;

  return {
    negativeAmortization,
    paidOff,
    monthsToPayoff: monthIdx,
    yearsToPayoff: round2(monthIdx / 12),
    payoffDate,
    totalInterestPaid: round2(totalInterestPaid),
    totalPrincipalPaid: round2(totalPrincipalPaid),
    totalPaid: round2(totalCashPaid),
    totalPmiPaid: round2(totalPmiPaid),
    pmiDropOffDate,
    pmiRequest80Date,
    next24Months,
    annualSchedule: Array.from(annualMap.values()),
    balanceCurve,
  };
}

export function computeMortgageHub() {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM mortgages ORDER BY balance DESC, created_at ASC')
    .all() as unknown as MortgageRow[];

  const mortgages = rows.map((m) => {
    const balance = Math.max(0, safeNum(m.balance, 0));
    const homeValue = Math.max(0, safeNum(m.home_value, 0));
    const rate = Math.max(0, safeNum(m.interest_rate, 0));
    const remainingMonths = monthsBetweenNowAndMaturity(m.maturity_date, m.term_months || 360);
    const computedPI = calculateStandardMonthlyPI(balance, rate, remainingMonths);
    const monthlyPI = safeNum(m.monthly_pi, 0) > 0 ? round2(safeNum(m.monthly_pi, 0)) : computedPI;
    const taxEscrow = Math.max(0, round2(safeNum(m.monthly_tax_escrow, 0)));
    const insurance = Math.max(0, round2(safeNum(m.monthly_insurance, 0)));
    const pmi = Math.max(0, round2(safeNum(m.monthly_pmi, 0)));
    const pmiHoa = Math.max(0, round2(safeNum(m.monthly_pmi_hoa, 0)));
    const extraMonthly = Math.max(0, round2(safeNum(m.extra_monthly_principal, 0)));

    const monthlyEscrowTotal = round2(taxEscrow + insurance + pmi + pmiHoa);
    const totalMonthlyPayment = round2(monthlyPI + monthlyEscrowTotal);
    const totalMonthlyWithExtra = round2(totalMonthlyPayment + extraMonthly);

    const interestThisMonth = round2((balance * (rate / 100)) / 12);
    const scheduledPrincipalThisMonth = round2(Math.max(0, Math.min(balance, monthlyPI - interestThisMonth)));
    const totalPrincipalThisMonth = round2(Math.min(balance, scheduledPrincipalThisMonth + extraMonthly));
    const piShareBase = Math.max(monthlyPI, interestThisMonth + scheduledPrincipalThisMonth, 0.01);
    const principalPctOfPI = round2((scheduledPrincipalThisMonth / piShareBase) * 100);
    const interestPctOfPI = round2(Math.min(100, (interestThisMonth / piShareBase) * 100));

    // Allow negative equity when underwater (balance > homeValue) instead of hiding it as $0
    const homeEquity = homeValue > 0 ? round2(homeValue - balance) : 0;
    const ltvPct = homeValue > 0 ? round2((balance / homeValue) * 100) : null;
    const equityPct = homeValue > 0 ? round2(((homeValue - balance) / homeValue) * 100) : null;

    const baseline = simulateMortgageAmortization({
      balance,
      interestRatePct: rate,
      monthlyPI,
      extraMonthlyPrincipal: 0,
      homeValue,
      monthlyPmi: pmi,
    });

    const accelerated =
      extraMonthly > 0
        ? simulateMortgageAmortization({
            balance,
            interestRatePct: rate,
            monthlyPI,
            extraMonthlyPrincipal: extraMonthly,
            homeValue,
            monthlyPmi: pmi,
          })
        : baseline;

    return {
      ...m,
      balance: round2(balance),
      homeValue: round2(homeValue),
      interestRate: round2(rate),
      remainingMonthsEstimate: remainingMonths,
      computedStandardPI: computedPI,
      monthlyPI,
      monthlyTaxEscrow: taxEscrow,
      monthlyInsurance: insurance,
      monthlyPmi: pmi,
      monthlyPmiHoa: pmiHoa,
      monthlyEscrowTotal,
      totalMonthlyPayment,
      extraMonthlyPrincipal: extraMonthly,
      totalMonthlyWithExtra,
      breakdownThisMonth: {
        principal: scheduledPrincipalThisMonth,
        extraPrincipal: extraMonthly,
        totalPrincipal: totalPrincipalThisMonth,
        interest: interestThisMonth,
        taxEscrow,
        insurance,
        pmi,
        pmiHoa,
        principalPctOfPI,
        interestPctOfPI,
      },
      homeEquity,
      ltvPct,
      equityPct,
      baseline,
      accelerated,
      savingsWithSavedExtra: {
        monthsSaved: Math.max(0, baseline.monthsToPayoff - accelerated.monthsToPayoff),
        yearsSaved: round2(Math.max(0, (baseline.monthsToPayoff - accelerated.monthsToPayoff) / 12)),
        interestSaved: round2(Math.max(0, baseline.totalInterestPaid - accelerated.totalInterestPaid)),
        pmiSaved: round2(Math.max(0, baseline.totalPmiPaid - accelerated.totalPmiPaid)),
      },
    };
  });

  const totalBalance = round2(mortgages.reduce((s, m) => s + m.balance, 0));
  const totalHomeValue = round2(mortgages.reduce((s, m) => s + m.homeValue, 0));
  const totalEquity = round2(mortgages.reduce((s, m) => s + m.homeEquity, 0));
  const totalMonthlyPITI = round2(mortgages.reduce((s, m) => s + m.totalMonthlyPayment, 0));
  const totalMonthlyPI = round2(mortgages.reduce((s, m) => s + m.monthlyPI, 0));
  const totalMonthlyInterest = round2(mortgages.reduce((s, m) => s + m.breakdownThisMonth.interest, 0));
  const totalMonthlyPrincipal = round2(mortgages.reduce((s, m) => s + m.breakdownThisMonth.totalPrincipal, 0));
  const totalMonthlyEscrow = round2(mortgages.reduce((s, m) => s + m.monthlyEscrowTotal, 0));

  return {
    mortgages,
    summary: {
      count: mortgages.length,
      totalBalance,
      totalHomeValue,
      totalEquity,
      totalMonthlyPITI,
      totalMonthlyPI,
      totalMonthlyInterest,
      totalMonthlyPrincipal,
      totalMonthlyEscrow,
    },
  };
}

export function upsertMortgage(input: {
  id?: string;
  name?: string;
  lender?: string;
  homeValue?: number;
  originalBalance?: number;
  balance?: number;
  interestRate?: number;
  maturityDate?: string | null;
  termMonths?: number;
  monthlyPI?: number;
  monthlyTaxEscrow?: number;
  monthlyInsurance?: number;
  monthlyPmi?: number;
  monthlyPmiHoa?: number;
  dueDay?: number;
  extraMonthlyPrincipal?: number;
  notes?: string | null;
  syncAccounts?: boolean;
}) {
  return runTx(() => {
    const db = getDb();
    const now = new Date().toISOString();
    const existing = input.id
      ? (db.prepare('SELECT * FROM mortgages WHERE id = ?').get(input.id) as unknown as MortgageRow | undefined)
      : undefined;

    if (input.id && !existing) {
      throw new Error('Mortgage not found.');
    }

    const name = (input.name !== undefined ? String(input.name) : existing?.name || 'Home Mortgage').trim() || 'Home Mortgage';
    const lender = (input.lender !== undefined ? String(input.lender) : existing?.lender || 'Mortgage Lender').trim();
    const balance = Math.max(0, round2(input.balance !== undefined ? safeNum(input.balance, 0) : existing?.balance ?? 0));
    const homeValue = Math.max(0, round2(input.homeValue !== undefined ? safeNum(input.homeValue, 0) : existing?.home_value ?? 0));
    // Preserve historical original_balance on edits unless explicitly passed
    const originalBalance =
      input.originalBalance !== undefined && safeNum(input.originalBalance, 0) > 0
        ? Math.max(balance, round2(safeNum(input.originalBalance, 0)))
        : existing?.original_balance && existing.original_balance > 0
        ? existing.original_balance
        : balance;
    const interestRate = Math.max(
      0,
      Math.min(30, round2(input.interestRate !== undefined ? safeNum(input.interestRate, 0) : existing?.interest_rate ?? 6.5))
    );
    const maturityDate =
      input.maturityDate !== undefined
        ? input.maturityDate
          ? String(input.maturityDate).trim()
          : null
        : existing?.maturity_date ?? null;
    const termMonths = Math.max(
      12,
      Math.min(600, Math.round(input.termMonths !== undefined ? safeNum(input.termMonths, 360) : existing?.term_months ?? 360))
    );
    const remainingMonths = monthsBetweenNowAndMaturity(maturityDate, termMonths);

    let monthlyPI: number;
    if (input.monthlyPI !== undefined) {
      monthlyPI =
        safeNum(input.monthlyPI, 0) > 0
          ? round2(safeNum(input.monthlyPI, 0))
          : calculateStandardMonthlyPI(balance, interestRate, remainingMonths);
    } else if (existing && existing.monthly_pi > 0) {
      monthlyPI = round2(existing.monthly_pi);
    } else {
      monthlyPI = calculateStandardMonthlyPI(balance, interestRate, remainingMonths);
    }

    const monthlyTaxEscrow = Math.max(
      0,
      round2(input.monthlyTaxEscrow !== undefined ? safeNum(input.monthlyTaxEscrow, 0) : existing?.monthly_tax_escrow ?? 0)
    );
    const monthlyInsurance = Math.max(
      0,
      round2(input.monthlyInsurance !== undefined ? safeNum(input.monthlyInsurance, 0) : existing?.monthly_insurance ?? 0)
    );
    const monthlyPmi = Math.max(
      0,
      round2(input.monthlyPmi !== undefined ? safeNum(input.monthlyPmi, 0) : existing?.monthly_pmi ?? 0)
    );
    const monthlyPmiHoa = Math.max(
      0,
      round2(input.monthlyPmiHoa !== undefined ? safeNum(input.monthlyPmiHoa, 0) : existing?.monthly_pmi_hoa ?? 0)
    );
    const dueDay = Math.max(
      1,
      Math.min(31, Math.round(input.dueDay !== undefined ? safeNum(input.dueDay, 1) : existing?.due_day ?? 1))
    );
    const extraMonthlyPrincipal = Math.max(
      0,
      round2(
        input.extraMonthlyPrincipal !== undefined
          ? safeNum(input.extraMonthlyPrincipal, 0)
          : existing?.extra_monthly_principal ?? 0
      )
    );
    const notes = input.notes !== undefined ? input.notes : existing?.notes ?? null;
    const totalPiti = round2(monthlyPI + monthlyTaxEscrow + monthlyInsurance + monthlyPmi + monthlyPmiHoa);

    let accountId = existing?.account_id ?? null;
    let propertyAccountId = existing?.property_account_id ?? null;

    if (input.syncAccounts === false) {
      for (const accId of [accountId, propertyAccountId]) {
        if (accId && (accId.startsWith('acc-mtg-') || accId.startsWith('acc-prop-'))) {
          const txCount = db.prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?').get(accId) as { c: number };
          if ((txCount?.c || 0) === 0) db.prepare('DELETE FROM accounts WHERE id = ?').run(accId);
        }
      }
      accountId = null;
      propertyAccountId = null;
    } else {
      // 1. Sync mortgage liability in `accounts`
      if (accountId && db.prepare('SELECT id FROM accounts WHERE id = ?').get(accountId)) {
        db.prepare(
          `UPDATE accounts SET name = ?, institution = ?, balance = ?, apr = ?, min_payment = ?, due_day = ?, is_liability = 1, last_synced = ?
           WHERE id = ?`
        ).run(name, lender, balance, interestRate, totalPiti, dueDay, now, accountId);
      } else {
        accountId = makeId('acc-mtg');
        db.prepare(
          `INSERT INTO accounts (id, provider, institution, name, type, subtype, color, balance, apr, min_payment, due_day, currency, is_liability, last_synced, created_at)
           VALUES (?, 'manual', ?, ?, 'loan', 'mortgage', '#ef4444', ?, ?, ?, ?, 'USD', 1, ?, ?)`
        ).run(accountId, lender, name, balance, interestRate, totalPiti, dueDay, now, now);
      }

      // 2. Sync property asset if homeValue > 0; clean up orphaned acc-prop-* if reset to 0!
      if (homeValue > 0) {
        const propName = `${name} — Home Value`;
        if (propertyAccountId && db.prepare('SELECT id FROM accounts WHERE id = ?').get(propertyAccountId)) {
          db.prepare(`UPDATE accounts SET name = ?, balance = ?, is_liability = 0, last_synced = ? WHERE id = ?`).run(
            propName,
            homeValue,
            now,
            propertyAccountId
          );
        } else {
          propertyAccountId = makeId('acc-prop');
          db.prepare(
            `INSERT INTO accounts (id, provider, institution, name, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
             VALUES (?, 'manual', 'Real Estate', ?, 'property', 'home', '#10b981', ?, 'USD', 0, ?, ?)`
          ).run(propertyAccountId, propName, homeValue, now, now);
        }
      } else if (propertyAccountId) {
        if (propertyAccountId.startsWith('acc-prop-')) {
          const txCount = db
            .prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?')
            .get(propertyAccountId) as { c: number };
          if ((txCount?.c || 0) === 0) {
            db.prepare('DELETE FROM accounts WHERE id = ?').run(propertyAccountId);
          } else {
            db.prepare('UPDATE accounts SET balance = 0, last_synced = ? WHERE id = ?').run(now, propertyAccountId);
          }
        }
        propertyAccountId = null;
      }
    }

    if (existing) {
      db.prepare(
        `UPDATE mortgages
         SET account_id = ?, property_account_id = ?, name = ?, lender = ?, home_value = ?,
             original_balance = ?, balance = ?, interest_rate = ?, maturity_date = ?, term_months = ?,
             monthly_pi = ?, monthly_tax_escrow = ?, monthly_insurance = ?, monthly_pmi = ?, monthly_pmi_hoa = ?,
             due_day = ?, extra_monthly_principal = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        accountId,
        propertyAccountId,
        name,
        lender,
        homeValue,
        originalBalance,
        balance,
        interestRate,
        maturityDate,
        termMonths,
        monthlyPI,
        monthlyTaxEscrow,
        monthlyInsurance,
        monthlyPmi,
        monthlyPmiHoa,
        dueDay,
        extraMonthlyPrincipal,
        notes,
        now,
        existing.id
      );
      logAudit('MORTGAGE_UPDATED', `Updated mortgage "${name}" ($${balance.toFixed(2)} @ ${interestRate}%)`);
      return { id: existing.id, accountId, propertyAccountId };
    }

    const id = makeId('mtg');
    db.prepare(
      `INSERT INTO mortgages (
        id, account_id, property_account_id, name, lender, home_value, original_balance, balance,
        interest_rate, maturity_date, term_months, monthly_pi, monthly_tax_escrow, monthly_insurance,
        monthly_pmi, monthly_pmi_hoa, due_day, extra_monthly_principal, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      accountId,
      propertyAccountId,
      name,
      lender,
      homeValue,
      originalBalance,
      balance,
      interestRate,
      maturityDate,
      termMonths,
      monthlyPI,
      monthlyTaxEscrow,
      monthlyInsurance,
      monthlyPmi,
      monthlyPmiHoa,
      dueDay,
      extraMonthlyPrincipal,
      notes,
      now,
      now
    );
    logAudit('MORTGAGE_CREATED', `Added mortgage "${name}" ($${balance.toFixed(2)} @ ${interestRate}%)`);
    return { id, accountId, propertyAccountId };
  });
}

export function deleteMortgage(id: string) {
  runTx(() => {
    const db = getDb();
    const row = db
      .prepare('SELECT account_id, property_account_id, name FROM mortgages WHERE id = ?')
      .get(id) as unknown as { account_id: string | null; property_account_id: string | null; name: string } | undefined;
    db.prepare('DELETE FROM mortgages WHERE id = ?').run(id);
    for (const accId of [row?.account_id, row?.property_account_id]) {
      if (accId && (accId.startsWith('acc-mtg-') || accId.startsWith('acc-prop-'))) {
        const txCount = db.prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?').get(accId) as {
          c: number;
        };
        if ((txCount?.c || 0) === 0) {
          db.prepare('DELETE FROM accounts WHERE id = ?').run(accId);
        }
      }
    }
    logAudit('MORTGAGE_DELETED', `Deleted mortgage "${row?.name || id}"`);
  });
}

// ============================================================================
// 3. BILLS, INCOME & SPEND-VS-INCOMING CASHFLOW HUB
// ============================================================================

export const INCOME_SOURCE_TYPES: Record<string, { label: string; defaultTaxTag: string }> = {
  w2: { label: 'W-2 Paycheck', defaultTaxTag: 'w2_income' },
  tips: { label: 'Cash / Card Tips', defaultTaxTag: 'tip_income' },
  freelance_1099: { label: '1099 / Freelance', defaultTaxTag: '1099_income' },
  side_hustle: { label: 'Side Hustle / Business', defaultTaxTag: '1099_income' },
  rental: { label: 'Rental Property Income', defaultTaxTag: 'rental_income' },
  dividends: { label: 'Dividends / Interest', defaultTaxTag: 'investment_income' },
  bonus: { label: 'Bonus / Commission', defaultTaxTag: 'w2_income' },
  reimbursement: { label: 'Reimbursement / Support', defaultTaxTag: 'non_taxable' },
  other: { label: 'Other Income', defaultTaxTag: 'other_income' },
};

export interface IncomeSourceRow {
  id: string;
  name: string;
  source_type: string;
  amount: number;
  cadence: string;
  account_id: string | null;
  tax_tag: string | null;
  next_pay_date: string | null;
  active: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function upsertIncomeSource(input: {
  id?: string;
  name?: string;
  sourceType?: string;
  amount?: number;
  cadence?: string;
  accountId?: string | null;
  taxTag?: string | null;
  nextPayDate?: string | null;
  active?: boolean;
  notes?: string | null;
  logImmediateTransaction?: boolean;
}) {
  return runTx(() => {
    const db = getDb();
    const now = new Date().toISOString();
    const existing = input.id
      ? (db.prepare('SELECT * FROM income_sources WHERE id = ?').get(input.id) as unknown as IncomeSourceRow | undefined)
      : undefined;

    if (input.id && !existing) {
      throw new Error('Income source not found.');
    }

    const rawType = input.sourceType ?? existing?.source_type ?? 'w2';
    const sourceType = INCOME_SOURCE_TYPES[rawType] ? rawType : 'other';
    const meta = INCOME_SOURCE_TYPES[sourceType];
    const name = (input.name !== undefined ? String(input.name) : existing?.name || meta.label).trim() || meta.label;
    const amount = Math.max(0, round2(input.amount !== undefined ? safeNum(input.amount, 0) : existing?.amount ?? 0));
    const cadence = (input.cadence ?? existing?.cadence ?? 'monthly').toLowerCase();
    const active = input.active !== undefined ? (input.active ? 1 : 0) : existing?.active ?? 1;
    const taxTag = input.taxTag !== undefined ? input.taxTag : existing?.tax_tag ?? meta.defaultTaxTag;
    const accountId = input.accountId !== undefined ? input.accountId : existing?.account_id ?? null;
    const nextPayDate = input.nextPayDate !== undefined ? input.nextPayDate : existing?.next_pay_date ?? null;
    const notes = input.notes !== undefined ? input.notes : existing?.notes ?? null;

    let id = existing?.id;
    if (existing) {
      db.prepare(
        `UPDATE income_sources
         SET name = ?, source_type = ?, amount = ?, cadence = ?, account_id = ?,
             tax_tag = ?, next_pay_date = ?, active = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(name, sourceType, amount, cadence, accountId, taxTag, nextPayDate, active, notes, now, existing.id);
      logAudit('INCOME_SOURCE_UPDATED', `Updated income "${name}" ($${amount.toFixed(2)} ${cadence})`);
    } else {
      id = makeId('inc');
      db.prepare(
        `INSERT INTO income_sources (
          id, name, source_type, amount, cadence, account_id, tax_tag, next_pay_date, active, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, name, sourceType, amount, cadence, accountId, taxTag, nextPayDate, active, notes, now, now);
      logAudit('INCOME_SOURCE_CREATED', `Added income "${name}" ($${amount.toFixed(2)} ${cadence})`);
    }

    // Optional: also record this deposit immediately into the transaction ledger (verifying account exists!)
    if (input.logImmediateTransaction && amount > 0) {
      let targetAcc: { id: string; is_liability: number } | undefined;
      if (accountId) {
        targetAcc = db.prepare('SELECT id, is_liability FROM accounts WHERE id = ?').get(accountId) as
          | { id: string; is_liability: number }
          | undefined;
      }
      if (!targetAcc) {
        targetAcc = db
          .prepare("SELECT id, is_liability FROM accounts WHERE type IN ('depository', 'cash') AND is_liability = 0 ORDER BY balance DESC LIMIT 1")
          .get() as { id: string; is_liability: number } | undefined;
      }
      if (!targetAcc) {
        const newAccId = makeId('acc-cash');
        db.prepare(
          `INSERT INTO accounts (id, provider, institution, name, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
           VALUES (?, 'manual', 'Wallet', 'Primary Checking / Cash', 'depository', 'checking', '#10b981', 0, 'USD', 0, ?, ?)`
        ).run(newAccId, now, now);
        targetAcc = { id: newAccId, is_liability: 0 };
      }

      const txId = makeId('tx-inc');
      const txDate = nextPayDate && /^\d{4}-\d{2}-\d{2}$/.test(nextPayDate) ? nextPayDate : now.slice(0, 10);
      db.prepare(
        `INSERT INTO transactions (
          id, account_id, date, amount, direction, raw_name, merchant_name, store_name, category,
          notes, tax_tag, created_at
        ) VALUES (?, ?, ?, ?, 'credit', ?, ?, ?, 'Income', ?, ?, ?)`
      ).run(txId, targetAcc.id, txDate, amount, name, name, name, `${meta.label} deposit`, taxTag, now);
      const balanceDelta = targetAcc.is_liability === 1 ? -amount : amount;
      db.prepare(`UPDATE accounts SET balance = balance + ?, last_synced = ? WHERE id = ?`).run(
        balanceDelta,
        now,
        targetAcc.id
      );
    }

    return { id: id! };
  });
}

export function deleteIncomeSource(id: string) {
  const db = getDb();
  db.prepare('DELETE FROM income_sources WHERE id = ?').run(id);
  logAudit('INCOME_SOURCE_DELETED', `Deleted income source ${id}`);
}

function normKey(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function elapsedMonthsWithinWindow(earliestDateStr: string | null, nowDate: Date): number {
  if (!earliestDateStr) return 1;
  const parsed = new Date(`${earliestDateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return 1;
  const diffDays = Math.max(1, (nowDate.getTime() - parsed.getTime()) / 86400000 + 1);
  // Clamp between 1 month and 3.0 months (since our lookback window is 90 days)
  return Math.max(1, Math.min(3, diffDays / 30.4375));
}

export function computeCashflowHub() {
  const db = getDb();
  const now = new Date();
  const ymNow = localYearMonth(now);
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10);

  // 1. Planned income sources
  const rawIncome = db
    .prepare('SELECT * FROM income_sources ORDER BY active DESC, amount DESC, created_at ASC')
    .all() as unknown as IncomeSourceRow[];

  const incomeSources = rawIncome.map((src) => {
    const meta = INCOME_SOURCE_TYPES[src.source_type] || INCOME_SOURCE_TYPES.other;
    const monthlyEquivalent = src.active
      ? round2(normalizeCadenceToMonthly(src.amount, src.cadence, src.next_pay_date))
      : 0;
    return {
      ...src,
      active: Boolean(src.active),
      typeLabel: meta.label,
      monthlyEquivalent,
    };
  });

  const plannedMonthlyIncoming = round2(incomeSources.reduce((s, i) => s + i.monthlyEquivalent, 0));

  // 2. Actual ledger income (current month + accurate 90-day monthly average)
  const monthIncomeRow = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(t.amount)), 0) as total
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE substr(t.date, 1, 7) = ?
         AND t.direction = 'credit'
         AND a.is_liability = 0
         AND t.category NOT IN ('Transfer', 'Card Payment', 'Credit Card Payment', 'Payment', 'Refund')`
    )
    .get(ymNow) as { total: number };
  const loggedIncomeThisMonth = round2(safeNum(monthIncomeRow?.total, 0));

  const avgIncomeRow = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(t.amount)), 0) as total, MIN(t.date) as earliest
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE t.date >= ?
         AND t.direction = 'credit'
         AND a.is_liability = 0
         AND t.category NOT IN ('Transfer', 'Card Payment', 'Credit Card Payment', 'Payment', 'Refund')`
    )
    .get(ninetyDaysAgo) as { total: number; earliest: string | null };
  const incDivisor = elapsedMonthsWithinWindow(avgIncomeRow?.earliest ?? null, now);
  const actualMonthlyAvgIncome =
    avgIncomeRow && avgIncomeRow.total > 0 ? round2(avgIncomeRow.total / incDivisor) : 0;

  const incomeBasis: 'planned' | 'ledger_avg' | 'none' =
    plannedMonthlyIncoming > 0 ? 'planned' : actualMonthlyAvgIncome > 0 ? 'ledger_avg' : 'none';
  const effectiveMonthlyIncoming = incomeBasis === 'planned' ? plannedMonthlyIncoming : actualMonthlyAvgIncome;

  // Load paid-status map for current month so CashflowView supports 1-tap "Mark Paid"
  let paidMap: Record<string, boolean> = {};
  try {
    const rawPaid = getMeta('bill_paid_map');
    if (rawPaid) paidMap = JSON.parse(rawPaid) as Record<string, boolean>;
  } catch {
    paidMap = {};
  }

  // 3. Fixed Monthly Bills = Mortgages + Bill Reminders + Active Subscriptions (strictly deduplicated)
  const fixedBills: Array<{
    id: string;
    billKey: string;
    paidThisMonth: boolean;
    name: string;
    category: string;
    source: 'mortgage' | 'bill' | 'subscription';
    amount: number;
    cadence: string;
    monthlyAmount: number;
    dueDay: number | null;
    autopay: boolean;
    notes: string | null;
  }> = [];

  const seenBillKeys = new Set<string>();

  // 3a. Mortgages (full PITI payment)
  const mortgageHub = computeMortgageHub();
  for (const m of mortgageHub.mortgages) {
    if (m.totalMonthlyPayment <= 0) continue;
    const key = normKey(m.name);
    if (key.length >= 4) seenBillKeys.add(key);
    seenBillKeys.add('mortgage');
    const billKey = `mtg:${m.id}`;
    fixedBills.push({
      id: m.id,
      billKey,
      paidThisMonth: Boolean(paidMap[`${billKey}:${ymNow}`]),
      name: m.name,
      category: 'Housing / Mortgage',
      source: 'mortgage',
      amount: m.totalMonthlyPayment,
      cadence: 'monthly',
      monthlyAmount: m.totalMonthlyPayment,
      dueDay: m.due_day,
      autopay: true,
      notes: `Loan (P&I) $${m.monthlyPI.toFixed(0)} + Escrow $${m.monthlyEscrowTotal.toFixed(0)}`,
    });
  }

  // 3b. Manual Bills (Rent, Utilities, Car Payment, Insurance, Childcare, etc.)
  const reminderRows = db
    .prepare('SELECT * FROM bill_reminders ORDER BY due_day ASC, amount DESC')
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
    notes: string | null;
  }>;

  for (const b of reminderRows) {
    const key = normKey(b.name);
    if ((key.length >= 4 && seenBillKeys.has(key)) || (key.includes('mortgage') && mortgageHub.mortgages.length > 0)) {
      continue;
    }
    if (key.length >= 4) seenBillKeys.add(key);
    const monthlyAmount = round2(normalizeCadenceToMonthly(b.amount, b.cadence, b.due_date));
    const billKey = `manual:${b.id}`;
    fixedBills.push({
      id: b.id,
      billKey,
      paidThisMonth: Boolean(paidMap[`${billKey}:${ymNow}`]),
      name: b.name,
      category: b.category || 'Bills & Utilities',
      source: 'bill',
      amount: round2(b.amount),
      cadence: b.cadence || 'monthly',
      monthlyAmount,
      dueDay: b.due_day,
      autopay: Boolean(b.autopay),
      notes: b.notes,
    });
  }

  // 3c. Active Detected Subscriptions (deduplicated against manual bills & mortgages)
  const recurringHub = computeRecurringSubscriptions();
  for (const sub of recurringHub.subscriptions) {
    const key = normKey(sub.storeName);
    if (key.length >= 4 && seenBillKeys.has(key)) continue;
    let dup = false;
    if (key.length >= 4) {
      for (const k of seenBillKeys) {
        if (k.length >= 4 && (key.includes(k) || k.includes(key))) {
          dup = true;
          break;
        }
      }
    }
    if (dup) continue;
    if (key.length >= 4) seenBillKeys.add(key);
    const parsedDay = Number(sub.nextEstimatedDate?.slice(8, 10));
    const billKey = `sub:${sub.storeName.toLowerCase()}`;
    fixedBills.push({
      id: `sub-${key}`,
      billKey,
      paidThisMonth: Boolean(paidMap[`${billKey}:${ymNow}`]),
      name: sub.storeName,
      category: sub.category || 'Subscriptions',
      source: 'subscription',
      amount: round2(sub.latestAmount),
      cadence: sub.cadence,
      monthlyAmount: round2(sub.monthlyCost),
      dueDay: Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31 ? parsedDay : null,
      autopay: true,
      notes: `Auto-detected (${sub.cadence})`,
    });
  }

  const monthlyFixedBills = round2(fixedBills.reduce((s, b) => s + b.monthlyAmount, 0));

  // 4. Everyday Variable Spend (debits minus refunds, excluding transfers, Card Payment, isolated plans, & tracked fixed bills)
  const spendRows = db
    .prepare(
      `SELECT id, date, amount, direction, store_name, merchant_name, category
       FROM transactions
       WHERE date >= ?
         AND is_isolated = 0
         AND (
           (direction = 'debit' AND category NOT IN ('Transfer', 'Card Payment', 'Credit Card Payment', 'Payment', 'Income'))
           OR (direction = 'credit' AND category = 'Refund')
         )`
    )
    .all(ninetyDaysAgo) as unknown as Array<{
    id: string;
    date: string;
    amount: number;
    direction: string;
    store_name: string;
    merchant_name: string;
    category: string;
  }>;

  const fixedCategorySkip = new Set<string>();
  if (
    fixedBills.some(
      (b) =>
        normKey(b.name).includes('rent') ||
        b.category.toLowerCase().includes('housing') ||
        b.source === 'mortgage'
    )
  ) {
    fixedCategorySkip.add('rent');
    fixedCategorySkip.add('mortgage');
    fixedCategorySkip.add('housing');
  }

  // Category-aware amount match for generic preset bills (e.g. "Auto Insurance" vs "GEICO" transaction in Insurance)
  const fixedBillsByCat = new Map<string, number[]>();
  for (const b of fixedBills) {
    const c = b.category.toLowerCase();
    const arr = fixedBillsByCat.get(c) || [];
    arr.push(b.amount);
    fixedBillsByCat.set(c, arr);
  }

  const varByCat = new Map<string, number>();
  let earliestSpendDate: string | null = null;
  let totalRefunds90 = 0;
  let loggedSpendThisMonth = 0;
  let loggedRefundsThisMonth = 0;

  for (const tx of spendRows) {
    const absAmt = Math.abs(safeNum(tx.amount, 0));
    if (tx.direction === 'credit' && tx.category === 'Refund') {
      totalRefunds90 += absAmt;
      if (tx.date.slice(0, 7) === ymNow) loggedRefundsThisMonth += absAmt;
      continue;
    }

    if (!earliestSpendDate || tx.date < earliestSpendDate) {
      earliestSpendDate = tx.date;
    }
    if (tx.date.slice(0, 7) === ymNow) {
      loggedSpendThisMonth += absAmt;
    }

    const sKey = normKey(tx.store_name || tx.merchant_name);
    const catLower = (tx.category || 'Uncategorized').toLowerCase();
    let isTrackedFixed = false;
    if (fixedCategorySkip.has(catLower)) {
      isTrackedFixed = true;
    } else if (sKey.length >= 4) {
      for (const bk of seenBillKeys) {
        if (bk.length >= 4 && (sKey.includes(bk) || bk.includes(sKey))) {
          isTrackedFixed = true;
          break;
        }
      }
    }
    if (!isTrackedFixed) {
      const catMatches = fixedBillsByCat.get(catLower) || [];
      if (catMatches.some((amt) => amt > 0 && Math.abs(absAmt - amt) / amt <= 0.25)) {
        isTrackedFixed = true;
      }
    }
    if (isTrackedFixed) continue;

    const cat = tx.category || 'Uncategorized';
    varByCat.set(cat, (varByCat.get(cat) || 0) + absAmt);
  }

  const rawVar90 = Array.from(varByCat.values()).reduce((s, v) => s + v, 0);
  const netVar90 = Math.max(0, rawVar90 - totalRefunds90);
  const spendDivisor = elapsedMonthsWithinWindow(earliestSpendDate, now);
  const monthlyVariableSpend = round2(netVar90 / spendDivisor);
  const variableCategories = Array.from(varByCat.entries())
    .map(([category, sum]) => ({
      category,
      monthlyAvg: round2(sum / spendDivisor),
    }))
    .sort((a, b) => b.monthlyAvg - a.monthlyAvg);
  if (totalRefunds90 > 0) {
    variableCategories.push({
      category: 'Refunds & Credits',
      monthlyAvg: -round2(Math.min(rawVar90, totalRefunds90) / spendDivisor),
    });
  }
  loggedSpendThisMonth = Math.max(0, loggedSpendThisMonth - loggedRefundsThisMonth);

  // 5. Retirement monthly contributions: separate pre-tax payroll deferrals (401k/403b/HSA) from post-tax accounts
  //    so total savings rate never double-counts post-tax investing or exceeds 100% by omitting pre-tax from denominator!
  const retHub = computeRetirementHub();
  const monthlyRetirementContrib = retHub.summary.totalMonthlyEmployee;
  const payrollPreTaxDeferrals = round2(
    retHub.plans
      .filter((p) => p.account_type === '401k' || p.account_type === '403b' || p.account_type === 'hsa')
      .reduce((s, p) => s + p.monthlyEmployee, 0)
  );

  const totalMonthlyOutflow = round2(monthlyFixedBills + monthlyVariableSpend);
  const monthlyNetSurplus = round2(effectiveMonthlyIncoming - totalMonthlyOutflow);
  const savingsRatePct =
    effectiveMonthlyIncoming > 0 ? round2((monthlyNetSurplus / effectiveMonthlyIncoming) * 100) : null;
  const totalSavingsRateWithRetirementPct =
    effectiveMonthlyIncoming > 0
      ? round2(
          ((monthlyNetSurplus + payrollPreTaxDeferrals) / (effectiveMonthlyIncoming + payrollPreTaxDeferrals)) * 100
        )
      : null;
  const spendRatioPct =
    effectiveMonthlyIncoming > 0 ? round2((totalMonthlyOutflow / effectiveMonthlyIncoming) * 100) : null;

  return {
    currentMonth: ymNow,
    incomeBasis,
    summary: {
      monthlyIncoming: round2(effectiveMonthlyIncoming),
      plannedMonthlyIncoming,
      actualMonthlyAvgIncome,
      loggedIncomeThisMonth,
      loggedSpendThisMonth: round2(loggedSpendThisMonth),
      monthlyFixedBills,
      monthlyVariableSpend,
      totalMonthlyOutflow,
      monthlyNetSurplus,
      savingsRatePct,
      totalSavingsRateWithRetirementPct,
      spendRatioPct,
      monthlyRetirementContrib,
      monthlyEmployerMatch: retHub.summary.totalMonthlyEmployer,
    },
    incomeSources,
    fixedBills,
    variableCategories,
  };
}

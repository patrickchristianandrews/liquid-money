export interface Account {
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
  statement_day?: number | null;
  due_day?: number | null;
  rewards_json?: string | null;
  currency: string;
  is_liability: number;
  last_synced: string | null;
  tx_count?: number;
}

export interface AmazonItem {
  id: string;
  order_id?: string;
  asin: string | null;
  title: string;
  category: string;
  quantity: number;
  unit_price: number;
  item_total: number;
  product_url: string | null;
}

export interface Transaction {
  id: string;
  account_id: string;
  date: string;
  amount: number;
  direction: 'debit' | 'credit';
  raw_name: string;
  merchant_name: string;
  store_name: string;
  category: string;
  pending: number;
  notes: string | null;
  is_amazon: number;
  is_isolated: number;
  plan_label: string | null;
  plan_total_months: number | null;
  plan_current_month: number | null;
  plan_apr: number | null;
  plan_promo_end: string | null;
  sinking_fund_id: string | null;
  tax_tag: string | null;
  is_ungrouped?: number;
  previous_store_name?: string | null;
  plan_intent?: 'balance_transfer' | 'payment_plan' | null;
  suggestedStores?: Array<{ storeName: string; score: number }>;
  account_name: string;
  account_mask: string | null;
  account_institution: string;
  account_type: string;
  account_color: string;
  matched_order_id: string | null;
  match_confidence: number | null;
  match_type: string | null;
  amazon_items: AmazonItem[];
  fuzzyScore?: number;
  matchedField?: string;
}

export interface StoreGroup {
  storeName: string;
  primaryCategory: string;
  transactionCount: number;
  isolatedCount: number;
  totalDebits: number;
  totalCredits: number;
  netSpend: number;
  avgTicket: number;
  lastDate: string;
  accounts: Array<{ id: string; name: string; mask: string | null; color: string; count: number }>;
  amazonItemsCount: number;
  transactions: Transaction[];
}

export interface InsightItem {
  id: string;
  severity: 'info' | 'positive' | 'warning' | 'alert';
  tag: string;
  title: string;
  summary: string;
  metric?: string;
}

export interface PromoAlert {
  id: string;
  date: string;
  amount: number;
  store_name: string;
  plan_label: string | null;
  plan_total_months: number | null;
  plan_current_month: number | null;
  plan_apr: number | null;
  plan_promo_end: string | null;
  account_name: string;
  account_mask: string | null;
  account_color: string;
  estRemainingBalance: number;
  daysUntilPromoEnd: number | null;
  monthsUntilPromoEnd: number;
  requiredMonthlyToBeatPromo: number;
  deferredInterestRisk: number;
  urgency: 'critical' | 'warning' | 'on_track';
}

export interface PriceCreepAlert {
  storeName: string;
  previousAmount: number;
  latestAmount: number;
  delta: number;
  pctIncrease: number;
  annualImpact: number;
  latestDate: string;
}

export interface RewardsResponse {
  actualRewards: number;
  optimalRewards: number;
  missedRewards: number;
  annualizedMissedRewards: number;
  efficiencyPct: number;
  opportunities: Array<{
    category: string;
    usedCard: string;
    usedRate: number;
    bestCard: string;
    bestCardColor: string;
    bestRate: number;
    spend: number;
    missed: number;
    annualizedMissed: number;
    txCount: number;
  }>;
  cards: Array<{
    id: string;
    name: string;
    mask: string | null;
    color: string;
    spend: number;
    earned: number;
    effectiveRate: number;
    rewards: Record<string, number>;
  }>;
}

export interface StatementCycle {
  id: string;
  name: string;
  mask: string | null;
  color: string;
  balance: number;
  credit_limit: number;
  apr: number | null;
  min_payment: number | null;
  utilization: number;
  statement_day: number | null;
  due_day: number | null;
  nextStatementClose: { date: string; daysUntil: number } | null;
  nextPaymentDue: { date: string; daysUntil: number } | null;
  payBeforeCloseFor30Pct: number;
  payBeforeCloseFor10Pct: number;
}

export interface NetWorthProjectionPoint {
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
}

export interface NetWorthProjection {
  assumptions: {
    avgMonthlyIncome: number;
    avgMonthlySpend: number;
    cashflowSurplus: number;
    sinkingFundMonthly: number;
    estMonthlySavings: number;
    investAnnualRatePct: number;
    cashAnnualRatePct: number;
    otherAnnualRatePct: number;
    weightedDebtApr: number;
    totalMinPayments: number;
    monthlyInvestGrowthNow: number;
    monthlyCashYieldNow: number;
    monthlyDebtInterestNow: number;
    historicalMonthlyVelocity: number;
    mortgageCount: number;
    mortgageBalanceNow: number;
    monthlyMortgagePayment: number;
    monthlyMortgagePrincipalNow: number;
    monthlyMortgageInterestNow: number;
    monthlyOtherDebtPrincipalNow: number;
  };
  milestones: {
    in6Months: number;
    in1Year: number;
    in3Years: number;
    in5Years: number;
    mortgagePrincipal1Y: number;
    mortgagePrincipal5Y: number;
  };
  series: NetWorthProjectionPoint[];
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

export interface BillRemindersSummary {
  overdueCount: number;
  overdueTotal: number;
  dueWithin7DaysCount: number;
  dueWithin7DaysTotal: number;
  dueWithin30DaysCount: number;
  dueWithin30DaysTotal: number;
  paidThisMonthCount: number;
  paidThisMonthTotal: number;
  nextUrgentBill: BillReminderItem | null;
  bills: BillReminderItem[];
}

export interface OverviewResponse {
  hasDemoData?: boolean;
  billReminders?: BillRemindersSummary;
  netWorth: {
    netWorth: number;
    totalAssets: number;
    totalLiabilities: number;
    creditCardDebt: number;
    loansDebt: number;
    totalCreditLimit: number;
    creditUtilization: number;
    liquidCash: number;
    investments: number;
    otherAssets?: number;
    accounts: Account[];
    history: Array<{
      id: string;
      snapshot_date: string;
      total_assets: number;
      total_liabilities: number;
      net_worth: number;
      credit_card_debt: number;
    }>;
    projection?: NetWorthProjection;
  };
  debt: DebtResponse;
  insights: {
    includeIsolated: boolean;
    totalDebits: number;
    totalCredits: number;
    totalSpending: number;
    totalCardPayments: number;
    totalIncome: number;
    isolatedSummary: {
      count: number;
      total: number;
      items: Array<{
        id: string;
        date: string;
        amount: number;
        direction: 'debit' | 'credit';
        store_name: string;
        account_name: string;
        account_mask: string | null;
        account_color: string;
        plan_label: string | null;
        plan_total_months: number | null;
        plan_current_month: number | null;
        plan_apr: number | null;
      }>;
    };
    spendByAccount: Array<{
      accountId: string;
      accountName: string;
      mask: string | null;
      color: string;
      type: string;
      debits: number;
      credits: number;
      net: number;
      count: number;
    }>;
    trueCategories: Array<{ category: string; amount: number; pct: number }>;
    topStores: Array<{
      storeName: string;
      count: number;
      debits: number;
      credits: number;
      total: number;
      avg: number;
    }>;
    recurring: Array<{
      storeName: string;
      amount: number;
      occurrences: number;
      annualEstimate: number;
      lastDate: string;
    }>;
    monthlySpend: Array<{ month: string; debits: number; credits: number; total: number }>;
    cards: InsightItem[];
  };
  promoAlerts: PromoAlert[];
  priceCreep: PriceCreepAlert[];
  rewards: RewardsResponse;
  statementCycles: StatementCycle[];
  cycleAnalytics?: {
    activeCycle: { id: string; name: string; mode: string; start_day: number | null };
    cycles: Array<{ id: string; name: string; is_active: number }>;
    customTargets?: { expectedIncome: number | null; spendBudget: number | null };
    currentPeriod: {
      start: string;
      end: string;
      label: string;
      netSpend: number;
      income: number;
      surplus: number;
      daysElapsed: number;
      daysTotal: number;
      daysRemaining: number;
      pctElapsed: number;
      dailyBurnRate: number;
      projectedEndOfCycleSpend: number;
      projectedCycleIncome?: number;
      projectedIncomePerDay?: number;
      actualIncomePerDay?: number;
      remainingProjectedIncome?: number;
      projectedIncomeSource?: 'custom' | 'historical_avg' | 'logged_income' | 'none';
      cycleBudget?: number;
      budgetSource?: 'custom' | 'category_budgets' | 'projected_income' | 'none';
      categoryBudgetCount?: number;
      budgetedSpendPerDay?: number;
      budgetExpectedToDate?: number;
      currentSpendLeft?: number;
      remainingSpendPerDay?: number;
      dailySpendVsBudget?: number;
      dailySpendVsBudgetPct?: number | null;
      cumulativePaceVariance?: number;
      budgetUsedPct?: number;
      projectedCycleSurplus?: number;
      projectedSurplusPerDay?: number;
    };
    dailyBreakdown?: CycleDailyRow[];
  };
}

export interface DebtResponse {
  totalDebt: number;
  creditCardDebt: number;
  totalCreditLimit: number;
  overallUtilization: number;
  weightedApr: number;
  monthlyInterestBurn: number;
  annualInterestBurn: number;
  creditCards: Array<Account & { utilization: number; monthlyInterest: number }>;
  loans: Account[];
  extraMonthlyPayment: number;
  simulations: {
    baseline: PayoffSim;
    avalanche: PayoffSim;
    snowball: PayoffSim;
    avalancheVsSnowballSavings: number;
    extraPaymentInterestSaved: number;
    monthsSaved: number;
  };
}

export interface PayoffSim {
  strategy: string;
  months: number;
  totalInterest: number;
  totalPaid: number;
  payoffOrder: Array<{ id: string; name: string; paidOffMonth: number }>;
  timeline: Array<{ month: number; remainingDebt: number; cumulativeInterest: number }>;
}

export interface AuthStatus {
  initialized: boolean;
  unlocked: boolean;
  authenticated: boolean;
  csrfToken: string | null;
  inviteRequired?: boolean;
  currentUser: { username: string; displayName: string } | null;
  vaultCount: number;
  vaults: Array<{ username: string; displayName: string; hasPasskey?: boolean; hasPasscode?: boolean; isPasscodeOnly?: boolean }>;
  security: {
    cipher: string;
    kdf: string;
    bindHost: string;
    inviteProtected?: boolean;
    autoLockMinutes: number;
    encryptedSecretsCount: number;
    lockoutRemainingSeconds: number;
  };
}

export function fmtMoney(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-$${formatted}` : `$${formatted}`;
}

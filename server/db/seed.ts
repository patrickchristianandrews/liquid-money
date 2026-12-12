import { getDb, logAudit } from './database.js';
import { normalizeMerchantName } from '../engines/fuzzy.js';
import { reconcileAmazonTransactions, saveAmazonOrders, type ParsedAmazonOrder } from '../engines/amazon.js';

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function daysFromNow(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function monthsAgoEnd(m: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - m);
  return d.toISOString().slice(0, 10);
}

export function seedDemoData(resetExisting = false): {
  accounts: number;
  transactions: number;
  amazonOrders: number;
} {
  const db = getDb();
  const existing = (db.prepare('SELECT COUNT(*) as c FROM accounts').get() as { c: number }).c;
  if (existing > 0 && !resetExisting) {
    return { accounts: 0, transactions: 0, amazonOrders: 0 };
  }

  if (resetExisting) {
    db.exec(`
      DELETE FROM amazon_matches;
      DELETE FROM amazon_items;
      DELETE FROM amazon_orders;
      DELETE FROM transactions;
      DELETE FROM accounts;
      DELETE FROM net_worth_snapshots;
      DELETE FROM merchant_aliases;
      DELETE FROM budgets;
      DELETE FROM sinking_funds;
      DELETE FROM credit_scores;
      DELETE FROM bill_reminders;
      DELETE FROM recurring_overrides;
      DELETE FROM retirement_plans;
      DELETE FROM mortgages;
      DELETE FROM income_sources;
    `);
  }

  const now = new Date().toISOString();

  const accounts = [
    {
      id: 'acct-chase-sapphire',
      provider: 'demo',
      institution: 'Chase',
      name: 'Chase Sapphire Preferred',
      mask: '4821',
      type: 'credit',
      subtype: 'credit card',
      color: '#3b82f6',
      balance: 2840.55,
      credit_limit: 12000,
      apr: 23.49,
      min_payment: 75,
      statement_day: 14,
      due_day: 9,
      rewards_json: JSON.stringify({ Dining: 3, Travel: 3, Subscriptions: 3, Groceries: 1, default: 1 }),
      is_liability: 1,
    },
    {
      id: 'acct-amex-gold',
      provider: 'demo',
      institution: 'American Express',
      name: 'Amex Gold Card',
      mask: '1009',
      type: 'credit',
      subtype: 'credit card',
      color: '#f59e0b',
      balance: 1925.40,
      credit_limit: 10000,
      apr: 26.24,
      min_payment: 55,
      statement_day: 21,
      due_day: 16,
      rewards_json: JSON.stringify({ Dining: 4, Groceries: 4, 'Coffee & Cafes': 4, Travel: 3, default: 1 }),
      is_liability: 1,
    },
    {
      id: 'acct-capone-savor',
      provider: 'demo',
      institution: 'Capital One',
      name: 'Capital One Savor',
      mask: '7734',
      type: 'credit',
      subtype: 'credit card',
      color: '#ec4899',
      balance: 2150.00,
      credit_limit: 5500,
      apr: 28.99,
      min_payment: 65,
      statement_day: 18,
      due_day: 12,
      rewards_json: JSON.stringify({ Dining: 3, Entertainment: 3, Subscriptions: 3, Groceries: 3, default: 1 }),
      is_liability: 1,
    },
    {
      id: 'acct-citi-custom',
      provider: 'demo',
      institution: 'Citi',
      name: 'Citi Double Cash',
      mask: '9210',
      type: 'credit',
      subtype: 'credit card',
      color: '#06b6d4',
      balance: 685.20,
      credit_limit: 8000,
      apr: 19.99,
      min_payment: 35,
      statement_day: 25,
      due_day: 20,
      rewards_json: JSON.stringify({ default: 2 }),
      is_liability: 1,
    },
    {
      id: 'acct-auto-loan',
      provider: 'manual',
      institution: 'Ally Financial',
      name: 'Auto Loan — Honda CR-V',
      mask: '2041',
      type: 'loan',
      subtype: 'auto',
      color: '#ef4444',
      balance: 11420.00,
      credit_limit: null,
      apr: 5.49,
      min_payment: 385,
      statement_day: null,
      due_day: 1,
      rewards_json: null,
      is_liability: 1,
    },
    {
      id: 'acct-chase-checking',
      provider: 'demo',
      institution: 'Chase',
      name: 'Chase Total Checking',
      mask: '3102',
      type: 'depository',
      subtype: 'checking',
      color: '#10b981',
      balance: 6840.25,
      credit_limit: null,
      apr: null,
      min_payment: null,
      statement_day: null,
      due_day: null,
      rewards_json: null,
      is_liability: 0,
    },
    {
      id: 'acct-marcus-hysa',
      provider: 'demo',
      institution: 'Goldman Sachs Marcus',
      name: 'Marcus High-Yield Savings',
      mask: '8840',
      type: 'depository',
      subtype: 'savings',
      color: '#14b8a6',
      balance: 18500.00,
      credit_limit: null,
      apr: null,
      min_payment: null,
      statement_day: null,
      due_day: null,
      rewards_json: null,
      is_liability: 0,
    },
    {
      id: 'acct-fidelity-brokerage',
      provider: 'manual',
      institution: 'Fidelity',
      name: 'Fidelity Individual Brokerage',
      mask: '5512',
      type: 'investment',
      subtype: 'brokerage',
      color: '#8b5cf6',
      balance: 34250.00,
      credit_limit: null,
      apr: null,
      min_payment: null,
      statement_day: null,
      due_day: null,
      rewards_json: null,
      is_liability: 0,
    },
    {
      id: 'acct-vanguard-401k',
      provider: 'manual',
      institution: 'Vanguard',
      name: 'Vanguard 401(k) Retirement',
      mask: '6019',
      type: 'retirement',
      subtype: '401k',
      color: '#6366f1',
      balance: 72400.00,
      credit_limit: null,
      apr: null,
      min_payment: null,
      statement_day: null,
      due_day: null,
      rewards_json: null,
      is_liability: 0,
    },
  ];

  const insAcct = db.prepare(`
    INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, statement_day, due_day, rewards_json, currency, is_liability, last_synced, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
  `);
  for (const a of accounts) {
    insAcct.run(
      a.id,
      a.provider,
      a.institution,
      a.name,
      a.mask,
      a.type,
      a.subtype,
      a.color,
      a.balance,
      a.credit_limit,
      a.apr,
      a.min_payment,
      a.statement_day,
      a.due_day,
      a.rewards_json,
      a.is_liability,
      now,
      now
    );
  }

  // Sinking Funds linked to planned/isolated purchases
  const funds = [
    {
      id: 'sf-tech',
      name: 'Tech & Workstation Upgrade',
      target_amount: 2500,
      current_saved: 1950,
      monthly_contribution: 175,
      target_date: daysFromNow(120),
      color: '#6366f1',
      notes: 'Covers planned laptop/monitor upgrades',
    },
    {
      id: 'sf-travel',
      name: 'Annual Travel & Holidays',
      target_amount: 3000,
      current_saved: 2100,
      monthly_contribution: 250,
      target_date: daysFromNow(180),
      color: '#10b981',
      notes: 'Flights, hotels, and holiday trips',
    },
    {
      id: 'sf-home',
      name: 'Home Furnishings & Maintenance',
      target_amount: 2000,
      current_saved: 900,
      monthly_contribution: 200,
      target_date: daysFromNow(150),
      color: '#f59e0b',
      notes: 'Office desk, furniture, and repairs',
    },
  ];
  const insFund = db.prepare(`
    INSERT INTO sinking_funds (id, name, target_amount, current_saved, monthly_contribution, target_date, color, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const f of funds) {
    insFund.run(f.id, f.name, f.target_amount, f.current_saved, f.monthly_contribution, f.target_date, f.color, f.notes, now);
  }

  // Category Budgets (monthly limits)
  const budgets = [
    { category: 'Groceries', monthly_limit: 550 },
    { category: 'Dining', monthly_limit: 300 },
    { category: 'Electronics', monthly_limit: 250 },
    { category: 'Household Supplies', monthly_limit: 180 },
    { category: 'Subscriptions', monthly_limit: 120 },
    { category: 'Coffee & Cafes', monthly_limit: 60 },
  ];
  const insBudget = db.prepare(
    'INSERT INTO budgets (id, category, monthly_limit, updated_at) VALUES (?, ?, ?, ?)'
  );
  budgets.forEach((b, i) => insBudget.run(`bgt-${i + 1}`, b.category, b.monthly_limit, now));

  interface SeedTx {
    accountId: string;
    daysBack: number;
    amount: number;
    direction?: 'debit' | 'credit';
    rawName: string;
    overrideStore?: string;
    overrideCategory?: string;
    pending?: number;
    isIsolated?: number;
    planLabel?: string;
    planTotalMonths?: number;
    planCurrentMonth?: number;
    planApr?: number;
    planPromoEnd?: string;
    sinkingFundId?: string;
    taxTag?: string;
    planIntent?: 'balance_transfer' | 'payment_plan';
    notes?: string;
  }

  const rawTxs: SeedTx[] = [
    // Amazon charges (incl. split shipment & refund credit)
    { accountId: 'acct-chase-sapphire', daysBack: 2, amount: 348.72, rawName: 'AMZN MKTP US*2R4K918A1 AMZN.COM/BILL WA', taxTag: 'Work Reimbursable', planIntent: 'payment_plan', notes: 'Noise-canceling headphones + charger for WFH' },
    { accountId: 'acct-chase-sapphire', daysBack: 5, amount: 64.93, rawName: 'AMAZON.COM*8T2M110P2 SEATTLE WA' },
    { accountId: 'acct-chase-sapphire', daysBack: 6, amount: 46.51, rawName: 'AMZN MKTP US*8T2M110P9 SEATTLE WA' },
    { accountId: 'acct-amex-gold', daysBack: 11, amount: 88.45, rawName: 'AMZN MKTP US*9Q7B442L1', taxTag: 'HSA / Medical' },
    { accountId: 'acct-chase-sapphire', daysBack: 14, amount: 44.99, direction: 'credit', rawName: 'AMZN MKTP US*RETURN REFUND', notes: 'Returned defective USB-C hub' },
    { accountId: 'acct-citi-custom', daysBack: 19, amount: 127.84, rawName: 'AMAZON.COM*5K1P338W0 AMZN.COM/BILL', taxTag: 'Tax Deductible', notes: 'Mechanical keyboard & office supplies' },
    { accountId: 'acct-chase-sapphire', daysBack: 28, amount: 52.18, rawName: 'AMZN MKTP US*3J9C774X2' },
    { accountId: 'acct-amex-gold', daysBack: 41, amount: 174.60, rawName: 'AMZN MKTP US*1W6N209Z8' },
    { accountId: 'acct-citi-custom', daysBack: 3, amount: 29.40, rawName: 'AMZN MKTP US*PENDING442', pending: 1 },

    // Isolated / Planned Purchases with 0% APR Promo End Dates & Sinking Fund links!
    {
      accountId: 'acct-chase-sapphire',
      daysBack: 8,
      amount: 1899.00,
      rawName: 'APPLE STORE #R042 ONLINE',
      overrideStore: 'Apple Store',
      overrideCategory: 'Electronics',
      isIsolated: 1,
      planLabel: '0% APR 12-Mo Payment Plan — MacBook Pro',
      planTotalMonths: 12,
      planCurrentMonth: 3,
      planApr: 0,
      planPromoEnd: daysFromNow(270),
      sinkingFundId: 'sf-tech',
      taxTag: 'Tax Deductible',
      notes: 'Planned workstation upgrade on 0% Chase Pay Over Time',
    },
    {
      accountId: 'acct-capone-savor',
      daysBack: 22,
      amount: 1240.00,
      rawName: 'WEST ELM ONLINE FURNISHINGS',
      overrideStore: 'West Elm',
      overrideCategory: 'Household Supplies',
      isIsolated: 1,
      planLabel: '6-Mo 0% Promo Plan — Home Office Desk & Chair',
      planTotalMonths: 6,
      planCurrentMonth: 5,
      planApr: 0,
      planPromoEnd: daysFromNow(34), // Urgent promo countdown!
      sinkingFundId: 'sf-home',
      planIntent: 'balance_transfer',
      notes: 'Pay off before promo expires to avoid deferred interest',
    },
    {
      accountId: 'acct-amex-gold',
      daysBack: 35,
      amount: 780.00,
      rawName: 'DELTA AIR LINES 0062319842',
      overrideStore: 'Delta Air Lines',
      overrideCategory: 'Travel',
      isIsolated: 1,
      planLabel: 'Planned Holiday Flight — Travel Sinking Fund',
      planTotalMonths: 3,
      planCurrentMonth: 2,
      planApr: 0,
      planPromoEnd: daysFromNow(75),
      sinkingFundId: 'sf-travel',
      notes: 'Funded from dedicated travel sinking fund',
    },

    // Coffee & Cafes (mix of cards so Rewards Optimizer finds missed points!)
    { accountId: 'acct-amex-gold', daysBack: 1, amount: 7.45, rawName: 'STARBUCKS STORE 04821 SEATTLE WA' },
    { accountId: 'acct-amex-gold', daysBack: 4, amount: 6.85, rawName: 'SBUX MOBILE ORDER #9921' },
    { accountId: 'acct-capone-savor', daysBack: 9, amount: 8.15, rawName: 'STARBUCKS CORP 11023' },
    { accountId: 'acct-amex-gold', daysBack: 16, amount: 7.20, rawName: 'STARBUCKS STORE 04821 SEATTLE WA' },
    { accountId: 'acct-chase-sapphire', daysBack: 7, amount: 9.50, rawName: 'SQ *BLUE BOTTLE COFFEE' },
    { accountId: 'acct-chase-sapphire', daysBack: 21, amount: 11.25, rawName: 'TST* BLUE BOTTLE CAFE' },

    // Groceries (intentional card mix so Rewards Optimizer surfaces real savings!)
    { accountId: 'acct-amex-gold', daysBack: 2, amount: 142.38, rawName: 'WHOLEFDS MKT 10293' },
    { accountId: 'acct-chase-sapphire', daysBack: 10, amount: 118.64, rawName: 'WHOLE FOODS MARKET #10293' }, // 1% on Sapphire vs 4% on Amex Gold!
    { accountId: 'acct-amex-gold', daysBack: 24, amount: 156.12, rawName: 'WHOLEFDS MKT 10293' },
    { accountId: 'acct-capone-savor', daysBack: 6, amount: 78.42, rawName: "TRADER JOE'S #112" },
    { accountId: 'acct-capone-savor', daysBack: 18, amount: 84.90, rawName: 'TRADER JOES #045' },
    { accountId: 'acct-citi-custom', daysBack: 13, amount: 214.50, rawName: 'COSTCO WHSE #0412' },
    { accountId: 'acct-citi-custom', daysBack: 43, amount: 196.80, rawName: 'COSTCO WHSE #0412' },

    // Fuzzy store variants + Dining + Split w/ Partner
    { accountId: 'acct-capone-savor', daysBack: 5, amount: 34.50, rawName: 'TST* JOE PIZZA BROADWAY', overrideStore: "Joe's Pizza", taxTag: 'Split w/ Partner' },
    { accountId: 'acct-amex-gold', daysBack: 17, amount: 28.00, rawName: 'JOES PIZZA NYC #2', overrideStore: 'Joes Pizza' },
    { accountId: 'acct-chase-sapphire', daysBack: 12, amount: 62.40, rawName: 'SWEETGREEN #0412', overrideStore: 'Sweetgreen' },
    { accountId: 'acct-amex-gold', daysBack: 26, amount: 19.85, rawName: 'SWEETGRN MOBILE ORDER', overrideStore: 'Sweetgrn' },
    { accountId: 'acct-chase-sapphire', daysBack: 15, amount: 48.90, rawName: 'CHIPOTLE ONLINE 2219' },
    { accountId: 'acct-capone-savor', daysBack: 29, amount: 24.15, rawName: 'CHIPOTLE 1842' },
    { accountId: 'acct-capone-savor', daysBack: 9, amount: 54.30, rawName: 'DOORDASH*THAI VILLA', taxTag: 'Split w/ Partner' },
    { accountId: 'acct-amex-gold', daysBack: 20, amount: 42.75, rawName: 'UBER *EATS PENDING' },
    { accountId: 'acct-amex-gold', daysBack: 20, amount: 42.75, rawName: 'UBER *EATS', pending: 0 },

    // Multi-Retailer Receipt Target charge + return credit + statement credits
    { accountId: 'acct-amex-gold', daysBack: 10, amount: 10.00, direction: 'credit', rawName: 'AMEX DINING STATEMENT CREDIT', overrideStore: 'American Express', overrideCategory: 'Rewards & Credits', notes: 'Monthly Gold Dining Credit' },
    { accountId: 'acct-capone-savor', daysBack: 16, amount: 32.50, direction: 'credit', rawName: 'TARGET 00018244 RETURN', overrideStore: 'Target', overrideCategory: 'Shopping', notes: 'Returned kitchen lamp' },
    { accountId: 'acct-capone-savor', daysBack: 23, amount: 89.40, rawName: 'TARGET 00018244' }, // Matched to Target itemized receipt below!
    { accountId: 'acct-citi-custom', daysBack: 27, amount: 25.00, direction: 'credit', rawName: 'CITI CASHBACK STATEMENT CREDIT', overrideStore: 'Citi Rewards', overrideCategory: 'Rewards & Credits' },

    // Subscriptions (Netflix intentionally shows a $19.99 -> $22.99 price creep!)
    { accountId: 'acct-chase-sapphire', daysBack: 4, amount: 22.99, rawName: 'NETFLIX.COM' },
    { accountId: 'acct-chase-sapphire', daysBack: 34, amount: 22.99, rawName: 'NETFLIX.COM' },
    { accountId: 'acct-chase-sapphire', daysBack: 64, amount: 19.99, rawName: 'NETFLIX.COM' },
    { accountId: 'acct-capone-savor', daysBack: 8, amount: 11.99, rawName: 'SPOTIFY USA' },
    { accountId: 'acct-capone-savor', daysBack: 38, amount: 11.99, rawName: 'SPOTIFY USA' },
    { accountId: 'acct-capone-savor', daysBack: 68, amount: 10.99, rawName: 'SPOTIFY USA' },
    { accountId: 'acct-citi-custom', daysBack: 11, amount: 89.00, rawName: 'ORANGETHEORY FITNESS #219', overrideStore: 'Orangetheory Fitness', overrideCategory: 'Health & Fitness' },
    { accountId: 'acct-citi-custom', daysBack: 41, amount: 89.00, rawName: 'ORANGETHEORY FITNESS #219', overrideStore: 'Orangetheory Fitness', overrideCategory: 'Health & Fitness' },
    { accountId: 'acct-chase-sapphire', daysBack: 14, amount: 14.99, rawName: 'APPLE.COM/BILL ICLOUD+' },
    { accountId: 'acct-chase-sapphire', daysBack: 44, amount: 14.99, rawName: 'APPLE.COM/BILL ICLOUD+' },
    { accountId: 'acct-citi-custom', daysBack: 7, amount: 84.99, rawName: 'COMCAST XFINITY INTERNET', overrideStore: 'Xfinity Internet', overrideCategory: 'Utilities', taxTag: 'Work Reimbursable' },
    { accountId: 'acct-citi-custom', daysBack: 37, amount: 84.99, rawName: 'COMCAST XFINITY INTERNET', overrideStore: 'Xfinity Internet', overrideCategory: 'Utilities', taxTag: 'Work Reimbursable' },

    // Transportation
    { accountId: 'acct-citi-custom', daysBack: 6, amount: 52.40, rawName: 'SHELL OIL 57442910' },
    { accountId: 'acct-citi-custom', daysBack: 25, amount: 49.80, rawName: 'SHELL OIL 57442910' },
    { accountId: 'acct-chase-sapphire', daysBack: 12, amount: 31.60, rawName: 'UBER *TRIP HELP.UBER.COM', taxTag: 'Work Reimbursable' },
    { accountId: 'acct-chase-sapphire', daysBack: 31, amount: 28.90, rawName: 'UBER *TRIP HELP.UBER.COM' },

    // Income & CC Payments
    { accountId: 'acct-chase-checking', daysBack: 3, amount: 3850.00, direction: 'credit', rawName: 'DIRECT DEPOSIT — EMPLOYER PAYROLL', overrideStore: 'Employer Payroll', overrideCategory: 'Income' },
    { accountId: 'acct-chase-checking', daysBack: 17, amount: 3850.00, direction: 'credit', rawName: 'DIRECT DEPOSIT — EMPLOYER PAYROLL', overrideStore: 'Employer Payroll', overrideCategory: 'Income' },
    { accountId: 'acct-chase-sapphire', daysBack: 15, amount: 1200.00, direction: 'credit', rawName: 'PAYMENT THANK YOU — AUTOPAY', overrideStore: 'Chase Autopay', overrideCategory: 'Card Payment' },
    { accountId: 'acct-amex-gold', daysBack: 18, amount: 950.00, direction: 'credit', rawName: 'ONLINE PAYMENT - THANK YOU', overrideStore: 'Amex Autopay', overrideCategory: 'Card Payment' },
  ];

  const insTx = db.prepare(`
    INSERT INTO transactions (id, account_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, is_isolated, plan_label, plan_total_months, plan_current_month, plan_apr, plan_promo_end, sinking_fund_id, tax_tag, plan_intent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  rawTxs.forEach((t, idx) => {
    const norm = normalizeMerchantName(t.rawName);
    insTx.run(
      `demo-tx-${String(idx + 1).padStart(3, '0')}`,
      t.accountId,
      daysAgo(t.daysBack),
      t.amount,
      t.direction || 'debit',
      t.rawName,
      t.overrideStore || norm.storeName,
      t.overrideStore || norm.storeName,
      t.overrideCategory || norm.suggestedCategory,
      t.pending ?? 0,
      t.notes ?? null,
      norm.isAmazon ? 1 : 0,
      t.isIsolated ?? 0,
      t.planLabel ?? null,
      t.planTotalMonths ?? null,
      t.planCurrentMonth ?? null,
      t.planApr ?? null,
      t.planPromoEnd ?? null,
      t.sinkingFundId ?? null,
      t.taxTag ?? null,
      t.planIntent ?? null,
      now
    );
  });

  // Amazon + Multi-Retailer (Target) Orders
  const demoOrders: ParsedAmazonOrder[] = [
    {
      order_id: '114-8829104-7731209',
      retailer: 'Amazon',
      order_date: daysAgo(3),
      ship_date: daysAgo(2),
      subtotal: 322.89,
      tax: 25.83,
      shipping: 0,
      total_amount: 348.72,
      payment_last4: '4821',
      status: 'Delivered',
      items: [
        {
          asin: 'B09XS7JWHH',
          title: 'Sony WH-1000XM5 Wireless Noise Canceling Headphones (Black)',
          category: 'Electronics',
          quantity: 1,
          unit_price: 298.00,
          item_total: 298.00,
          product_url: 'https://www.amazon.com/dp/B09XS7JWHH',
        },
        {
          asin: 'B09C5RG6KV',
          title: 'Anker 735 Nano II 65W USB-C GaN Fast Charger',
          category: 'Electronics',
          quantity: 1,
          unit_price: 24.89,
          item_total: 24.89,
          product_url: 'https://www.amazon.com/dp/B09C5RG6KV',
        },
      ],
    },
    {
      order_id: '113-4492018-5519082',
      retailer: 'Amazon',
      order_date: daysAgo(7),
      ship_date: daysAgo(5),
      subtotal: 103.18,
      tax: 8.26,
      shipping: 0,
      total_amount: 111.44,
      payment_last4: '4821',
      status: 'Delivered (2 Shipments)',
      items: [
        {
          asin: 'B084DWG2VQ',
          title: 'Bounty Quick-Size Paper Towels (16 Family Rolls)',
          category: 'Household Supplies',
          quantity: 1,
          unit_price: 43.06,
          item_total: 43.06,
          product_url: 'https://www.amazon.com/dp/B084DWG2VQ',
        },
        {
          asin: 'B07VGRJDFY',
          title: 'Lavazza Super Crema Whole Bean Coffee (2.2 lb, 2-Pack)',
          category: 'Groceries & Pantry',
          quantity: 2,
          unit_price: 30.06,
          item_total: 60.12,
          product_url: 'https://www.amazon.com/dp/B07VGRJDFY',
        },
      ],
    },
    {
      order_id: '112-9014552-3381410',
      retailer: 'Amazon',
      order_date: daysAgo(12),
      ship_date: daysAgo(11),
      subtotal: 81.90,
      tax: 6.55,
      shipping: 0,
      total_amount: 88.45,
      payment_last4: '1009',
      status: 'Delivered',
      items: [
        {
          asin: 'B07YNK6J6Y',
          title: 'Optimum Nutrition Gold Standard 100% Whey Protein (5 lb)',
          category: 'Health & Personal Care',
          quantity: 1,
          unit_price: 62.95,
          item_total: 62.95,
          product_url: 'https://www.amazon.com/dp/B07YNK6J6Y',
        },
        {
          asin: 'B000GG2I9O',
          title: 'CeraVe Daily Moisturizing Lotion (19 fl oz)',
          category: 'Health & Personal Care',
          quantity: 1,
          unit_price: 18.95,
          item_total: 18.95,
          product_url: 'https://www.amazon.com/dp/B000GG2I9O',
        },
      ],
    },
    {
      order_id: '111-6632019-9045123',
      retailer: 'Amazon',
      order_date: daysAgo(20),
      ship_date: daysAgo(19),
      subtotal: 118.37,
      tax: 9.47,
      shipping: 0,
      total_amount: 127.84,
      payment_last4: '9210',
      status: 'Delivered',
      items: [
        {
          asin: 'B07S829LBX',
          title: 'Keychron K2 Mechanical Keyboard (Wireless, Brown Switches)',
          category: 'Electronics',
          quantity: 1,
          unit_price: 89.99,
          item_total: 89.99,
          product_url: 'https://www.amazon.com/dp/B07S829LBX',
        },
        {
          asin: 'B014P3V6A8',
          title: 'The Psychology of Money (Hardcover) + Moleskine Notebook',
          category: 'Books & Office',
          quantity: 1,
          unit_price: 28.38,
          item_total: 28.38,
          product_url: 'https://www.amazon.com/dp/B014P3V6A8',
        },
      ],
    },
    {
      order_id: '114-2287109-1182904',
      retailer: 'Amazon',
      order_date: daysAgo(29),
      ship_date: daysAgo(28),
      subtotal: 48.31,
      tax: 3.87,
      shipping: 0,
      total_amount: 52.18,
      payment_last4: '4821',
      status: 'Delivered',
      items: [
        {
          asin: 'B0756CYWWD',
          title: 'Purina Pro Plan Dry Dog Food (18 lb Bag)',
          category: 'Pet Supplies',
          quantity: 1,
          unit_price: 48.31,
          item_total: 48.31,
          product_url: 'https://www.amazon.com/dp/B0756CYWWD',
        },
      ],
    },
    {
      order_id: '112-7741008-6629183',
      retailer: 'Amazon',
      order_date: daysAgo(42),
      ship_date: daysAgo(41),
      subtotal: 161.67,
      tax: 12.93,
      shipping: 0,
      total_amount: 174.60,
      payment_last4: '1009',
      status: 'Delivered',
      items: [
        {
          asin: 'B08J5F3G18',
          title: 'LEVOIT Core 300 HEPA Air Purifier + 2 Replacement Filters',
          category: 'Household Supplies',
          quantity: 1,
          unit_price: 129.99,
          item_total: 129.99,
          product_url: 'https://www.amazon.com/dp/B08J5F3G18',
        },
        {
          asin: 'B07H8QMZWV',
          title: 'Hydro Flask 32 oz Wide Mouth Insulated Water Bottle',
          category: 'Fitness & Outdoors',
          quantity: 1,
          unit_price: 31.68,
          item_total: 31.68,
          product_url: 'https://www.amazon.com/dp/B07H8QMZWV',
        },
      ],
    },
    {
      // Multi-retailer Target receipt unpacking!
      order_id: 'TGT-00018244-9921',
      retailer: 'Target',
      order_date: daysAgo(23),
      ship_date: daysAgo(23),
      subtotal: 82.78,
      tax: 6.62,
      shipping: 0,
      total_amount: 89.40,
      payment_last4: '7734',
      status: 'In-Store Receipt',
      items: [
        {
          asin: null,
          title: 'Tide Pods Laundry Detergent (81 ct) + Dish Soap',
          category: 'Household Supplies',
          quantity: 1,
          unit_price: 29.88,
          item_total: 29.88,
          product_url: null,
        },
        {
          asin: null,
          title: 'Threshold Ceramic Kitchen Lamp (Returned Later)',
          category: 'Household Supplies',
          quantity: 1,
          unit_price: 30.10,
          item_total: 30.10,
          product_url: null,
        },
        {
          asin: null,
          title: 'Good & Gather Organic Groceries & Sparkling Water',
          category: 'Groceries & Pantry',
          quantity: 1,
          unit_price: 22.80,
          item_total: 22.80,
          product_url: null,
        },
      ],
    },
  ];

  saveAmazonOrders(demoOrders, 'demo');
  reconcileAmazonTransactions();

  const snapshots = [
    { m: 5, assets: 118400, liab: 22900, cc: 9850 },
    { m: 4, assets: 121200, liab: 21800, cc: 9120 },
    { m: 3, assets: 124650, liab: 21150, cc: 8740 },
    { m: 2, assets: 126900, liab: 20200, cc: 8290 },
    { m: 1, assets: 129500, liab: 19650, cc: 7980 },
    { m: 0, assets: 131990.25, liab: 19021.15, cc: 7601.15 },
  ];
  const insSnap = db.prepare(`
    INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  snapshots.forEach((s, i) => {
    insSnap.run(
      `snap-demo-${i + 1}`,
      monthsAgoEnd(s.m),
      s.assets,
      s.liab,
      Number((s.assets - s.liab).toFixed(2)),
      s.cc,
      now
    );
  });

  // Sample 3-Bureau Free Credit Score History
  const demoScores = [
    { m: 3, bureau: 'Experian', model: 'FICO 8', score: 718, source: 'Experian Free' },
    { m: 2, bureau: 'Experian', model: 'FICO 8', score: 729, source: 'Experian Free' },
    { m: 1, bureau: 'Experian', model: 'FICO 8', score: 738, source: 'Experian Free' },
    { m: 0, bureau: 'Experian', model: 'FICO 8', score: 748, source: 'Experian Free' },
    { m: 1, bureau: 'TransUnion', model: 'VantageScore 3.0', score: 744, source: 'Credit Karma' },
    { m: 0, bureau: 'TransUnion', model: 'VantageScore 3.0', score: 754, source: 'Credit Karma' },
    { m: 0, bureau: 'Equifax', model: 'VantageScore 3.0', score: 742, source: 'myEquifax' },
  ];
  const insScore = db.prepare(`
    INSERT INTO credit_scores (id, score, bureau, model, source, recorded_date, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
  `);
  demoScores.forEach((cs, i) => {
    insScore.run(`cs-demo-${i + 1}`, cs.score, cs.bureau, cs.model, cs.source, monthsAgoEnd(cs.m), now);
  });

  logAudit('DEMO_SEEDED', `Loaded ${accounts.length} accounts, ${rawTxs.length} transactions, ${demoOrders.length} multi-retailer orders, ${budgets.length} budgets & ${funds.length} sinking funds`);
  return {
    accounts: accounts.length,
    transactions: rawTxs.length,
    amazonOrders: demoOrders.length,
  };
}

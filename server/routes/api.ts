import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb, logAudit, openVaultDb, setMeta, vaultContext } from '../db/database.js';
import {
  changePassphrase,
  getGlobalAuthStatus,
  getMasterKey,
  getVaultSecurityInfo,
  lockVault,
  registerBiometricPasskey,
  removeVaultPasscode,
  requireAuth,
  setAutoLockMinutes,
  setVaultPasscode,
  setupVault,
  unlockVault,
  unlockVaultWithPasscode,
  unlockVaultWithPasskey,
} from '../security/auth.js';
import { decryptJson, encryptJson } from '../security/crypto.js';
import { seedDemoData } from '../db/seed.js';
import { computeDebtAnalytics, computeInsights, computeNetWorthSummary } from '../engines/insights.js';
import {
  buildTaxCsv,
  computeAffordabilityAnalysis,
  computeBillReminders,
  computeBudgetsAndFunds,
  computeCreditScoreHub,
  computePromoAlerts,
  computeRecurringSubscriptions,
  computeRewardsOptimization,
  computeStatementCycles,
  computeTaxReport,
  detectPriceCreep,
  loadTaxTables,
  saveTaxSettings,
  saveUpdatedTaxTables,
  toggleBillReminderPaid,
} from '../engines/advanced.js';
import {
  computeCycleAnalytics,
  computeTransferAndPlanAdvisor,
  saveCycleTargets,
} from '../engines/cyclesAndPlans.js';
import {
  calculateStandardMonthlyPI,
  computeCashflowHub,
  computeMortgageHub,
  computeRetirementHub,
  deleteIncomeSource,
  deleteMortgage,
  deleteRetirementPlan,
  monthsBetweenNowAndMaturity,
  simulateMortgageAmortization,
  upsertIncomeSource,
  upsertMortgage,
  upsertRetirementPlan,
} from '../engines/wealthAndCashflow.js';
import { runScheduledTasksForActiveVault } from '../engines/scheduler.js';
import {
  compositeFuzzyScore,
  findPotentialDuplicates,
  findStoreMergeSuggestions,
  normalizeMerchantName,
  type MerchantAlias,
} from '../engines/fuzzy.js';
import {
  parseAmazonContent,
  reconcileAmazonTransactions,
  saveAmazonOrders,
} from '../engines/amazon.js';
import {
  createPlaidLinkToken,
  createPlaidSandboxQuickLink,
  exchangePlaidPublicToken,
  getPlaidConfig,
  savePlaidConfig,
  syncAllPlaidItems,
} from '../connectors/plaid.js';
import { claimSimpleFinToken, syncAllSimpleFin } from '../connectors/simplefin.js';
import {
  getTellerConfig,
  saveTellerConfig,
  saveTellerEnrollmentAndSync,
  syncAllTellerItems,
} from '../connectors/teller.js';
import { importSmartBankText, importStatementTransactions } from '../connectors/statement.js';

export const apiRouter = Router();

interface EnrichedTxRow {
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
  is_ungrouped: number;
  previous_store_name: string | null;
  plan_intent: 'balance_transfer' | 'payment_plan' | null;
  account_name: string;
  account_mask: string | null;
  account_institution: string;
  account_type: string;
  account_color: string;
  matched_order_id: string | null;
  match_confidence: number | null;
  match_type: string | null;
  amazon_items?: Array<{
    id: string;
    asin: string | null;
    title: string;
    category: string;
    quantity: number;
    unit_price: number;
    item_total: number;
    product_url: string | null;
  }>;
}

function getAllEnrichedTransactions(): EnrichedTxRow[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT t.*,
             a.name as account_name,
             a.mask as account_mask,
             a.institution as account_institution,
             a.type as account_type,
             a.color as account_color,
             m.order_id as matched_order_id,
             m.confidence as match_confidence,
             m.match_type as match_type
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN amazon_matches m ON m.transaction_id = t.id
      ORDER BY t.date DESC, t.created_at DESC
    `)
    .all() as unknown as EnrichedTxRow[];

  const allItems = db.prepare('SELECT * FROM amazon_items').all() as unknown as Array<{
    id: string;
    order_id: string;
    asin: string | null;
    title: string;
    category: string;
    quantity: number;
    unit_price: number;
    item_total: number;
    product_url: string | null;
  }>;

  const byOrder = new Map<string, typeof allItems>();
  for (const it of allItems) {
    const arr = byOrder.get(it.order_id) || [];
    arr.push(it);
    byOrder.set(it.order_id, arr);
  }

  for (const r of rows) {
    r.amazon_items = r.matched_order_id ? byOrder.get(r.matched_order_id) || [] : [];
  }
  return rows;
}

// ---------- MULTI-USER AUTH / VAULT ENDPOINTS ----------

apiRouter.get('/auth/status', (req, res) => {
  res.json(getGlobalAuthStatus(req));
});

apiRouter.post('/auth/setup', (req, res) => {
  try {
    const {
      username = 'personal',
      displayName,
      passphrase = '',
      passcode,
      usePasscodeOnly = false,
      inviteCode,
      loadDemo = true,
    } = req.body as {
      username?: string;
      displayName?: string;
      passphrase?: string;
      passcode?: string;
      usePasscodeOnly?: boolean;
      inviteCode?: string;
      loadDemo?: boolean;
    };
    const created = setupVault({ username, displayName, passphrase, passcode, usePasscodeOnly, inviteCode }, res);
    let demoStats = null;
    if (loadDemo) {
      const db = openVaultDb(created.dbFile);
      demoStats = vaultContext.run(
        { username: created.username, db, masterKey: created.masterKey },
        () => seedDemoData(false)
      );
    }
    res.json({ ok: true, csrfToken: created.csrfToken, username: created.username, demoStats });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/auth/unlock', (req, res) => {
  try {
    const { username = '', passphrase = '' } = req.body as {
      username?: string;
      passphrase?: string;
    };
    const result = unlockVault({ username, passphrase }, res);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

apiRouter.post('/auth/passcode-unlock', (req, res) => {
  try {
    const { username = '', passcode = '' } = req.body as {
      username?: string;
      passcode?: string;
    };
    const result = unlockVaultWithPasscode({ username, passcode }, res);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

apiRouter.post('/auth/passkey-unlock', (req, res) => {
  try {
    const { username = '', credentialId = '', deviceUnlockSecret = '' } = req.body as {
      username?: string;
      credentialId?: string;
      deviceUnlockSecret?: string;
    };
    const result = unlockVaultWithPasskey({ username, credentialId, deviceUnlockSecret }, res);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

apiRouter.post('/auth/lock', (req, res) => {
  lockVault(req, res);
  res.json({ ok: true });
});

// All routes below are isolated per-user via AsyncLocalStorage vaultContext
apiRouter.use(requireAuth);

// ---------- SECURITY, PASSKEYS & ENCRYPTED BACKUPS ----------

apiRouter.get('/security', (_req, res) => {
  const db = getDb();
  const secrets = db
    .prepare('SELECT id, provider, label, created_at, updated_at FROM vault_secrets ORDER BY updated_at DESC')
    .all();
  res.json({
    ...getVaultSecurityInfo(),
    secrets,
  });
});

apiRouter.post('/security/change-passphrase', (req, res) => {
  try {
    const { currentPassphrase, newPassphrase } = req.body as {
      currentPassphrase?: string;
      newPassphrase?: string;
    };
    changePassphrase(req, currentPassphrase || '', newPassphrase || '');
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/security/auto-lock', (req, res) => {
  const raw = req.body?.minutes;
  const minutes = raw === undefined || raw === null || raw === '' ? 30 : Number(raw);
  if (!Number.isFinite(minutes) || minutes < 0) {
    res.status(400).json({ error: 'Auto-lock minutes must be 0 or greater.' });
    return;
  }
  setAutoLockMinutes(minutes);
  res.json({ ok: true, autoLockMinutes: minutes });
});

apiRouter.post('/security/sync-settings', (req, res) => {
  const hours = Math.max(0, Math.min(168, Number(req.body?.autoSyncHours ?? 24)));
  const snap = req.body?.autoSnapshotMonthly !== false;
  setMeta('auto_sync_hours', String(hours));
  setMeta('auto_snapshot_monthly', String(snap));
  logAudit('SYNC_SETTINGS_UPDATED', `Auto-sync every ${hours}h · monthly snapshot=${snap}`);
  res.json({ ok: true, autoSyncHours: hours, autoSnapshotMonthly: snap });
});

apiRouter.post('/security/run-scheduled', async (_req, res) => {
  try {
    const result = await runScheduledTasksForActiveVault();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

apiRouter.post('/security/passcode', (req, res) => {
  try {
    const { passcode = '' } = req.body as { passcode?: string };
    setVaultPasscode(passcode);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.delete('/security/passcode', (_req, res) => {
  try {
    removeVaultPasscode();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/security/passkeys', (req, res) => {
  try {
    const { label = 'Device Biometrics', credentialId } = req.body as {
      label?: string;
      credentialId?: string;
    };
    if (!credentialId) {
      res.status(400).json({ error: 'credentialId is required' });
      return;
    }
    const result = registerBiometricPasskey(label, credentialId);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.delete('/security/passkeys/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM passkeys WHERE id = ?').run(req.params.id);
  logAudit('PASSKEY_REMOVED', `Removed passkey ${req.params.id}`);
  res.json({ ok: true });
});

apiRouter.delete('/security/secrets/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM vault_secrets WHERE id = ?').run(req.params.id);
  logAudit('SECRET_DELETED', `Removed encrypted credential ${req.params.id}`);
  res.json({ ok: true });
});

apiRouter.get('/security/export', (_req, res) => {
  const db = getDb();
  const payload = {
    exportedAt: new Date().toISOString(),
    note: 'Bank API tokens & secrets are excluded from plaintext JSON exports.',
    accounts: db.prepare('SELECT * FROM accounts').all(),
    transactions: db.prepare('SELECT * FROM transactions').all(),
    merchantAliases: db.prepare('SELECT * FROM merchant_aliases').all(),
    amazonOrders: db.prepare('SELECT * FROM amazon_orders').all(),
    amazonItems: db.prepare('SELECT * FROM amazon_items').all(),
    amazonMatches: db.prepare('SELECT * FROM amazon_matches').all(),
    budgets: db.prepare('SELECT * FROM budgets').all(),
    sinkingFunds: db.prepare('SELECT * FROM sinking_funds').all(),
    netWorthSnapshots: db.prepare('SELECT * FROM net_worth_snapshots').all(),
    spendingCycles: db.prepare('SELECT * FROM spending_cycles').all(),
    billReminders: db.prepare('SELECT * FROM bill_reminders').all(),
    creditScores: db.prepare('SELECT * FROM credit_scores').all(),
    recurringOverrides: db.prepare('SELECT * FROM recurring_overrides').all(),
    retirementPlans: db.prepare('SELECT * FROM retirement_plans').all(),
    mortgages: db.prepare('SELECT * FROM mortgages').all(),
    incomeSources: db.prepare('SELECT * FROM income_sources').all(),
  };
  logAudit('DATA_EXPORTED', 'Downloaded local JSON financial backup');
  res.json(payload);
});

apiRouter.get('/security/export-encrypted', (_req, res) => {
  const db = getDb();
  const raw = {
    version: 2,
    exportedAt: new Date().toISOString(),
    accounts: db.prepare('SELECT * FROM accounts').all(),
    transactions: db.prepare('SELECT * FROM transactions').all(),
    merchantAliases: db.prepare('SELECT * FROM merchant_aliases').all(),
    amazonOrders: db.prepare('SELECT * FROM amazon_orders').all(),
    amazonItems: db.prepare('SELECT * FROM amazon_items').all(),
    amazonMatches: db.prepare('SELECT * FROM amazon_matches').all(),
    budgets: db.prepare('SELECT * FROM budgets').all(),
    sinkingFunds: db.prepare('SELECT * FROM sinking_funds').all(),
    netWorthSnapshots: db.prepare('SELECT * FROM net_worth_snapshots').all(),
    spendingCycles: db.prepare('SELECT * FROM spending_cycles').all(),
    billReminders: db.prepare('SELECT * FROM bill_reminders').all(),
    creditScores: db.prepare('SELECT * FROM credit_scores').all(),
    recurringOverrides: db.prepare('SELECT * FROM recurring_overrides').all(),
    retirementPlans: db.prepare('SELECT * FROM retirement_plans').all(),
    mortgages: db.prepare('SELECT * FROM mortgages').all(),
    incomeSources: db.prepare('SELECT * FROM income_sources').all(),
  };
  const encrypted = encryptJson(raw, getMasterKey());
  setMeta('last_backup_at', new Date().toISOString());
  logAudit('ENCRYPTED_BACKUP_EXPORTED', 'Exported AES-256-GCM .vlvault encrypted backup');
  res.json({
    format: 'vaultledger-encrypted-backup-v1',
    cipher: 'AES-256-GCM',
    createdAt: new Date().toISOString(),
    payload: encrypted,
  });
});

apiRouter.post('/security/mark-backup', (_req, res) => {
  setMeta('last_backup_at', new Date().toISOString());
  res.json({ ok: true });
});

apiRouter.post('/security/restore-encrypted', (req, res) => {
  try {
    const { backup } = req.body as { backup?: string | { payload?: string } };
    if (!backup) {
      res.status(400).json({ error: 'Encrypted .vlvault backup payload is required.' });
      return;
    }
    const parsedOuter = typeof backup === 'string' ? JSON.parse(backup) : backup;
    const encPayload = typeof parsedOuter?.payload === 'string' ? parsedOuter.payload : null;
    if (!encPayload) {
      res.status(400).json({ error: 'Invalid .vlvault file format (missing encrypted payload).' });
      return;
    }
    const data = decryptJson<{
      accounts?: Array<Record<string, unknown>>;
      transactions?: Array<Record<string, unknown>>;
      merchantAliases?: Array<Record<string, unknown>>;
      amazonOrders?: Array<Record<string, unknown>>;
      amazonItems?: Array<Record<string, unknown>>;
      amazonMatches?: Array<Record<string, unknown>>;
      budgets?: Array<Record<string, unknown>>;
      sinkingFunds?: Array<Record<string, unknown>>;
      netWorthSnapshots?: Array<Record<string, unknown>>;
      spendingCycles?: Array<Record<string, unknown>>;
      billReminders?: Array<Record<string, unknown>>;
      creditScores?: Array<Record<string, unknown>>;
      recurringOverrides?: Array<Record<string, unknown>>;
      retirementPlans?: Array<Record<string, unknown>>;
      mortgages?: Array<Record<string, unknown>>;
      incomeSources?: Array<Record<string, unknown>>;
    }>(encPayload, getMasterKey());

    const db = getDb();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.exec(`
        DELETE FROM amazon_matches;
        DELETE FROM amazon_items;
        DELETE FROM amazon_orders;
        DELETE FROM transactions;
        DELETE FROM accounts;
        DELETE FROM merchant_aliases;
        DELETE FROM budgets;
        DELETE FROM sinking_funds;
        DELETE FROM net_worth_snapshots;
      `);

      const insAcct = db.prepare(`
        INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, statement_day, due_day, rewards_json, currency, is_liability, last_synced, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of data.accounts || []) {
        insAcct.run(
          String(a.id),
          a.external_id ? String(a.external_id) : null,
          String(a.provider || 'manual'),
          String(a.institution || 'Restored'),
          String(a.name || 'Account'),
          a.mask ? String(a.mask) : null,
          String(a.type || 'credit'),
          a.subtype ? String(a.subtype) : null,
          String(a.color || '#6366f1'),
          Number(a.balance || 0),
          a.credit_limit != null ? Number(a.credit_limit) : null,
          a.apr != null ? Number(a.apr) : null,
          a.min_payment != null ? Number(a.min_payment) : null,
          a.statement_day != null ? Number(a.statement_day) : null,
          a.due_day != null ? Number(a.due_day) : null,
          a.rewards_json ? String(a.rewards_json) : null,
          String(a.currency || 'USD'),
          Number(a.is_liability || 0),
          a.last_synced ? String(a.last_synced) : now,
          String(a.created_at || now)
        );
      }

      const insTx = db.prepare(`
        INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, is_isolated, plan_label, plan_total_months, plan_current_month, plan_apr, plan_promo_end, sinking_fund_id, tax_tag, is_ungrouped, previous_store_name, plan_intent, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of data.transactions || []) {
        insTx.run(
          String(t.id),
          String(t.account_id),
          t.external_id ? String(t.external_id) : null,
          String(t.date),
          Number(t.amount || 0),
          String(t.direction || 'debit'),
          String(t.raw_name || t.store_name || ''),
          String(t.merchant_name || t.store_name || ''),
          String(t.store_name || ''),
          String(t.category || 'Uncategorized'),
          Number(t.pending || 0),
          t.notes ? String(t.notes) : null,
          Number(t.is_amazon || 0),
          Number(t.is_isolated || 0),
          t.plan_label ? String(t.plan_label) : null,
          t.plan_total_months != null ? Number(t.plan_total_months) : null,
          t.plan_current_month != null ? Number(t.plan_current_month) : null,
          t.plan_apr != null ? Number(t.plan_apr) : null,
          t.plan_promo_end ? String(t.plan_promo_end) : null,
          t.sinking_fund_id ? String(t.sinking_fund_id) : null,
          t.tax_tag ? String(t.tax_tag) : null,
          Number(t.is_ungrouped || 0),
          t.previous_store_name ? String(t.previous_store_name) : null,
          t.plan_intent ? String(t.plan_intent) : null,
          String(t.created_at || now)
        );
      }

      const insAlias = db.prepare(
        'INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, ?, ?)'
      );
      for (const al of data.merchantAliases || []) {
        insAlias.run(
          String(al.id),
          String(al.pattern),
          String(al.canonical_name),
          al.default_category ? String(al.default_category) : null,
          String(al.created_at || now)
        );
      }

      const insOrd = db.prepare(`
        INSERT INTO amazon_orders (order_id, retailer, order_date, ship_date, total_amount, subtotal, tax, shipping, payment_last4, status, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const o of data.amazonOrders || []) {
        insOrd.run(
          String(o.order_id),
          String(o.retailer || 'Amazon'),
          String(o.order_date),
          o.ship_date ? String(o.ship_date) : null,
          Number(o.total_amount || 0),
          Number(o.subtotal || 0),
          Number(o.tax || 0),
          Number(o.shipping || 0),
          o.payment_last4 ? String(o.payment_last4) : null,
          String(o.status || 'Delivered'),
          String(o.source || 'restore'),
          String(o.created_at || now)
        );
      }

      const insIt = db.prepare(
        'INSERT INTO amazon_items (id, order_id, asin, title, category, quantity, unit_price, item_total, product_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const it of data.amazonItems || []) {
        insIt.run(
          String(it.id),
          String(it.order_id),
          it.asin ? String(it.asin) : null,
          String(it.title),
          String(it.category || 'Shopping'),
          Number(it.quantity || 1),
          Number(it.unit_price || 0),
          Number(it.item_total || 0),
          it.product_url ? String(it.product_url) : null
        );
      }

      const insBgt = db.prepare(
        'INSERT INTO budgets (id, category, monthly_limit, updated_at) VALUES (?, ?, ?, ?)'
      );
      for (const b of data.budgets || []) {
        insBgt.run(String(b.id), String(b.category), Number(b.monthly_limit || 0), String(b.updated_at || now));
      }

      const insSf = db.prepare(
        'INSERT INTO sinking_funds (id, name, target_amount, current_saved, monthly_contribution, target_date, color, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const sf of data.sinkingFunds || []) {
        insSf.run(
          String(sf.id),
          String(sf.name),
          Number(sf.target_amount || 0),
          Number(sf.current_saved || 0),
          Number(sf.monthly_contribution || 0),
          sf.target_date ? String(sf.target_date) : null,
          String(sf.color || '#a855f7'),
          sf.notes ? String(sf.notes) : null,
          String(sf.created_at || now)
        );
      }

      const insSnap = db.prepare(
        'INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const s of data.netWorthSnapshots || []) {
        insSnap.run(
          String(s.id),
          String(s.snapshot_date),
          Number(s.total_assets || 0),
          Number(s.total_liabilities || 0),
          Number(s.net_worth || 0),
          Number(s.credit_card_debt || 0),
          String(s.created_at || now)
        );
      }

      if (data.billReminders) {
        db.exec('DELETE FROM bill_reminders');
        const insBill = db.prepare(
          'INSERT INTO bill_reminders (id, name, amount, due_day, due_date, cadence, category, account_id, autopay, remind_days_before, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const r of data.billReminders) {
          insBill.run(
            String(r.id),
            String(r.name),
            Number(r.amount || 0),
            r.due_day != null ? Number(r.due_day) : null,
            r.due_date ? String(r.due_date) : null,
            String(r.cadence || 'monthly'),
            String(r.category || 'Bills & Utilities'),
            r.account_id ? String(r.account_id) : null,
            Number(r.autopay || 0),
            Number(r.remind_days_before || 5),
            r.notes ? String(r.notes) : null,
            String(r.created_at || now)
          );
        }
      }
      if (data.creditScores) {
        db.exec('DELETE FROM credit_scores');
        const insCs = db.prepare(
          'INSERT INTO credit_scores (id, score, bureau, model, source, recorded_date, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const c of data.creditScores) {
          insCs.run(
            String(c.id),
            Number(c.score || 0),
            String(c.bureau || 'Experian'),
            String(c.model || 'FICO 8'),
            c.source ? String(c.source) : null,
            String(c.recorded_date || now.slice(0, 10)),
            c.notes ? String(c.notes) : null,
            String(c.created_at || now)
          );
        }
      }
      if (data.retirementPlans) {
        db.exec('DELETE FROM retirement_plans');
        const insRet = db.prepare(
          'INSERT INTO retirement_plans (id, account_id, name, account_type, institution, balance, monthly_contribution, employer_match_monthly, employer_match_pct, annual_salary, expected_return_pct, annual_irs_limit, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const p of data.retirementPlans) {
          insRet.run(
            String(p.id),
            p.account_id ? String(p.account_id) : null,
            String(p.name),
            String(p.account_type || '401k'),
            p.institution ? String(p.institution) : null,
            Number(p.balance || 0),
            Number(p.monthly_contribution || 0),
            Number(p.employer_match_monthly || 0),
            Number(p.employer_match_pct || 0),
            Number(p.annual_salary || 0),
            Number(p.expected_return_pct ?? 7),
            p.annual_irs_limit != null ? Number(p.annual_irs_limit) : null,
            p.notes ? String(p.notes) : null,
            String(p.created_at || now),
            String(p.updated_at || now)
          );
        }
      }
      if (data.mortgages) {
        db.exec('DELETE FROM mortgages');
        const insMtg = db.prepare(
          'INSERT INTO mortgages (id, account_id, property_account_id, name, lender, home_value, original_balance, balance, interest_rate, maturity_date, term_months, monthly_pi, monthly_tax_escrow, monthly_insurance, monthly_pmi, monthly_pmi_hoa, due_day, extra_monthly_principal, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const m of data.mortgages) {
          insMtg.run(
            String(m.id),
            m.account_id ? String(m.account_id) : null,
            m.property_account_id ? String(m.property_account_id) : null,
            String(m.name),
            m.lender ? String(m.lender) : null,
            Number(m.home_value || 0),
            Number(m.original_balance || 0),
            Number(m.balance || 0),
            Number(m.interest_rate || 6.5),
            m.maturity_date ? String(m.maturity_date) : null,
            Number(m.term_months || 360),
            Number(m.monthly_pi || 0),
            Number(m.monthly_tax_escrow || 0),
            Number(m.monthly_insurance || 0),
            Number(m.monthly_pmi || 0),
            Number(m.monthly_pmi_hoa || 0),
            Number(m.due_day || 1),
            Number(m.extra_monthly_principal || 0),
            m.notes ? String(m.notes) : null,
            String(m.created_at || now),
            String(m.updated_at || now)
          );
        }
      }
      if (data.incomeSources) {
        db.exec('DELETE FROM income_sources');
        const insInc = db.prepare(
          'INSERT INTO income_sources (id, name, source_type, amount, cadence, account_id, tax_tag, next_pay_date, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const i of data.incomeSources) {
          insInc.run(
            String(i.id),
            String(i.name),
            String(i.source_type || 'w2'),
            Number(i.amount || 0),
            String(i.cadence || 'monthly'),
            i.account_id ? String(i.account_id) : null,
            i.tax_tag ? String(i.tax_tag) : null,
            i.next_pay_date ? String(i.next_pay_date) : null,
            Number(i.active ?? 1),
            i.notes ? String(i.notes) : null,
            String(i.created_at || now),
            String(i.updated_at || now)
          );
        }
      }
      if (data.recurringOverrides) {
        db.exec('DELETE FROM recurring_overrides');
        const insRec = db.prepare(
          'INSERT INTO recurring_overrides (store_name, status, cadence, custom_amount, billing_day, account_id, category, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const ro of data.recurringOverrides) {
          insRec.run(
            String(ro.store_name),
            String(ro.status || 'active'),
            String(ro.cadence || 'monthly'),
            ro.custom_amount != null ? Number(ro.custom_amount) : null,
            ro.billing_day != null ? Number(ro.billing_day) : null,
            ro.account_id ? String(ro.account_id) : null,
            ro.category ? String(ro.category) : null,
            ro.notes ? String(ro.notes) : null,
            String(ro.updated_at || now)
          );
        }
      }
      if (data.spendingCycles) {
        db.exec('DELETE FROM spending_cycles');
        const insCyc = db.prepare(
          'INSERT INTO spending_cycles (id, name, mode, start_day, anchor_date, length_days, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const cy of data.spendingCycles) {
          insCyc.run(
            String(cy.id),
            String(cy.name),
            String(cy.mode || 'monthly_day'),
            cy.start_day != null ? Number(cy.start_day) : 1,
            cy.anchor_date ? String(cy.anchor_date) : null,
            cy.length_days != null ? Number(cy.length_days) : 30,
            Number(cy.is_active || 0),
            String(cy.created_at || now)
          );
        }
      }
      if (data.amazonMatches) {
        const insAm = db.prepare(
          'INSERT OR IGNORE INTO amazon_matches (id, transaction_id, order_id, confidence, match_type, matched_amount, manual_override, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const am of data.amazonMatches) {
          insAm.run(
            String(am.id),
            String(am.transaction_id),
            String(am.order_id),
            Number(am.confidence || 0.9),
            String(am.match_type || 'auto'),
            Number(am.matched_amount || 0),
            Number(am.manual_override || 0),
            String(am.created_at || now)
          );
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    reconcileAmazonTransactions();
    logAudit(
      'ENCRYPTED_BACKUP_RESTORED',
      `Restored ${(data.accounts || []).length} accounts & ${(data.transactions || []).length} transactions from .vlvault`
    );
    res.json({
      ok: true,
      restored: {
        accounts: (data.accounts || []).length,
        transactions: (data.transactions || []).length,
        orders: (data.amazonOrders || []).length,
      },
    });
  } catch (err) {
    res.status(400).json({ error: `Restore failed (ensure the same vault passphrase was used): ${(err as Error).message}` });
  }
});

// ---------- OVERVIEW, DEBT & ALL 8 ENGINES ----------

apiRouter.get('/overview', (req, res) => {
  const includeIsolated = req.query.includeIsolated === 'true';
  const netWorth = computeNetWorthSummary();
  const debt = computeDebtAnalytics(300);
  const insights = computeInsights(includeIsolated);
  const promoAlerts = computePromoAlerts();
  const priceCreep = detectPriceCreep();
  const rewards = computeRewardsOptimization();
  const statementCycles = computeStatementCycles();
  const cycleAnalytics = computeCycleAnalytics(includeIsolated);
  const billReminders = computeBillReminders();
  const db = getDb();
  const demoCheck = (
    db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM accounts WHERE provider = 'demo') + (SELECT COUNT(*) FROM transactions WHERE id LIKE 'demo-tx-%') + (SELECT COUNT(*) FROM amazon_orders WHERE source = 'demo') as c"
      )
      .get() as { c: number }
  ).c;
  res.json({
    hasDemoData: demoCheck > 0,
    netWorth,
    debt,
    insights,
    promoAlerts,
    priceCreep,
    rewards,
    statementCycles,
    cycleAnalytics,
    billReminders,
  });
});

apiRouter.get('/debt', (req, res) => {
  const extra = Math.max(0, Number(req.query.extra ?? 300));
  res.json(computeDebtAnalytics(Number.isFinite(extra) ? extra : 300));
});

apiRouter.get('/rewards', (_req, res) => {
  res.json(computeRewardsOptimization());
});

apiRouter.get('/statement-cycles', (_req, res) => {
  res.json({ cycles: computeStatementCycles() });
});

apiRouter.get('/promo-alerts', (_req, res) => {
  res.json({ alerts: computePromoAlerts() });
});

// ---------- RECURRING CHARGES & SUBSCRIPTIONS ----------

apiRouter.get('/recurring', (_req, res) => {
  res.json(computeRecurringSubscriptions());
});

apiRouter.post('/recurring', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const storeName = String(b.storeName || '').trim();
  const amount = Math.abs(Number(b.amount || 0));
  if (!storeName || amount <= 0) {
    res.status(400).json({ error: 'Subscription name and positive amount are required.' });
    return;
  }
  const db = getDb();
  db.prepare(`
    INSERT INTO recurring_overrides (store_name, status, cadence, custom_amount, billing_day, account_id, category, notes, updated_at)
    VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(store_name) DO UPDATE SET
      status = 'manual',
      cadence = excluded.cadence,
      custom_amount = excluded.custom_amount,
      billing_day = excluded.billing_day,
      account_id = excluded.account_id,
      category = excluded.category,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(
    storeName,
    String(b.cadence || 'monthly'),
    Number(amount.toFixed(2)),
    b.billingDay ? Number(b.billingDay) : 1,
    b.accountId ? String(b.accountId) : null,
    String(b.category || 'Subscriptions'),
    b.notes ? String(b.notes) : null,
    new Date().toISOString()
  );
  res.json({ ok: true });
});

apiRouter.post('/recurring/status', (req, res) => {
  const { storeName, status } = req.body as { storeName?: string; status?: 'active' | 'dismissed' };
  if (!storeName || !status) {
    res.status(400).json({ error: 'storeName and status are required.' });
    return;
  }
  const db = getDb();
  if (status === 'active') {
    db.prepare('DELETE FROM recurring_overrides WHERE store_name = ? AND status = \'dismissed\'').run(
      storeName.trim()
    );
  } else {
    db.prepare(`
      INSERT INTO recurring_overrides (store_name, status, updated_at)
      VALUES (?, 'dismissed', ?)
      ON CONFLICT(store_name) DO UPDATE SET status = 'dismissed', updated_at = excluded.updated_at
    `).run(storeName.trim(), new Date().toISOString());
  }
  res.json({ ok: true });
});

apiRouter.delete('/recurring/:storeName', (req, res) => {
  getDb()
    .prepare('DELETE FROM recurring_overrides WHERE store_name = ?')
    .run(req.params.storeName);
  res.json({ ok: true });
});

// ---------- FREE 3-BUREAU CREDIT SCORES ----------

apiRouter.get('/credit-scores', (_req, res) => {
  res.json(computeCreditScoreHub());
});

apiRouter.post('/credit-scores', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const score = Math.round(Number(b.score || 0));
  const bureau = String(b.bureau || 'Experian').trim();
  if (!Number.isFinite(score) || score < 300 || score > 850) {
    res.status(400).json({ error: 'Credit score must be between 300 and 850.' });
    return;
  }
  const id = `cs-${crypto.randomUUID().slice(0, 10)}`;
  getDb()
    .prepare(`
      INSERT INTO credit_scores (id, score, bureau, model, source, recorded_date, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      score,
      bureau,
      String(b.model || 'FICO 8'),
      b.source ? String(b.source) : null,
      String(b.recorded_date || new Date().toISOString().slice(0, 10)),
      b.notes ? String(b.notes) : null,
      new Date().toISOString()
    );
  logAudit('CREDIT_SCORE_LOGGED', `Logged ${bureau} score (${score})`);
  res.json({ ok: true, id });
});

apiRouter.delete('/credit-scores/:id', (req, res) => {
  getDb().prepare('DELETE FROM credit_scores WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- CUSTOM SPENDING CYCLES ----------

apiRouter.get('/cycles', (req, res) => {
  const includeIsolated = req.query.includeIsolated === 'true';
  res.json(computeCycleAnalytics(includeIsolated));
});

apiRouter.post('/cycles', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const name = String(b.name || '').trim();
  const mode =
    b.mode === 'biweekly' || b.mode === 'custom_days' || b.mode === 'monthly_day'
      ? b.mode
      : 'monthly_day';
  if (!name) {
    res.status(400).json({ error: 'Cycle name is required.' });
    return;
  }
  const db = getDb();
  const id = `cyc-${crypto.randomUUID().slice(0, 8)}`;
  const activate = b.activate !== false;
  db.exec('BEGIN');
  try {
    if (activate) {
      db.prepare('UPDATE spending_cycles SET is_active = 0').run();
    }
    db.prepare(`
      INSERT INTO spending_cycles (id, name, mode, start_day, anchor_date, length_days, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      name,
      mode,
      mode === 'monthly_day' ? Math.max(1, Math.min(28, Number(b.start_day || 1))) : null,
      mode !== 'monthly_day' ? String(b.anchor_date || new Date().toISOString().slice(0, 10)) : null,
      mode === 'biweekly' ? 14 : mode === 'custom_days' ? Math.max(7, Math.min(90, Number(b.length_days || 30))) : 30,
      activate ? 1 : 0,
      new Date().toISOString()
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  logAudit('CYCLE_CREATED', `Created spending cycle "${name}" (${mode})`);
  res.json({ ok: true, id });
});

apiRouter.post('/cycles/:id/activate', (req, res) => {
  const db = getDb();
  const exists = db.prepare('SELECT id FROM spending_cycles WHERE id = ?').get(req.params.id);
  if (!exists) {
    res.status(404).json({ error: 'Cycle not found' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE spending_cycles SET is_active = 0').run();
    db.prepare('UPDATE spending_cycles SET is_active = 1 WHERE id = ?').run(req.params.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ ok: true });
});

apiRouter.put('/cycles/:id/targets', (req, res) => {
  const db = getDb();
  const exists = db.prepare('SELECT id, name FROM spending_cycles WHERE id = ?').get(req.params.id) as
    | { id: string; name: string }
    | undefined;
  if (!exists) {
    res.status(404).json({ error: 'Cycle not found' });
    return;
  }
  const b = req.body as { expectedIncome?: number | string | null; spendBudget?: number | string | null };
  const expectedIncome =
    b.expectedIncome === '' || b.expectedIncome == null ? null : Number(b.expectedIncome);
  const spendBudget =
    b.spendBudget === '' || b.spendBudget == null ? null : Number(b.spendBudget);
  const saved = saveCycleTargets(exists.id, { expectedIncome, spendBudget });
  logAudit('CYCLE_TARGETS_UPDATED', `Updated income/budget targets for cycle "${exists.name}"`);
  res.json({ ok: true, targets: saved });
});

apiRouter.delete('/cycles/:id', (req, res) => {
  const db = getDb();
  const count = (db.prepare('SELECT COUNT(*) as c FROM spending_cycles').get() as { c: number }).c;
  if (count <= 1) {
    res.status(400).json({ error: 'You must keep at least one spending cycle.' });
    return;
  }
  db.prepare('DELETE FROM spending_cycles WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- BALANCE TRANSFER & PAYMENT-PLAN ADVISOR ----------

apiRouter.post('/transfer-advisor', (req, res) => {
  const b = (req.body || {}) as { selectedTxIds?: string[]; customAmount?: number };
  res.json(
    computeTransferAndPlanAdvisor({
      selectedTxIds: Array.isArray(b.selectedTxIds) ? b.selectedTxIds : undefined,
      customAmount: b.customAmount ? Number(b.customAmount) : undefined,
    })
  );
});

apiRouter.post('/affordability/check', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const result = computeAffordabilityAnalysis({
      itemName: String(b.itemName || 'Planned Purchase'),
      price: Number(b.price || 0),
      paymentMode:
        b.paymentMode === 'cash' || b.paymentMode === 'card' || b.paymentMode === 'plan'
          ? b.paymentMode
          : 'plan',
      accountId: b.accountId ? String(b.accountId) : undefined,
      planMonths: b.planMonths ? Number(b.planMonths) : 12,
      planApr: b.planApr != null && b.planApr !== '' ? Number(b.planApr) : 0,
      downPayment: b.downPayment ? Number(b.downPayment) : 0,
      sinkingFundId: b.sinkingFundId ? String(b.sinkingFundId) : undefined,
      monthlyIncomeOverride: b.monthlyIncomeOverride ? Number(b.monthlyIncomeOverride) : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- BUDGETS & SINKING FUNDS ----------

apiRouter.get('/budgets', (_req, res) => {
  res.json(computeBudgetsAndFunds());
});

apiRouter.post('/budgets', (req, res) => {
  const { category, monthly_limit } = req.body as { category?: string; monthly_limit?: number };
  if (!category || !monthly_limit || Number(monthly_limit) <= 0) {
    res.status(400).json({ error: 'Category and positive monthly_limit are required.' });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO budgets (id, category, monthly_limit, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(category) DO UPDATE SET monthly_limit = excluded.monthly_limit, updated_at = excluded.updated_at
  `).run(`bgt-${crypto.randomUUID().slice(0, 8)}`, category.trim(), Number(monthly_limit), now);
  res.json({ ok: true });
});

apiRouter.delete('/budgets/:id', (req, res) => {
  getDb().prepare('DELETE FROM budgets WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

apiRouter.post('/sinking-funds', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const name = String(b.name || '').trim();
  const target = Number(b.target_amount || 0);
  if (!name || target <= 0) {
    res.status(400).json({ error: 'Fund name and positive target_amount are required.' });
    return;
  }
  const id = `sf-${crypto.randomUUID().slice(0, 8)}`;
  getDb()
    .prepare(`
      INSERT INTO sinking_funds (id, name, target_amount, current_saved, monthly_contribution, target_date, color, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      name,
      target,
      Math.max(0, Number(b.current_saved || 0)),
      Math.max(0, Number(b.monthly_contribution || 0)),
      b.target_date ? String(b.target_date) : null,
      String(b.color || '#a855f7'),
      b.notes ? String(b.notes) : null,
      new Date().toISOString()
    );
  res.json({ ok: true, id });
});

apiRouter.patch('/sinking-funds/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM sinking_funds WHERE id = ?').get(req.params.id) as
    | {
        name: string;
        target_amount: number;
        current_saved: number;
        monthly_contribution: number;
        target_date: string | null;
        color: string;
        notes: string | null;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Sinking fund not found' });
    return;
  }
  const b = req.body as Record<string, unknown>;
  db.prepare(`
    UPDATE sinking_funds SET name = ?, target_amount = ?, current_saved = ?, monthly_contribution = ?, target_date = ?, notes = ?
    WHERE id = ?
  `).run(
    b.name !== undefined ? String(b.name) : existing.name,
    b.target_amount !== undefined ? Number(b.target_amount) : existing.target_amount,
    b.current_saved !== undefined ? Math.max(0, Number(b.current_saved)) : existing.current_saved,
    b.monthly_contribution !== undefined ? Number(b.monthly_contribution) : existing.monthly_contribution,
    b.target_date !== undefined ? (b.target_date ? String(b.target_date) : null) : existing.target_date,
    b.notes !== undefined ? (b.notes ? String(b.notes) : null) : existing.notes,
    req.params.id
  );
  res.json({ ok: true });
});

apiRouter.delete('/sinking-funds/:id', (req, res) => {
  getDb().prepare('DELETE FROM sinking_funds WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- TAX / TIPS / REIMBURSABLE REPORTS ----------

apiRouter.get('/tax-report', (req, res) => {
  const tag = req.query.tag ? String(req.query.tag) : undefined;
  res.json(computeTaxReport(tag));
});

apiRouter.put('/tax-report/settings', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const saved = saveTaxSettings({
    filingStatus:
      b.filingStatus === 'married_joint' || b.filingStatus === 'head_of_household' || b.filingStatus === 'single'
        ? b.filingStatus
        : undefined,
    filingMode:
      b.filingMode === 'self_employed' || b.filingMode === 'w2_tipped' ? b.filingMode : undefined,
    stateCode: b.stateCode !== undefined ? String(b.stateCode || '') : undefined,
    stateRatePct:
      b.stateRatePct !== undefined && b.stateRatePct !== '' ? Number(b.stateRatePct) : undefined,
    localRatePct:
      b.localRatePct !== undefined && b.localRatePct !== '' ? Number(b.localRatePct) : undefined,
    w2WithheldOverride:
      b.w2WithheldOverride === '' || b.w2WithheldOverride === null
        ? null
        : b.w2WithheldOverride !== undefined
          ? Number(b.w2WithheldOverride)
          : undefined,
    annualCapitalGains:
      b.annualCapitalGains !== undefined && b.annualCapitalGains !== ''
        ? Number(b.annualCapitalGains)
        : undefined,
    annualPropertyTax:
      b.annualPropertyTax !== undefined && b.annualPropertyTax !== ''
        ? Number(b.annualPropertyTax)
        : undefined,
  });
  logAudit(
    'TAX_SETTINGS_UPDATED',
    `Updated tax settings (${saved.filingStatus}, ${saved.filingMode}, state ${saved.stateCode || 'custom'} ${saved.stateRatePct}%, local ${saved.localRatePct}%)`
  );
  res.json({ ok: true, settings: saved });
});

apiRouter.post('/tax-report/check-updates', async (req, res) => {
  try {
    const body = (req.body || {}) as { feedUrl?: string; bundle?: unknown };
    if (body.bundle && typeof body.bundle === 'object') {
      const saved = saveUpdatedTaxTables(body.bundle as Parameters<typeof saveUpdatedTaxTables>[0]);
      logAudit('TAX_RULES_UPDATED', `Updated tax rules to v${saved.rulesVersion} (${saved.taxYear})`);
      res.json({
        ok: true,
        updated: true,
        rulesVersion: saved.rulesVersion,
        taxYear: saved.taxYear,
        updatedAt: saved.updatedAt,
        releaseNotes: saved.releaseNotes,
      });
      return;
    }

    const feedUrl =
      (typeof body.feedUrl === 'string' && body.feedUrl.trim()) ||
      process.env.TAX_RULES_FEED_URL ||
      '';
    if (feedUrl && /^https:\/\//i.test(feedUrl)) {
      const resp = await fetch(feedUrl, { signal: AbortSignal.timeout(8000) });
      if (!resp.ok) {
        res.status(400).json({ error: `Could not fetch tax rules update (${resp.status}).` });
        return;
      }
      const remoteBundle = (await resp.json()) as Parameters<typeof saveUpdatedTaxTables>[0];
      const saved = saveUpdatedTaxTables(remoteBundle);
      logAudit('TAX_RULES_UPDATED', `Synced remote tax rules v${saved.rulesVersion} (${saved.taxYear})`);
      res.json({
        ok: true,
        updated: true,
        rulesVersion: saved.rulesVersion,
        taxYear: saved.taxYear,
        updatedAt: saved.updatedAt,
        releaseNotes: saved.releaseNotes,
      });
      return;
    }

    // Reload bundled rules/tax-tables.json
    const current = loadTaxTables(true);
    res.json({
      ok: true,
      updated: false,
      rulesVersion: current.rulesVersion,
      taxYear: current.taxYear,
      updatedAt: current.updatedAt,
      releaseNotes: current.releaseNotes,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.get('/tax-report/csv', (req, res) => {
  const tag = req.query.tag ? String(req.query.tag) : undefined;
  const csv = buildTaxCsv(tag);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="liquid-money-tax-report-${new Date().toISOString().slice(0, 10)}.csv"`
  );
  res.send(csv);
});

// ---------- UPCOMING BILLS DUE & PAYMENT REMINDERS ----------

apiRouter.get('/reminders', (_req, res) => {
  res.json(computeBillReminders());
});

apiRouter.post('/reminders', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const name = String(b.name || '').trim();
  const amount = Math.abs(Number(b.amount || 0));
  if (!name || !Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: 'Bill name and positive amount are required.' });
    return;
  }
  const allowedCadences = new Set(['monthly', 'weekly', 'biweekly', 'quarterly', 'annual', 'once']);
  const rawCad = String(b.cadence || 'monthly').toLowerCase();
  const cadence = allowedCadences.has(rawCad) ? rawCad : 'monthly';
  const dueDay = cadence !== 'once' ? Math.max(1, Math.min(31, Math.round(Number(b.due_day || 1)))) : null;
  const dueDate = cadence === 'once' ? String(b.due_date || new Date().toISOString().slice(0, 10)) : null;
  const id = `bill-${crypto.randomUUID().slice(0, 10)}`;
  getDb()
    .prepare(`
      INSERT INTO bill_reminders (id, name, amount, due_day, due_date, cadence, category, account_id, autopay, remind_days_before, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      name,
      Number(amount.toFixed(2)),
      dueDay,
      dueDate,
      cadence,
      String(b.category || 'Bills & Utilities'),
      b.account_id ? String(b.account_id) : null,
      b.autopay ? 1 : 0,
      Math.max(1, Math.min(30, Math.round(Number(b.remind_days_before || 5)))),
      b.notes ? String(b.notes) : null,
      new Date().toISOString()
    );
  logAudit('BILL_REMINDER_CREATED', `Created bill reminder "${name}" ($${amount.toFixed(2)})`);
  res.json({ ok: true, id });
});

apiRouter.post('/reminders/toggle-paid', (req, res) => {
  const { billKey, periodKey, paid } = req.body as {
    billKey?: string;
    periodKey?: string;
    paid?: boolean;
  };
  if (!billKey || !periodKey) {
    res.status(400).json({ error: 'billKey and periodKey are required.' });
    return;
  }
  toggleBillReminderPaid(billKey, periodKey, Boolean(paid));
  res.json({ ok: true });
});

apiRouter.patch('/reminders/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM bill_reminders WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Bill reminder not found' });
    return;
  }
  const b = req.body as Record<string, unknown>;
  const allowedCadences = new Set(['monthly', 'weekly', 'biweekly', 'quarterly', 'annual', 'once']);
  const nextCadRaw = b.cadence !== undefined ? String(b.cadence).toLowerCase() : String(existing.cadence || 'monthly');
  const cadence = allowedCadences.has(nextCadRaw) ? nextCadRaw : 'monthly';
  const amount = b.amount !== undefined ? Math.abs(Number(b.amount)) : Number(existing.amount || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: 'Positive bill amount is required.' });
    return;
  }
  db.prepare(`
    UPDATE bill_reminders
    SET name = ?, amount = ?, due_day = ?, due_date = ?, cadence = ?, category = ?, autopay = ?, notes = ?
    WHERE id = ?
  `).run(
    b.name !== undefined ? String(b.name).trim() || String(existing.name) : String(existing.name),
    Number(amount.toFixed(2)),
    b.due_day !== undefined
      ? Math.max(1, Math.min(31, Math.round(Number(b.due_day || 1))))
      : existing.due_day != null
        ? Number(existing.due_day)
        : null,
    b.due_date !== undefined
      ? b.due_date
        ? String(b.due_date)
        : null
      : existing.due_date
        ? String(existing.due_date)
        : null,
    cadence,
    b.category !== undefined ? String(b.category) : String(existing.category || 'Bills & Utilities'),
    b.autopay !== undefined ? (b.autopay ? 1 : 0) : Number(existing.autopay || 0),
    b.notes !== undefined
      ? b.notes
        ? String(b.notes)
        : null
      : existing.notes
        ? String(existing.notes)
        : null,
    req.params.id
  );
  res.json({ ok: true });
});

apiRouter.delete('/reminders/:id', (req, res) => {
  getDb().prepare('DELETE FROM bill_reminders WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- ACCOUNTS & NET WORTH ----------

apiRouter.get('/accounts', (_req, res) => {
  const db = getDb();
  const accounts = db
    .prepare(`
      SELECT a.*,
        (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id) as tx_count
      FROM accounts a
      ORDER BY a.is_liability ASC, a.balance DESC
    `)
    .all();
  res.json({ accounts });
});

apiRouter.post('/accounts', (req, res) => {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const name = String(body.name || '').trim();
  const institution = String(body.institution || 'Manual').trim();
  const type = String(body.type || 'credit');
  if (!name) {
    res.status(400).json({ error: 'Account name is required' });
    return;
  }
  const id = `acct-${crypto.randomUUID().slice(0, 10)}`;
  const isLiability = type === 'credit' || type === 'loan' || Boolean(body.is_liability) ? 1 : 0;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, statement_day, due_day, rewards_json, currency, is_liability, last_synced, created_at)
    VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
  `).run(
    id,
    institution,
    name,
    body.mask ? String(body.mask).slice(-4) : null,
    type,
    body.subtype ? String(body.subtype) : type,
    String(body.color || (isLiability ? '#3b82f6' : '#10b981')),
    Math.abs(Number(body.balance || 0)),
    body.credit_limit != null && body.credit_limit !== '' ? Number(body.credit_limit) : null,
    body.apr != null && body.apr !== '' ? Number(body.apr) : null,
    body.min_payment != null && body.min_payment !== '' ? Number(body.min_payment) : null,
    body.statement_day ? Number(body.statement_day) : null,
    body.due_day ? Number(body.due_day) : null,
    body.rewards_json ? (typeof body.rewards_json === 'string' ? body.rewards_json : JSON.stringify(body.rewards_json)) : null,
    isLiability,
    now,
    now
  );
  logAudit('ACCOUNT_CREATED', `Added ${name} (${type})`);
  res.json({ ok: true, id });
});

apiRouter.patch('/accounts/:id', (req, res) => {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const existing = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id) as
    | {
        name: string;
        institution: string;
        mask: string | null;
        color: string;
        balance: number;
        credit_limit: number | null;
        apr: number | null;
        min_payment: number | null;
        statement_day: number | null;
        due_day: number | null;
        rewards_json: string | null;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  db.prepare(`
    UPDATE accounts SET
      name = ?,
      institution = ?,
      mask = ?,
      color = ?,
      balance = ?,
      credit_limit = ?,
      apr = ?,
      min_payment = ?,
      statement_day = ?,
      due_day = ?,
      rewards_json = ?
    WHERE id = ?
  `).run(
    body.name !== undefined ? String(body.name) : existing.name,
    body.institution !== undefined ? String(body.institution) : existing.institution,
    body.mask !== undefined ? (body.mask ? String(body.mask).slice(-4) : null) : existing.mask,
    body.color !== undefined ? String(body.color) : existing.color,
    body.balance !== undefined ? Math.abs(Number(body.balance)) : existing.balance,
    body.credit_limit !== undefined
      ? body.credit_limit === null || body.credit_limit === ''
        ? null
        : Number(body.credit_limit)
      : existing.credit_limit,
    body.apr !== undefined
      ? body.apr === null || body.apr === ''
        ? null
        : Number(body.apr)
      : existing.apr,
    body.min_payment !== undefined
      ? body.min_payment === null || body.min_payment === ''
        ? null
        : Number(body.min_payment)
      : existing.min_payment,
    body.statement_day !== undefined
      ? body.statement_day === null || body.statement_day === ''
        ? null
        : Number(body.statement_day)
      : existing.statement_day,
    body.due_day !== undefined
      ? body.due_day === null || body.due_day === ''
        ? null
        : Number(body.due_day)
      : existing.due_day,
    body.rewards_json !== undefined
      ? body.rewards_json === null
        ? null
        : typeof body.rewards_json === 'string'
          ? body.rewards_json
          : JSON.stringify(body.rewards_json)
      : existing.rewards_json,
    req.params.id
  );
  res.json({ ok: true });
});

apiRouter.delete('/accounts/:id', (req, res) => {
  getDb().prepare('DELETE FROM accounts WHERE id = ?').run(req.params.id);
  logAudit('ACCOUNT_DELETED', `Deleted account ${req.params.id}`);
  res.json({ ok: true });
});

apiRouter.post('/net-worth/snapshot', (_req, res) => {
  const db = getDb();
  const nw = computeNetWorthSummary();
  const now = new Date().toISOString();
  const id = `snap-${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(`
    INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, now.slice(0, 10), nw.totalAssets, nw.totalLiabilities, nw.netWorth, nw.creditCardDebt, now);
  res.json({ ok: true, id, snapshot: nw });
});

// ---------- TRANSACTIONS ----------

apiRouter.get('/transactions', (req, res) => {
  const q = String(req.query.q || '').trim();
  const accountId = String(req.query.accountId || '').trim();
  const store = String(req.query.store || '').trim();
  const category = String(req.query.category || '').trim();
  const direction = String(req.query.direction || '').trim();
  const taxTag = String(req.query.taxTag || '').trim();
  const planIntent = String(req.query.planIntent || '').trim();
  const isolated = String(req.query.isolated || 'all');
  const ungrouped = String(req.query.ungrouped || 'all'); // all | only | exclude
  const fuzzy = req.query.fuzzy !== 'false';

  let rows = getAllEnrichedTransactions();

  if (accountId) rows = rows.filter((r) => r.account_id === accountId);
  if (store) rows = rows.filter((r) => r.store_name.toLowerCase() === store.toLowerCase());
  if (category) rows = rows.filter((r) => r.category.toLowerCase() === category.toLowerCase());
  if (direction === 'debit' || direction === 'credit') {
    rows = rows.filter((r) => r.direction === direction);
  }
  if (taxTag) rows = rows.filter((r) => r.tax_tag === taxTag);
  if (planIntent === 'any') rows = rows.filter((r) => Boolean(r.plan_intent));
  else if (planIntent) rows = rows.filter((r) => r.plan_intent === planIntent);
  if (isolated === 'exclude') rows = rows.filter((r) => r.is_isolated === 0);
  if (isolated === 'only') rows = rows.filter((r) => r.is_isolated === 1);
  if (ungrouped === 'only') rows = rows.filter((r) => r.is_ungrouped === 1);
  if (ungrouped === 'exclude') rows = rows.filter((r) => r.is_ungrouped === 0);

  type ScoredTx = EnrichedTxRow & { fuzzyScore?: number; matchedField?: string };
  let result: ScoredTx[] = rows;

  if (q) {
    if (fuzzy) {
      const scored: ScoredTx[] = [];
      for (const r of rows) {
        const candidates: Array<{ field: string; text: string }> = [
          { field: 'Store', text: r.store_name },
          { field: 'Raw Descriptor', text: r.raw_name },
          { field: 'Category', text: r.category },
          { field: 'Account', text: `${r.account_name} ${r.account_mask || ''}` },
        ];
        if (r.notes) candidates.push({ field: 'Notes', text: r.notes });
        if (r.plan_label) candidates.push({ field: 'Payment Plan', text: r.plan_label });
        if (r.tax_tag) candidates.push({ field: 'Tax Tag', text: r.tax_tag });
        for (const it of r.amazon_items || []) {
          candidates.push({ field: 'Receipt Item', text: it.title });
        }

        let bestScore = 0;
        let bestField = 'Store';
        for (const c of candidates) {
          const s = compositeFuzzyScore(q, c.text).score;
          if (s > bestScore) {
            bestScore = s;
            bestField = c.field;
          }
        }
        if (bestScore >= 0.45) {
          scored.push({ ...r, fuzzyScore: bestScore, matchedField: bestField });
        }
      }
      scored.sort((a, b) => (b.fuzzyScore || 0) - (a.fuzzyScore || 0) || b.date.localeCompare(a.date));
      result = scored;
    } else {
      const ql = q.toLowerCase();
      result = rows.filter(
        (r) =>
          r.store_name.toLowerCase().includes(ql) ||
          r.raw_name.toLowerCase().includes(ql) ||
          r.category.toLowerCase().includes(ql) ||
          r.account_name.toLowerCase().includes(ql) ||
          (r.amazon_items || []).some((it) => it.title.toLowerCase().includes(ql))
      );
    }
  }

  let totalDebits = 0;
  let totalCredits = 0;
  let isolatedTotal = 0;
  let ungroupedCount = 0;
  for (const r of result) {
    if (r.is_ungrouped === 1) ungroupedCount++;
    if (r.is_isolated === 1) {
      isolatedTotal += r.direction === 'credit' ? -r.amount : r.amount;
    }
    if (r.direction === 'credit') totalCredits += r.amount;
    else totalDebits += r.amount;
  }

  res.json({
    transactions: result,
    summary: {
      count: result.length,
      totalDebits: Number(totalDebits.toFixed(2)),
      totalCredits: Number(totalCredits.toFixed(2)),
      netAmount: Number((totalDebits - totalCredits).toFixed(2)),
      isolatedTotal: Number(isolatedTotal.toFixed(2)),
      ungroupedCount,
    },
  });
});

apiRouter.post('/transactions', (req, res) => {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  let accountId = String(body.account_id || '');
  const rawName = String(body.raw_name || body.store_name || '').trim();
  const amount = Math.abs(Number(body.amount || 0));
  const direction = body.direction === 'credit' ? 'credit' : 'debit';
  const date = String(body.date || new Date().toISOString().slice(0, 10));

  if (!rawName || amount <= 0) {
    res.status(400).json({ error: 'Merchant/description and positive amount are required.' });
    return;
  }

  // Flexible off-bank / fintech / BNPL / external source support: Cash, PayPal, Venmo, Cash App, Apple Cash, Affirm, Klarna, Gift Cards, or ANY custom service!
  const now = new Date().toISOString();
  const PRESET_SOURCES: Record<
    string,
    { id: string; name: string; institution: string; type: string; subtype: string; color: string; isLiability: number }
  > = {
    __cash__: { id: 'acct-cash-wallet', name: 'Cash / Wallet', institution: 'Cash', type: 'cash', subtype: 'cash', color: '#10b981', isLiability: 0 },
    __paypal__: { id: 'acct-paypal', name: 'PayPal Balance', institution: 'PayPal', type: 'depository', subtype: 'p2p', color: '#3b82f6', isLiability: 0 },
    __venmo__: { id: 'acct-venmo', name: 'Venmo Balance', institution: 'Venmo', type: 'depository', subtype: 'p2p', color: '#06b6d4', isLiability: 0 },
    __cashapp__: { id: 'acct-cashapp', name: 'Cash App Balance', institution: 'Cash App', type: 'depository', subtype: 'p2p', color: '#22c55e', isLiability: 0 },
    __applecash__: { id: 'acct-apple-cash', name: 'Apple Cash', institution: 'Apple', type: 'depository', subtype: 'p2p', color: '#94a3b8', isLiability: 0 },
    __p2p__: { id: 'acct-p2p-wallet', name: 'Venmo / Cash App / PayPal', institution: 'P2P Wallet', type: 'depository', subtype: 'p2p', color: '#06b6d4', isLiability: 0 },
    __affirm__: { id: 'acct-affirm', name: 'Affirm Installments', institution: 'Affirm', type: 'loan', subtype: 'bnpl', color: '#6366f1', isLiability: 1 },
    __klarna__: { id: 'acct-klarna', name: 'Klarna / Afterpay BNPL', institution: 'Klarna / Afterpay', type: 'loan', subtype: 'bnpl', color: '#ec4899', isLiability: 1 },
    __giftcard__: { id: 'acct-gift-cards', name: 'Gift Cards & Store Credit', institution: 'External Credit', type: 'other_asset', subtype: 'gift_card', color: '#f59e0b', isLiability: 0 },
  };

  if (!accountId || accountId in PRESET_SOURCES || accountId === '__custom__') {
    let targetId = 'acct-cash-wallet';
    let targetName = 'Cash / Wallet';
    let targetInst = 'External';
    let targetType = 'other_asset';
    let targetSubtype = 'misc';
    let targetColor = '#10b981';
    let targetIsLiability = 0;

    if (accountId === '__custom__' && body.custom_source_name && String(body.custom_source_name).trim()) {
      targetName = String(body.custom_source_name).trim();
      const slug = targetName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'misc';
      targetId = `acct-custom-${slug}`;
      targetInst = 'External Service';
      targetType = String(body.custom_source_type || 'other_asset');
      targetIsLiability = targetType === 'loan' || targetType === 'credit' ? 1 : 0;
      targetSubtype = targetIsLiability ? 'bnpl' : 'misc';
      targetColor = targetIsLiability ? '#f43f5e' : '#a855f7';
    } else {
      const preset = PRESET_SOURCES[accountId || '__cash__'] || PRESET_SOURCES.__cash__;
      targetId = preset.id;
      targetName = preset.name;
      targetInst = preset.institution;
      targetType = preset.type;
      targetSubtype = preset.subtype;
      targetColor = preset.color;
      targetIsLiability = preset.isLiability;
    }

    accountId = targetId;
    const existingSource = db.prepare('SELECT id, balance, is_liability FROM accounts WHERE id = ?').get(accountId) as
      | { id: string; balance: number; is_liability: number }
      | undefined;
    if (!existingSource) {
      const initBal =
        body.update_source_balance === false
          ? 0
          : targetIsLiability
            ? direction === 'debit'
              ? Number(amount.toFixed(2))
              : 0
            : direction === 'credit'
              ? Number(amount.toFixed(2))
              : 0;
      db.prepare(`
        INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
        VALUES (?, 'manual', ?, ?, NULL, ?, ?, ?, ?, 'USD', ?, ?, ?)
      `).run(accountId, targetInst, targetName, targetType, targetSubtype, targetColor, initBal, targetIsLiability, now, now);
    } else if (body.update_source_balance !== false && body.update_cash_balance !== false) {
      // For liabilities (Affirm/Klarna/BNPL), a debit purchase increases debt balance and a credit/payment lowers it.
      // For assets (PayPal/Venmo/Cash), a credit increases balance and a debit lowers it.
      const delta = existingSource.is_liability === 1
        ? direction === 'debit' ? amount : -amount
        : direction === 'credit' ? amount : -amount;
      const nextBal = Math.max(0, Number((existingSource.balance + delta).toFixed(2)));
      db.prepare('UPDATE accounts SET balance = ?, last_synced = ? WHERE id = ?').run(
        nextBal,
        now,
        accountId
      );
    }
  }

  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
  const norm = normalizeMerchantName(rawName, aliases);
  const storeName = String(body.store_name || '').trim() || norm.storeName;
  const category = String(body.category || '').trim() || norm.suggestedCategory;
  const isIsolated = body.is_isolated ? 1 : 0;
  const id = `tx-${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(`
    INSERT INTO transactions (id, account_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, is_isolated, plan_label, plan_total_months, plan_current_month, plan_apr, plan_promo_end, sinking_fund_id, tax_tag, plan_intent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    accountId,
    date,
    Number(amount.toFixed(2)),
    direction,
    rawName,
    storeName,
    storeName,
    category,
    body.pending ? 1 : 0,
    body.notes ? String(body.notes) : null,
    norm.isAmazon ? 1 : 0,
    isIsolated,
    body.plan_label ? String(body.plan_label) : null,
    body.plan_total_months ? Number(body.plan_total_months) : null,
    body.plan_current_month ? Number(body.plan_current_month) : null,
    body.plan_apr != null && body.plan_apr !== '' ? Number(body.plan_apr) : null,
    body.plan_promo_end ? String(body.plan_promo_end) : null,
    body.sinking_fund_id ? String(body.sinking_fund_id) : null,
    body.tax_tag ? String(body.tax_tag) : null,
    body.plan_intent ? String(body.plan_intent) : null,
    now
  );

  reconcileAmazonTransactions();
  res.json({ ok: true, id, accountId });
});

apiRouter.patch('/transactions/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(req.params.id) as
    | {
        account_id: string;
        date: string;
        amount: number;
        direction: string;
        raw_name: string;
        merchant_name: string;
        store_name: string;
        category: string;
        pending: number;
        notes: string | null;
        is_isolated: number;
        plan_label: string | null;
        plan_total_months: number | null;
        plan_current_month: number | null;
        plan_apr: number | null;
        plan_promo_end: string | null;
        sinking_fund_id: string | null;
        tax_tag: string | null;
        plan_intent: string | null;
        is_ungrouped: number;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Transaction not found' });
    return;
  }
  const b = req.body as Record<string, unknown>;

  let nextAccountId = existing.account_id;
  if (b.account_id !== undefined && String(b.account_id).trim() !== '') {
    const candidateAcct = String(b.account_id).trim();
    const acctExists = db.prepare('SELECT id FROM accounts WHERE id = ?').get(candidateAcct);
    if (!acctExists) {
      res.status(400).json({ error: 'Selected account does not exist.' });
      return;
    }
    nextAccountId = candidateAcct;
  }

  let nextAmount = existing.amount;
  if (b.amount !== undefined && b.amount !== '') {
    const parsedAmt = Math.abs(Number(b.amount));
    if (!Number.isFinite(parsedAmt)) {
      res.status(400).json({ error: 'Amount must be a valid number.' });
      return;
    }
    nextAmount = Number(parsedAmt.toFixed(2));
  }

  const nextDate =
    b.date !== undefined && String(b.date).trim() !== ''
      ? String(b.date).trim().slice(0, 10)
      : existing.date;
  const nextStoreName =
    b.store_name !== undefined && String(b.store_name).trim() !== ''
      ? String(b.store_name).trim()
      : existing.store_name;
  const nextRawName =
    b.raw_name !== undefined && String(b.raw_name).trim() !== ''
      ? String(b.raw_name).trim()
      : existing.raw_name;
  const nextMerchantName =
    b.merchant_name !== undefined && String(b.merchant_name).trim() !== ''
      ? String(b.merchant_name).trim()
      : b.store_name !== undefined && String(b.store_name).trim() !== ''
        ? nextStoreName
        : existing.merchant_name;
  const nextPending = b.pending !== undefined ? (b.pending ? 1 : 0) : existing.pending;
  const nextIsUngrouped =
    b.is_ungrouped !== undefined ? (b.is_ungrouped ? 1 : 0) : existing.is_ungrouped;

  db.prepare(`
    UPDATE transactions SET
      account_id = ?,
      date = ?,
      amount = ?,
      direction = ?,
      raw_name = ?,
      merchant_name = ?,
      store_name = ?,
      category = ?,
      pending = ?,
      notes = ?,
      is_isolated = ?,
      plan_label = ?,
      plan_total_months = ?,
      plan_current_month = ?,
      plan_apr = ?,
      plan_promo_end = ?,
      sinking_fund_id = ?,
      tax_tag = ?,
      plan_intent = ?,
      is_ungrouped = ?
    WHERE id = ?
  `).run(
    nextAccountId,
    nextDate,
    nextAmount,
    b.direction === 'credit' || b.direction === 'debit' ? b.direction : existing.direction,
    nextRawName,
    nextMerchantName,
    nextStoreName,
    b.category !== undefined ? String(b.category).trim() : existing.category,
    nextPending,
    b.notes !== undefined ? (b.notes ? String(b.notes) : null) : existing.notes,
    b.is_isolated !== undefined ? (b.is_isolated ? 1 : 0) : existing.is_isolated,
    b.plan_label !== undefined ? (b.plan_label ? String(b.plan_label) : null) : existing.plan_label,
    b.plan_total_months !== undefined
      ? b.plan_total_months === null || b.plan_total_months === ''
        ? null
        : Number(b.plan_total_months)
      : existing.plan_total_months,
    b.plan_current_month !== undefined
      ? b.plan_current_month === null || b.plan_current_month === ''
        ? null
        : Number(b.plan_current_month)
      : existing.plan_current_month,
    b.plan_apr !== undefined
      ? b.plan_apr === null || b.plan_apr === ''
        ? null
        : Number(b.plan_apr)
      : existing.plan_apr,
    b.plan_promo_end !== undefined
      ? b.plan_promo_end
        ? String(b.plan_promo_end)
        : null
      : existing.plan_promo_end,
    b.sinking_fund_id !== undefined
      ? b.sinking_fund_id
        ? String(b.sinking_fund_id)
        : null
      : existing.sinking_fund_id,
    b.tax_tag !== undefined ? (b.tax_tag ? String(b.tax_tag) : null) : existing.tax_tag,
    b.plan_intent !== undefined ? (b.plan_intent ? String(b.plan_intent) : null) : existing.plan_intent,
    nextIsUngrouped,
    req.params.id
  );
  res.json({ ok: true });
});

apiRouter.post('/transactions/batch', (req, res) => {
  const {
    ids,
    action,
    storeName,
    saveAlias = false,
    planLabel,
    planTotalMonths,
    planPromoEnd,
    taxTag,
    planIntent,
  } = req.body as {
    ids?: string[];
    action?: 'group_store' | 'ungroup' | 'restore_group' | 'isolate' | 'unisolate' | 'tax_tag' | 'plan_intent';
    storeName?: string;
    saveAlias?: boolean;
    planLabel?: string;
    planTotalMonths?: number | null;
    planPromoEnd?: string | null;
    taxTag?: string | null;
    planIntent?: 'balance_transfer' | 'payment_plan' | null;
  };
  if (!Array.isArray(ids) || ids.length === 0 || !action) {
    res.status(400).json({ error: 'ids[] and action are required.' });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  let updated = 0;

  db.exec('BEGIN');
  try {
    if (action === 'group_store') {
      const target = String(storeName || '').trim();
      if (!target) throw new Error('storeName is required for group_store.');
      const sel = db.prepare('SELECT store_name, raw_name FROM transactions WHERE id = ?');
      const upd = db.prepare(
        'UPDATE transactions SET store_name = ?, is_ungrouped = 0 WHERE id = ?'
      );
      const insAlias = db.prepare(
        'INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, NULL, ?)'
      );
      const seenPatterns = new Set<string>();
      for (const id of ids) {
        const prev = sel.get(id) as { store_name: string; raw_name: string } | undefined;
        if (!prev) continue;
        upd.run(target, id);
        updated++;
        if (saveAlias && prev.store_name !== target && !seenPatterns.has(prev.store_name)) {
          seenPatterns.add(prev.store_name);
          insAlias.run(`alias-${crypto.randomUUID().slice(0, 10)}`, prev.store_name, target, now);
        }
      }
      logAudit('BATCH_GROUPED', `Grouped ${updated} transaction(s) into "${target}"`);
    } else if (action === 'ungroup') {
      const upd = db.prepare(
        'UPDATE transactions SET previous_store_name = COALESCE(NULLIF(store_name, \'\'), previous_store_name), is_ungrouped = 1 WHERE id = ?'
      );
      for (const id of ids) {
        const info = upd.run(id);
        updated += Number(info.changes || 0);
      }
      logAudit('TX_UNGROUPED', `Moved ${updated} transaction(s) to Ungrouped inbox`);
    } else if (action === 'restore_group') {
      const upd = db.prepare(
        'UPDATE transactions SET store_name = COALESCE(NULLIF(previous_store_name, \'\'), store_name), is_ungrouped = 0 WHERE id = ?'
      );
      for (const id of ids) {
        const info = upd.run(id);
        updated += Number(info.changes || 0);
      }
      logAudit('TX_REGROUPED_RESTORE', `Restored ${updated} ungrouped transaction(s) to previous store`);
    } else if (action === 'isolate') {
      const upd = db.prepare(
        'UPDATE transactions SET is_isolated = 1, plan_label = COALESCE(?, plan_label, ?), plan_total_months = COALESCE(?, plan_total_months), plan_promo_end = COALESCE(?, plan_promo_end) WHERE id = ?'
      );
      for (const id of ids) {
        upd.run(
          planLabel || null,
          'Planned Purchase',
          planTotalMonths ?? null,
          planPromoEnd || null,
          id
        );
        updated++;
      }
      logAudit('BATCH_ISOLATED', `Isolated ${updated} checked transaction(s)`);
    } else if (action === 'unisolate') {
      const upd = db.prepare(
        'UPDATE transactions SET is_isolated = 0, plan_label = NULL, plan_total_months = NULL, plan_current_month = NULL, plan_promo_end = NULL WHERE id = ?'
      );
      for (const id of ids) {
        upd.run(id);
        updated++;
      }
    } else if (action === 'tax_tag') {
      const upd = db.prepare('UPDATE transactions SET tax_tag = ? WHERE id = ?');
      for (const id of ids) {
        upd.run(taxTag ? String(taxTag) : null, id);
        updated++;
      }
    } else if (action === 'plan_intent') {
      const upd = db.prepare('UPDATE transactions SET plan_intent = ? WHERE id = ?');
      for (const id of ids) {
        upd.run(planIntent ? String(planIntent) : null, id);
        updated++;
      }
      logAudit(
        'PLAN_INTENT_FLAGGED',
        `Flagged ${updated} transaction(s) as ${planIntent || 'cleared'}`
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: (err as Error).message });
    return;
  }
  res.json({ ok: true, updated });
});

apiRouter.delete('/transactions/:id', (req, res) => {
  getDb().prepare('DELETE FROM transactions WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- STORES (GROUPED BY STORE NAME) ----------

apiRouter.get('/stores', (req, res) => {
  const includeIsolated = req.query.includeIsolated === 'true';
  const all = getAllEnrichedTransactions();
  const filtered = includeIsolated ? all : all.filter((t) => t.is_isolated === 0);

  const ungroupedTxs = filtered.filter((t) => t.is_ungrouped === 1);
  const groupedTxs = filtered.filter((t) => t.is_ungrouped === 0);

  const groups = new Map<
    string,
    {
      storeName: string;
      primaryCategory: string;
      transactionCount: number;
      isolatedCount: number;
      totalDebits: number;
      totalCredits: number;
      netSpend: number;
      avgTicket: number;
      lastDate: string;
      accounts: Map<string, { id: string; name: string; mask: string | null; color: string; count: number }>;
      transactions: EnrichedTxRow[];
      amazonItemsCount: number;
    }
  >();

  for (const tx of groupedTxs) {
    const key = tx.store_name;
    let g = groups.get(key);
    if (!g) {
      g = {
        storeName: key,
        primaryCategory: tx.category,
        transactionCount: 0,
        isolatedCount: 0,
        totalDebits: 0,
        totalCredits: 0,
        netSpend: 0,
        avgTicket: 0,
        lastDate: tx.date,
        accounts: new Map(),
        transactions: [],
        amazonItemsCount: 0,
      };
      groups.set(key, g);
    }
    g.transactionCount++;
    if (tx.is_isolated === 1) g.isolatedCount++;
    if (tx.direction === 'credit') {
      g.totalCredits += tx.amount;
      g.netSpend -= tx.amount;
    } else {
      g.totalDebits += tx.amount;
      g.netSpend += tx.amount;
    }
    if (tx.date > g.lastDate) g.lastDate = tx.date;
    g.amazonItemsCount += tx.amazon_items?.length || 0;
    g.transactions.push(tx);

    const aPrev = g.accounts.get(tx.account_id) || {
      id: tx.account_id,
      name: tx.account_name,
      mask: tx.account_mask,
      color: tx.account_color,
      count: 0,
    };
    aPrev.count++;
    g.accounts.set(tx.account_id, aPrev);
  }

  const stores = Array.from(groups.values())
    .map((g) => ({
      storeName: g.storeName,
      primaryCategory: g.primaryCategory,
      transactionCount: g.transactionCount,
      isolatedCount: g.isolatedCount,
      totalDebits: Number(g.totalDebits.toFixed(2)),
      totalCredits: Number(g.totalCredits.toFixed(2)),
      netSpend: Number(g.netSpend.toFixed(2)),
      avgTicket: Number(
        (g.totalDebits / Math.max(1, g.transactions.filter((t) => t.direction === 'debit').length)).toFixed(2)
      ),
      lastDate: g.lastDate,
      accounts: Array.from(g.accounts.values()),
      amazonItemsCount: g.amazonItemsCount,
      transactions: g.transactions,
    }))
    .sort((a, b) => b.netSpend - a.netSpend);

  const existingStoreNames = stores.map((s) => s.storeName);
  const ungrouped = ungroupedTxs.map((tx) => {
    const scored = existingStoreNames
      .map((name) => ({
        storeName: name,
        score: Math.max(
          compositeFuzzyScore(tx.raw_name, name).score,
          compositeFuzzyScore(tx.previous_store_name || tx.store_name, name).score
        ),
      }))
      .filter((x) => x.score >= 0.4)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    return {
      ...tx,
      suggestedStores: scored,
    };
  });

  res.json({ stores, ungrouped, includeIsolated });
});

apiRouter.post('/stores/merge', (req, res) => {
  const { targetStore, sourceStores, saveAlias = true } = req.body as {
    targetStore?: string;
    sourceStores?: string[];
    saveAlias?: boolean;
  };
  if (!targetStore || !Array.isArray(sourceStores) || sourceStores.length === 0) {
    res.status(400).json({ error: 'targetStore and sourceStores[] are required' });
    return;
  }
  const db = getDb();
  const upd = db.prepare('UPDATE transactions SET store_name = ? WHERE store_name = ?');
  const insAlias = db.prepare(`
    INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at)
    VALUES (?, ?, ?, NULL, ?)
  `);
  const now = new Date().toISOString();
  let updatedRows = 0;

  db.exec('BEGIN');
  try {
    for (const src of sourceStores) {
      if (src === targetStore) continue;
      const info = upd.run(targetStore.trim(), src);
      updatedRows += Number(info.changes || 0);
      if (saveAlias) {
        insAlias.run(`alias-${crypto.randomUUID().slice(0, 10)}`, src, targetStore.trim(), now);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit('STORES_MERGED', `Merged ${sourceStores.join(', ')} → ${targetStore} (${updatedRows} txs)`);
  res.json({ ok: true, updatedRows });
});

// ---------- FUZZY STUDIO ----------

apiRouter.get('/fuzzy/analysis', (_req, res) => {
  const db = getDb();
  const txs = getAllEnrichedTransactions();
  const mergeSuggestions = findStoreMergeSuggestions(txs);
  const potentialDuplicates = findPotentialDuplicates(txs);
  const aliases = db.prepare('SELECT * FROM merchant_aliases ORDER BY created_at DESC').all();
  res.json({ mergeSuggestions, potentialDuplicates, aliases });
});

apiRouter.get('/fuzzy/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  const minScore = Math.max(0.2, Math.min(0.95, Number(req.query.minScore || 0.45)));
  if (!q) {
    res.json({ query: '', matches: [] });
    return;
  }
  const txs = getAllEnrichedTransactions();
  const matches = [];
  for (const tx of txs) {
    const storeBreak = compositeFuzzyScore(q, tx.store_name);
    const rawBreak = compositeFuzzyScore(q, tx.raw_name);
    let best =
      storeBreak.score >= rawBreak.score
        ? { field: 'Store Name', text: tx.store_name, breakdown: storeBreak }
        : { field: 'Raw Bank Descriptor', text: tx.raw_name, breakdown: rawBreak };

    for (const it of tx.amazon_items || []) {
      const ib = compositeFuzzyScore(q, it.title);
      if (ib.score > best.breakdown.score) {
        best = { field: 'Receipt Line Item', text: it.title, breakdown: ib };
      }
    }

    if (best.breakdown.score >= minScore) {
      matches.push({
        transaction: tx,
        matchedField: best.field,
        matchedText: best.text,
        breakdown: best.breakdown,
      });
    }
  }
  matches.sort((a, b) => b.breakdown.score - a.breakdown.score);
  res.json({ query: q, matches: matches.slice(0, 60) });
});

apiRouter.post('/fuzzy/aliases', (req, res) => {
  const { pattern, canonical_name, default_category } = req.body as {
    pattern?: string;
    canonical_name?: string;
    default_category?: string;
  };
  if (!pattern || !canonical_name) {
    res.status(400).json({ error: 'pattern and canonical_name are required' });
    return;
  }
  const db = getDb();
  const id = `alias-${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(`
    INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, pattern.trim(), canonical_name.trim(), default_category || null, new Date().toISOString());

  const txs = db.prepare('SELECT id, raw_name, store_name FROM transactions').all() as unknown as Array<{
    id: string;
    raw_name: string;
    store_name: string;
  }>;
  const upd = db.prepare('UPDATE transactions SET store_name = ?, category = COALESCE(?, category) WHERE id = ?');
  let applied = 0;
  for (const tx of txs) {
    if (
      tx.raw_name.toLowerCase().includes(pattern.toLowerCase()) ||
      compositeFuzzyScore(tx.store_name, pattern).score >= 0.85
    ) {
      upd.run(canonical_name.trim(), default_category || null, tx.id);
      applied++;
    }
  }
  res.json({ ok: true, id, applied });
});

apiRouter.delete('/fuzzy/aliases/:id', (req, res) => {
  getDb().prepare('DELETE FROM merchant_aliases WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- MULTI-RETAILER (AMAZON, TARGET, COSTCO, WALMART) RECEIPTS ----------

apiRouter.get('/amazon/orders', (_req, res) => {
  const db = getDb();
  const orders = db
    .prepare('SELECT * FROM amazon_orders ORDER BY order_date DESC')
    .all() as Array<Record<string, unknown>>;
  const items = db.prepare('SELECT * FROM amazon_items').all() as Array<Record<string, unknown>>;
  const matches = db
    .prepare(`
      SELECT m.*, t.date as tx_date, t.amount as tx_amount, t.raw_name as tx_raw_name,
             a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM amazon_matches m
      JOIN transactions t ON t.id = m.transaction_id
      JOIN accounts a ON a.id = t.account_id
    `)
    .all() as Array<Record<string, unknown>>;

  const itemsByOrder = new Map<string, Array<Record<string, unknown>>>();
  for (const it of items) {
    const oid = String(it.order_id);
    const arr = itemsByOrder.get(oid) || [];
    arr.push(it);
    itemsByOrder.set(oid, arr);
  }

  const matchesByOrder = new Map<string, Array<Record<string, unknown>>>();
  for (const m of matches) {
    const oid = String(m.order_id);
    const arr = matchesByOrder.get(oid) || [];
    arr.push(m);
    matchesByOrder.set(oid, arr);
  }

  const enrichedOrders = orders.map((o) => ({
    ...o,
    retailer: String(o.retailer || 'Amazon'),
    items: itemsByOrder.get(String(o.order_id)) || [],
    matchedTransactions: matchesByOrder.get(String(o.order_id)) || [],
  }));

  const unmatchedTx = db
    .prepare(`
      SELECT t.*, a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN amazon_matches m ON m.transaction_id = t.id
      WHERE t.is_amazon = 1 AND t.direction = 'debit' AND m.id IS NULL
      ORDER BY t.date DESC
    `)
    .all();

  const catMap = new Map<string, { count: number; total: number }>();
  for (const it of items) {
    const cat = String(it.category || 'General Shopping');
    const prev = catMap.get(cat) || { count: 0, total: 0 };
    prev.count += Number(it.quantity || 1);
    prev.total += Number(it.item_total || 0);
    catMap.set(cat, prev);
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, v]) => ({ category, count: v.count, total: Number(v.total.toFixed(2)) }))
    .sort((a, b) => b.total - a.total);

  res.json({
    orders: enrichedOrders,
    unmatchedTransactions: unmatchedTx,
    categoryBreakdown,
    stats: {
      totalOrders: orders.length,
      totalItems: items.length,
      matchedTransactions: matches.length,
      unmatchedAmazonCharges: unmatchedTx.length,
    },
  });
});

apiRouter.post('/amazon/import', (req, res) => {
  try {
    const { content, retailer = 'Amazon' } = req.body as { content?: string; retailer?: string };
    if (!content) {
      res.status(400).json({ error: 'Receipt CSV or JSON content is required' });
      return;
    }
    const parsed = parseAmazonContent(content, retailer);
    if (parsed.length === 0) {
      res.status(400).json({ error: 'No orders could be parsed from the uploaded content.' });
      return;
    }
    const saved = saveAmazonOrders(parsed, 'import');
    const reconciled = reconcileAmazonTransactions();
    res.json({ ok: true, saved, reconciled });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/amazon/reconcile', (_req, res) => {
  const result = reconcileAmazonTransactions();
  res.json({ ok: true, ...result });
});

apiRouter.post('/amazon/match', (req, res) => {
  const { transactionId, orderId } = req.body as { transactionId?: string; orderId?: string };
  if (!transactionId || !orderId) {
    res.status(400).json({ error: 'transactionId and orderId are required' });
    return;
  }
  const db = getDb();
  const tx = db.prepare('SELECT amount FROM transactions WHERE id = ?').get(transactionId) as
    | { amount: number }
    | undefined;
  if (!tx) {
    res.status(404).json({ error: 'Transaction not found' });
    return;
  }
  db.prepare(`
    INSERT INTO amazon_matches (id, transaction_id, order_id, confidence, match_type, matched_amount, manual_override, created_at)
    VALUES (?, ?, ?, 1.0, 'manual', ?, 1, ?)
    ON CONFLICT(transaction_id) DO UPDATE SET
      order_id = excluded.order_id,
      confidence = 1.0,
      match_type = 'manual',
      matched_amount = excluded.matched_amount,
      manual_override = 1,
      created_at = excluded.created_at
  `).run(`amzm-${crypto.randomUUID().slice(0, 12)}`, transactionId, orderId, tx.amount, new Date().toISOString());
  res.json({ ok: true });
});

apiRouter.delete('/amazon/match/:transactionId', (req, res) => {
  getDb().prepare('DELETE FROM amazon_matches WHERE transaction_id = ?').run(req.params.transactionId);
  res.json({ ok: true });
});

// ---------- CONNECTORS ----------

apiRouter.get('/connectors/status', (_req, res) => {
  const db = getDb();
  const plaidCfg = getPlaidConfig();
  const tellerCfg = getTellerConfig();
  const plaidItems = db
    .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'plaid_item'")
    .all();
  const simpleFinItems = db
    .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'simplefin'")
    .all();
  const tellerItems = db
    .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'teller_item'")
    .all();
  res.json({
    teller: {
      configured: Boolean(tellerCfg),
      applicationId: tellerCfg?.applicationId || null,
      env: tellerCfg?.environment || 'development',
      hasCert: Boolean(tellerCfg?.certPem && tellerCfg?.keyPem),
      connections: tellerItems,
    },
    plaid: {
      configured: Boolean(plaidCfg),
      env: plaidCfg?.env || 'sandbox',
      clientIdPreview: plaidCfg ? `${plaidCfg.clientId.slice(0, 6)}••••` : null,
      connections: plaidItems,
    },
    simplefin: {
      connections: simpleFinItems,
    },
  });
});

apiRouter.post('/connectors/teller/config', (req, res) => {
  try {
    const b = req.body as {
      applicationId?: string;
      environment?: 'sandbox' | 'development' | 'production';
      certPem?: string;
      keyPem?: string;
    };
    if (!b.applicationId) {
      res.status(400).json({ error: 'Teller Application ID is required.' });
      return;
    }
    saveTellerConfig({
      applicationId: b.applicationId,
      environment:
        b.environment === 'production' || b.environment === 'sandbox' ? b.environment : 'development',
      certPem: b.certPem,
      keyPem: b.keyPem,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/teller/enroll', async (req, res) => {
  try {
    const b = req.body as { accessToken?: string; enrollmentId?: string; institutionName?: string };
    const result = await saveTellerEnrollmentAndSync({
      accessToken: b.accessToken || '',
      enrollmentId: b.enrollmentId,
      institutionName: b.institutionName,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/teller/sync', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await syncAllTellerItems()) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/plaid/config', (req, res) => {
  try {
    const { env, clientId, secret } = req.body as {
      env?: 'sandbox' | 'production';
      clientId?: string;
      secret?: string;
    };
    if (!clientId || !secret) {
      res.status(400).json({ error: 'Plaid Client ID and Secret are required' });
      return;
    }
    savePlaidConfig({
      env: env === 'production' ? 'production' : 'sandbox',
      clientId: clientId.trim(),
      secret: secret.trim(),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/plaid/link-token', async (_req, res) => {
  try {
    res.json(await createPlaidLinkToken());
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/plaid/exchange', async (req, res) => {
  try {
    const { publicToken, institutionName } = req.body as {
      publicToken?: string;
      institutionName?: string;
    };
    if (!publicToken) {
      res.status(400).json({ error: 'publicToken is required' });
      return;
    }
    res.json({ ok: true, ...(await exchangePlaidPublicToken(publicToken, institutionName)) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/plaid/sandbox-quick-link', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await createPlaidSandboxQuickLink()) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/plaid/sync', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await syncAllPlaidItems()) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/simplefin/claim', async (req, res) => {
  try {
    const { setupToken, label } = req.body as { setupToken?: string; label?: string };
    res.json({ ok: true, ...(await claimSimpleFinToken(setupToken || '', label || 'SimpleFIN Bridge')) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/simplefin/sync', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await syncAllSimpleFin()) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/auto-sync', async (_req, res) => {
  const db = getDb();
  const tellerCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'teller_item'").get() as { c: number }).c;
  const plaidCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'plaid_item'").get() as { c: number }).c;
  const sfinCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'simplefin'").get() as { c: number }).c;
  if (tellerCount === 0 && plaidCount === 0 && sfinCount === 0) {
    res.json({ ok: true, connectedCount: 0, accounts: 0, transactions: 0 });
    return;
  }
  let accounts = 0;
  let transactions = 0;
  const errors: string[] = [];
  if (tellerCount > 0) {
    try {
      const t = await syncAllTellerItems();
      accounts += t.accounts;
      transactions += t.transactions;
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  if (plaidCount > 0) {
    try {
      const p = await syncAllPlaidItems();
      accounts += p.accounts;
      transactions += p.transactions;
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  if (sfinCount > 0) {
    try {
      const s = await syncAllSimpleFin();
      accounts += s.accounts;
      transactions += s.transactions;
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  const now = new Date().toISOString();
  setMeta('last_auto_sync', now);
  res.json({
    ok: true,
    connectedCount: tellerCount + plaidCount + sfinCount,
    accounts,
    transactions,
    lastAutoSync: now,
    errors,
  });
});

apiRouter.post('/connectors/statement/import', (req, res) => {
  try {
    const { accountId, content, format, invertSign } = req.body as {
      accountId?: string;
      content?: string;
      format?: 'auto' | 'csv' | 'ofx';
      invertSign?: boolean;
    };
    if (!accountId || !content) {
      res.status(400).json({ error: 'accountId and file content are required' });
      return;
    }
    res.json({ ok: true, ...importStatementTransactions({ accountId, content, format, invertSign }) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/smart-paste', (req, res) => {
  try {
    const { text, fallbackAccountId } = req.body as { text?: string; fallbackAccountId?: string };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Paste a bank alert, receipt text, or copied transactions.' });
      return;
    }
    res.json({ ok: true, ...importSmartBankText({ text, fallbackAccountId }) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/connectors/demo/reset', (_req, res) => {
  res.json({ ok: true, ...seedDemoData(true) });
});

apiRouter.post('/connectors/demo/clear', (req, res) => {
  const mode = req.body?.mode === 'all' ? 'all' : 'demo_only';
  const db = getDb();
  db.exec('BEGIN');
  try {
    if (mode === 'all') {
      db.exec(`
        DELETE FROM amazon_matches;
        DELETE FROM amazon_items;
        DELETE FROM amazon_orders;
        DELETE FROM transactions;
        DELETE FROM accounts;
        DELETE FROM merchant_aliases;
        DELETE FROM budgets;
        DELETE FROM sinking_funds;
        DELETE FROM recurring_overrides;
        DELETE FROM credit_scores;
        DELETE FROM net_worth_snapshots;
        DELETE FROM bill_reminders;
        DELETE FROM retirement_plans;
        DELETE FROM mortgages;
        DELETE FROM income_sources;
      `);
    } else {
      // Remove only seeded demo records while preserving any real user-created/synced data
      db.exec(`
        DELETE FROM amazon_matches WHERE order_id IN (SELECT order_id FROM amazon_orders WHERE source = 'demo') OR transaction_id LIKE 'demo-tx-%';
        DELETE FROM amazon_items WHERE order_id IN (SELECT order_id FROM amazon_orders WHERE source = 'demo');
        DELETE FROM amazon_orders WHERE source = 'demo';
        DELETE FROM transactions WHERE id LIKE 'demo-tx-%' OR account_id IN ('acct-chase-sapphire','acct-amex-gold','acct-capone-savor','acct-citi-custom','acct-auto-loan','acct-chase-checking','acct-marcus-hysa','acct-fidelity-brokerage','acct-vanguard-401k');
        DELETE FROM accounts WHERE provider = 'demo' OR id IN ('acct-auto-loan','acct-fidelity-brokerage','acct-vanguard-401k');
        DELETE FROM budgets WHERE id IN ('bgt-1','bgt-2','bgt-3','bgt-4','bgt-5','bgt-6');
        DELETE FROM sinking_funds WHERE id IN ('sf-tech','sf-travel','sf-home');
        DELETE FROM credit_scores WHERE id LIKE 'cs-demo-%';
        DELETE FROM net_worth_snapshots WHERE id LIKE 'snap-demo-%';
      `);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  logAudit(
    mode === 'all' ? 'VAULT_CLEARED_ALL' : 'DEMO_DATA_CLEARED',
    mode === 'all'
      ? 'Cleared all financial records for a blank slate (passphrase & encrypted keys preserved)'
      : 'Cleared sample demo dataset while preserving user-added accounts/records'
  );
  res.json({ ok: true, mode });
});

// ---------- RETIREMENT & INVESTMENTS (401k, IRA, HSA, Brokerage) ----------

apiRouter.get('/retirement', (_req, res) => {
  res.json(computeRetirementHub());
});

apiRouter.post('/retirement', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertRetirementPlan({
      accountId: b.accountId ? String(b.accountId) : null,
      name: String(b.name || '').trim(),
      accountType: b.accountType ? String(b.accountType) : '401k',
      institution: b.institution ? String(b.institution) : undefined,
      balance: Number(b.balance || 0),
      monthlyContribution: Number(b.monthlyContribution || 0),
      employerMatchMonthly: Number(b.employerMatchMonthly || 0),
      employerMatchPct: Number(b.employerMatchPct || 0),
      annualSalary: Number(b.annualSalary || 0),
      expectedReturnPct: b.expectedReturnPct !== undefined ? Number(b.expectedReturnPct) : 7.0,
      annualIrsLimit: b.annualIrsLimit != null && b.annualIrsLimit !== '' ? Number(b.annualIrsLimit) : null,
      notes: b.notes ? String(b.notes) : undefined,
      syncAccount: b.syncAccount !== false,
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.patch('/retirement/:id', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertRetirementPlan({
      id: req.params.id,
      ...(b.accountId !== undefined ? { accountId: b.accountId ? String(b.accountId) : null } : {}),
      ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
      ...(b.accountType !== undefined ? { accountType: String(b.accountType) } : {}),
      ...(b.institution !== undefined ? { institution: String(b.institution) } : {}),
      ...(b.balance !== undefined ? { balance: Number(b.balance) } : {}),
      ...(b.monthlyContribution !== undefined ? { monthlyContribution: Number(b.monthlyContribution) } : {}),
      ...(b.employerMatchMonthly !== undefined ? { employerMatchMonthly: Number(b.employerMatchMonthly) } : {}),
      ...(b.employerMatchPct !== undefined ? { employerMatchPct: Number(b.employerMatchPct) } : {}),
      ...(b.annualSalary !== undefined ? { annualSalary: Number(b.annualSalary) } : {}),
      ...(b.expectedReturnPct !== undefined && b.expectedReturnPct !== '' ? { expectedReturnPct: Number(b.expectedReturnPct) } : {}),
      ...(b.annualIrsLimit !== undefined ? { annualIrsLimit: b.annualIrsLimit != null && b.annualIrsLimit !== '' ? Number(b.annualIrsLimit) : null } : {}),
      ...(b.notes !== undefined ? { notes: b.notes ? String(b.notes) : null } : {}),
      ...(b.syncAccount !== undefined ? { syncAccount: Boolean(b.syncAccount) } : {}),
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
});

apiRouter.delete('/retirement/:id', (req, res) => {
  deleteRetirementPlan(req.params.id);
  res.json({ ok: true });
});

// ---------- MORTGAGES & EXTRA PRINCIPAL AMORTIZATION ----------

apiRouter.get('/mortgages', (_req, res) => {
  res.json(computeMortgageHub());
});

apiRouter.post('/mortgages', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertMortgage({
      name: String(b.name || 'Home Mortgage').trim(),
      lender: b.lender ? String(b.lender) : undefined,
      homeValue: Number(b.homeValue || 0),
      originalBalance: Number(b.originalBalance || 0),
      balance: Number(b.balance || 0),
      interestRate: Number(b.interestRate || 0),
      maturityDate: b.maturityDate ? String(b.maturityDate) : null,
      termMonths: b.termMonths ? Number(b.termMonths) : 360,
      monthlyPI: Number(b.monthlyPI || 0),
      monthlyTaxEscrow: Number(b.monthlyTaxEscrow || 0),
      monthlyInsurance: Number(b.monthlyInsurance || 0),
      monthlyPmi: Number(b.monthlyPmi || 0),
      monthlyPmiHoa: Number(b.monthlyPmiHoa || 0),
      dueDay: b.dueDay ? Number(b.dueDay) : 1,
      extraMonthlyPrincipal: Number(b.extraMonthlyPrincipal || 0),
      notes: b.notes ? String(b.notes) : undefined,
      syncAccounts: b.syncAccounts !== false,
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.patch('/mortgages/:id', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertMortgage({
      id: req.params.id,
      ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
      ...(b.lender !== undefined ? { lender: String(b.lender) } : {}),
      ...(b.homeValue !== undefined ? { homeValue: Number(b.homeValue) } : {}),
      ...(b.originalBalance !== undefined ? { originalBalance: Number(b.originalBalance) } : {}),
      ...(b.balance !== undefined ? { balance: Number(b.balance) } : {}),
      ...(b.interestRate !== undefined ? { interestRate: Number(b.interestRate) } : {}),
      ...(b.maturityDate !== undefined ? { maturityDate: b.maturityDate ? String(b.maturityDate) : null } : {}),
      ...(b.termMonths !== undefined ? { termMonths: Number(b.termMonths) } : {}),
      ...(b.monthlyPI !== undefined ? { monthlyPI: Number(b.monthlyPI) } : {}),
      ...(b.monthlyTaxEscrow !== undefined ? { monthlyTaxEscrow: Number(b.monthlyTaxEscrow) } : {}),
      ...(b.monthlyInsurance !== undefined ? { monthlyInsurance: Number(b.monthlyInsurance) } : {}),
      ...(b.monthlyPmi !== undefined ? { monthlyPmi: Number(b.monthlyPmi) } : {}),
      ...(b.monthlyPmiHoa !== undefined ? { monthlyPmiHoa: Number(b.monthlyPmiHoa) } : {}),
      ...(b.dueDay !== undefined ? { dueDay: Number(b.dueDay) } : {}),
      ...(b.extraMonthlyPrincipal !== undefined ? { extraMonthlyPrincipal: Number(b.extraMonthlyPrincipal) } : {}),
      ...(b.notes !== undefined ? { notes: b.notes ? String(b.notes) : null } : {}),
      ...(b.syncAccounts !== undefined ? { syncAccounts: Boolean(b.syncAccounts) } : {}),
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
});

apiRouter.delete('/mortgages/:id', (req, res) => {
  deleteMortgage(req.params.id);
  res.json({ ok: true });
});

apiRouter.post('/mortgages/simulate', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const balance = Math.max(0, Number(b.balance || 0));
    const interestRatePct = Math.max(0, Number(b.interestRate || 0));
    const rawPI = Number(b.monthlyPI || 0);
    const remMonths = monthsBetweenNowAndMaturity(b.maturityDate ? String(b.maturityDate) : null, Number(b.termMonths || 360));
    const monthlyPI = rawPI > 0 ? rawPI : calculateStandardMonthlyPI(balance, interestRatePct, remMonths);
    const baseline = simulateMortgageAmortization({
      balance,
      interestRatePct,
      monthlyPI,
      extraMonthlyPrincipal: 0,
      homeValue: Number(b.homeValue || 0),
      monthlyPmi: Number(b.monthlyPmi || 0),
    });
    const accelerated = simulateMortgageAmortization({
      balance,
      interestRatePct,
      monthlyPI,
      extraMonthlyPrincipal: Number(b.extraMonthlyPrincipal || 0),
      extraAnnualLumpSum: Number(b.extraAnnualLumpSum || 0),
      oneTimeLumpSum: Number(b.oneTimeLumpSum || 0),
      homeValue: Number(b.homeValue || 0),
      monthlyPmi: Number(b.monthlyPmi || 0),
    });
    res.json({
      baseline,
      accelerated,
      monthsSaved: Math.max(0, baseline.monthsToPayoff - accelerated.monthsToPayoff),
      yearsSaved: Math.round(Math.max(0, (baseline.monthsToPayoff - accelerated.monthsToPayoff) / 12) * 100) / 100,
      interestSaved: Math.round(Math.max(0, baseline.totalInterestPaid - accelerated.totalInterestPaid) * 100) / 100,
      pmiSaved: Math.round(Math.max(0, baseline.totalPmiPaid - accelerated.totalPmiPaid) * 100) / 100,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- BILLS, INCOME & SPEND-VS-INCOMING CASHFLOW ----------

apiRouter.get('/cashflow', (_req, res) => {
  res.json(computeCashflowHub());
});

apiRouter.post('/income-sources', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertIncomeSource({
      name: String(b.name || '').trim(),
      sourceType: b.sourceType ? String(b.sourceType) : 'w2',
      amount: Number(b.amount || 0),
      cadence: b.cadence ? String(b.cadence) : 'monthly',
      accountId: b.accountId ? String(b.accountId) : null,
      taxTag: b.taxTag ? String(b.taxTag) : null,
      nextPayDate: b.nextPayDate ? String(b.nextPayDate) : null,
      active: b.active !== false,
      notes: b.notes ? String(b.notes) : undefined,
      logImmediateTransaction: Boolean(b.logImmediateTransaction),
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.patch('/income-sources/:id', (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const saved = upsertIncomeSource({
      id: req.params.id,
      ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
      ...(b.sourceType !== undefined ? { sourceType: String(b.sourceType) } : {}),
      ...(b.amount !== undefined ? { amount: Number(b.amount) } : {}),
      ...(b.cadence !== undefined ? { cadence: String(b.cadence) } : {}),
      ...(b.accountId !== undefined ? { accountId: b.accountId ? String(b.accountId) : null } : {}),
      ...(b.taxTag !== undefined ? { taxTag: b.taxTag ? String(b.taxTag) : null } : {}),
      ...(b.nextPayDate !== undefined ? { nextPayDate: b.nextPayDate ? String(b.nextPayDate) : null } : {}),
      ...(b.active !== undefined ? { active: Boolean(b.active) } : {}),
      ...(b.notes !== undefined ? { notes: b.notes ? String(b.notes) : null } : {}),
    });
    res.json({ ok: true, ...saved });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
});

apiRouter.delete('/income-sources/:id', (req, res) => {
  deleteIncomeSource(req.params.id);
  res.json({ ok: true });
});

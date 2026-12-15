import {
  changeBrowserPassphrase,
  decryptJsonWithActiveKey,
  decryptPortableBackup,
  deleteBrowserPasskey,
  encryptJsonWithActiveKey,
  encryptPortableBackupWithActiveKey,
  getActiveSession,
  getBrowserAuthStatus,
  getBrowserStorageHealth,
  getDb,
  getMeta,
  hasBrowserPasscode,
  lockBrowserVault,
  logAudit,
  persistActiveVault,
  registerBrowserPasskey,
  removeBrowserPasscode,
  restoreBrowserCheckpoint,
  saveBrowserCheckpoint,
  setBrowserAutoLockMinutes,
  setBrowserPasscode,
  setMeta,
  setupBrowserVault,
  tryResumeBrowserSession,
  unlockBrowserVault,
  unlockBrowserVaultWithPasscode,
  unlockBrowserVaultWithPasskey,
} from './browserVault';
import { preloadBrowserTaxTables } from './browserTaxLoader';
import { seedDemoData } from '../../../server/db/seed';
import { computeDebtAnalytics, computeInsights, computeNetWorthSummary } from '../../../server/engines/insights';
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
} from '../../../server/engines/advanced';
import {
  computeCycleAnalytics,
  computeTransferAndPlanAdvisor,
  saveCycleTargets,
} from '../../../server/engines/cyclesAndPlans';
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
} from '../../../server/engines/wealthAndCashflow';
import {
  compositeFuzzyScore,
  findPotentialDuplicates,
  findStoreMergeSuggestions,
  normalizeMerchantName,
  type MerchantAlias,
} from '../../../server/engines/fuzzy';
import {
  parseAmazonContent,
  reconcileAmazonTransactions,
  saveAmazonOrders,
} from '../../../server/engines/amazon';
import { importSmartBankText, importStatementTransactions } from '../../../server/connectors/statement';

function uuid(): string {
  return typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 12)}`;
}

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
  plan_intent: string | null;
  account_name: string;
  account_mask: string | null;
  account_institution: string;
  account_type: string;
  account_color: string;
  matched_order_id: string | null;
  match_confidence: number | null;
  match_type: string | null;
  amazon_items: Array<{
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
}

function getAllEnrichedTransactions(): EnrichedTxRow[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        t.*,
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
    .all() as unknown as Array<Omit<EnrichedTxRow, 'amazon_items'>>;

  const items = db.prepare('SELECT * FROM amazon_items').all() as unknown as EnrichedTxRow['amazon_items'];
  const itemsByOrder = new Map<string, EnrichedTxRow['amazon_items']>();
  for (const it of items) {
    const arr = itemsByOrder.get(it.order_id) || [];
    arr.push(it);
    itemsByOrder.set(it.order_id, arr);
  }

  return rows.map((r) => ({
    ...r,
    amazon_items: r.matched_order_id ? itemsByOrder.get(r.matched_order_id) || [] : [],
  }));
}

function resolveOrCreateOffBankAccount(
  rawId: string,
  customName?: string,
  customType?: string
): string {
  const db = getDb();
  const PRESETS: Record<
    string,
    { id: string; name: string; inst: string; type: string; subtype: string; color: string; isLiab: number }
  > = {
    __cash__: { id: 'acct-cash-wallet', name: 'Cash on Hand', inst: 'Physical Cash', type: 'cash', subtype: 'cash', color: '#10b981', isLiab: 0 },
    __paypal__: { id: 'acct-paypal', name: 'PayPal', inst: 'PayPal', type: 'depository', subtype: 'p2p', color: '#3b82f6', isLiab: 0 },
    __venmo__: { id: 'acct-venmo', name: 'Venmo', inst: 'Venmo', type: 'depository', subtype: 'p2p', color: '#06b6d4', isLiab: 0 },
    __cashapp__: { id: 'acct-cashapp', name: 'Cash App', inst: 'Cash App', type: 'depository', subtype: 'p2p', color: '#22c55e', isLiab: 0 },
    __applecash__: { id: 'acct-apple-cash', name: 'Apple Cash', inst: 'Apple Cash', type: 'depository', subtype: 'p2p', color: '#94a3b8', isLiab: 0 },
    __p2p__: { id: 'acct-p2p-wallet', name: 'Peer-to-Peer / Zelle', inst: 'P2P Transfer', type: 'depository', subtype: 'p2p', color: '#0ea5e9', isLiab: 0 },
    __affirm__: { id: 'acct-affirm', name: 'Affirm (BNPL)', inst: 'Affirm', type: 'loan', subtype: 'bnpl', color: '#6366f1', isLiab: 1 },
    __klarna__: { id: 'acct-klarna', name: 'Klarna / Afterpay', inst: 'BNPL Service', type: 'loan', subtype: 'bnpl', color: '#ec4899', isLiab: 1 },
    __giftcard__: { id: 'acct-gift-cards', name: 'Gift Cards & Store Credit', inst: 'Store Credit', type: 'other_asset', subtype: 'gift_card', color: '#f59e0b', isLiab: 0 },
  };

  const preset = PRESETS[rawId];
  if (preset) {
    const existing = db.prepare('SELECT id FROM accounts WHERE id = ?').get(preset.id);
    if (!existing) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
        VALUES (?, 'manual', ?, ?, NULL, ?, ?, ?, 0, 'USD', ?, ?, ?)
      `).run(preset.id, preset.inst, preset.name, preset.type, preset.subtype, preset.color, preset.isLiab, now, now);
    }
    return preset.id;
  }

  if (rawId === '__custom__') {
    const nm = (customName || 'Custom Misc Source').trim();
    const existingByName = db
      .prepare('SELECT id FROM accounts WHERE lower(name) = lower(?)')
      .get(nm) as { id: string } | undefined;
    if (existingByName) return existingByName.id;
    const id = `acct-${uuid().slice(0, 10)}`;
    const t = customType || 'other_asset';
    const isLiab = t === 'credit' || t === 'loan' ? 1 : 0;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
      VALUES (?, 'manual', 'External Service', ?, NULL, ?, 'misc', '#a855f7', 0, 'USD', ?, ?, ?)
    `).run(id, nm, t, isLiab, now, now);
    return id;
  }

  return rawId;
}

function buildEncryptedBackupPayload() {
  const db = getDb();
  return {
    app: 'Liquid Money',
    exportedAt: new Date().toISOString(),
    accounts: db.prepare('SELECT * FROM accounts').all(),
    transactions: db.prepare('SELECT * FROM transactions').all(),
    merchantAliases: db.prepare('SELECT * FROM merchant_aliases').all(),
    amazonOrders: db.prepare('SELECT * FROM amazon_orders').all(),
    amazonItems: db.prepare('SELECT * FROM amazon_items').all(),
    amazonMatches: db.prepare('SELECT * FROM amazon_matches').all(),
    budgets: db.prepare('SELECT * FROM budgets').all(),
    sinkingFunds: db.prepare('SELECT * FROM sinking_funds').all(),
    recurringOverrides: db.prepare('SELECT * FROM recurring_overrides').all(),
    creditScores: db.prepare('SELECT * FROM credit_scores').all(),
    spendingCycles: db.prepare('SELECT * FROM spending_cycles').all(),
    billReminders: db.prepare('SELECT * FROM bill_reminders').all(),
    netWorthSnapshots: db.prepare('SELECT * FROM net_worth_snapshots').all(),
    retirementPlans: db.prepare('SELECT * FROM retirement_plans').all(),
    mortgages: db.prepare('SELECT * FROM mortgages').all(),
    incomeSources: db.prepare('SELECT * FROM income_sources').all(),
  };
}

export async function generateBrowserTaxCsv(tagFilter?: string): Promise<string> {
  return buildTaxCsv(tagFilter);
}

export async function generateBrowserEncryptedBackupString(): Promise<string> {
  const payload = buildEncryptedBackupPayload();
  const { envelope, saltB64, iterations } = await encryptPortableBackupWithActiveKey(payload);
  return JSON.stringify(
    {
      format: 'liquid-money-encrypted-backup-v2',
      cipher: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations,
      saltB64,
      exportedAt: new Date().toISOString(),
      envelope,
    },
    null,
    2
  );
}

export async function localApiDispatch<T>(rawPath: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const urlObj = new URL(rawPath, 'https://local.liquidmoney');
  const pathname = urlObj.pathname;
  const q = urlObj.searchParams;
  let body: Record<string, unknown> = {};
  if (typeof options.body === 'string' && options.body.trim()) {
    try {
      body = JSON.parse(options.body) as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON request body.');
    }
  }

  // ---------- AUTH ROUTES (PUBLIC) ----------
  if (method === 'GET' && pathname === '/auth/status') {
    return (await getBrowserAuthStatus()) as T;
  }

  if (method === 'POST' && pathname === '/auth/setup') {
    const res = await setupBrowserVault({
      username: String(body.username || 'personal'),
      displayName: body.displayName ? String(body.displayName) : undefined,
      passphrase: String(body.passphrase || ''),
      passcode: body.passcode ? String(body.passcode) : undefined,
      usePasscodeOnly: Boolean(body.usePasscodeOnly),
      onAfterInit: () => {
        if (body.loadDemo !== false) {
          seedDemoData(false);
        }
      },
    });
    return { ok: true, ...res } as T;
  }

  if (method === 'POST' && pathname === '/auth/unlock') {
    const res = await unlockBrowserVault(String(body.username || ''), String(body.passphrase || ''));
    return { ok: true, ...res } as T;
  }

  if (method === 'POST' && pathname === '/auth/passcode-unlock') {
    const res = await unlockBrowserVaultWithPasscode(String(body.username || ''), String(body.passcode || ''));
    return { ok: true, ...res } as T;
  }

  if (method === 'POST' && pathname === '/auth/passkey-unlock') {
    const res = await unlockBrowserVaultWithPasskey(
      String(body.username || ''),
      String(body.credentialId || ''),
      String(body.deviceUnlockSecret || body.deviceToken || '')
    );
    return { ok: true, ...res } as T;
  }

  if (method === 'POST' && pathname === '/auth/lock') {
    lockBrowserVault();
    return { ok: true } as T;
  }

  // ---------- REQUIRE UNLOCKED VAULT BELOW ----------
  await tryResumeBrowserSession();
  const session = getActiveSession();
  if (!session) {
    const err = new Error('Vault is locked. Please unlock with your passphrase.') as Error & { locked?: boolean };
    err.locked = true;
    throw err;
  }

  const db = getDb();

  const finalize = async <R>(result: R): Promise<R> => {
    await persistActiveVault(false);
    return result;
  };

  // ---------- SECURITY & BACKUPS ----------
  if (method === 'GET' && pathname === '/security') {
    const st = await getBrowserAuthStatus();
    const recentAudit = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 40').all();
    const secrets = db.prepare('SELECT id, provider, label, created_at, updated_at FROM vault_secrets').all();
    const passkeys = db.prepare('SELECT id, label, credential_id, created_at FROM passkeys').all();
    const hasPasscode = await hasBrowserPasscode();
    const storageHealth = await getBrowserStorageHealth();
    return {
      ...st.security,
      currentUser: st.currentUser,
      vaultCount: st.vaultCount,
      autoSyncHours: Number(getMeta('auto_sync_hours') || 24),
      autoSnapshotMonthly: getMeta('auto_snapshot_monthly') !== 'false',
      lastAutoSync: getMeta('last_auto_sync') || null,
      hasPasscode,
      storageHealth,
      secrets,
      passkeys,
      recentAudit,
    } as T;
  }

  if (method === 'POST' && pathname.startsWith('/security/checkpoints/') && pathname.endsWith('/restore')) {
    const id = decodeURIComponent(pathname.slice('/security/checkpoints/'.length, -'/restore'.length));
    const res = await restoreBrowserCheckpoint(id);
    return { ok: true, ...res } as T;
  }

  if (method === 'POST' && pathname === '/security/passcode') {
    await setBrowserPasscode(String(body.passcode || ''));
    return { ok: true } as T;
  }

  if (method === 'DELETE' && pathname === '/security/passcode') {
    await removeBrowserPasscode();
    return { ok: true } as T;
  }

  if (method === 'POST' && pathname === '/security/passkeys') {
    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const deviceUnlockSecret = Array.from(tokenBytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const res = await registerBrowserPasskey({
      label: String(body.label || 'Biometric Passkey'),
      credentialId: String(body.credentialId || ''),
      deviceToken: deviceUnlockSecret,
    });
    return { ok: true, id: res.id, deviceUnlockSecret } as T;
  }

  if (method === 'DELETE' && pathname.startsWith('/security/passkeys/')) {
    await deleteBrowserPasskey(pathname.slice('/security/passkeys/'.length));
    return { ok: true } as T;
  }

  if (method === 'DELETE' && pathname.startsWith('/security/secrets/')) {
    db.prepare('DELETE FROM vault_secrets WHERE id = ?').run(pathname.slice('/security/secrets/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/security/change-passphrase') {
    await changeBrowserPassphrase(String(body.currentPassphrase || ''), String(body.newPassphrase || ''));
    return { ok: true } as T;
  }

  if (method === 'POST' && pathname === '/security/auto-lock') {
    const raw = body.minutes;
    const minutes = raw === undefined || raw === null || raw === '' ? 30 : Number(raw);
    setBrowserAutoLockMinutes(minutes);
    return finalize({ ok: true, autoLockMinutes: minutes }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/security/sync-settings') {
    if (body.autoSyncHours !== undefined) setMeta('auto_sync_hours', String(Number(body.autoSyncHours) || 24));
    if (body.autoSnapshotMonthly !== undefined) setMeta('auto_snapshot_monthly', String(Boolean(body.autoSnapshotMonthly)));
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/security/run-scheduled') {
    return finalize({ ok: true, plaidSynced: 0, simpleFinSynced: 0, snapshotCreated: false }) as Promise<T>;
  }

  if (method === 'GET' && pathname === '/security/export') {
    return buildEncryptedBackupPayload() as T;
  }

  if (method === 'GET' && pathname === '/security/export-encrypted') {
    const str = await generateBrowserEncryptedBackupString();
    return JSON.parse(str) as T;
  }

  if (method === 'POST' && pathname === '/security/mark-backup') {
    setMeta('last_backup_at', new Date().toISOString());
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/security/restore-encrypted') {
    await saveBrowserCheckpoint('Before encrypted backup restore');
    const rawCandidate =
      typeof body.backup === 'string'
        ? (JSON.parse(body.backup) as { envelope?: string; saltB64?: string })
        : ((body.backup || body) as { envelope?: string; saltB64?: string });
    if (!rawCandidate.envelope) throw new Error('Invalid encrypted backup file.');
    const backupPassphrase = body.backupPassphrase ? String(body.backupPassphrase) : undefined;
    const restored = await decryptPortableBackup<Record<string, Array<Record<string, unknown>>>>(
      rawCandidate.envelope,
      rawCandidate.saltB64,
      backupPassphrase
    );
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.exec(`
        DELETE FROM amazon_matches; DELETE FROM amazon_items; DELETE FROM amazon_orders;
        DELETE FROM transactions; DELETE FROM accounts; DELETE FROM merchant_aliases;
        DELETE FROM budgets; DELETE FROM sinking_funds; DELETE FROM recurring_overrides;
        DELETE FROM credit_scores; DELETE FROM spending_cycles; DELETE FROM bill_reminders;
        DELETE FROM net_worth_snapshots; DELETE FROM retirement_plans; DELETE FROM mortgages;
        DELETE FROM income_sources;
      `);
      const insAcct = db.prepare(`
        INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, statement_day, due_day, rewards_json, currency, is_liability, last_synced, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of restored.accounts || []) {
        insAcct.run(
          a.id, a.external_id ?? null, a.provider || 'manual', a.institution || 'Manual', a.name, a.mask ?? null,
          a.type || 'other_asset', a.subtype ?? null, a.color || '#6366f1', Number(a.balance || 0),
          a.credit_limit ?? null, a.apr ?? null, a.min_payment ?? null, a.statement_day ?? null, a.due_day ?? null,
          a.rewards_json ?? null, a.currency || 'USD', Number(a.is_liability || 0), a.last_synced ?? null, a.created_at || now
        );
      }
      const insTx = db.prepare(`
        INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, is_isolated, plan_label, plan_total_months, plan_current_month, plan_apr, plan_promo_end, sinking_fund_id, tax_tag, is_ungrouped, previous_store_name, plan_intent, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of restored.transactions || []) {
        insTx.run(
          t.id, t.account_id, t.external_id ?? null, t.date, Number(t.amount || 0), t.direction || 'debit',
          t.raw_name || t.store_name || '', t.merchant_name || t.store_name || '', t.store_name || '',
          t.category || 'Uncategorized', Number(t.pending || 0), t.notes ?? null, Number(t.is_amazon || 0),
          Number(t.is_isolated || 0), t.plan_label ?? null, t.plan_total_months ?? null, t.plan_current_month ?? null,
          t.plan_apr ?? null, t.plan_promo_end ?? null, t.sinking_fund_id ?? null, t.tax_tag ?? null,
          Number(t.is_ungrouped || 0), t.previous_store_name ?? null, t.plan_intent ?? null, t.created_at || now
        );
      }
      const insBgt = db.prepare('INSERT INTO budgets (id, category, monthly_limit, updated_at) VALUES (?, ?, ?, ?)');
      for (const b of restored.budgets || []) {
        insBgt.run(b.id, b.category, Number(b.monthly_limit || 0), b.updated_at || now);
      }
      const insSf = db.prepare('INSERT INTO sinking_funds (id, name, target_amount, current_saved, monthly_contribution, target_date, color, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const sf of restored.sinkingFunds || []) {
        insSf.run(sf.id, sf.name, Number(sf.target_amount || 0), Number(sf.current_saved || 0), Number(sf.monthly_contribution || 0), sf.target_date ?? null, sf.color || '#a855f7', sf.notes ?? null, sf.created_at || now);
      }
      const insSnap = db.prepare('INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const s of restored.netWorthSnapshots || []) {
        insSnap.run(s.id, s.snapshot_date, Number(s.total_assets || 0), Number(s.total_liabilities || 0), Number(s.net_worth || 0), Number(s.credit_card_debt || 0), s.created_at || now);
      }
      const insAlias = db.prepare('INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, ?, ?)');
      for (const al of restored.merchantAliases || []) {
        insAlias.run(al.id, al.pattern, al.canonical_name, al.default_category ?? null, al.created_at || now);
      }
      const insOrd = db.prepare('INSERT INTO amazon_orders (order_id, retailer, order_date, ship_date, total_amount, subtotal, tax, shipping, payment_last4, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const o of restored.amazonOrders || []) {
        insOrd.run(o.order_id, o.retailer || 'Amazon', o.order_date, o.ship_date ?? null, Number(o.total_amount || 0), Number(o.subtotal || 0), Number(o.tax || 0), Number(o.shipping || 0), o.payment_last4 ?? null, o.status || 'Delivered', o.source || 'import', o.created_at || now);
      }
      const insItem = db.prepare('INSERT INTO amazon_items (id, order_id, asin, title, category, quantity, unit_price, item_total, product_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const it of restored.amazonItems || []) {
        insItem.run(it.id, it.order_id, it.asin ?? null, it.title, it.category || 'Shopping', Number(it.quantity || 1), Number(it.unit_price || 0), Number(it.item_total || 0), it.product_url ?? null);
      }
      const insMatch = db.prepare('INSERT INTO amazon_matches (id, transaction_id, order_id, confidence, match_type, matched_amount, manual_override, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const am of restored.amazonMatches || []) {
        insMatch.run(am.id, am.transaction_id, am.order_id, Number(am.confidence || 0.9), am.match_type || 'auto', Number(am.matched_amount || 0), Number(am.manual_override || 0), am.created_at || now);
      }
      const insRec = db.prepare('INSERT INTO recurring_overrides (store_name, status, cadence, custom_amount, billing_day, account_id, category, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const ro of restored.recurringOverrides || []) {
        insRec.run(ro.store_name, ro.status || 'active', ro.cadence || 'monthly', ro.custom_amount ?? null, ro.billing_day ?? null, ro.account_id ?? null, ro.category ?? null, ro.notes ?? null, ro.updated_at || now);
      }
      const insCs = db.prepare('INSERT INTO credit_scores (id, score, bureau, model, source, recorded_date, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const cs of restored.creditScores || []) {
        insCs.run(cs.id, Number(cs.score || 0), cs.bureau || 'Experian', cs.model || 'FICO 8', cs.source ?? null, cs.recorded_date || now.slice(0, 10), cs.notes ?? null, cs.created_at || now);
      }
      const insCyc = db.prepare('INSERT INTO spending_cycles (id, name, mode, start_day, anchor_date, length_days, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const cy of restored.spendingCycles || []) {
        insCyc.run(cy.id, cy.name, cy.mode || 'monthly_day', cy.start_day ?? 1, cy.anchor_date ?? null, cy.length_days ?? 30, Number(cy.is_active || 0), cy.created_at || now);
      }
      const insBill = db.prepare('INSERT INTO bill_reminders (id, name, amount, due_day, due_date, cadence, category, account_id, autopay, remind_days_before, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const br of restored.billReminders || []) {
        insBill.run(br.id, br.name, Number(br.amount || 0), br.due_day ?? null, br.due_date ?? null, br.cadence || 'monthly', br.category || 'Bills & Utilities', br.account_id ?? null, Number(br.autopay || 0), Number(br.remind_days_before || 5), br.notes ?? null, br.created_at || now);
      }
      const insRet = db.prepare('INSERT INTO retirement_plans (id, account_id, name, account_type, institution, balance, monthly_contribution, employer_match_monthly, employer_match_pct, annual_salary, expected_return_pct, annual_irs_limit, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const rp of restored.retirementPlans || []) {
        insRet.run(rp.id, rp.account_id ?? null, rp.name, rp.account_type || '401k', rp.institution ?? null, Number(rp.balance || 0), Number(rp.monthly_contribution || 0), Number(rp.employer_match_monthly || 0), Number(rp.employer_match_pct || 0), Number(rp.annual_salary || 0), Number(rp.expected_return_pct ?? 7), rp.annual_irs_limit ?? null, rp.notes ?? null, rp.created_at || now, rp.updated_at || now);
      }
      const insMtg = db.prepare('INSERT INTO mortgages (id, account_id, property_account_id, name, lender, home_value, original_balance, balance, interest_rate, maturity_date, term_months, monthly_pi, monthly_tax_escrow, monthly_insurance, monthly_pmi, monthly_pmi_hoa, due_day, extra_monthly_principal, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const m of restored.mortgages || []) {
        insMtg.run(m.id, m.account_id ?? null, m.property_account_id ?? null, m.name, m.lender ?? null, Number(m.home_value || 0), Number(m.original_balance || 0), Number(m.balance || 0), Number(m.interest_rate || 6.5), m.maturity_date ?? null, Number(m.term_months || 360), Number(m.monthly_pi || 0), Number(m.monthly_tax_escrow || 0), Number(m.monthly_insurance || 0), Number(m.monthly_pmi || 0), Number(m.monthly_pmi_hoa || 0), Number(m.due_day || 1), Number(m.extra_monthly_principal || 0), m.notes ?? null, m.created_at || now, m.updated_at || now);
      }
      const insInc = db.prepare('INSERT INTO income_sources (id, name, source_type, amount, cadence, account_id, tax_tag, next_pay_date, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const inc of restored.incomeSources || []) {
        insInc.run(inc.id, inc.name, inc.source_type || 'w2', Number(inc.amount || 0), inc.cadence || 'monthly', inc.account_id ?? null, inc.tax_tag ?? null, inc.next_pay_date ?? null, Number(inc.active ?? 1), inc.notes ?? null, inc.created_at || now, inc.updated_at || now);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    logAudit('BACKUP_RESTORED', 'Restored encrypted on-device backup');
    return finalize({
      ok: true,
      restored: {
        accounts: (restored.accounts || []).length,
        transactions: (restored.transactions || []).length,
        orders: (restored.amazonOrders || []).length,
      },
    }) as Promise<T>;
  }

  // ---------- OVERVIEW & ANALYTICS ----------
  if (method === 'GET' && pathname === '/overview') {
    const includeIsolated = q.get('includeIsolated') === 'true';
    const netWorth = computeNetWorthSummary();
    const debt = computeDebtAnalytics(300);
    const insights = computeInsights(includeIsolated);
    const promoAlerts = computePromoAlerts();
    const priceCreep = detectPriceCreep();
    const rewards = computeRewardsOptimization();
    const statementCycles = computeStatementCycles();
    const cycleAnalytics = computeCycleAnalytics(includeIsolated);
    const billReminders = computeBillReminders();
    const demoCheck = (
      db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM accounts WHERE provider = 'demo') + (SELECT COUNT(*) FROM transactions WHERE id LIKE 'demo-tx-%') + (SELECT COUNT(*) FROM amazon_orders WHERE source = 'demo') as c"
        )
        .get() as { c: number }
    ).c;
    return finalize({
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
    }) as Promise<T>;
  }

  if (method === 'GET' && pathname === '/debt') {
    const extra = Math.max(0, Number(q.get('extra') ?? 300));
    return computeDebtAnalytics(Number.isFinite(extra) ? extra : 300) as T;
  }
  if (method === 'GET' && pathname === '/rewards') return computeRewardsOptimization() as T;
  if (method === 'GET' && pathname === '/statement-cycles') return { cycles: computeStatementCycles() } as T;
  if (method === 'GET' && pathname === '/promo-alerts') return { alerts: computePromoAlerts() } as T;

  // ---------- RECURRING & BILL REMINDERS ----------
  if (method === 'GET' && pathname === '/recurring') return computeRecurringSubscriptions() as T;
  if (method === 'POST' && pathname === '/recurring') {
    const storeName = String(body.storeName || '').trim();
    const amount = Math.abs(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Positive transaction amount is required.');
    if (!storeName || amount <= 0) throw new Error('Subscription name and positive amount are required.');
    db.prepare(`
      INSERT INTO recurring_overrides (store_name, status, cadence, custom_amount, billing_day, account_id, category, notes, updated_at)
      VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(store_name) DO UPDATE SET
        status = 'manual', cadence = excluded.cadence, custom_amount = excluded.custom_amount,
        billing_day = excluded.billing_day, account_id = excluded.account_id, category = excluded.category,
        notes = excluded.notes, updated_at = excluded.updated_at
    `).run(
      storeName,
      String(body.cadence || 'monthly'),
      Number(amount.toFixed(2)),
      body.billingDay ? Number(body.billingDay) : 1,
      body.accountId ? String(body.accountId) : null,
      String(body.category || 'Subscriptions'),
      body.notes ? String(body.notes) : null,
      new Date().toISOString()
    );
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/recurring/status') {
    const storeName = String(body.storeName || '').trim();
    const status = body.status === 'active' ? 'active' : 'dismissed';
    if (status === 'active') {
      db.prepare("DELETE FROM recurring_overrides WHERE store_name = ? AND status = 'dismissed'").run(storeName);
    } else {
      db.prepare(`
        INSERT INTO recurring_overrides (store_name, status, updated_at)
        VALUES (?, 'dismissed', ?)
        ON CONFLICT(store_name) DO UPDATE SET status = 'dismissed', updated_at = excluded.updated_at
      `).run(storeName, new Date().toISOString());
    }
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/recurring/')) {
    const storeName = decodeURIComponent(pathname.slice('/recurring/'.length));
    db.prepare('DELETE FROM recurring_overrides WHERE store_name = ?').run(storeName);
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'GET' && pathname === '/reminders') return computeBillReminders() as T;
  if (method === 'POST' && pathname === '/reminders') {
    const name = String(body.name || '').trim();
    const amount = Math.abs(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Positive transaction amount is required.');
    if (!name || !Number.isFinite(amount) || amount <= 0) throw new Error('Bill name and positive amount are required.');
    const allowedCadences = new Set(['monthly', 'weekly', 'biweekly', 'quarterly', 'annual', 'once']);
    const rawCad = String(body.cadence || 'monthly').toLowerCase();
    const cadence = allowedCadences.has(rawCad) ? rawCad : 'monthly';
    const id = `bill-${uuid().slice(0, 10)}`;
    db.prepare(`
      INSERT INTO bill_reminders (id, name, amount, due_day, due_date, cadence, category, account_id, autopay, remind_days_before, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, name, Number(amount.toFixed(2)),
      cadence !== 'once' ? Math.max(1, Math.min(31, Math.round(Number(body.due_day || 1)))) : null,
      cadence === 'once' ? String(body.due_date || new Date().toISOString().slice(0, 10)) : null,
      cadence, String(body.category || 'Bills & Utilities'),
      body.account_id ? String(body.account_id) : null,
      body.autopay ? 1 : 0, Math.max(1, Math.min(30, Math.round(Number(body.remind_days_before || 5)))),
      body.notes ? String(body.notes) : null, new Date().toISOString()
    );
    return finalize({ ok: true, id }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/reminders/')) {
    const id = decodeURIComponent(pathname.slice('/reminders/'.length));
    const existing = db.prepare('SELECT * FROM bill_reminders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Bill reminder not found.');
    const allowedCadences = new Set(['monthly', 'weekly', 'biweekly', 'quarterly', 'annual', 'once']);
    const rawCad = body.cadence !== undefined ? String(body.cadence).toLowerCase() : String(existing.cadence || 'monthly');
    const cadence = allowedCadences.has(rawCad) ? rawCad : 'monthly';
    const amount = body.amount !== undefined ? Math.abs(Number(body.amount)) : Number(existing.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Positive bill amount is required.');
    db.prepare(`
      UPDATE bill_reminders
      SET name = ?, amount = ?, due_day = ?, due_date = ?, cadence = ?, category = ?, autopay = ?, notes = ?
      WHERE id = ?
    `).run(
      body.name !== undefined ? String(body.name).trim() || String(existing.name) : String(existing.name),
      Number(amount.toFixed(2)),
      body.due_day !== undefined ? Math.max(1, Math.min(31, Math.round(Number(body.due_day || 1)))) : existing.due_day,
      body.due_date !== undefined ? (body.due_date ? String(body.due_date) : null) : existing.due_date,
      cadence,
      body.category !== undefined ? String(body.category) : String(existing.category || 'Bills & Utilities'),
      body.autopay !== undefined ? (body.autopay ? 1 : 0) : Number(existing.autopay || 0),
      body.notes !== undefined ? (body.notes ? String(body.notes) : null) : existing.notes,
      id
    );
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/reminders/toggle-paid') {
    toggleBillReminderPaid(String(body.billKey || ''), String(body.periodKey || ''), Boolean(body.paid));
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/reminders/')) {
    db.prepare('DELETE FROM bill_reminders WHERE id = ?').run(decodeURIComponent(pathname.slice('/reminders/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- CREDIT SCORES ----------
  if (method === 'GET' && pathname === '/credit-scores') return computeCreditScoreHub() as T;
  if (method === 'POST' && pathname === '/credit-scores') {
    const score = Math.round(Number(body.score || 0));
    if (!Number.isFinite(score) || score < 300 || score > 850) throw new Error('Score must be 300–850.');
    const id = `cs-${uuid().slice(0, 10)}`;
    db.prepare(`
      INSERT INTO credit_scores (id, score, bureau, model, source, recorded_date, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, score, String(body.bureau || 'Experian').trim(), String(body.model || 'FICO 8'),
      body.source ? String(body.source) : null, String(body.recorded_date || new Date().toISOString().slice(0, 10)),
      body.notes ? String(body.notes) : null, new Date().toISOString()
    );
    return finalize({ ok: true, id }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/credit-scores/')) {
    db.prepare('DELETE FROM credit_scores WHERE id = ?').run(pathname.slice('/credit-scores/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- CUSTOM SPENDING CYCLES ----------
  if (method === 'GET' && pathname === '/cycles') {
    return finalize(computeCycleAnalytics(q.get('includeIsolated') === 'true')) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/cycles') {
    const name = String(body.name || '').trim();
    if (!name) throw new Error('Cycle name is required.');
    const mode = body.mode === 'biweekly' || body.mode === 'custom_days' ? body.mode : 'monthly_day';
    const id = `cyc-${uuid().slice(0, 8)}`;
    const activate = body.activate !== false;
    if (activate) db.prepare('UPDATE spending_cycles SET is_active = 0').run();
    db.prepare(`
      INSERT INTO spending_cycles (id, name, mode, start_day, anchor_date, length_days, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, name, mode,
      mode === 'monthly_day' ? Math.max(1, Math.min(28, Number(body.start_day || 1))) : null,
      mode !== 'monthly_day' ? String(body.anchor_date || new Date().toISOString().slice(0, 10)) : null,
      mode === 'biweekly' ? 14 : mode === 'custom_days' ? Math.max(7, Math.min(90, Number(body.length_days || 30))) : 30,
      activate ? 1 : 0, new Date().toISOString()
    );
    return finalize({ ok: true, id }) as Promise<T>;
  }
  const cycleActivateMatch = pathname.match(/^\/cycles\/([^/]+)\/activate$/);
  if (method === 'POST' && cycleActivateMatch) {
    db.prepare('UPDATE spending_cycles SET is_active = 0').run();
    db.prepare('UPDATE spending_cycles SET is_active = 1 WHERE id = ?').run(cycleActivateMatch[1]);
    return finalize({ ok: true }) as Promise<T>;
  }
  const cycleTargetsMatch = pathname.match(/^\/cycles\/([^/]+)\/targets$/);
  if (method === 'PUT' && cycleTargetsMatch) {
    const saved = saveCycleTargets(cycleTargetsMatch[1], {
      expectedIncome: body.expectedIncome === '' || body.expectedIncome == null ? null : Number(body.expectedIncome),
      spendBudget: body.spendBudget === '' || body.spendBudget == null ? null : Number(body.spendBudget),
    });
    return finalize({ ok: true, targets: saved }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/cycles/')) {
    const count = (db.prepare('SELECT COUNT(*) as c FROM spending_cycles').get() as { c: number }).c;
    if (count <= 1) throw new Error('You must keep at least one spending cycle.');
    db.prepare('DELETE FROM spending_cycles WHERE id = ?').run(pathname.slice('/cycles/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- ADVISOR, AFFORDABILITY, BUDGETS & SINKING FUNDS ----------
  if (method === 'POST' && pathname === '/transfer-advisor') {
    return computeTransferAndPlanAdvisor({
      selectedTxIds: Array.isArray(body.selectedTxIds) ? (body.selectedTxIds as string[]) : undefined,
      customAmount: body.customAmount ? Number(body.customAmount) : undefined,
    }) as T;
  }
  if (method === 'POST' && pathname === '/affordability/check') {
    return computeAffordabilityAnalysis(body as unknown as Parameters<typeof computeAffordabilityAnalysis>[0]) as T;
  }
  if (method === 'GET' && pathname === '/budgets') return computeBudgetsAndFunds() as T;
  if (method === 'POST' && pathname === '/budgets') {
    const cat = String(body.category || '').trim();
    const limit = Math.abs(Number(body.monthly_limit || 0));
    if (!cat || limit <= 0) throw new Error('Category and positive monthly limit required.');
    db.prepare(`
      INSERT INTO budgets (id, category, monthly_limit, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(category) DO UPDATE SET monthly_limit = excluded.monthly_limit, updated_at = excluded.updated_at
    `).run(`bgt-${uuid().slice(0, 8)}`, cat, limit, new Date().toISOString());
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/budgets/')) {
    db.prepare('DELETE FROM budgets WHERE id = ?').run(pathname.slice('/budgets/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/sinking-funds') {
    const id = `sf-${uuid().slice(0, 8)}`;
    db.prepare(`
      INSERT INTO sinking_funds (id, name, target_amount, current_saved, monthly_contribution, target_date, color, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, String(body.name || '').trim(), Math.abs(Number(body.target_amount || 0)),
      Math.max(0, Number(body.current_saved || 0)), Math.max(0, Number(body.monthly_contribution || 0)),
      body.target_date ? String(body.target_date) : null, String(body.color || '#a855f7'),
      body.notes ? String(body.notes) : null, new Date().toISOString()
    );
    return finalize({ ok: true, id }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/sinking-funds/')) {
    const id = pathname.slice('/sinking-funds/'.length);
    const existing = db.prepare('SELECT * FROM sinking_funds WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Sinking fund not found.');
    db.prepare(`
      UPDATE sinking_funds SET name = ?, target_amount = ?, current_saved = ?, monthly_contribution = ?, target_date = ?, notes = ? WHERE id = ?
    `).run(
      body.name !== undefined ? String(body.name) : existing.name,
      body.target_amount !== undefined ? Number(body.target_amount) : existing.target_amount,
      body.current_saved !== undefined ? Number(body.current_saved) : existing.current_saved,
      body.monthly_contribution !== undefined ? Number(body.monthly_contribution) : existing.monthly_contribution,
      body.target_date !== undefined ? (body.target_date || null) : existing.target_date,
      body.notes !== undefined ? (body.notes || null) : existing.notes,
      id
    );
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/sinking-funds/')) {
    db.prepare('DELETE FROM sinking_funds WHERE id = ?').run(pathname.slice('/sinking-funds/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- TAX & CASH TIPS ----------
  if (method === 'GET' && pathname === '/tax-report') {
    return computeTaxReport(q.get('tag') || undefined) as T;
  }
  if (method === 'PUT' && pathname === '/tax-report/settings') {
    const saved = saveTaxSettings({
      filingStatus:
        body.filingStatus === 'married_joint' || body.filingStatus === 'head_of_household' || body.filingStatus === 'single'
          ? body.filingStatus
          : undefined,
      filingMode: body.filingMode === 'self_employed' || body.filingMode === 'w2_tipped' ? body.filingMode : undefined,
      stateCode: body.stateCode !== undefined ? String(body.stateCode || '') : undefined,
      stateRatePct: body.stateRatePct !== undefined && body.stateRatePct !== '' ? Number(body.stateRatePct) : undefined,
      localRatePct: body.localRatePct !== undefined && body.localRatePct !== '' ? Number(body.localRatePct) : undefined,
      w2WithheldOverride:
        body.w2WithheldOverride === '' || body.w2WithheldOverride === null
          ? null
          : body.w2WithheldOverride !== undefined
            ? Number(body.w2WithheldOverride)
            : undefined,
      annualCapitalGains: body.annualCapitalGains !== undefined && body.annualCapitalGains !== '' ? Number(body.annualCapitalGains) : undefined,
      annualPropertyTax: body.annualPropertyTax !== undefined && body.annualPropertyTax !== '' ? Number(body.annualPropertyTax) : undefined,
    });
    return finalize({ ok: true, settings: saved }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/tax-report/check-updates') {
    const fresh = await preloadBrowserTaxTables('./rules/tax-tables.json');
    if (fresh) {
      saveUpdatedTaxTables(JSON.parse(fresh));
    }
    const current = loadTaxTables(true);
    return finalize({
      ok: true,
      updated: Boolean(fresh),
      rulesVersion: current.rulesVersion,
      taxYear: current.taxYear,
      updatedAt: current.updatedAt,
      releaseNotes: current.releaseNotes,
    }) as Promise<T>;
  }

  // ---------- ACCOUNTS & NET WORTH ----------
  if (method === 'GET' && pathname === '/accounts') {
    const accounts = db
      .prepare('SELECT a.*, (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id) as tx_count FROM accounts a ORDER BY a.is_liability ASC, a.balance DESC')
      .all();
    return { accounts } as T;
  }
  if (method === 'POST' && pathname === '/accounts') {
    const name = String(body.name || '').trim();
    if (!name) throw new Error('Account name is required.');
    const type = String(body.type || 'credit');
    const isLiab = type === 'credit' || type === 'loan' || Boolean(body.is_liability) ? 1 : 0;
    const id = `acct-${uuid().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO accounts (id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, statement_day, due_day, rewards_json, currency, is_liability, last_synced, created_at)
      VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
    `).run(
      id, String(body.institution || 'Manual').trim(), name,
      body.mask ? String(body.mask).slice(-4) : null, type,
      body.subtype ? String(body.subtype) : type, String(body.color || (isLiab ? '#3b82f6' : '#10b981')),
      Math.abs(Number(body.balance || 0)),
      body.credit_limit != null && body.credit_limit !== '' ? Number(body.credit_limit) : null,
      body.apr != null && body.apr !== '' ? Number(body.apr) : null,
      body.min_payment != null && body.min_payment !== '' ? Number(body.min_payment) : null,
      body.statement_day ? Number(body.statement_day) : null,
      body.due_day ? Number(body.due_day) : null,
      body.rewards_json ? (typeof body.rewards_json === 'string' ? body.rewards_json : JSON.stringify(body.rewards_json)) : null,
      isLiab, now, now
    );
    return finalize({ ok: true, id }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/accounts/')) {
    const id = decodeURIComponent(pathname.slice('/accounts/'.length));
    const ex = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ex) throw new Error('Account not found.');
    const nextBal = body.balance !== undefined ? Math.abs(Number(body.balance)) : Number(ex.balance || 0);
    if (!Number.isFinite(nextBal)) throw new Error('Account balance must be a valid number.');
    const nextRewards =
      body.rewards_json !== undefined
        ? body.rewards_json === null || body.rewards_json === ''
          ? null
          : typeof body.rewards_json === 'string'
            ? body.rewards_json
            : JSON.stringify(body.rewards_json)
        : ex.rewards_json;
    db.prepare(`
      UPDATE accounts SET name = ?, institution = ?, mask = ?, color = ?, balance = ?, credit_limit = ?, apr = ?, min_payment = ?, statement_day = ?, due_day = ?, rewards_json = ? WHERE id = ?
    `).run(
      body.name !== undefined ? String(body.name) : ex.name,
      body.institution !== undefined ? String(body.institution) : ex.institution,
      body.mask !== undefined ? (body.mask ? String(body.mask).slice(-4) : null) : ex.mask,
      body.color !== undefined ? String(body.color) : ex.color,
      nextBal,
      body.credit_limit !== undefined ? (body.credit_limit === '' || body.credit_limit === null ? null : Number(body.credit_limit)) : ex.credit_limit,
      body.apr !== undefined ? (body.apr === '' || body.apr === null ? null : Number(body.apr)) : ex.apr,
      body.min_payment !== undefined ? (body.min_payment === '' || body.min_payment === null ? null : Number(body.min_payment)) : ex.min_payment,
      body.statement_day !== undefined ? (body.statement_day ? Number(body.statement_day) : null) : ex.statement_day,
      body.due_day !== undefined ? (body.due_day ? Number(body.due_day) : null) : ex.due_day,
      nextRewards,
      id
    );
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/accounts/')) {
    db.prepare('DELETE FROM accounts WHERE id = ?').run(decodeURIComponent(pathname.slice('/accounts/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/net-worth/snapshot') {
    const nw = computeNetWorthSummary();
    const today = new Date().toISOString().slice(0, 10);
    const id = `snap-${uuid().slice(0, 10)}`;
    db.prepare(`
      INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, today, nw.totalAssets, nw.totalLiabilities, nw.netWorth, nw.creditCardDebt, new Date().toISOString());
    return finalize({ ok: true, id }) as Promise<T>;
  }

  // ---------- TRANSACTIONS ----------
  if (method === 'GET' && pathname === '/transactions') {
    const queryStr = (q.get('q') || '').trim();
    const fuzzy = q.get('fuzzy') !== 'false';
    const acctFilter = q.get('accountId') || '';
    const storeFilter = (q.get('store') || '').trim().toLowerCase();
    const categoryFilter = (q.get('category') || '').trim().toLowerCase();
    const dirFilter = q.get('direction') || '';
    const taxFilter = q.get('taxTag') || '';
    const intentFilter = q.get('planIntent') || '';
    const isolatedMode = q.get('isolated') || 'all';
    const ungroupedMode = q.get('ungrouped') || 'all';

    let txs = getAllEnrichedTransactions();
    if (acctFilter) txs = txs.filter((t) => t.account_id === acctFilter);
    if (storeFilter) txs = txs.filter((t) => t.store_name.toLowerCase() === storeFilter);
    if (categoryFilter) txs = txs.filter((t) => t.category.toLowerCase() === categoryFilter);
    if (dirFilter) txs = txs.filter((t) => t.direction === dirFilter);
    if (taxFilter) txs = txs.filter((t) => t.tax_tag === taxFilter);
    if (intentFilter === 'any') txs = txs.filter((t) => Boolean(t.plan_intent));
    else if (intentFilter) txs = txs.filter((t) => t.plan_intent === intentFilter);
    if (isolatedMode === 'only') txs = txs.filter((t) => t.is_isolated === 1);
    else if (isolatedMode === 'exclude') txs = txs.filter((t) => t.is_isolated === 0);
    if (ungroupedMode === 'only') txs = txs.filter((t) => t.is_ungrouped === 1);
    else if (ungroupedMode === 'exclude') txs = txs.filter((t) => t.is_ungrouped === 0);

    const out: Array<EnrichedTxRow & { fuzzyScore?: number; matchedField?: string }> = [];
    if (queryStr) {
      const lower = queryStr.toLowerCase();
      for (const tx of txs) {
        if (!fuzzy) {
          const hay = `${tx.store_name} ${tx.raw_name} ${tx.category} ${tx.account_name} ${tx.notes || ''} ${tx.amazon_items.map((i) => i.title).join(' ')}`.toLowerCase();
          if (hay.includes(lower)) out.push(tx);
        } else {
          let bestScore = 0;
          let bestField = 'Store';
          const checks: Array<[string, string]> = [
            ['Store', tx.store_name],
            ['Raw Descriptor', tx.raw_name],
            ['Category', tx.category],
            ['Account', tx.account_name],
          ];
          if (tx.notes) checks.push(['Notes', tx.notes]);
          if (tx.plan_label) checks.push(['Plan', tx.plan_label]);
          if (tx.tax_tag) checks.push(['Tax Tag', tx.tax_tag]);
          if (tx.account_mask) checks.push(['Card Mask', tx.account_mask]);
          for (const it of tx.amazon_items) checks.push(['Receipt Item', it.title]);
          for (const [label, val] of checks) {
            const sc = compositeFuzzyScore(queryStr, val).score;
            if (sc > bestScore) {
              bestScore = sc;
              bestField = label;
            }
          }
          if (bestScore >= 0.45) {
            out.push({ ...tx, fuzzyScore: bestScore, matchedField: bestField });
          }
        }
      }
      if (fuzzy) out.sort((a, b) => (b.fuzzyScore || 0) - (a.fuzzyScore || 0));
    } else {
      out.push(...txs);
    }

    let totalDebits = 0;
    let totalCredits = 0;
    let isolatedTotal = 0;
    let ungroupedCount = 0;
    for (const t of out) {
      if (t.direction === 'credit') totalCredits += t.amount;
      else totalDebits += t.amount;
      if (t.is_isolated === 1) isolatedTotal += t.direction === 'credit' ? -t.amount : t.amount;
      if (t.is_ungrouped === 1) ungroupedCount++;
    }
    return {
      transactions: out,
      summary: {
        count: out.length,
        totalDebits: Number(totalDebits.toFixed(2)),
        totalCredits: Number(totalCredits.toFixed(2)),
        netAmount: Number((totalDebits - totalCredits).toFixed(2)),
        isolatedTotal: Number(isolatedTotal.toFixed(2)),
        ungroupedCount,
      },
    } as T;
  }

  if (method === 'POST' && pathname === '/transactions') {
    const rawAcctId = String(body.account_id || '__cash__');
    const accountId = resolveOrCreateOffBankAccount(
      rawAcctId,
      body.custom_source_name ? String(body.custom_source_name) : undefined,
      body.custom_source_type ? String(body.custom_source_type) : undefined
    );
    const amount = Math.abs(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Positive transaction amount is required.');
    const rawName = String(body.raw_name || body.store_name || 'Manual Entry').trim();
    const dir = body.direction === 'credit' ? 'credit' : 'debit';
    const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
    const norm = normalizeMerchantName(rawName, aliases);
    const id = `tx-${uuid().slice(0, 12)}`;
    const now = new Date().toISOString();
    const isAmazon = norm.isAmazon || /amazon|amzn/i.test(rawName) ? 1 : 0;

    db.prepare(`
      INSERT INTO transactions (id, account_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, is_isolated, plan_label, plan_total_months, plan_current_month, plan_apr, plan_promo_end, sinking_fund_id, tax_tag, plan_intent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, accountId, String(body.date || now.slice(0, 10)), Number(amount.toFixed(2)), dir,
      rawName, norm.storeName, String(body.store_name || norm.storeName),
      String(body.category || norm.suggestedCategory || 'Uncategorized'),
      body.pending ? 1 : 0, body.notes ? String(body.notes) : null, isAmazon,
      body.is_isolated ? 1 : 0, body.plan_label ? String(body.plan_label) : null,
      body.plan_total_months ? Number(body.plan_total_months) : null,
      body.plan_current_month ? Number(body.plan_current_month) : null,
      body.plan_apr != null && body.plan_apr !== '' ? Number(body.plan_apr) : null,
      body.plan_promo_end ? String(body.plan_promo_end) : null,
      body.sinking_fund_id ? String(body.sinking_fund_id) : null,
      body.tax_tag ? String(body.tax_tag) : null,
      body.plan_intent ? String(body.plan_intent) : null, now
    );

    if (body.update_source_balance !== false) {
      const acct = db.prepare('SELECT balance, is_liability FROM accounts WHERE id = ?').get(accountId) as
        | { balance: number; is_liability: number }
        | undefined;
      if (acct) {
        const delta = acct.is_liability === 1 ? (dir === 'credit' ? -amount : amount) : dir === 'credit' ? amount : -amount;
        db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(
          Number(Math.max(0, acct.balance + delta).toFixed(2)),
          accountId
        );
      }
    }
    reconcileAmazonTransactions();
    return finalize({ ok: true, id, accountId }) as Promise<T>;
  }

  if (method === 'PATCH' && pathname.startsWith('/transactions/')) {
    const id = decodeURIComponent(pathname.slice('/transactions/'.length));
    const ex = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ex) throw new Error('Transaction not found.');
    if (body.account_id) {
      const existsAcc = db.prepare('SELECT id FROM accounts WHERE id = ?').get(String(body.account_id));
      if (!existsAcc) throw new Error('Target account not found.');
    }
    const nextAmt =
      body.amount !== undefined && body.amount !== '' ? Math.abs(Number(body.amount)) : Number(ex.amount || 0);
    if (!Number.isFinite(nextAmt) || nextAmt < 0) throw new Error('Transaction amount must be a valid number.');
    const nextStore = body.store_name !== undefined && String(body.store_name).trim() ? String(body.store_name).trim() : String(ex.store_name);
    db.prepare(`
      UPDATE transactions SET
        account_id = ?, date = ?, amount = ?, direction = ?, raw_name = ?, merchant_name = ?, store_name = ?,
        category = ?, pending = ?, notes = ?, is_isolated = ?, plan_label = ?, plan_total_months = ?,
        plan_current_month = ?, plan_apr = ?, plan_promo_end = ?, sinking_fund_id = ?, tax_tag = ?, plan_intent = ?, is_ungrouped = ?
      WHERE id = ?
    `).run(
      body.account_id ? String(body.account_id) : ex.account_id,
      body.date ? String(body.date).slice(0, 10) : ex.date,
      Number(nextAmt.toFixed(2)),
      body.direction === 'credit' || body.direction === 'debit' ? body.direction : ex.direction,
      body.raw_name !== undefined && String(body.raw_name).trim() ? String(body.raw_name).trim() : ex.raw_name,
      nextStore,
      nextStore,
      body.category !== undefined ? String(body.category).trim() : ex.category,
      body.pending !== undefined ? (body.pending ? 1 : 0) : ex.pending,
      body.notes !== undefined ? (body.notes ? String(body.notes) : null) : ex.notes,
      body.is_isolated !== undefined ? (body.is_isolated ? 1 : 0) : ex.is_isolated,
      body.plan_label !== undefined ? (body.plan_label ? String(body.plan_label) : null) : ex.plan_label,
      body.plan_total_months !== undefined ? (body.plan_total_months ? Number(body.plan_total_months) : null) : ex.plan_total_months,
      body.plan_current_month !== undefined ? (body.plan_current_month ? Number(body.plan_current_month) : null) : ex.plan_current_month,
      body.plan_apr !== undefined ? (body.plan_apr === null || body.plan_apr === '' ? null : Number(body.plan_apr)) : ex.plan_apr,
      body.plan_promo_end !== undefined ? (body.plan_promo_end ? String(body.plan_promo_end) : null) : ex.plan_promo_end,
      body.sinking_fund_id !== undefined ? (body.sinking_fund_id ? String(body.sinking_fund_id) : null) : ex.sinking_fund_id,
      body.tax_tag !== undefined ? (body.tax_tag ? String(body.tax_tag) : null) : ex.tax_tag,
      body.plan_intent !== undefined ? (body.plan_intent ? String(body.plan_intent) : null) : ex.plan_intent,
      body.is_ungrouped !== undefined ? (body.is_ungrouped ? 1 : 0) : ex.is_ungrouped,
      id
    );
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/transactions/batch') {
    const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
    const action = String(body.action || '');
    let updated = 0;
    db.exec('BEGIN');
    try {
      for (const id of ids) {
        if (action === 'group_store' && body.storeName) {
          const targetName = String(body.storeName).trim();
          const prevRow = db.prepare('SELECT raw_name, store_name FROM transactions WHERE id = ?').get(id) as
            | { raw_name: string; store_name: string }
            | undefined;
          db.prepare('UPDATE transactions SET store_name = ?, is_ungrouped = 0 WHERE id = ?').run(targetName, id);
          if (body.saveAlias && prevRow && prevRow.store_name !== targetName) {
            const pat = prevRow.store_name || prevRow.raw_name;
            if (pat) {
              db.prepare(
                'INSERT OR IGNORE INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, NULL, ?)'
              ).run(`alias-${uuid().slice(0, 10)}`, pat, targetName, new Date().toISOString());
            }
          }
          updated++;
        } else if (action === 'ungroup') {
          db.prepare('UPDATE transactions SET previous_store_name = store_name, is_ungrouped = 1 WHERE id = ?').run(id);
          updated++;
        } else if (action === 'restore_group') {
          db.prepare('UPDATE transactions SET store_name = COALESCE(previous_store_name, store_name), is_ungrouped = 0 WHERE id = ?').run(id);
          updated++;
        } else if (action === 'isolate') {
          db.prepare(
            'UPDATE transactions SET is_isolated = 1, plan_label = COALESCE(?, plan_label, ?), plan_total_months = COALESCE(?, plan_total_months), plan_promo_end = COALESCE(?, plan_promo_end) WHERE id = ?'
          ).run(
            body.planLabel ? String(body.planLabel) : null,
            'Isolated Group',
            body.planTotalMonths ? Number(body.planTotalMonths) : null,
            body.planPromoEnd ? String(body.planPromoEnd) : null,
            id
          );
          updated++;
        } else if (action === 'unisolate') {
          db.prepare(
            'UPDATE transactions SET is_isolated = 0, plan_label = NULL, plan_total_months = NULL, plan_current_month = NULL, plan_promo_end = NULL WHERE id = ?'
          ).run(id);
          updated++;
        } else if (action === 'tax_tag') {
          db.prepare('UPDATE transactions SET tax_tag = ? WHERE id = ?').run(body.taxTag ? String(body.taxTag) : null, id);
          updated++;
        } else if (action === 'plan_intent') {
          db.prepare('UPDATE transactions SET plan_intent = ? WHERE id = ?').run(body.planIntent ? String(body.planIntent) : null, id);
          updated++;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return finalize({ ok: true, updated }) as Promise<T>;
  }

  if (method === 'DELETE' && pathname.startsWith('/transactions/')) {
    db.prepare('DELETE FROM transactions WHERE id = ?').run(decodeURIComponent(pathname.slice('/transactions/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- STORES & FUZZY STUDIO ----------
  if (method === 'GET' && pathname === '/stores') {
    const includeIsolated = q.get('includeIsolated') === 'true';
    const txs = getAllEnrichedTransactions();
    const map = new Map<string, { storeName: string; transactions: EnrichedTxRow[] }>();
    const ungrouped: EnrichedTxRow[] = [];
    for (const t of txs) {
      if (t.is_ungrouped === 1) {
        ungrouped.push(t);
        continue;
      }
      if (!includeIsolated && t.is_isolated === 1) continue;
      const g = map.get(t.store_name) || { storeName: t.store_name, transactions: [] };
      g.transactions.push(t);
      map.set(t.store_name, g);
    }
    const stores = Array.from(map.values()).map((g) => {
      let totalDebits = 0;
      let debitCount = 0;
      let totalCredits = 0;
      let isolatedCount = 0;
      let amazonItemsCount = 0;
      const acctMap = new Map<string, { id: string; name: string; mask: string | null; color: string; count: number }>();
      for (const tx of g.transactions) {
        if (tx.direction === 'credit') totalCredits += tx.amount;
        else {
          totalDebits += tx.amount;
          debitCount += 1;
        }
        if (tx.is_isolated === 1) isolatedCount++;
        amazonItemsCount += tx.amazon_items.length;
        const a = acctMap.get(tx.account_id) || { id: tx.account_id, name: tx.account_name, mask: tx.account_mask, color: tx.account_color, count: 0 };
        a.count++;
        acctMap.set(tx.account_id, a);
      }
      const netSpend = Number((totalDebits - totalCredits).toFixed(2));
      return {
        storeName: g.storeName,
        primaryCategory: g.transactions[0]?.category || 'Uncategorized',
        transactionCount: g.transactions.length,
        isolatedCount,
        totalDebits: Number(totalDebits.toFixed(2)),
        totalCredits: Number(totalCredits.toFixed(2)),
        netSpend,
        avgTicket: Number((totalDebits / Math.max(1, debitCount)).toFixed(2)),
        lastDate: g.transactions[0]?.date || '',
        accounts: Array.from(acctMap.values()),
        amazonItemsCount,
        transactions: g.transactions,
      };
    }).sort((a, b) => b.netSpend - a.netSpend);

    return { stores, ungrouped } as T;
  }

  if (method === 'POST' && pathname === '/stores/merge') {
    const sources = Array.isArray(body.sourceStores) ? (body.sourceStores as string[]) : [];
    const target = String(body.targetStore || '').trim();
    if (!target || sources.length === 0) throw new Error('Source stores and target store name are required.');
    let updatedRows = 0;
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      for (const s of sources) {
        const r = db.prepare('UPDATE transactions SET store_name = ?, is_ungrouped = 0 WHERE store_name = ?').run(target, s);
        updatedRows += r.changes;
        if (body.saveAlias !== false && s.trim() && s.trim().toLowerCase() !== target.toLowerCase()) {
          db.prepare(
            'INSERT OR IGNORE INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, NULL, ?)'
          ).run(`alias-${uuid().slice(0, 10)}`, s.trim(), target, now);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return finalize({ ok: true, updatedRows }) as Promise<T>;
  }

  if (method === 'GET' && pathname === '/fuzzy/analysis') {
    const txs = getAllEnrichedTransactions();
    return {
      mergeSuggestions: findStoreMergeSuggestions(txs),
      potentialDuplicates: findPotentialDuplicates(txs),
      aliases: db.prepare('SELECT * FROM merchant_aliases ORDER BY created_at DESC').all(),
    } as T;
  }
  if (method === 'GET' && pathname === '/fuzzy/search') {
    const queryStr = (q.get('q') || '').trim();
    const minScore = Math.max(0.2, Math.min(0.95, Number(q.get('minScore') || 0.45)));
    if (!queryStr) return { query: '', matches: [] } as T;
    const txs = getAllEnrichedTransactions();
    const matches = [];
    for (const tx of txs) {
      const sb = compositeFuzzyScore(queryStr, tx.store_name);
      const rb = compositeFuzzyScore(queryStr, tx.raw_name);
      let best = sb.score >= rb.score ? { field: 'Store Name', text: tx.store_name, breakdown: sb } : { field: 'Raw Descriptor', text: tx.raw_name, breakdown: rb };
      for (const it of tx.amazon_items) {
        const ib = compositeFuzzyScore(queryStr, it.title);
        if (ib.score > best.breakdown.score) best = { field: 'Receipt Item', text: it.title, breakdown: ib };
      }
      if (best.breakdown.score >= minScore) {
        matches.push({ transaction: tx, matchedField: best.field, matchedText: best.text, breakdown: best.breakdown });
      }
    }
    matches.sort((a, b) => b.breakdown.score - a.breakdown.score);
    return { query: queryStr, matches: matches.slice(0, 60) } as T;
  }
  if (method === 'POST' && pathname === '/fuzzy/aliases') {
    const pattern = String(body.pattern || '').trim();
    const canonical = String(body.canonical_name || '').trim();
    if (!pattern || !canonical) throw new Error('Pattern and canonical store name are required.');
    const defCat = body.default_category ? String(body.default_category).trim() : null;
    const id = `alias-${uuid().slice(0, 10)}`;
    db.prepare('INSERT INTO merchant_aliases (id, pattern, canonical_name, default_category, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id, pattern, canonical, defCat, new Date().toISOString()
    );
    // Retroactively apply alias to matching transactions
    const patLow = pattern.toLowerCase();
    const allTx = db.prepare('SELECT id, raw_name, store_name FROM transactions').all() as unknown as Array<{
      id: string;
      raw_name: string;
      store_name: string;
    }>;
    let updated = 0;
    for (const tx of allTx) {
      if (tx.raw_name.toLowerCase().includes(patLow) || tx.store_name.toLowerCase().includes(patLow)) {
        if (defCat) {
          db.prepare('UPDATE transactions SET store_name = ?, category = ? WHERE id = ?').run(canonical, defCat, tx.id);
        } else {
          db.prepare('UPDATE transactions SET store_name = ? WHERE id = ?').run(canonical, tx.id);
        }
        updated++;
      }
    }
    return finalize({ ok: true, id, applied: updated, updated }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/fuzzy/aliases/')) {
    db.prepare('DELETE FROM merchant_aliases WHERE id = ?').run(decodeURIComponent(pathname.slice('/fuzzy/aliases/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- RECEIPTS (AMAZON & MULTI-RETAILER) ----------
  if (method === 'GET' && pathname === '/amazon/orders') {
    const orders = db.prepare('SELECT * FROM amazon_orders ORDER BY order_date DESC').all() as Array<Record<string, unknown>>;
    const items = db.prepare('SELECT * FROM amazon_items').all() as Array<{
      id: string;
      order_id: string;
      category: string;
      item_total: number;
    }>;
    const matches = db.prepare(`
      SELECT m.*, t.date as tx_date, t.amount as tx_amount, t.raw_name as tx_raw_name,
             a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM amazon_matches m
      JOIN transactions t ON t.id = m.transaction_id
      JOIN accounts a ON a.id = t.account_id
    `).all() as Array<Record<string, unknown>>;
    const unmatchedTx = db.prepare(`
      SELECT t.*, a.name as account_name, a.mask as account_mask, a.color as account_color
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN amazon_matches m ON m.transaction_id = t.id
      WHERE t.is_amazon = 1 AND t.direction = 'debit' AND m.id IS NULL
      ORDER BY t.date DESC
    `).all();
    const catMap = new Map<string, { category: string; count: number; total: number }>();
    for (const it of items) {
      const cat = it.category || 'Shopping';
      const cur = catMap.get(cat) || { category: cat, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(it.item_total || 0);
      catMap.set(cat, cur);
    }
    const categoryBreakdown = Array.from(catMap.values())
      .map((c) => ({ ...c, total: Number(c.total.toFixed(2)) }))
      .sort((a, b) => b.total - a.total);

    const enriched = orders.map((o) => ({
      ...o,
      items: items.filter((it) => it.order_id === o.order_id),
      matchedTransactions: matches.filter((m) => m.order_id === o.order_id),
    }));
    return {
      orders: enriched,
      unmatchedTransactions: unmatchedTx,
      categoryBreakdown,
      stats: {
        totalOrders: orders.length,
        totalItems: items.length,
        matchedTransactions: matches.length,
        unmatchedAmazonCharges: unmatchedTx.length,
      },
    } as T;
  }
  if (method === 'POST' && pathname === '/amazon/import') {
    const parsed = parseAmazonContent(String(body.content || ''), String(body.retailer || 'Amazon'));
    if (parsed.length === 0) throw new Error('No orders could be parsed.');
    const saved = saveAmazonOrders(parsed, 'import');
    const reconciled = reconcileAmazonTransactions();
    return finalize({ ok: true, saved, reconciled }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/amazon/reconcile') {
    return finalize({ ok: true, ...reconcileAmazonTransactions() }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/amazon/match') {
    const tx = db.prepare('SELECT amount FROM transactions WHERE id = ?').get(String(body.transactionId)) as { amount: number } | undefined;
    if (!tx) throw new Error('Transaction not found.');
    db.prepare(`
      INSERT INTO amazon_matches (id, transaction_id, order_id, confidence, match_type, matched_amount, manual_override, created_at)
      VALUES (?, ?, ?, 1.0, 'manual', ?, 1, ?)
      ON CONFLICT(transaction_id) DO UPDATE SET order_id = excluded.order_id, confidence = 1.0, match_type = 'manual', matched_amount = excluded.matched_amount, manual_override = 1, created_at = excluded.created_at
    `).run(`amzm-${uuid().slice(0, 12)}`, String(body.transactionId), String(body.orderId), tx.amount, new Date().toISOString());
    return finalize({ ok: true }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/amazon/match/')) {
    db.prepare('DELETE FROM amazon_matches WHERE transaction_id = ?').run(pathname.slice('/amazon/match/'.length));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- CONNECTORS (PLAID, SIMPLEFIN VIA FREE STATELESS RELAY, STATEMENT IMPORT & CLEAR) ----------
  const getRelayUrl = () => (getMeta('bank_relay_url') || import.meta.env.VITE_BANK_RELAY_URL || '').trim().replace(/\/+$/, '');

  const relayFetch = async (targetUrl: string, init: RequestInit): Promise<Response> => {
    const relay = getRelayUrl();
    if (relay) {
      const headersObj: Record<string, string> = {};
      if (init.headers) {
        new Headers(init.headers).forEach((v, k) => {
          headersObj[k] = v;
        });
      }
      return fetch(relay, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          method: init.method || 'GET',
          headers: headersObj,
          body: typeof init.body === 'string' ? init.body : undefined,
        }),
      });
    }
    try {
      return await fetch(targetUrl, init);
    } catch {
      throw new Error(
        'Your phone browser blocked direct bank API access (CORS security). Either paste your free Cloudflare Worker Bank Relay URL below (takes 1 min, $0/mo, zero data stored) OR use the 15-second Guided Bank CSV/OFX Import right below!'
      );
    }
  };

  const getBrowserPlaidCfg = async (): Promise<{ clientId: string; secret: string; env: 'sandbox' | 'production' } | null> => {
    const row = db.prepare("SELECT encrypted_payload FROM vault_secrets WHERE id = 'plaid-config'").get() as
      | { encrypted_payload: string }
      | undefined;
    if (!row) return null;
    try {
      return await decryptJsonWithActiveKey<{ clientId: string; secret: string; env: 'sandbox' | 'production' }>(
        row.encrypted_payload
      );
    } catch {
      return null;
    }
  };

  const syncSimpleFinAccessUrl = async (accessUrl: string): Promise<{ accounts: number; transactions: number }> => {
    const parsed = new URL(accessUrl);
    const authHeader = 'Basic ' + btoa(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`);
    const cleanBase = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/$/, '')}`;
    const startTs = Math.floor((Date.now() - 90 * 86400 * 1000) / 1000);
    const resp = await relayFetch(`${cleanBase}/accounts?start-date=${startTs}`, {
      method: 'GET',
      headers: { Authorization: authHeader },
    });
    if (!resp.ok) throw new Error(`SimpleFIN sync failed (${resp.status}).`);
    const payload = (await resp.json()) as {
      accounts?: Array<{
        id: string;
        name: string;
        org?: { name?: string };
        balance?: string | number;
        transactions?: Array<{ id: string; posted?: number; amount: string | number; description?: string; pending?: boolean }>;
      }>;
    };
    const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
    const now = new Date().toISOString();
    let acctCount = 0;
    let txCount = 0;

    for (const a of payload.accounts || []) {
      const extId = `sfin-${a.id}`;
      const balNum = Number(a.balance || 0);
      const isLiab = balNum < 0 || /card|credit|loan|mortgage/i.test(a.name) ? 1 : 0;
      const type = isLiab ? (/loan|mortgage/i.test(a.name) ? 'loan' : 'credit') : 'depository';
      const existing = db.prepare('SELECT id FROM accounts WHERE external_id = ?').get(extId) as { id: string } | undefined;
      let acctId = existing?.id;
      if (!acctId) {
        acctId = `acct-sf-${uuid().slice(0, 8)}`;
        db.prepare(`
          INSERT INTO accounts (id, external_id, provider, institution, name, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
          VALUES (?, ?, 'simplefin', ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
        `).run(acctId, extId, a.org?.name || 'SimpleFIN Bank', a.name, type, type, isLiab ? '#6366f1' : '#10b981', Math.abs(balNum), isLiab, now, now);
      } else {
        db.prepare('UPDATE accounts SET balance = ?, last_synced = ? WHERE id = ?').run(Math.abs(balNum), now, acctId);
      }
      acctCount++;

      for (const t of a.transactions || []) {
        const txExt = `sfin-tx-${t.id}`;
        const dup = db.prepare('SELECT id FROM transactions WHERE external_id = ?').get(txExt);
        if (dup) continue;
        const amt = Number(t.amount || 0);
        const dir: 'debit' | 'credit' = amt > 0 ? 'credit' : 'debit';
        const rawDesc = (t.description || 'Bank Transaction').trim();
        const norm = normalizeMerchantName(rawDesc, aliases);
        const dStr = t.posted ? new Date(t.posted * 1000).toISOString().slice(0, 10) : now.slice(0, 10);
        db.prepare(`
          INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `tx-${uuid().slice(0, 12)}`, acctId, txExt, dStr, Number(Math.abs(amt).toFixed(2)), dir,
          rawDesc, norm.storeName, norm.storeName, norm.suggestedCategory || 'Uncategorized',
          t.pending ? 1 : 0, norm.isAmazon ? 1 : 0, now
        );
        txCount++;
      }
    }
    reconcileAmazonTransactions();
    return { accounts: acctCount, transactions: txCount };
  };

  const getBrowserTellerCfg = async (): Promise<{
    applicationId: string;
    environment: 'sandbox' | 'development' | 'production';
  } | null> => {
    const row = db.prepare("SELECT encrypted_payload FROM vault_secrets WHERE id = 'teller-config'").get() as
      | { encrypted_payload: string }
      | undefined;
    if (!row) return null;
    try {
      return await decryptJsonWithActiveKey<{
        applicationId: string;
        environment: 'sandbox' | 'development' | 'production';
      }>(row.encrypted_payload);
    } catch {
      return null;
    }
  };

  const runBrowserTellerSync = async (): Promise<{ accounts: number; transactions: number }> => {
    const items = db.prepare("SELECT id, label, encrypted_payload FROM vault_secrets WHERE provider = 'teller_item'").all() as Array<{
      id: string;
      label: string;
      encrypted_payload: string;
    }>;
    if (items.length === 0) return { accounts: 0, transactions: 0 };
    const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
    const now = new Date().toISOString();
    let totalAccts = 0;
    let totalTxs = 0;

    for (const item of items) {
      const dec = await decryptJsonWithActiveKey<{ accessToken: string; institutionName: string }>(
        item.encrypted_payload
      );
      const authHeader = 'Basic ' + btoa(`${dec.accessToken}:`);
      const aResp = await relayFetch('https://api.teller.io/accounts', {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
      });
      if (!aResp.ok) throw new Error(`Teller sync failed (${aResp.status}).`);
      const tellerAccts = (await aResp.json()) as Array<{
        id: string;
        name: string;
        last_four?: string;
        type: string;
        subtype?: string;
        institution?: { name?: string };
      }>;

      for (const a of tellerAccts) {
        let balVal = 0;
        try {
          const bResp = await relayFetch(`https://api.teller.io/accounts/${encodeURIComponent(a.id)}/balances`, {
            method: 'GET',
            headers: { Authorization: authHeader, Accept: 'application/json' },
          });
          if (bResp.ok) {
            const bj = (await bResp.json()) as { ledger?: string | null; available?: string | null };
            balVal = Math.abs(Number(bj.ledger ?? bj.available ?? 0)) || 0;
          }
        } catch {
          // ignore optional balance failure
        }

        const extId = `teller-${a.id}`;
        const isLiab = a.type === 'credit' || a.type === 'loan' ? 1 : 0;
        const ex = db.prepare('SELECT id FROM accounts WHERE external_id = ?').get(extId) as { id: string } | undefined;
        let acctId = ex?.id;
        if (!acctId) {
          acctId = `acct-tl-${uuid().slice(0, 8)}`;
          db.prepare(`
            INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
            VALUES (?, ?, 'teller', ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
          `).run(
            acctId, extId, a.institution?.name || dec.institutionName, a.name, a.last_four || null,
            a.type || 'depository', a.subtype || a.type || 'checking', isLiab ? '#6366f1' : '#10b981',
            Number(balVal.toFixed(2)), isLiab, now, now
          );
        } else {
          db.prepare('UPDATE accounts SET balance = ?, last_synced = ? WHERE id = ?').run(
            Number(balVal.toFixed(2)), now, acctId
          );
        }
        totalAccts++;

        const tResp = await relayFetch(
          `https://api.teller.io/accounts/${encodeURIComponent(a.id)}/transactions?count=120`,
          { method: 'GET', headers: { Authorization: authHeader, Accept: 'application/json' } }
        );
        if (!tResp.ok) continue;
        const txs = (await tResp.json()) as Array<{
          id: string;
          date: string;
          amount: string | number;
          description: string;
          status?: string;
          details?: { category?: string; counterparty?: { name?: string } };
        }>;
        for (const t of txs) {
          const txExt = `teller-tx-${t.id}`;
          if (db.prepare('SELECT id FROM transactions WHERE external_id = ?').get(txExt)) continue;
          const rawAmt = Number(t.amount || 0);
          const isCredit = isLiab === 1 ? rawAmt < 0 : rawAmt > 0;
          const dir: 'debit' | 'credit' = isCredit ? 'credit' : 'debit';
          const rawDesc = (t.details?.counterparty?.name || t.description || 'Bank Transaction').trim();
          const norm = normalizeMerchantName(rawDesc, aliases);
          db.prepare(`
            INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            `tx-${uuid().slice(0, 12)}`, acctId, txExt, t.date, Number(Math.abs(rawAmt).toFixed(2)), dir,
            t.description || rawDesc, norm.storeName, norm.storeName,
            norm.suggestedCategory || t.details?.category || 'Uncategorized',
            t.status === 'pending' ? 1 : 0, norm.isAmazon ? 1 : 0, now
          );
          totalTxs++;
        }
      }
      db.prepare('UPDATE vault_secrets SET updated_at = ? WHERE id = ?').run(now, item.id);
    }
    if (totalAccts > 0) reconcileAmazonTransactions();
    return { accounts: totalAccts, transactions: totalTxs };
  };

  if (method === 'GET' && pathname === '/connectors/status') {
    const plaidCfg = await getBrowserPlaidCfg();
    const tellerCfg = await getBrowserTellerCfg();
    const plaidConnections = db
      .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'plaid_item' ORDER BY updated_at DESC")
      .all();
    const simplefinConnections = db
      .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'simplefin' ORDER BY updated_at DESC")
      .all();
    const tellerConnections = db
      .prepare("SELECT id, label, updated_at FROM vault_secrets WHERE provider = 'teller_item' ORDER BY updated_at DESC")
      .all();
    return {
      staticPwaMode: true,
      relayUrl: getRelayUrl(),
      teller: {
        configured: Boolean(tellerCfg),
        applicationId: tellerCfg?.applicationId || null,
        env: tellerCfg?.environment || 'development',
        hasCert: Boolean(getRelayUrl()),
        connections: tellerConnections,
      },
      plaid: {
        configured: Boolean(plaidCfg),
        env: plaidCfg?.env || 'sandbox',
        clientIdPreview: plaidCfg ? `${plaidCfg.clientId.slice(0, 6)}••••` : null,
        connections: plaidConnections,
      },
      simplefin: {
        connections: simplefinConnections,
      },
    } as T;
  }

  if (method === 'POST' && pathname === '/connectors/teller/config') {
    const applicationId = String(body.applicationId || '').trim();
    if (!applicationId) throw new Error('Teller Application ID is required.');
    const environment =
      body.environment === 'production' || body.environment === 'sandbox' ? body.environment : 'development';
    const enc = await encryptJsonWithActiveKey({ applicationId, environment });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
      VALUES ('teller-config', 'teller_config', ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET label = excluded.label, encrypted_payload = excluded.encrypted_payload, updated_at = excluded.updated_at
    `).run(`Teller (${environment})`, enc, now, now);
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/teller/enroll') {
    const accessToken = String(body.accessToken || '').trim();
    if (!accessToken) throw new Error('Teller access token is required.');
    const label = String(body.institutionName || 'Teller Connected Bank').trim();
    const enc = await encryptJsonWithActiveKey({
      accessToken,
      enrollmentId: body.enrollmentId ? String(body.enrollmentId) : undefined,
      institutionName: label,
    });
    const now = new Date().toISOString();
    const id = `teller-${uuid().slice(0, 10)}`;
    db.prepare(`
      INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
      VALUES (?, 'teller_item', ?, ?, ?, ?)
    `).run(id, label, enc, now, now);
    const synced = await runBrowserTellerSync();
    setMeta('last_auto_sync', now);
    return finalize({ ok: true, id, synced }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/teller/sync') {
    const synced = await runBrowserTellerSync();
    setMeta('last_auto_sync', new Date().toISOString());
    return finalize({ ok: true, ...synced }) as Promise<T>;
  }

  if (method === 'PUT' && pathname === '/connectors/relay') {
    const urlVal = String(body.relayUrl || '').trim();
    if (urlVal && !/^https?:\/\//i.test(urlVal)) {
      throw new Error('Relay URL must start with https://');
    }
    setMeta('bank_relay_url', urlVal);
    logAudit('RELAY_UPDATED', urlVal ? `Configured stateless bank relay URL` : 'Cleared bank relay URL');
    return finalize({ ok: true, relayUrl: urlVal }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/plaid/config') {
    const clientId = String(body.clientId || '').trim();
    const secret = String(body.secret || '').trim();
    const env = body.env === 'production' ? 'production' : 'sandbox';
    if (!clientId || !secret) throw new Error('Plaid Client ID and Secret are required.');
    const enc = await encryptJsonWithActiveKey({ clientId, secret, env });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
      VALUES ('plaid-config', 'plaid_config', ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET label = excluded.label, encrypted_payload = excluded.encrypted_payload, updated_at = excluded.updated_at
    `).run(`Plaid (${env})`, enc, now, now);
    return finalize({ ok: true }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/plaid/link-token') {
    const cfg = await getBrowserPlaidCfg();
    if (!cfg) throw new Error('Save your Plaid Client ID & Secret first.');
    const host = cfg.env === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com';
    const resp = await relayFetch(`${host}/link/token/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: cfg.clientId,
        secret: cfg.secret,
        client_name: 'Liquid Money',
        user: { client_user_id: session.username },
        products: ['transactions'],
        country_codes: ['US'],
        language: 'en',
      }),
    });
    const json = (await resp.json()) as { link_token?: string; error_message?: string };
    if (!resp.ok || !json.link_token) throw new Error(json.error_message || 'Plaid link-token error.');
    return { link_token: json.link_token } as T;
  }

  const runBrowserPlaidSync = async (): Promise<{ accounts: number; transactions: number }> => {
    const cfg = await getBrowserPlaidCfg();
    if (!cfg) return { accounts: 0, transactions: 0 };
    const host = cfg.env === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com';
    const items = db.prepare("SELECT id, label, encrypted_payload FROM vault_secrets WHERE provider = 'plaid_item'").all() as Array<{
      id: string;
      label: string;
      encrypted_payload: string;
    }>;
    let totalAccts = 0;
    let totalTxs = 0;
    const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
    const now = new Date().toISOString();

    for (const item of items) {
      const dec = await decryptJsonWithActiveKey<{ accessToken: string; institutionName: string }>(item.encrypted_payload);
      const aResp = await relayFetch(`${host}/accounts/get`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: cfg.clientId, secret: cfg.secret, access_token: dec.accessToken }),
      });
      const aJson = (await aResp.json()) as {
        accounts?: Array<{
          account_id: string;
          name: string;
          mask?: string;
          type: string;
          subtype?: string;
          balances: { current?: number; limit?: number };
        }>;
      };
      const acctMap = new Map<string, string>();
      for (const a of aJson.accounts || []) {
        const extId = `plaid-${a.account_id}`;
        const isLiab = a.type === 'credit' || a.type === 'loan' ? 1 : 0;
        const ex = db.prepare('SELECT id FROM accounts WHERE external_id = ?').get(extId) as { id: string } | undefined;
        let acctId = ex?.id;
        if (!acctId) {
          acctId = `acct-pl-${uuid().slice(0, 8)}`;
          db.prepare(`
            INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, currency, is_liability, last_synced, created_at)
            VALUES (?, ?, 'plaid', ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
          `).run(
            acctId, extId, dec.institutionName, a.name, a.mask || null, a.type, a.subtype || a.type,
            isLiab ? '#6366f1' : '#10b981', Math.abs(Number(a.balances.current || 0)), a.balances.limit || null,
            isLiab, now, now
          );
        } else {
          db.prepare('UPDATE accounts SET balance = ?, last_synced = ? WHERE id = ?').run(Math.abs(Number(a.balances.current || 0)), now, acctId);
        }
        acctMap.set(a.account_id, acctId);
        totalAccts++;
      }

      const startD = new Date(Date.now() - 90 * 86400 * 1000).toISOString().slice(0, 10);
      const endD = now.slice(0, 10);
      const tResp = await relayFetch(`${host}/transactions/get`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: cfg.clientId,
          secret: cfg.secret,
          access_token: dec.accessToken,
          start_date: startD,
          end_date: endD,
        }),
      });
      const tJson = (await tResp.json()) as {
        transactions?: Array<{
          transaction_id: string;
          account_id: string;
          date: string;
          amount: number;
          name: string;
          pending?: boolean;
        }>;
      };
      for (const t of tJson.transactions || []) {
        const acctId = acctMap.get(t.account_id);
        if (!acctId) continue;
        const txExt = `plaid-tx-${t.transaction_id}`;
        if (db.prepare('SELECT id FROM transactions WHERE external_id = ?').get(txExt)) continue;
        const dir: 'debit' | 'credit' = t.amount < 0 ? 'credit' : 'debit';
        const norm = normalizeMerchantName(t.name, aliases);
        db.prepare(`
          INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `tx-${uuid().slice(0, 12)}`, acctId, txExt, t.date, Number(Math.abs(t.amount).toFixed(2)), dir,
          t.name, norm.storeName, norm.storeName, norm.suggestedCategory || 'Uncategorized',
          t.pending ? 1 : 0, norm.isAmazon ? 1 : 0, now
        );
        totalTxs++;
      }
      db.prepare('UPDATE vault_secrets SET updated_at = ? WHERE id = ?').run(now, item.id);
    }
    if (totalAccts > 0) reconcileAmazonTransactions();
    return { accounts: totalAccts, transactions: totalTxs };
  };

  const runBrowserSimpleFinSync = async (): Promise<{ accounts: number; transactions: number }> => {
    const items = db.prepare("SELECT id, encrypted_payload FROM vault_secrets WHERE provider = 'simplefin'").all() as Array<{
      id: string;
      encrypted_payload: string;
    }>;
    let accounts = 0;
    let transactions = 0;
    const now = new Date().toISOString();
    for (const it of items) {
      const dec = await decryptJsonWithActiveKey<{ accessUrl: string }>(it.encrypted_payload);
      const r = await syncSimpleFinAccessUrl(dec.accessUrl);
      accounts += r.accounts;
      transactions += r.transactions;
      db.prepare('UPDATE vault_secrets SET updated_at = ? WHERE id = ?').run(now, it.id);
    }
    return { accounts, transactions };
  };

  if (method === 'POST' && pathname === '/connectors/auto-sync') {
    const tellerCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'teller_item'").get() as { c: number }).c;
    const plaidCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'plaid_item'").get() as { c: number }).c;
    const sfinCount = (db.prepare("SELECT COUNT(*) as c FROM vault_secrets WHERE provider = 'simplefin'").get() as { c: number }).c;
    if (tellerCount === 0 && plaidCount === 0 && sfinCount === 0) {
      return { ok: true, connectedCount: 0, accounts: 0, transactions: 0, lastAutoSync: getMeta('last_auto_sync') } as T;
    }
    let accounts = 0;
    let transactions = 0;
    const errors: string[] = [];
    if (tellerCount > 0) {
      try {
        const t = await runBrowserTellerSync();
        accounts += t.accounts;
        transactions += t.transactions;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (plaidCount > 0) {
      try {
        const p = await runBrowserPlaidSync();
        accounts += p.accounts;
        transactions += p.transactions;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (sfinCount > 0) {
      try {
        const s = await runBrowserSimpleFinSync();
        accounts += s.accounts;
        transactions += s.transactions;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    const now = new Date().toISOString();
    setMeta('last_auto_sync', now);
    return finalize({
      ok: true,
      connectedCount: tellerCount + plaidCount + sfinCount,
      accounts,
      transactions,
      lastAutoSync: now,
      errors,
    }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/plaid/exchange') {
    const cfg = await getBrowserPlaidCfg();
    if (!cfg) throw new Error('Plaid is not configured.');
    const host = cfg.env === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com';
    const resp = await relayFetch(`${host}/item/public_token/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: cfg.clientId,
        secret: cfg.secret,
        public_token: String(body.publicToken || ''),
      }),
    });
    const json = (await resp.json()) as { access_token?: string; item_id?: string; error_message?: string };
    if (!resp.ok || !json.access_token) throw new Error(json.error_message || 'Plaid exchange failed.');
    const enc = await encryptJsonWithActiveKey({
      accessToken: json.access_token,
      itemId: json.item_id,
      institutionName: String(body.institutionName || 'Connected Bank'),
    });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
      VALUES (?, 'plaid_item', ?, ?, ?, ?)
    `).run(`plaid-${uuid().slice(0, 10)}`, String(body.institutionName || 'Connected Bank'), enc, now, now);
    const synced = await runBrowserPlaidSync();
    setMeta('last_auto_sync', now);
    return finalize({ ok: true, synced }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/plaid/sync') {
    const cfg = await getBrowserPlaidCfg();
    if (!cfg) throw new Error('Plaid is not configured.');
    const synced = await runBrowserPlaidSync();
    setMeta('last_auto_sync', new Date().toISOString());
    return finalize({ ok: true, ...synced }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/simplefin/claim') {
    const rawToken = String(body.setupToken || '').trim();
    if (!rawToken) throw new Error('Paste your SimpleFIN Setup Token first.');
    let claimUrl = '';
    try {
      claimUrl = atob(rawToken).trim();
    } catch {
      throw new Error('Invalid SimpleFIN Setup Token (not valid base64).');
    }
    if (!claimUrl.startsWith('https://')) throw new Error('Invalid SimpleFIN Setup Token.');
    const resp = await relayFetch(claimUrl, { method: 'POST' });
    if (!resp.ok) throw new Error(`SimpleFIN token claim failed (${resp.status}). Tokens are single-use.`);
    const accessUrl = (await resp.text()).trim();
    const enc = await encryptJsonWithActiveKey({ accessUrl });
    const now = new Date().toISOString();
    const label = String(body.label || 'SimpleFIN Bridge').trim();
    db.prepare(`
      INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
      VALUES (?, 'simplefin', ?, ?, ?, ?)
    `).run(`sfin-${uuid().slice(0, 10)}`, label, enc, now, now);
    const synced = await syncSimpleFinAccessUrl(accessUrl);
    setMeta('last_auto_sync', now);
    return finalize({ ok: true, synced }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/simplefin/sync') {
    const synced = await runBrowserSimpleFinSync();
    setMeta('last_auto_sync', new Date().toISOString());
    return finalize({ ok: true, ...synced }) as Promise<T>;
  }

  if (method === 'POST' && pathname === '/connectors/statement/import') {
    const res = importStatementTransactions({
      accountId: String(body.accountId || ''),
      content: String(body.content || ''),
      format: (body.format as 'auto' | 'csv' | 'ofx') || 'auto',
      invertSign: Boolean(body.invertSign),
    });
    return finalize({ ok: true, ...res }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/connectors/smart-paste') {
    const res = importSmartBankText({
      text: String(body.text || ''),
      fallbackAccountId: body.fallbackAccountId ? String(body.fallbackAccountId) : undefined,
    });
    return finalize({ ok: true, ...res }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/connectors/demo/reset') {
    return finalize({ ok: true, ...seedDemoData(true) }) as Promise<T>;
  }
  if (method === 'POST' && pathname === '/connectors/demo/clear') {
    await saveBrowserCheckpoint('Before clearing vault data');
    const mode = body.mode === 'all' ? 'all' : 'demo_only';
    db.exec('BEGIN');
    try {
      if (mode === 'all') {
        db.exec(`
          DELETE FROM amazon_matches; DELETE FROM amazon_items; DELETE FROM amazon_orders;
          DELETE FROM transactions; DELETE FROM accounts; DELETE FROM merchant_aliases;
          DELETE FROM budgets; DELETE FROM sinking_funds; DELETE FROM recurring_overrides;
          DELETE FROM credit_scores; DELETE FROM net_worth_snapshots; DELETE FROM bill_reminders;
          DELETE FROM retirement_plans; DELETE FROM mortgages; DELETE FROM income_sources;
        `);
      } else {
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
    logAudit(mode === 'all' ? 'VAULT_CLEARED_ALL' : 'DEMO_DATA_CLEARED', `Cleared (${mode})`);
    return finalize({ ok: true, mode }) as Promise<T>;
  }

  // ---------- RETIREMENT & INVESTMENTS (401k, IRA, HSA, Brokerage) ----------
  if (method === 'GET' && pathname === '/retirement') {
    return computeRetirementHub() as T;
  }
  if (method === 'POST' && pathname === '/retirement') {
    const saved = upsertRetirementPlan({
      accountId: body.accountId ? String(body.accountId) : null,
      name: String(body.name || '').trim(),
      accountType: body.accountType ? String(body.accountType) : '401k',
      institution: body.institution ? String(body.institution) : undefined,
      balance: Number(body.balance || 0),
      monthlyContribution: Number(body.monthlyContribution || 0),
      employerMatchMonthly: Number(body.employerMatchMonthly || 0),
      employerMatchPct: Number(body.employerMatchPct || 0),
      annualSalary: Number(body.annualSalary || 0),
      expectedReturnPct: body.expectedReturnPct !== undefined ? Number(body.expectedReturnPct) : 7.0,
      annualIrsLimit: body.annualIrsLimit != null && body.annualIrsLimit !== '' ? Number(body.annualIrsLimit) : null,
      notes: body.notes ? String(body.notes) : undefined,
      syncAccount: body.syncAccount !== false,
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/retirement/')) {
    const id = decodeURIComponent(pathname.slice('/retirement/'.length));
    const saved = upsertRetirementPlan({
      id,
      ...(body.accountId !== undefined ? { accountId: body.accountId ? String(body.accountId) : null } : {}),
      ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
      ...(body.accountType !== undefined ? { accountType: String(body.accountType) } : {}),
      ...(body.institution !== undefined ? { institution: String(body.institution) } : {}),
      ...(body.balance !== undefined ? { balance: Number(body.balance) } : {}),
      ...(body.monthlyContribution !== undefined ? { monthlyContribution: Number(body.monthlyContribution) } : {}),
      ...(body.employerMatchMonthly !== undefined ? { employerMatchMonthly: Number(body.employerMatchMonthly) } : {}),
      ...(body.employerMatchPct !== undefined ? { employerMatchPct: Number(body.employerMatchPct) } : {}),
      ...(body.annualSalary !== undefined ? { annualSalary: Number(body.annualSalary) } : {}),
      ...(body.expectedReturnPct !== undefined && body.expectedReturnPct !== '' ? { expectedReturnPct: Number(body.expectedReturnPct) } : {}),
      ...(body.annualIrsLimit !== undefined ? { annualIrsLimit: body.annualIrsLimit != null && body.annualIrsLimit !== '' ? Number(body.annualIrsLimit) : null } : {}),
      ...(body.notes !== undefined ? { notes: body.notes ? String(body.notes) : null } : {}),
      ...(body.syncAccount !== undefined ? { syncAccount: Boolean(body.syncAccount) } : {}),
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/retirement/')) {
    deleteRetirementPlan(decodeURIComponent(pathname.slice('/retirement/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- MORTGAGES & EXTRA PRINCIPAL AMORTIZATION ----------
  if (method === 'GET' && pathname === '/mortgages') {
    return computeMortgageHub() as T;
  }
  if (method === 'POST' && pathname === '/mortgages/simulate') {
    const balance = Math.max(0, Number(body.balance || 0));
    const interestRatePct = Math.max(0, Number(body.interestRate || 0));
    const rawPI = Number(body.monthlyPI || 0);
    const remMonths = monthsBetweenNowAndMaturity(body.maturityDate ? String(body.maturityDate) : null, Number(body.termMonths || 360));
    const monthlyPI = rawPI > 0 ? rawPI : calculateStandardMonthlyPI(balance, interestRatePct, remMonths);
    const baseline = simulateMortgageAmortization({
      balance,
      interestRatePct,
      monthlyPI,
      extraMonthlyPrincipal: 0,
      homeValue: Number(body.homeValue || 0),
      monthlyPmi: Number(body.monthlyPmi || 0),
    });
    const accelerated = simulateMortgageAmortization({
      balance,
      interestRatePct,
      monthlyPI,
      extraMonthlyPrincipal: Number(body.extraMonthlyPrincipal || 0),
      extraAnnualLumpSum: Number(body.extraAnnualLumpSum || 0),
      oneTimeLumpSum: Number(body.oneTimeLumpSum || 0),
      homeValue: Number(body.homeValue || 0),
      monthlyPmi: Number(body.monthlyPmi || 0),
    });
    return {
      baseline,
      accelerated,
      monthsSaved: Math.max(0, baseline.monthsToPayoff - accelerated.monthsToPayoff),
      yearsSaved: Math.round(Math.max(0, (baseline.monthsToPayoff - accelerated.monthsToPayoff) / 12) * 100) / 100,
      interestSaved: Math.round(Math.max(0, baseline.totalInterestPaid - accelerated.totalInterestPaid) * 100) / 100,
      pmiSaved: Math.round(Math.max(0, baseline.totalPmiPaid - accelerated.totalPmiPaid) * 100) / 100,
    } as T;
  }
  if (method === 'POST' && pathname === '/mortgages') {
    const saved = upsertMortgage({
      name: String(body.name || 'Home Mortgage').trim(),
      lender: body.lender ? String(body.lender) : undefined,
      homeValue: Number(body.homeValue || 0),
      originalBalance: Number(body.originalBalance || 0),
      balance: Number(body.balance || 0),
      interestRate: Number(body.interestRate || 0),
      maturityDate: body.maturityDate ? String(body.maturityDate) : null,
      termMonths: body.termMonths ? Number(body.termMonths) : 360,
      monthlyPI: Number(body.monthlyPI || 0),
      monthlyTaxEscrow: Number(body.monthlyTaxEscrow || 0),
      monthlyInsurance: Number(body.monthlyInsurance || 0),
      monthlyPmi: Number(body.monthlyPmi || 0),
      monthlyPmiHoa: Number(body.monthlyPmiHoa || 0),
      dueDay: body.dueDay ? Number(body.dueDay) : 1,
      extraMonthlyPrincipal: Number(body.extraMonthlyPrincipal || 0),
      notes: body.notes ? String(body.notes) : undefined,
      syncAccounts: body.syncAccounts !== false,
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/mortgages/')) {
    const id = decodeURIComponent(pathname.slice('/mortgages/'.length));
    const saved = upsertMortgage({
      id,
      ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
      ...(body.lender !== undefined ? { lender: String(body.lender) } : {}),
      ...(body.homeValue !== undefined ? { homeValue: Number(body.homeValue) } : {}),
      ...(body.originalBalance !== undefined ? { originalBalance: Number(body.originalBalance) } : {}),
      ...(body.balance !== undefined ? { balance: Number(body.balance) } : {}),
      ...(body.interestRate !== undefined ? { interestRate: Number(body.interestRate) } : {}),
      ...(body.maturityDate !== undefined ? { maturityDate: body.maturityDate ? String(body.maturityDate) : null } : {}),
      ...(body.termMonths !== undefined ? { termMonths: Number(body.termMonths) } : {}),
      ...(body.monthlyPI !== undefined ? { monthlyPI: Number(body.monthlyPI) } : {}),
      ...(body.monthlyTaxEscrow !== undefined ? { monthlyTaxEscrow: Number(body.monthlyTaxEscrow) } : {}),
      ...(body.monthlyInsurance !== undefined ? { monthlyInsurance: Number(body.monthlyInsurance) } : {}),
      ...(body.monthlyPmi !== undefined ? { monthlyPmi: Number(body.monthlyPmi) } : {}),
      ...(body.monthlyPmiHoa !== undefined ? { monthlyPmiHoa: Number(body.monthlyPmiHoa) } : {}),
      ...(body.dueDay !== undefined ? { dueDay: Number(body.dueDay) } : {}),
      ...(body.extraMonthlyPrincipal !== undefined ? { extraMonthlyPrincipal: Number(body.extraMonthlyPrincipal) } : {}),
      ...(body.notes !== undefined ? { notes: body.notes ? String(body.notes) : null } : {}),
      ...(body.syncAccounts !== undefined ? { syncAccounts: Boolean(body.syncAccounts) } : {}),
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/mortgages/')) {
    deleteMortgage(decodeURIComponent(pathname.slice('/mortgages/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  // ---------- BILLS, INCOME & SPEND-VS-INCOMING CASHFLOW ----------
  if (method === 'GET' && pathname === '/cashflow') {
    return computeCashflowHub() as T;
  }
  if (method === 'POST' && pathname === '/income-sources') {
    const saved = upsertIncomeSource({
      name: String(body.name || '').trim(),
      sourceType: body.sourceType ? String(body.sourceType) : 'w2',
      amount: Number(body.amount || 0),
      cadence: body.cadence ? String(body.cadence) : 'monthly',
      accountId: body.accountId ? String(body.accountId) : null,
      taxTag: body.taxTag ? String(body.taxTag) : null,
      nextPayDate: body.nextPayDate ? String(body.nextPayDate) : null,
      active: body.active !== false,
      notes: body.notes ? String(body.notes) : undefined,
      logImmediateTransaction: Boolean(body.logImmediateTransaction),
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'PATCH' && pathname.startsWith('/income-sources/')) {
    const id = decodeURIComponent(pathname.slice('/income-sources/'.length));
    const saved = upsertIncomeSource({
      id,
      ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
      ...(body.sourceType !== undefined ? { sourceType: String(body.sourceType) } : {}),
      ...(body.amount !== undefined ? { amount: Number(body.amount) } : {}),
      ...(body.cadence !== undefined ? { cadence: String(body.cadence) } : {}),
      ...(body.accountId !== undefined ? { accountId: body.accountId ? String(body.accountId) : null } : {}),
      ...(body.taxTag !== undefined ? { taxTag: body.taxTag ? String(body.taxTag) : null } : {}),
      ...(body.nextPayDate !== undefined ? { nextPayDate: body.nextPayDate ? String(body.nextPayDate) : null } : {}),
      ...(body.active !== undefined ? { active: Boolean(body.active) } : {}),
      ...(body.notes !== undefined ? { notes: body.notes ? String(body.notes) : null } : {}),
    });
    return finalize({ ok: true, ...saved }) as Promise<T>;
  }
  if (method === 'DELETE' && pathname.startsWith('/income-sources/')) {
    deleteIncomeSource(decodeURIComponent(pathname.slice('/income-sources/'.length)));
    return finalize({ ok: true }) as Promise<T>;
  }

  throw new Error(`Unsupported local route: ${method} ${pathname}`);
}

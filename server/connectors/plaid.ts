import crypto from 'node:crypto';
import { getDb, logAudit } from '../db/database.js';
import { decryptJson, encryptJson } from '../security/crypto.js';
import { getMasterKey } from '../security/auth.js';
import { normalizeMerchantName, type MerchantAlias } from '../engines/fuzzy.js';
import { reconcileAmazonTransactions } from '../engines/amazon.js';

export interface PlaidConfig {
  env: 'sandbox' | 'production';
  clientId: string;
  secret: string;
}

interface PlaidItemSecret {
  itemId: string;
  accessToken: string;
  institutionName: string;
  cursor?: string;
}

const PLAID_CONFIG_ID = 'plaid-api-config';
const CARD_COLORS = ['#3b82f6', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6', '#10b981'];

function getPlaidBaseUrl(env: 'sandbox' | 'production'): string {
  return env === 'production'
    ? 'https://production.plaid.com'
    : 'https://sandbox.plaid.com';
}

export function savePlaidConfig(config: PlaidConfig): void {
  const db = getDb();
  const key = getMasterKey();
  const encrypted = encryptJson(config, key);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
    VALUES (?, 'plaid_config', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      label = excluded.label,
      encrypted_payload = excluded.encrypted_payload,
      updated_at = excluded.updated_at
  `).run(PLAID_CONFIG_ID, `Plaid API (${config.env})`, encrypted, now, now);
  logAudit('PLAID_CONFIG_SAVED', `Encrypted Plaid ${config.env} credentials stored in vault`);
}

export function getPlaidConfig(): PlaidConfig | null {
  const db = getDb();
  const row = db
    .prepare('SELECT encrypted_payload FROM vault_secrets WHERE id = ?')
    .get(PLAID_CONFIG_ID) as { encrypted_payload: string } | undefined;
  if (row) {
    return decryptJson<PlaidConfig>(row.encrypted_payload, getMasterKey());
  }
  if (process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET) {
    return {
      env: process.env.PLAID_ENV === 'production' ? 'production' : 'sandbox',
      clientId: process.env.PLAID_CLIENT_ID,
      secret: process.env.PLAID_SECRET,
    };
  }
  return null;
}

async function plaidPost<T>(path: string, body: Record<string, unknown>, config: PlaidConfig): Promise<T> {
  const res = await fetch(`${getPlaidBaseUrl(config.env)}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      secret: config.secret,
      ...body,
    }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      `Plaid API error (${res.status}): ${String(data.error_message || data.error_code || 'Unknown error')}`
    );
  }
  return data as T;
}

export async function createPlaidLinkToken(): Promise<{ link_token: string; env: string }> {
  const config = getPlaidConfig();
  if (!config) {
    throw new Error('Plaid Client ID and Secret are not configured yet.');
  }
  const resp = await plaidPost<{ link_token: string }>(
    '/link/token/create',
    {
      user: { client_user_id: 'vaultledger-local-owner' },
      client_name: 'VaultLedger Personal Finance',
      products: ['transactions'],
      optional_products: ['liabilities'],
      country_codes: ['US', 'CA'],
      language: 'en',
    },
    config
  );
  return { link_token: resp.link_token, env: config.env };
}

export async function exchangePlaidPublicToken(
  publicToken: string,
  institutionName = 'Connected Institution'
): Promise<{ itemId: string; synced: { accounts: number; transactions: number } }> {
  const config = getPlaidConfig();
  if (!config) throw new Error('Plaid credentials are not configured.');

  const resp = await plaidPost<{ access_token: string; item_id: string }>(
    '/item/public_token/exchange',
    { public_token: publicToken },
    config
  );

  const secretId = `plaid-item-${resp.item_id}`;
  const payload: PlaidItemSecret = {
    itemId: resp.item_id,
    accessToken: resp.access_token,
    institutionName,
  };

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
    VALUES (?, 'plaid_item', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      encrypted_payload = excluded.encrypted_payload,
      updated_at = excluded.updated_at
  `).run(secretId, `Plaid: ${institutionName}`, encryptJson(payload, getMasterKey()), now, now);

  logAudit('PLAID_ITEM_LINKED', `Linked ${institutionName} (token encrypted at rest)`);
  const synced = await syncPlaidItem(secretId);
  return { itemId: resp.item_id, synced };
}

export async function createPlaidSandboxQuickLink(): Promise<{
  itemId: string;
  synced: { accounts: number; transactions: number };
}> {
  const config = getPlaidConfig();
  if (!config || config.env !== 'sandbox') {
    throw new Error('Quick sandbox test link requires Plaid Sandbox credentials.');
  }
  const created = await plaidPost<{ public_token: string }>(
    '/sandbox/public_token/create',
    {
      institution_id: 'ins_109508',
      initial_products: ['transactions', 'liabilities'],
    },
    config
  );
  return exchangePlaidPublicToken(created.public_token, 'First Platypus Bank (Plaid Sandbox)');
}

export async function syncPlaidItem(
  secretId: string
): Promise<{ accounts: number; transactions: number }> {
  const config = getPlaidConfig();
  if (!config) throw new Error('Plaid credentials are not configured.');
  const db = getDb();
  const row = db
    .prepare('SELECT encrypted_payload FROM vault_secrets WHERE id = ? AND provider = \'plaid_item\'')
    .get(secretId) as { encrypted_payload: string } | undefined;
  if (!row) throw new Error('Plaid connection not found.');

  const secret = decryptJson<PlaidItemSecret>(row.encrypted_payload, getMasterKey());
  const now = new Date().toISOString();

  // 1. Fetch accounts & optional liabilities (APR, min payment)
  const acctResp = await plaidPost<{
    accounts: Array<{
      account_id: string;
      name: string;
      official_name?: string;
      mask?: string;
      type: string;
      subtype?: string;
      balances: { current?: number; available?: number; limit?: number; iso_currency_code?: string };
    }>;
  }>('/accounts/get', { access_token: secret.accessToken }, config);

  const aprByAccount = new Map<string, { apr: number | null; minPayment: number | null }>();
  try {
    const liabResp = await plaidPost<{
      liabilities?: {
        credit?: Array<{
          account_id: string;
          aprs?: Array<{ apr_percentage: number; apr_type: string }>;
          minimum_payment_amount?: number;
        }>;
      };
    }>('/liabilities/get', { access_token: secret.accessToken }, config);
    for (const c of liabResp.liabilities?.credit || []) {
      const purchaseApr =
        c.aprs?.find((a) => a.apr_type === 'purchase_apr')?.apr_percentage ??
        c.aprs?.[0]?.apr_percentage ??
        null;
      aprByAccount.set(c.account_id, {
        apr: purchaseApr,
        minPayment: c.minimum_payment_amount ?? null,
      });
    }
  } catch {
    // Liabilities product may not be enabled for all institutions
  }

  const upsertAcct = db.prepare(`
    INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, credit_limit, apr, min_payment, currency, is_liability, last_synced, created_at)
    VALUES (?, ?, 'plaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      balance = excluded.balance,
      credit_limit = COALESCE(excluded.credit_limit, accounts.credit_limit),
      apr = COALESCE(excluded.apr, accounts.apr),
      min_payment = COALESCE(excluded.min_payment, accounts.min_payment),
      last_synced = excluded.last_synced
  `);

  let colorIdx = 0;
  for (const a of acctResp.accounts) {
    const id = `plaid_${a.account_id}`;
    const isLiability = a.type === 'credit' || a.type === 'loan' ? 1 : 0;
    const liabInfo = aprByAccount.get(a.account_id);
    upsertAcct.run(
      id,
      a.account_id,
      secret.institutionName,
      a.name || a.official_name || 'Plaid Account',
      a.mask || null,
      a.type,
      a.subtype || null,
      CARD_COLORS[colorIdx++ % CARD_COLORS.length],
      Math.abs(a.balances.current ?? 0),
      a.balances.limit ?? null,
      liabInfo?.apr ?? null,
      liabInfo?.minPayment ?? null,
      a.balances.iso_currency_code || 'USD',
      isLiability,
      now,
      now
    );
  }

  // 2. Sync transactions using Plaid's cursor-based /transactions/sync
  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
  let cursor = secret.cursor || undefined;
  let hasMore = true;
  let txCount = 0;

  const upsertTx = db.prepare(`
    INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      date = excluded.date,
      amount = excluded.amount,
      direction = excluded.direction,
      pending = excluded.pending
  `);

  while (hasMore) {
    const syncResp = await plaidPost<{
      added: Array<{
        transaction_id: string;
        account_id: string;
        date: string;
        amount: number;
        name: string;
        merchant_name?: string;
        pending: boolean;
        personal_finance_category?: { primary?: string };
      }>;
      modified: Array<{
        transaction_id: string;
        account_id: string;
        date: string;
        amount: number;
        name: string;
        merchant_name?: string;
        pending: boolean;
        personal_finance_category?: { primary?: string };
      }>;
      removed: Array<{ transaction_id: string }>;
      next_cursor: string;
      has_more: boolean;
    }>(
      '/transactions/sync',
      { access_token: secret.accessToken, ...(cursor ? { cursor } : {}), count: 250 },
      config
    );

    for (const t of [...syncResp.added, ...syncResp.modified]) {
      const rawName = t.name || t.merchant_name || 'Unknown';
      const norm = normalizeMerchantName(rawName, aliases);
      // In Plaid: positive amount = money leaving account (debit/charge); negative = refund/credit/deposit
      const direction = t.amount < 0 ? 'credit' : 'debit';
      const absAmt = Number(Math.abs(t.amount).toFixed(2));
      const cat =
        norm.suggestedCategory !== 'Uncategorized'
          ? norm.suggestedCategory
          : formatPlaidCategory(t.personal_finance_category?.primary);

      upsertTx.run(
        `plaid_tx_${t.transaction_id}`,
        `plaid_${t.account_id}`,
        t.transaction_id,
        t.date,
        absAmt,
        direction,
        rawName,
        t.merchant_name || norm.storeName,
        norm.storeName,
        cat,
        t.pending ? 1 : 0,
        norm.isAmazon ? 1 : 0,
        now
      );
      txCount++;
    }

    for (const r of syncResp.removed) {
      db.prepare('DELETE FROM transactions WHERE id = ?').run(`plaid_tx_${r.transaction_id}`);
    }

    cursor = syncResp.next_cursor;
    hasMore = syncResp.has_more;
  }

  // Persist updated cursor encrypted
  secret.cursor = cursor;
  db.prepare('UPDATE vault_secrets SET encrypted_payload = ?, updated_at = ? WHERE id = ?').run(
    encryptJson(secret, getMasterKey()),
    now,
    secretId
  );

  reconcileAmazonTransactions();
  logAudit('PLAID_SYNC', `Synced ${acctResp.accounts.length} accounts & ${txCount} transactions from ${secret.institutionName}`);
  return { accounts: acctResp.accounts.length, transactions: txCount };
}

function formatPlaidCategory(raw?: string): string {
  if (!raw) return 'Uncategorized';
  const map: Record<string, string> = {
    FOOD_AND_DRINK: 'Dining',
    GENERAL_MERCHANDISE: 'Shopping',
    TRANSPORTATION: 'Transportation',
    TRAVEL: 'Travel',
    ENTERTAINMENT: 'Entertainment',
    RENT_AND_UTILITIES: 'Utilities',
    MEDICAL: 'Health & Fitness',
    LOAN_PAYMENTS: 'Payment',
    TRANSFER_IN: 'Transfer',
    TRANSFER_OUT: 'Transfer',
    INCOME: 'Income',
  };
  return map[raw] || raw.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function syncAllPlaidItems() {
  const db = getDb();
  const items = db
    .prepare("SELECT id FROM vault_secrets WHERE provider = 'plaid_item'")
    .all() as Array<{ id: string }>;
  let totalAccounts = 0;
  let totalTransactions = 0;
  for (const it of items) {
    const res = await syncPlaidItem(it.id);
    totalAccounts += res.accounts;
    totalTransactions += res.transactions;
  }
  return { connections: items.length, accounts: totalAccounts, transactions: totalTransactions };
}

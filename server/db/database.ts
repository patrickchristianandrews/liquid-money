import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULTS_DIR = path.join(DATA_DIR, 'vaults');
const REGISTRY_PATH = path.join(VAULTS_DIR, 'registry.json');

export interface VaultContextData {
  username: string;
  db: DatabaseSync;
  masterKey: Buffer | null;
}

export const vaultContext = new AsyncLocalStorage<VaultContextData>();

export interface VaultUserRecord {
  username: string;
  displayName: string;
  dbFile: string;
  createdAt: string;
}

const openDbs = new Map<string, DatabaseSync>();

function ensureDirs() {
  fs.mkdirSync(VAULTS_DIR, { recursive: true });
}

export function sanitizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

export function listVaultUsers(): VaultUserRecord[] {
  ensureDirs();
  if (!fs.existsSync(REGISTRY_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVaultUsers(users: VaultUserRecord[]): void {
  ensureDirs();
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(users, null, 2), 'utf8');
}

export function findVaultUser(username: string): VaultUserRecord | undefined {
  const clean = sanitizeUsername(username);
  return listVaultUsers().find((u) => u.username === clean);
}

export function registerVaultUser(username: string, displayName?: string): VaultUserRecord {
  const clean = sanitizeUsername(username);
  if (clean.length < 3 || clean.length > 32) {
    throw new Error('Username must be 3–32 letters, numbers, dashes, or underscores.');
  }
  const users = listVaultUsers();
  if (users.some((u) => u.username === clean)) {
    throw new Error(`Vault "${clean}" already exists.`);
  }
  const hash = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 20);
  const rec: VaultUserRecord = {
    username: clean,
    displayName: (displayName || clean).trim().slice(0, 48),
    dbFile: `vault_${hash}.db`,
    createdAt: new Date().toISOString(),
  };
  users.push(rec);
  saveVaultUsers(users);
  return rec;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;

    CREATE TABLE IF NOT EXISTS vault_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vault_secrets (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      external_id TEXT,
      provider TEXT NOT NULL DEFAULT 'manual',
      institution TEXT NOT NULL,
      name TEXT NOT NULL,
      mask TEXT,
      type TEXT NOT NULL,
      subtype TEXT,
      color TEXT NOT NULL DEFAULT '#6366f1',
      balance REAL NOT NULL DEFAULT 0,
      credit_limit REAL,
      apr REAL,
      min_payment REAL,
      statement_day INTEGER,
      due_day INTEGER,
      rewards_json TEXT,
      currency TEXT NOT NULL DEFAULT 'USD',
      is_liability INTEGER NOT NULL DEFAULT 0,
      last_synced TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS merchant_aliases (
      id TEXT PRIMARY KEY,
      pattern TEXT NOT NULL,
      canonical_name TEXT NOT NULL,
      default_category TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      external_id TEXT,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      direction TEXT NOT NULL DEFAULT 'debit',
      raw_name TEXT NOT NULL,
      merchant_name TEXT NOT NULL,
      store_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Uncategorized',
      pending INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      is_amazon INTEGER NOT NULL DEFAULT 0,
      is_isolated INTEGER NOT NULL DEFAULT 0,
      plan_label TEXT,
      plan_total_months INTEGER,
      plan_current_month INTEGER,
      plan_apr REAL,
      plan_promo_end TEXT,
      sinking_fund_id TEXT,
      tax_tag TEXT,
      is_ungrouped INTEGER NOT NULL DEFAULT 0,
      previous_store_name TEXT,
      plan_intent TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_store ON transactions(store_name);
    CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
    CREATE INDEX IF NOT EXISTS idx_tx_isolated ON transactions(is_isolated);
    CREATE INDEX IF NOT EXISTS idx_tx_tax ON transactions(tax_tag);

    CREATE TABLE IF NOT EXISTS amazon_orders (
      order_id TEXT PRIMARY KEY,
      retailer TEXT NOT NULL DEFAULT 'Amazon',
      order_date TEXT NOT NULL,
      ship_date TEXT,
      total_amount REAL NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      shipping REAL NOT NULL DEFAULT 0,
      payment_last4 TEXT,
      status TEXT NOT NULL DEFAULT 'Delivered',
      source TEXT NOT NULL DEFAULT 'import',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS amazon_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      asin TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Shopping',
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL,
      item_total REAL NOT NULL,
      product_url TEXT,
      FOREIGN KEY (order_id) REFERENCES amazon_orders(order_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS amazon_matches (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL,
      confidence REAL NOT NULL,
      match_type TEXT NOT NULL,
      matched_amount REAL NOT NULL,
      manual_override INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
      FOREIGN KEY (order_id) REFERENCES amazon_orders(order_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL UNIQUE,
      monthly_limit REAL NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sinking_funds (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      target_amount REAL NOT NULL,
      current_saved REAL NOT NULL DEFAULT 0,
      monthly_contribution REAL NOT NULL DEFAULT 0,
      target_date TEXT,
      color TEXT NOT NULL DEFAULT '#a855f7',
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      credential_id TEXT NOT NULL UNIQUE,
      device_token_hash TEXT,
      wrapped_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_overrides (
      store_name TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active',
      cadence TEXT DEFAULT 'monthly',
      custom_amount REAL,
      billing_day INTEGER,
      account_id TEXT,
      category TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credit_scores (
      id TEXT PRIMARY KEY,
      score INTEGER NOT NULL,
      bureau TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT 'FICO 8',
      source TEXT,
      recorded_date TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spending_cycles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'monthly_day',
      start_day INTEGER DEFAULT 1,
      anchor_date TEXT,
      length_days INTEGER DEFAULT 30,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bill_reminders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      due_day INTEGER,
      due_date TEXT,
      cadence TEXT NOT NULL DEFAULT 'monthly',
      category TEXT NOT NULL DEFAULT 'Bills & Utilities',
      account_id TEXT,
      autopay INTEGER NOT NULL DEFAULT 0,
      remind_days_before INTEGER NOT NULL DEFAULT 5,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS net_worth_snapshots (
      id TEXT PRIMARY KEY,
      snapshot_date TEXT NOT NULL,
      total_assets REAL NOT NULL,
      total_liabilities REAL NOT NULL,
      net_worth REAL NOT NULL,
      credit_card_debt REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS retirement_plans (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT '401k',
      institution TEXT,
      balance REAL NOT NULL DEFAULT 0,
      monthly_contribution REAL NOT NULL DEFAULT 0,
      employer_match_monthly REAL NOT NULL DEFAULT 0,
      employer_match_pct REAL NOT NULL DEFAULT 0,
      annual_salary REAL NOT NULL DEFAULT 0,
      expected_return_pct REAL NOT NULL DEFAULT 7.0,
      annual_irs_limit REAL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mortgages (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      property_account_id TEXT,
      name TEXT NOT NULL,
      lender TEXT,
      home_value REAL NOT NULL DEFAULT 0,
      original_balance REAL NOT NULL DEFAULT 0,
      balance REAL NOT NULL DEFAULT 0,
      interest_rate REAL NOT NULL DEFAULT 6.5,
      maturity_date TEXT,
      term_months INTEGER NOT NULL DEFAULT 360,
      monthly_pi REAL NOT NULL DEFAULT 0,
      monthly_tax_escrow REAL NOT NULL DEFAULT 0,
      monthly_insurance REAL NOT NULL DEFAULT 0,
      monthly_pmi REAL NOT NULL DEFAULT 0,
      monthly_pmi_hoa REAL NOT NULL DEFAULT 0,
      due_day INTEGER NOT NULL DEFAULT 1,
      extra_monthly_principal REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS income_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'w2',
      amount REAL NOT NULL DEFAULT 0,
      cadence TEXT NOT NULL DEFAULT 'monthly',
      account_id TEXT,
      tax_tag TEXT,
      next_pay_date TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe additive migrations for any pre-existing vault DBs
  const safeAlter = (sql: string) => {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  };
  safeAlter('ALTER TABLE accounts ADD COLUMN statement_day INTEGER');
  safeAlter('ALTER TABLE accounts ADD COLUMN due_day INTEGER');
  safeAlter('ALTER TABLE accounts ADD COLUMN rewards_json TEXT');
  safeAlter('ALTER TABLE transactions ADD COLUMN plan_promo_end TEXT');
  safeAlter('ALTER TABLE transactions ADD COLUMN sinking_fund_id TEXT');
  safeAlter('ALTER TABLE transactions ADD COLUMN tax_tag TEXT');
  safeAlter("ALTER TABLE amazon_orders ADD COLUMN retailer TEXT NOT NULL DEFAULT 'Amazon'");
  safeAlter('ALTER TABLE passkeys ADD COLUMN device_token_hash TEXT');
  safeAlter('ALTER TABLE passkeys ADD COLUMN wrapped_key TEXT');
  safeAlter('ALTER TABLE transactions ADD COLUMN is_ungrouped INTEGER NOT NULL DEFAULT 0');
  safeAlter('ALTER TABLE transactions ADD COLUMN previous_store_name TEXT');
  safeAlter('ALTER TABLE transactions ADD COLUMN plan_intent TEXT');
  safeAlter('ALTER TABLE mortgages ADD COLUMN monthly_pmi REAL NOT NULL DEFAULT 0');
}

export function openVaultDb(dbFile: string): DatabaseSync {
  ensureDirs();
  const fullPath = path.join(VAULTS_DIR, path.basename(dbFile));
  const cached = openDbs.get(fullPath);
  if (cached) return cached;
  const db = new DatabaseSync(fullPath);
  initSchema(db);
  openDbs.set(fullPath, db);
  return db;
}

export function getDb(): DatabaseSync {
  const ctx = vaultContext.getStore();
  if (!ctx) {
    throw new Error('No active vault context for this request');
  }
  return ctx.db;
}

export function getActiveUsername(): string {
  const ctx = vaultContext.getStore();
  if (!ctx) throw new Error('No active vault context');
  return ctx.username;
}

export function getMeta(key: string, explicitDb?: DatabaseSync): string | null {
  const db = explicitDb || getDb();
  const row = db.prepare('SELECT value FROM vault_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setMeta(key: string, value: string, explicitDb?: DatabaseSync): void {
  const db = explicitDb || getDb();
  db.prepare(
    'INSERT INTO vault_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function logAudit(event: string, detail?: string, explicitDb?: DatabaseSync): void {
  const db = explicitDb || getDb();
  db.prepare('INSERT INTO audit_log (event, detail, created_at) VALUES (?, ?, ?)').run(
    event,
    detail ?? null,
    new Date().toISOString()
  );
}

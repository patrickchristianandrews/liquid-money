import { BrowserDatabaseSync, getSqlJs } from './sqliteAdapter';
import { preloadBrowserTaxTables } from './browserTaxLoader';

// 100% Browser-Local Encrypted Vault Storage (IndexedDB + WebCrypto AES-256-GCM + PBKDF2-SHA256)
// Also acts as the drop-in alias for `server/db/database.js` when compiled in Static PWA mode!

const IDB_NAME = 'liquid-money-encrypted-vaults';
const IDB_VERSION = 2;
const STORE_VAULTS = 'vaults';
const STORE_CHECKPOINTS = 'vault_checkpoints';
const MIRROR_PREFIX = 'lm_vault_mirror_v1_';

export interface StoredCheckpoint {
  id: string;
  username: string;
  reason: string;
  ivB64: string;
  ciphertextB64: string;
  sizeBytes: number;
  createdAt: string;
}

export interface StoredBrowserVault {
  username: string;
  displayName: string;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  verifierB64: string;
  passkeys?: Array<{
    id: string;
    label: string;
    credentialId: string;
    wrappedKeyIvB64: string;
    wrappedKeyCtB64: string;
    deviceTokenHash: string;
    createdAt: string;
  }>;
  passcode?: {
    saltB64: string;
    wrappedKeyIvB64: string;
    wrappedKeyCtB64: string;
    isPasscodeOnly?: boolean;
    createdAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

const PBKDF2_ITERATIONS = 310_000;
const SESSION_RESUME_KEY = 'lm_active_session_v1';

function toB64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_VAULTS)) {
        db.createObjectStore(STORE_VAULTS, { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains(STORE_CHECKPOINTS)) {
        const cp = db.createObjectStore(STORE_CHECKPOINTS, { keyPath: 'id' });
        cp.createIndex('by_username', 'username', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // ignore unsupported browsers
  }
  return false;
}

function writeMirrorBackup(rec: StoredBrowserVault): void {
  try {
    // Only mirror to localStorage when encrypted payload is compact (< 2.2 MB);
    // remove any stale mirror if vault grows past the mirror cap so we never restore outdated data!
    if (rec.ciphertextB64.length < 2_200_000) {
      localStorage.setItem(`${MIRROR_PREFIX}${rec.username}`, JSON.stringify(rec));
    } else {
      localStorage.removeItem(`${MIRROR_PREFIX}${rec.username}`);
    }
  } catch {
    try {
      localStorage.removeItem(`${MIRROR_PREFIX}${rec.username}`);
    } catch {
      // ignore
    }
  }
}

function readAllMirrorBackups(): StoredBrowserVault[] {
  const out: StoredBrowserVault[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(MIRROR_PREFIX)) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredBrowserVault;
      if (parsed?.username && parsed?.ciphertextB64 && parsed?.ivB64) {
        out.push(parsed);
      }
    }
  } catch {
    // ignore
  }
  return out;
}

async function idbGetAllVaults(): Promise<StoredBrowserVault[]> {
  const db = await openIdb();
  const idbList = await new Promise<StoredBrowserVault[]>((resolve, reject) => {
    const tx = db.transaction(STORE_VAULTS, 'readonly');
    const req = tx.objectStore(STORE_VAULTS).getAll();
    req.onsuccess = () => resolve((req.result || []) as StoredBrowserVault[]);
    req.onerror = () => reject(req.error);
  });
  // Self-healing recovery: if IndexedDB was cleared by OS pressure, restore any encrypted mirrors automatically!
  if (idbList.length === 0) {
    const mirrors = readAllMirrorBackups();
    for (const m of mirrors) {
      try {
        await idbPutVault(m);
        idbList.push(m);
      } catch {
        // ignore
      }
    }
  }
  return idbList;
}

async function idbGetVault(username: string): Promise<StoredBrowserVault | undefined> {
  const db = await openIdb();
  const rec = await new Promise<StoredBrowserVault | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_VAULTS, 'readonly');
    const req = tx.objectStore(STORE_VAULTS).get(username);
    req.onsuccess = () => resolve(req.result as StoredBrowserVault | undefined);
    req.onerror = () => reject(req.error);
  });
  if (rec) return rec;
  // Fallback to encrypted localStorage mirror if missing from IndexedDB
  try {
    const raw = localStorage.getItem(`${MIRROR_PREFIX}${username}`);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredBrowserVault;
      if (parsed?.username === username && parsed?.ciphertextB64) {
        await idbPutVault(parsed);
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function idbPutVault(rec: StoredBrowserVault): Promise<void> {
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_VAULTS, 'readwrite');
    tx.objectStore(STORE_VAULTS).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  writeMirrorBackup(rec);
}

async function idbListCheckpoints(username: string): Promise<StoredCheckpoint[]> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHECKPOINTS, 'readonly');
    const idx = tx.objectStore(STORE_CHECKPOINTS).index('by_username');
    const req = idx.getAll(username);
    req.onsuccess = () => {
      const rows = ((req.result || []) as StoredCheckpoint[]).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

async function idbSaveCheckpoint(cp: StoredCheckpoint, maxKeep = 5): Promise<void> {
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CHECKPOINTS, 'readwrite');
    tx.objectStore(STORE_CHECKPOINTS).put(cp);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  // Prune older checkpoints beyond maxKeep
  const all = await idbListCheckpoints(cp.username);
  if (all.length > maxKeep) {
    const toDelete = all.slice(maxKeep);
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_CHECKPOINTS, 'readwrite');
      const store = tx.objectStore(STORE_CHECKPOINTS);
      for (const old of toDelete) store.delete(old.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder().encode(passphrase);
  const keyMat = await crypto.subtle.importKey('raw', enc, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    true, // extractable so session resume survives mobile pull-to-refresh & passkey wrapping
    ['encrypt', 'decrypt']
  );
}

async function importRawAesKey(rawBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', rawBytes as BufferSource, { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function saveSessionResume(s: ActiveVaultSession): Promise<void> {
  try {
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', s.key));
    const ttlMs =
      s.autoLockMinutes === 0 ? 30 * 24 * 60 * 60 * 1000 : Math.max(5, s.autoLockMinutes) * 60 * 1000;
    const expiresAt = Date.now() + ttlMs;
    sessionStorage.setItem(
      SESSION_RESUME_KEY,
      JSON.stringify({ username: s.username, keyB64: toB64(raw), expiresAt })
    );
  } catch {
    // ignore storage quota errors
  }
}

function clearSessionResume(): void {
  try {
    sessionStorage.removeItem(SESSION_RESUME_KEY);
  } catch {
    // ignore
  }
}

export async function tryResumeBrowserSession(): Promise<boolean> {
  if (getActiveSession()) return true;
  try {
    const rawStr = sessionStorage.getItem(SESSION_RESUME_KEY);
    if (!rawStr) return false;
    const parsed = JSON.parse(rawStr) as { username: string; keyB64: string; expiresAt: number };
    if (!parsed.username || !parsed.keyB64 || Date.now() > parsed.expiresAt) {
      clearSessionResume();
      return false;
    }
    const rec = await idbGetVault(parsed.username);
    if (!rec) {
      clearSessionResume();
      return false;
    }
    await preloadBrowserTaxTables();
    const key = await importRawAesKey(fromB64(parsed.keyB64));
    const dbBytes = await decryptBytes(key, rec.ivB64, rec.ciphertextB64);
    const SQL = await getSqlJs();
    const rawDb = new SQL.Database(dbBytes);
    const db = new BrowserDatabaseSync(rawDb);
    initSchema(db);
    const autoLockRow = db.prepare("SELECT value FROM vault_meta WHERE key = 'auto_lock_minutes'").get() as
      | { value: string }
      | undefined;

    activeSession = {
      username: rec.username,
      displayName: rec.displayName,
      salt: fromB64(rec.saltB64),
      key,
      db,
      createdAt: rec.createdAt,
      lastActivity: Date.now(),
      autoLockMinutes: Number(autoLockRow?.value || 30),
    };
    await saveSessionResume(activeSession);
    return true;
  } catch {
    clearSessionResume();
    return false;
  }
}

async function encryptBytes(key: CryptoKey, plain: Uint8Array): Promise<{ ivB64: string; ciphertextB64: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plain as BufferSource
  );
  return { ivB64: toB64(iv), ciphertextB64: toB64(new Uint8Array(ct)) };
}

async function decryptBytes(key: CryptoKey, ivB64: string, ciphertextB64: string): Promise<Uint8Array> {
  const iv = fromB64(ivB64);
  const ct = fromB64(ciphertextB64);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ct as BufferSource
  );
  return new Uint8Array(pt);
}

export async function encryptPortableBackupWithActiveKey(data: unknown): Promise<{
  envelope: string;
  saltB64: string;
  iterations: number;
}> {
  if (!activeSession) throw new Error('Vault is locked.');
  const raw = new TextEncoder().encode(JSON.stringify(data));
  const { ivB64, ciphertextB64 } = await encryptBytes(activeSession.key, raw);
  return {
    envelope: JSON.stringify({ v: 2, alg: 'AES-256-GCM', iv: ivB64, ct: ciphertextB64 }),
    saltB64: toB64(activeSession.salt),
    iterations: PBKDF2_ITERATIONS,
  };
}

export async function decryptPortableBackup<T>(
  envelopeStr: string,
  saltB64?: string,
  backupPassphrase?: string
): Promise<T> {
  const env = JSON.parse(envelopeStr) as { iv: string; ct: string };
  // 1. If user supplied an explicit backup passphrase + file has salt, decrypt directly (works on ANY new phone!)
  if (backupPassphrase && saltB64) {
    const key = await deriveAesKey(backupPassphrase, fromB64(saltB64));
    const raw = await decryptBytes(key, env.iv, env.ct);
    return JSON.parse(new TextDecoder().decode(raw)) as T;
  }
  // 2. Otherwise try the currently unlocked vault's active key (1-tap restore on same vault)
  if (!activeSession) throw new Error('Vault is locked.');
  try {
    const raw = await decryptBytes(activeSession.key, env.iv, env.ct);
    return JSON.parse(new TextDecoder().decode(raw)) as T;
  } catch {
    if (saltB64) {
      const err = new Error('BACKUP_PASSPHRASE_REQUIRED') as Error & { code?: string };
      err.code = 'BACKUP_PASSPHRASE_REQUIRED';
      throw err;
    }
    throw new Error('Could not decrypt backup. Ensure you are using the original vault passphrase.');
  }
}

export async function encryptJsonWithActiveKey(data: unknown): Promise<string> {
  if (!activeSession) throw new Error('Vault is locked.');
  const raw = new TextEncoder().encode(JSON.stringify(data));
  const { ivB64, ciphertextB64 } = await encryptBytes(activeSession.key, raw);
  return JSON.stringify({ v: 1, alg: 'AES-256-GCM', iv: ivB64, ct: ciphertextB64 });
}

export async function decryptJsonWithActiveKey<T>(envelopeStr: string): Promise<T> {
  if (!activeSession) throw new Error('Vault is locked.');
  const env = JSON.parse(envelopeStr) as { iv: string; ct: string };
  const raw = await decryptBytes(activeSession.key, env.iv, env.ct);
  return JSON.parse(new TextDecoder().decode(raw)) as T;
}

export function sanitizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function initSchema(db: BrowserDatabaseSync): void {
  db.exec(`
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

  // Safe additive migrations for pre-existing IndexedDB vaults (mirrors server/db/database.ts)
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
  safeAlter('CREATE INDEX IF NOT EXISTS idx_tx_tax ON transactions(tax_tag)');
}

interface ActiveVaultSession {
  username: string;
  displayName: string;
  salt: Uint8Array;
  key: CryptoKey;
  db: BrowserDatabaseSync;
  createdAt: string;
  lastActivity: number;
  autoLockMinutes: number;
}

let activeSession: ActiveVaultSession | null = null;
let failedAttempts = 0;
let lockoutUntil = 0;

export function getActiveSession(): ActiveVaultSession | null {
  if (!activeSession) return null;
  if (activeSession.autoLockMinutes > 0) {
    const idleMs = Date.now() - activeSession.lastActivity;
    if (idleMs > activeSession.autoLockMinutes * 60 * 1000) {
      lockBrowserVault();
      return null;
    }
  }
  activeSession.lastActivity = Date.now();
  return activeSession;
}

// --- Drop-in exports matching `server/db/database.ts` for shared engines ---

export function getDb(): BrowserDatabaseSync {
  const s = getActiveSession();
  if (!s) throw new Error('Vault is locked.');
  return s.db;
}

export function getMeta(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM vault_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setMeta(key: string, value: string): void {
  getDb()
    .prepare(
      'INSERT INTO vault_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .run(key, value);
}

export function logAudit(event: string, detail?: string): void {
  try {
    getDb()
      .prepare('INSERT INTO audit_log (event, detail, created_at) VALUES (?, ?, ?)')
      .run(event, detail ?? null, new Date().toISOString());
  } catch {
    // ignore if locked
  }
}

let persistQueue: Promise<void> = Promise.resolve();
let lastAutoCheckpointAt = 0;

export async function saveBrowserCheckpoint(reason = 'Automatic recovery checkpoint'): Promise<void> {
  const s = getActiveSession();
  if (!s) return;
  try {
    const bytes = s.db.exportBytes();
    const { ivB64, ciphertextB64 } = await encryptBytes(s.key, bytes);
    const now = new Date().toISOString();
    await idbSaveCheckpoint({
      id: `cp-${s.username}-${Date.now()}`,
      username: s.username,
      reason,
      ivB64,
      ciphertextB64,
      sizeBytes: bytes.byteLength,
      createdAt: now,
    });
    lastAutoCheckpointAt = Date.now();
  } catch {
    // Never block user save if checkpoint fails
  }
}

export async function listBrowserCheckpoints() {
  const s = getActiveSession();
  if (!s) return [];
  const rows = await idbListCheckpoints(s.username);
  return rows.map((r) => ({
    id: r.id,
    reason: r.reason,
    sizeBytes: r.sizeBytes,
    createdAt: r.createdAt,
  }));
}

export async function restoreBrowserCheckpoint(checkpointId: string): Promise<{ restoredAt: string }> {
  const s = getActiveSession();
  if (!s) throw new Error('Vault is locked.');
  const rows = await idbListCheckpoints(s.username);
  const target = rows.find((r) => r.id === checkpointId);
  if (!target) throw new Error('Recovery checkpoint not found.');

  // Save a safety checkpoint of the CURRENT state right before rolling back
  await saveBrowserCheckpoint('Before checkpoint restore');

  const dbBytes = await decryptBytes(s.key, target.ivB64, target.ciphertextB64);
  const SQL = await getSqlJs();
  const rawDb = new SQL.Database(dbBytes);
  const db = new BrowserDatabaseSync(rawDb);
  initSchema(db);
  s.db.close();
  s.db = db;
  logAudit('CHECKPOINT_RESTORED', `Restored local encrypted recovery checkpoint from ${target.createdAt}`);
  await persistActiveVault(true);
  return { restoredAt: target.createdAt };
}

export async function getBrowserStorageHealth() {
  const s = getActiveSession();
  let persisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;
  try {
    if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    }
  } catch {
    // ignore
  }
  const checkpoints = s ? await listBrowserCheckpoints() : [];
  const lastBackupAt = s ? getMeta('last_backup_at') : null;
  const hasMirror = s ? Boolean(localStorage.getItem(`${MIRROR_PREFIX}${s.username}`)) : false;
  return {
    persisted,
    usageBytes,
    quotaBytes,
    hasMirror,
    checkpointCount: checkpoints.length,
    checkpoints,
    lastBackupAt,
  };
}

export async function persistActiveVault(force = false): Promise<void> {
  const run = async () => {
    if (!activeSession) return;
    if (!force && !activeSession.db.isDirty()) return;

    // Clear dirty flag BEFORE async awaits so any concurrent write during encryption re-marks dirty
    const snapSession = activeSession;
    const bytes = snapSession.db.exportBytes();
    snapSession.db.markClean();

    try {
      const existing = await idbGetVault(snapSession.username);
      const { ivB64, ciphertextB64 } = await encryptBytes(snapSession.key, bytes);
      const verifierEnc = await encryptBytes(
        snapSession.key,
        new TextEncoder().encode(`liquid-money-ok:${snapSession.username}`)
      );

      await idbPutVault({
        username: snapSession.username,
        displayName: snapSession.displayName,
        saltB64: toB64(snapSession.salt),
        ivB64,
        ciphertextB64,
        verifierB64: JSON.stringify(verifierEnc),
        passkeys: existing?.passkeys || [],
        passcode: existing?.passcode ?? null,
        createdAt: snapSession.createdAt,
        updatedAt: new Date().toISOString(),
      });
      // Periodically keep rolling encrypted recovery checkpoints (every 5 min on active changes)
      if (Date.now() - lastAutoCheckpointAt > 5 * 60 * 1000) {
        const nowIso = new Date().toISOString();
        await idbSaveCheckpoint({
          id: `cp-${snapSession.username}-${Date.now()}`,
          username: snapSession.username,
          reason: 'Automatic safety checkpoint',
          ivB64,
          ciphertextB64,
          sizeBytes: bytes.byteLength,
          createdAt: nowIso,
        });
        lastAutoCheckpointAt = Date.now();
      }
      // Guard against post-lock session-resume key resurrection
      if (activeSession === snapSession) {
        await saveSessionResume(snapSession);
      }
    } catch (err) {
      snapSession.db.markDirty();
      throw err;
    }
  };
  persistQueue = persistQueue.then(run, run);
  return persistQueue;
}

export async function getBrowserAuthStatus() {
  await preloadBrowserTaxTables();
  await tryResumeBrowserSession();
  const vaults = await idbGetAllVaults();
  const s = getActiveSession();
  const lockoutRemainingSeconds =
    lockoutUntil > Date.now() ? Math.ceil((lockoutUntil - Date.now()) / 1000) : 0;

  let encryptedSecretsCount = 0;
  if (s) {
    const row = s.db.prepare('SELECT COUNT(*) as c FROM vault_secrets').get() as { c: number } | undefined;
    encryptedSecretsCount = row?.c || 0;
  }

  return {
    initialized: vaults.length > 0,
    unlocked: Boolean(s),
    authenticated: Boolean(s),
    csrfToken: s ? 'local-browser-vault' : null,
    inviteRequired: false,
    currentUser: s ? { username: s.username, displayName: s.displayName } : null,
    vaultCount: vaults.length,
    vaults: vaults.map((v) => ({
      username: v.username,
      displayName: v.displayName,
      hasPasskey: (v.passkeys?.length || 0) > 0,
      hasPasscode: Boolean(v.passcode),
      isPasscodeOnly: Boolean(v.passcode?.isPasscodeOnly),
    })),
    security: {
      cipher: 'AES-256-GCM (WebCrypto On-Device)',
      kdf: 'PBKDF2-SHA256 (310,000 iterations)',
      bindHost: '100% On-Device Browser Storage (Zero Server)',
      inviteProtected: false,
      autoLockMinutes: s?.autoLockMinutes ?? 30,
      encryptedSecretsCount,
      lockoutRemainingSeconds,
    },
  };
}

export async function setupBrowserVault(params: {
  username: string;
  displayName?: string;
  passphrase: string;
  passcode?: string;
  usePasscodeOnly?: boolean;
  onAfterInit?: () => void;
}) {
  const cleanUser = sanitizeUsername(params.username || 'personal');
  if (cleanUser.length < 3 || cleanUser.length > 32) {
    throw new Error('Username must be 3–32 letters, numbers, dashes, or underscores.');
  }
  const cleanPin = (params.passcode || '').trim();
  if (params.usePasscodeOnly) {
    if (!/^\d{4,6}$/.test(params.passphrase || cleanPin)) {
      throw new Error('Passcode must be 4 to 6 digits.');
    }
  } else {
    if (!params.passphrase || params.passphrase.length < 8) {
      throw new Error('Passphrase must be at least 8 characters.');
    }
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      throw new Error('Quick Passcode must be 4 to 6 digits.');
    }
  }
  const existing = await idbGetVault(cleanUser);
  if (existing) {
    throw new Error(`Vault "${cleanUser}" already exists on this device. Unlock it instead.`);
  }

  await preloadBrowserTaxTables();
  const SQL = await getSqlJs();
  const rawDb = new SQL.Database();
  const db = new BrowserDatabaseSync(rawDb);
  initSchema(db);

  const primarySecret = params.usePasscodeOnly ? (params.passphrase || cleanPin).trim() : params.passphrase;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveAesKey(primarySecret, salt);
  const now = new Date().toISOString();

  if (activeSession) activeSession.db.close();
  activeSession = {
    username: cleanUser,
    displayName: (params.displayName || cleanUser).trim(),
    salt,
    key,
    db,
    createdAt: now,
    lastActivity: Date.now(),
    autoLockMinutes: 30,
  };

  setMeta('auto_lock_minutes', '30');
  logAudit('VAULT_CREATED', `Created 100% on-device encrypted vault for "${cleanUser}"`);
  if (params.onAfterInit) {
    params.onAfterInit();
  }
  await requestPersistentStorage();
  await persistActiveVault(true);

  const pinToWrap = params.usePasscodeOnly ? primarySecret : cleanPin;
  if (pinToWrap && /^\d{4,6}$/.test(pinToWrap)) {
    await setBrowserPasscode(pinToWrap, Boolean(params.usePasscodeOnly));
  }
  return { username: cleanUser, displayName: activeSession.displayName, csrfToken: 'local-browser-vault' };
}

export async function unlockBrowserVault(username: string, passphrase: string) {
  if (lockoutUntil > Date.now()) {
    const secs = Math.ceil((lockoutUntil - Date.now()) / 1000);
    throw new Error(`Too many failed attempts. Try again in ${secs}s.`);
  }

  const vaults = await idbGetAllVaults();
  const cleanUser = username ? sanitizeUsername(username) : vaults[0]?.username || '';
  const rec = vaults.find((v) => v.username === cleanUser);
  if (!rec) {
    throw new Error('Vault not found on this device.');
  }

  await preloadBrowserTaxTables();
  const salt = fromB64(rec.saltB64);
  const key = await deriveAesKey(passphrase, salt);

  let dbBytes: Uint8Array;
  try {
    dbBytes = await decryptBytes(key, rec.ivB64, rec.ciphertextB64);
  } catch {
    failedAttempts += 1;
    if (failedAttempts >= 5) {
      lockoutUntil = Date.now() + Math.min(300, failedAttempts * 15) * 1000;
    }
    throw new Error('Incorrect passphrase.');
  }

  const SQL = await getSqlJs();
  const rawDb = new SQL.Database(dbBytes);
  const db = new BrowserDatabaseSync(rawDb);
  initSchema(db);

  failedAttempts = 0;
  lockoutUntil = 0;
  if (activeSession) activeSession.db.close();
  const autoLockRow = db.prepare("SELECT value FROM vault_meta WHERE key = 'auto_lock_minutes'").get() as
    | { value: string }
    | undefined;

  activeSession = {
    username: rec.username,
    displayName: rec.displayName,
    salt,
    key,
    db,
    createdAt: rec.createdAt,
    lastActivity: Date.now(),
    autoLockMinutes: Number(autoLockRow?.value || 30),
  };
  logAudit('VAULT_UNLOCKED', 'Unlocked on-device encrypted vault');
  await requestPersistentStorage();
  await persistActiveVault(true);
  return { username: rec.username, displayName: rec.displayName, csrfToken: 'local-browser-vault' };
}

export function lockBrowserVault(): void {
  clearSessionResume();
  if (activeSession) {
    const closing = activeSession;
    activeSession = null;
    // Wait for any in-flight persistQueue write to finish before closing SQLite handle so no queued write is lost
    persistQueue = persistQueue
      .then(() => {
        try {
          closing.db.close();
        } catch {
          // ignore
        }
      })
      .catch(() => {
        try {
          closing.db.close();
        } catch {
          // ignore
        }
      });
  }
}

export async function registerBrowserPasskey(params: {
  label: string;
  credentialId: string;
  deviceToken: string;
}): Promise<{ id: string }> {
  const s = getActiveSession();
  if (!s) throw new Error('Vault is locked.');
  const rec = await idbGetVault(s.username);
  if (!rec) throw new Error('Vault record not found.');

  const rawMaster = new Uint8Array(await crypto.subtle.exportKey('raw', s.key));
  const wrapKeyBytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.deviceToken))
  );
  const wrapKey = await importRawAesKey(wrapKeyBytes);
  const wrapped = await encryptBytes(wrapKey, rawMaster);
  const tokenHash = await sha256Hex(params.deviceToken);
  const id = `pk-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  const nextPasskeys = [
    ...(rec.passkeys || []).filter((p) => p.credentialId !== params.credentialId),
    {
      id,
      label: params.label || 'Biometric Passkey',
      credentialId: params.credentialId,
      wrappedKeyIvB64: wrapped.ivB64,
      wrappedKeyCtB64: wrapped.ciphertextB64,
      deviceTokenHash: tokenHash,
      createdAt: now,
    },
  ];
  await idbPutVault({ ...rec, passkeys: nextPasskeys, updatedAt: now });
  s.db
    .prepare(
      'INSERT OR REPLACE INTO passkeys (id, label, credential_id, device_token_hash, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, params.label || 'Biometric Passkey', params.credentialId, tokenHash, 'idb', now);
  logAudit('PASSKEY_REGISTERED', `Registered on-device biometric passkey "${params.label}"`);
  await persistActiveVault(true);
  return { id };
}

export async function deleteBrowserPasskey(id: string): Promise<void> {
  const s = getActiveSession();
  if (!s) throw new Error('Vault is locked.');
  const rec = await idbGetVault(s.username);
  if (rec) {
    await idbPutVault({
      ...rec,
      passkeys: (rec.passkeys || []).filter((p) => p.id !== id),
      updatedAt: new Date().toISOString(),
    });
  }
  s.db.prepare('DELETE FROM passkeys WHERE id = ?').run(id);
  await persistActiveVault(true);
}

export async function unlockBrowserVaultWithPasskey(
  username: string,
  credentialId: string,
  deviceToken: string
) {
  const cleanUser = sanitizeUsername(username);
  const rec = await idbGetVault(cleanUser);
  if (!rec) throw new Error('Vault not found on this device.');
  const tokenHash = await sha256Hex(deviceToken);
  const pk = (rec.passkeys || []).find(
    (p) => p.credentialId === credentialId && p.deviceTokenHash === tokenHash
  );
  if (!pk) throw new Error('Biometric passkey not recognized. Unlock with your passphrase.');

  await preloadBrowserTaxTables();
  const wrapKeyBytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(deviceToken))
  );
  const wrapKey = await importRawAesKey(wrapKeyBytes);
  const rawMaster = await decryptBytes(wrapKey, pk.wrappedKeyIvB64, pk.wrappedKeyCtB64);
  const key = await importRawAesKey(rawMaster);
  const dbBytes = await decryptBytes(key, rec.ivB64, rec.ciphertextB64);

  const SQL = await getSqlJs();
  const rawDb = new SQL.Database(dbBytes);
  const db = new BrowserDatabaseSync(rawDb);
  initSchema(db);
  if (activeSession) activeSession.db.close();

  const autoLockRow = db.prepare("SELECT value FROM vault_meta WHERE key = 'auto_lock_minutes'").get() as
    | { value: string }
    | undefined;
  activeSession = {
    username: rec.username,
    displayName: rec.displayName,
    salt: fromB64(rec.saltB64),
    key,
    db,
    createdAt: rec.createdAt,
    lastActivity: Date.now(),
    autoLockMinutes: Number(autoLockRow?.value || 30),
  };
  logAudit('VAULT_UNLOCKED_PASSKEY', 'Unlocked on-device vault with Biometric Passkey');
  await persistActiveVault(true);
  return { username: rec.username, displayName: rec.displayName, csrfToken: 'local-browser-vault' };
}

export function setBrowserAutoLockMinutes(minutes: number): void {
  const s = getActiveSession();
  if (!s) throw new Error('Vault is locked.');
  const num = Number(minutes);
  if (!Number.isFinite(num) || num < 0) throw new Error('Auto-lock minutes must be 0 or greater.');
  const clamped = num === 0 ? 0 : Math.max(1, Math.min(240, Math.round(num)));
  s.autoLockMinutes = clamped;
  setMeta('auto_lock_minutes', String(clamped));
}

export async function setBrowserPasscode(passcode: string, isPasscodeOnly = false): Promise<void> {
  const cleanPin = (passcode || '').trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('Quick Passcode must be 4 to 6 digits (numbers only).');
  }
  const run = async () => {
    const s = getActiveSession();
    if (!s) throw new Error('Vault is locked.');
    const rec = await idbGetVault(s.username);
    if (!rec) throw new Error('Vault record not found.');

    const rawMaster = new Uint8Array(await crypto.subtle.exportKey('raw', s.key));
    const pinSalt = crypto.getRandomValues(new Uint8Array(16));
    const wrapKey = await deriveAesKey(cleanPin, pinSalt);
    const wrapped = await encryptBytes(wrapKey, rawMaster);
    const now = new Date().toISOString();

    await idbPutVault({
      ...rec,
      passcode: {
        saltB64: toB64(pinSalt),
        wrappedKeyIvB64: wrapped.ivB64,
        wrappedKeyCtB64: wrapped.ciphertextB64,
        isPasscodeOnly: isPasscodeOnly || Boolean(rec.passcode?.isPasscodeOnly),
        createdAt: now,
      },
      updatedAt: now,
    });
    logAudit('PASSCODE_SET', 'Enabled 4–6 digit Quick Passcode unlock on this device');
  };
  persistQueue = persistQueue.then(run, run);
  return persistQueue;
}

export async function removeBrowserPasscode(): Promise<void> {
  const run = async () => {
    const s = getActiveSession();
    if (!s) throw new Error('Vault is locked.');
    const rec = await idbGetVault(s.username);
    if (!rec) return;
    if (rec.passcode?.isPasscodeOnly) {
      throw new Error('Set an 8+ character Master Passphrase first before removing your only Passcode.');
    }
    await idbPutVault({ ...rec, passcode: null, updatedAt: new Date().toISOString() });
    logAudit('PASSCODE_REMOVED', 'Removed Quick Passcode unlock');
  };
  persistQueue = persistQueue.then(run, run);
  return persistQueue;
}

export async function hasBrowserPasscode(): Promise<boolean> {
  const s = getActiveSession();
  if (!s) return false;
  const rec = await idbGetVault(s.username);
  return Boolean(rec?.passcode);
}

export async function unlockBrowserVaultWithPasscode(username: string, passcode: string) {
  if (lockoutUntil > Date.now()) {
    const secs = Math.ceil((lockoutUntil - Date.now()) / 1000);
    throw new Error(`Too many failed attempts. Try again in ${secs}s.`);
  }
  const cleanPin = (passcode || '').trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('Enter your 4 to 6 digit passcode.');
  }
  const vaults = await idbGetAllVaults();
  const cleanUser = username ? sanitizeUsername(username) : vaults[0]?.username || '';
  const rec = vaults.find((v) => v.username === cleanUser);
  if (!rec) throw new Error('Vault not found on this device.');
  if (!rec.passcode) throw new Error('Quick Passcode is not enabled for this vault. Unlock with your passphrase.');

  await preloadBrowserTaxTables();
  let key: CryptoKey;
  let dbBytes: Uint8Array;
  try {
    const wrapKey = await deriveAesKey(cleanPin, fromB64(rec.passcode.saltB64));
    const rawMaster = await decryptBytes(wrapKey, rec.passcode.wrappedKeyIvB64, rec.passcode.wrappedKeyCtB64);
    key = await importRawAesKey(rawMaster);
    dbBytes = await decryptBytes(key, rec.ivB64, rec.ciphertextB64);
  } catch {
    failedAttempts += 1;
    if (failedAttempts >= 5) {
      lockoutUntil = Date.now() + Math.min(300, failedAttempts * 15) * 1000;
    }
    throw new Error('Incorrect passcode.');
  }

  const SQL = await getSqlJs();
  const rawDb = new SQL.Database(dbBytes);
  const db = new BrowserDatabaseSync(rawDb);
  initSchema(db);

  failedAttempts = 0;
  lockoutUntil = 0;
  if (activeSession) activeSession.db.close();
  const autoLockRow = db.prepare("SELECT value FROM vault_meta WHERE key = 'auto_lock_minutes'").get() as
    | { value: string }
    | undefined;
  activeSession = {
    username: rec.username,
    displayName: rec.displayName,
    salt: fromB64(rec.saltB64),
    key,
    db,
    createdAt: rec.createdAt,
    lastActivity: Date.now(),
    autoLockMinutes: Number(autoLockRow?.value || 30),
  };
  logAudit('VAULT_UNLOCKED_PASSCODE', 'Unlocked on-device vault with Quick Passcode');
  await requestPersistentStorage();
  await persistActiveVault(true);
  return { username: rec.username, displayName: rec.displayName, csrfToken: 'local-browser-vault' };
}

export async function changeBrowserPassphrase(currentPassphrase: string, newPassphrase: string): Promise<void> {
  const rotate = async () => {
    const s = getActiveSession();
    if (!s) throw new Error('Vault is locked.');
    if (!newPassphrase || newPassphrase.length < 8) {
      throw new Error('New passphrase must be at least 8 characters.');
    }
    const rec = await idbGetVault(s.username);
    if (!rec) throw new Error('Vault record missing.');
    // Verify current passphrase (or current PIN if this vault was created Passcode-Only and PIN was rotated!)
    let verified = false;
    try {
      const testKey = await deriveAesKey(currentPassphrase, fromB64(rec.saltB64));
      await decryptBytes(testKey, rec.ivB64, rec.ciphertextB64);
      verified = true;
    } catch {
      if (rec.passcode?.isPasscodeOnly) {
        try {
          const pinKey = await deriveAesKey(currentPassphrase.trim(), fromB64(rec.passcode.saltB64));
          await decryptBytes(pinKey, rec.passcode.wrappedKeyIvB64, rec.passcode.wrappedKeyCtB64);
          verified = true;
        } catch {
          verified = false;
        }
      }
    }
    if (!verified) {
      throw new Error('Current passphrase / passcode is incorrect.');
    }

    const newSalt = crypto.getRandomValues(new Uint8Array(16));
    const newKey = await deriveAesKey(newPassphrase, newSalt);

    // Re-encrypt all stored vault_secrets (Plaid / SimpleFIN tokens) with the new master key
    const secretRows = s.db
      .prepare('SELECT id, encrypted_payload FROM vault_secrets')
      .all() as unknown as Array<{ id: string; encrypted_payload: string }>;
    const reencrypted: Array<{ id: string; payload: string }> = [];
    for (const row of secretRows) {
      try {
        const env = JSON.parse(row.encrypted_payload) as { iv: string; ct: string };
        const plainBytes = await decryptBytes(s.key, env.iv, env.ct);
        const nextEnc = await encryptBytes(newKey, plainBytes);
        reencrypted.push({
          id: row.id,
          payload: JSON.stringify({ v: 1, alg: 'AES-256-GCM', iv: nextEnc.ivB64, ct: nextEnc.ciphertextB64 }),
        });
      } catch {
        // Skip malformed secret
      }
    }
    const now = new Date().toISOString();
    for (const item of reencrypted) {
      s.db.prepare('UPDATE vault_secrets SET encrypted_payload = ?, updated_at = ? WHERE id = ?').run(item.payload, now, item.id);
    }

    s.salt = newSalt;
    s.key = newKey;
    // Clear stale passkey wrappers bound to the old key BEFORE exporting DB bytes
    s.db.prepare('DELETE FROM passkeys').run();
    logAudit('PASSPHRASE_CHANGED', `Re-encrypted local vault and ${reencrypted.length} bank secret(s) with new passphrase`);

    const bytes = s.db.exportBytes();
    s.db.markClean();
    const { ivB64, ciphertextB64 } = await encryptBytes(newKey, bytes);
    const verifierEnc = await encryptBytes(
      newKey,
      new TextEncoder().encode(`liquid-money-ok:${s.username}`)
    );
    await idbPutVault({
      username: s.username,
      displayName: s.displayName,
      saltB64: toB64(newSalt),
      ivB64,
      ciphertextB64,
      verifierB64: JSON.stringify(verifierEnc),
      passkeys: [],
      passcode: null,
      createdAt: s.createdAt,
      updatedAt: now,
    });
    // Replace old-key checkpoints with a fresh checkpoint encrypted under the new key
    const oldCps = await idbListCheckpoints(s.username);
    if (oldCps.length > 0) {
      const idb = await openIdb();
      await new Promise<void>((resolve) => {
        const tx = idb.transaction(STORE_CHECKPOINTS, 'readwrite');
        const store = tx.objectStore(STORE_CHECKPOINTS);
        for (const old of oldCps) store.delete(old.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    await idbSaveCheckpoint({
      id: `cp-${s.username}-${Date.now()}`,
      username: s.username,
      reason: 'After passphrase rotation',
      ivB64,
      ciphertextB64,
      sizeBytes: bytes.byteLength,
      createdAt: now,
    });
    if (activeSession === s) {
      await saveSessionResume(s);
    }
  };
  persistQueue = persistQueue.then(rotate, rotate);
  return persistQueue;
}

import crypto from 'node:crypto';
import https from 'node:https';
import { getDb, logAudit } from '../db/database.js';
import { getMasterKey } from '../security/auth.js';
import { decryptJson, encryptJson } from '../security/crypto.js';
import { normalizeMerchantName, type MerchantAlias } from '../engines/fuzzy.js';
import { reconcileAmazonTransactions } from '../engines/amazon.js';

export interface TellerConfig {
  applicationId: string;
  environment: 'sandbox' | 'development' | 'production';
  certPem?: string;
  keyPem?: string;
}

interface StoredTellerEnrollment {
  accessToken: string;
  enrollmentId?: string;
  institutionName: string;
}

const TELLER_COLORS = ['#10b981', '#3b82f6', '#6366f1', '#f59e0b', '#ec4899', '#06b6d4'];

function requireKey(): Buffer {
  const key = getMasterKey();
  if (!key) throw new Error('Vault is locked.');
  return key;
}

export function getTellerConfig(): TellerConfig | null {
  const db = getDb();
  const row = db
    .prepare("SELECT encrypted_payload FROM vault_secrets WHERE id = 'teller-config'")
    .get() as { encrypted_payload: string } | undefined;
  if (!row) return null;
  try {
    return decryptJson<TellerConfig>(row.encrypted_payload, requireKey());
  } catch {
    return null;
  }
}

export function saveTellerConfig(cfg: TellerConfig): void {
  const db = getDb();
  const appId = cfg.applicationId.trim();
  if (!appId) throw new Error('Teller Application ID is required.');
  const env: TellerConfig['environment'] =
    cfg.environment === 'production'
      ? 'production'
      : cfg.environment === 'sandbox'
        ? 'sandbox'
        : 'development';

  const existing = getTellerConfig();
  const merged: TellerConfig = {
    applicationId: appId,
    environment: env,
    certPem: cfg.certPem?.trim() || existing?.certPem || undefined,
    keyPem: cfg.keyPem?.trim() || existing?.keyPem || undefined,
  };
  const encrypted = encryptJson(merged, requireKey());
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
    VALUES ('teller-config', 'teller_config', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      label = excluded.label,
      encrypted_payload = excluded.encrypted_payload,
      updated_at = excluded.updated_at
  `).run(`Teller (${env})`, encrypted, now, now);
  logAudit('TELLER_CONFIG_SAVED', `Saved encrypted Teller (${env}) configuration`);
}

function tellerGet<T>(pathname: string, accessToken: string, cfg: TellerConfig): Promise<T> {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from(`${accessToken}:`).toString('base64');
    const options: https.RequestOptions = {
      hostname: 'api.teller.io',
      port: 443,
      path: pathname,
      method: 'GET',
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
    };
    if (cfg.environment !== 'sandbox' && cfg.certPem && cfg.keyPem) {
      options.cert = cfg.certPem;
      options.key = cfg.keyPem;
    }

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        if ((res.statusCode || 500) >= 400) {
          reject(new Error(`Teller API ${pathname} failed (${res.statusCode}): ${body.slice(0, 200)}`));
          return;
        }
        try {
          resolve(JSON.parse(body) as T);
        } catch {
          reject(new Error('Invalid JSON response from Teller API.'));
        }
      });
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

export async function saveTellerEnrollmentAndSync(params: {
  accessToken: string;
  enrollmentId?: string;
  institutionName?: string;
}): Promise<{ id: string; synced: { accounts: number; transactions: number } }> {
  const token = params.accessToken.trim();
  if (!token) throw new Error('Teller access token is required.');
  const db = getDb();
  const label = (params.institutionName || 'Teller Connected Bank').trim();
  const id = `teller-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const payload: StoredTellerEnrollment = {
    accessToken: token,
    enrollmentId: params.enrollmentId,
    institutionName: label,
  };
  const enc = encryptJson(payload, requireKey());
  db.prepare(`
    INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
    VALUES (?, 'teller_item', ?, ?, ?, ?)
  `).run(id, label, enc, now, now);
  logAudit('TELLER_ENROLLED', `Connected "${label}" via Teller ($0 free tier)`);

  const synced = await syncAllTellerItems();
  return { id, synced };
}

export async function syncAllTellerItems(): Promise<{ accounts: number; transactions: number }> {
  const cfg = getTellerConfig();
  if (!cfg) return { accounts: 0, transactions: 0 };

  const db = getDb();
  const rows = db
    .prepare("SELECT id, label, encrypted_payload FROM vault_secrets WHERE provider = 'teller_item'")
    .all() as unknown as Array<{ id: string; label: string; encrypted_payload: string }>;

  if (rows.length === 0) return { accounts: 0, transactions: 0 };

  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
  const now = new Date().toISOString();
  let totalAccts = 0;
  let totalTxs = 0;

  for (const row of rows) {
    const item = decryptJson<StoredTellerEnrollment>(row.encrypted_payload, requireKey());
    const tellerAccts = await tellerGet<
      Array<{
        id: string;
        name: string;
        last_four?: string;
        type: string;
        subtype?: string;
        institution?: { name?: string };
      }>
    >('/accounts', item.accessToken, cfg);

    for (let i = 0; i < tellerAccts.length; i++) {
      const a = tellerAccts[i];
      let balanceVal = 0;
      try {
        const bal = await tellerGet<{ ledger?: string | null; available?: string | null }>(
          `/accounts/${encodeURIComponent(a.id)}/balances`,
          item.accessToken,
          cfg
        );
        balanceVal = Math.abs(Number(bal.ledger ?? bal.available ?? 0)) || 0;
      } catch {
        // some accounts may not return balances immediately
      }

      const extId = `teller-${a.id}`;
      const isLiability = a.type === 'credit' || a.type === 'loan' ? 1 : 0;
      const instName = a.institution?.name || item.institutionName || 'Connected Bank';
      const existing = db.prepare('SELECT id FROM accounts WHERE external_id = ?').get(extId) as
        | { id: string }
        | undefined;
      let acctId = existing?.id;

      if (!acctId) {
        acctId = `acct-tl-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(`
          INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
          VALUES (?, ?, 'teller', ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)
        `).run(
          acctId,
          extId,
          instName,
          a.name,
          a.last_four || null,
          a.type || 'depository',
          a.subtype || a.type || 'checking',
          TELLER_COLORS[i % TELLER_COLORS.length],
          Number(balanceVal.toFixed(2)),
          isLiability,
          now,
          now
        );
      } else {
        db.prepare('UPDATE accounts SET balance = ?, last_synced = ? WHERE id = ?').run(
          Number(balanceVal.toFixed(2)),
          now,
          acctId
        );
      }
      totalAccts++;

      // Pull transactions for this account
      const txs = await tellerGet<
        Array<{
          id: string;
          date: string;
          amount: string | number;
          description: string;
          status?: string;
          details?: { category?: string; counterparty?: { name?: string } };
        }>
      >(`/accounts/${encodeURIComponent(a.id)}/transactions?count=120`, item.accessToken, cfg);

      for (const t of txs) {
        const txExt = `teller-tx-${t.id}`;
        if (db.prepare('SELECT id FROM transactions WHERE external_id = ?').get(txExt)) continue;
        const rawAmt = Number(t.amount || 0);
        // Teller convention: for depository accounts negative is outflow (debit), positive is inflow (credit);
        // for credit cards positive is charge (debit), negative is payment/refund (credit).
        const isCredit = isLiability === 1 ? rawAmt < 0 : rawAmt > 0;
        const dir: 'debit' | 'credit' = isCredit ? 'credit' : 'debit';
        const rawDesc = (t.details?.counterparty?.name || t.description || 'Bank Transaction').trim();
        const norm = normalizeMerchantName(rawDesc, aliases);
        db.prepare(`
          INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `tx-${crypto.randomUUID().slice(0, 12)}`,
          acctId,
          txExt,
          t.date,
          Number(Math.abs(rawAmt).toFixed(2)),
          dir,
          t.description || rawDesc,
          norm.storeName,
          norm.storeName,
          norm.suggestedCategory || t.details?.category || 'Uncategorized',
          t.status === 'pending' ? 1 : 0,
          norm.isAmazon ? 1 : 0,
          now
        );
        totalTxs++;
      }
    }

    db.prepare('UPDATE vault_secrets SET updated_at = ? WHERE id = ?').run(now, row.id);
  }

  reconcileAmazonTransactions();
  logAudit('TELLER_SYNCED', `Synced ${totalAccts} account(s) & ${totalTxs} new transaction(s) via Teller`);
  return { accounts: totalAccts, transactions: totalTxs };
}

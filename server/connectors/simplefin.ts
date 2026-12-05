import crypto from 'node:crypto';
import { getDb, logAudit } from '../db/database.js';
import { decryptJson, encryptJson } from '../security/crypto.js';
import { getMasterKey } from '../security/auth.js';
import { normalizeMerchantName, type MerchantAlias } from '../engines/fuzzy.js';
import { reconcileAmazonTransactions } from '../engines/amazon.js';

interface SimpleFinSecret {
  accessUrl: string;
  label: string;
}

const COLORS = ['#10b981', '#6366f1', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6'];

export async function claimSimpleFinToken(
  setupToken: string,
  label = 'SimpleFIN Bridge'
): Promise<{ secretId: string; synced: { accounts: number; transactions: number } }> {
  const trimmed = setupToken.trim();
  if (!trimmed) throw new Error('SimpleFIN Setup Token is required.');

  const claimUrl = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (!claimUrl.startsWith('https://')) {
    throw new Error('Invalid SimpleFIN Setup Token (expected Base64-encoded HTTPS claim URL).');
  }

  const res = await fetch(claimUrl, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`SimpleFIN claim failed (${res.status}). Tokens can only be claimed once.`);
  }
  const accessUrl = (await res.text()).trim();
  if (!accessUrl.startsWith('https://')) {
    throw new Error('SimpleFIN returned an unexpected access URL.');
  }

  const secretId = `simplefin-${crypto.randomUUID().slice(0, 10)}`;
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO vault_secrets (id, provider, label, encrypted_payload, created_at, updated_at)
    VALUES (?, 'simplefin', ?, ?, ?, ?)
  `).run(
    secretId,
    label,
    encryptJson({ accessUrl, label } satisfies SimpleFinSecret, getMasterKey()),
    now,
    now
  );

  logAudit('SIMPLEFIN_LINKED', `Claimed SimpleFIN Bridge connection "${label}" (encrypted at rest)`);
  const synced = await syncSimpleFinConnection(secretId);
  return { secretId, synced };
}

export async function syncSimpleFinConnection(
  secretId: string,
  lookbackDays = 90
): Promise<{ accounts: number; transactions: number }> {
  const db = getDb();
  const row = db
    .prepare("SELECT encrypted_payload FROM vault_secrets WHERE id = ? AND provider = 'simplefin'")
    .get(secretId) as { encrypted_payload: string } | undefined;
  if (!row) throw new Error('SimpleFIN connection not found.');

  const secret = decryptJson<SimpleFinSecret>(row.encrypted_payload, getMasterKey());
  const parsed = new URL(secret.accessUrl);
  const authHeader =
    'Basic ' + Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString('base64');
  parsed.username = '';
  parsed.password = '';

  const startEpoch = Math.floor((Date.now() - lookbackDays * 86400 * 1000) / 1000);
  const endpoint = `${parsed.toString().replace(/\/$/, '')}/accounts?start-date=${startEpoch}`;

  const res = await fetch(endpoint, { headers: { Authorization: authHeader } });
  if (!res.ok) {
    throw new Error(`SimpleFIN sync failed (${res.status})`);
  }

  const data = (await res.json()) as {
    accounts?: Array<{
      id: string;
      name: string;
      currency?: string;
      balance: string;
      org?: { name?: string; domain?: string };
      transactions?: Array<{
        id: string;
        posted: number;
        amount: string;
        description: string;
        payee?: string;
        pending?: boolean;
      }>;
    }>;
  };

  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
  const now = new Date().toISOString();
  let acctCount = 0;
  let txCount = 0;

  const upsertAcct = db.prepare(`
    INSERT INTO accounts (id, external_id, provider, institution, name, mask, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
    VALUES (?, ?, 'simplefin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      balance = excluded.balance,
      last_synced = excluded.last_synced
  `);

  const upsertTx = db.prepare(`
    INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      date = excluded.date,
      amount = excluded.amount,
      direction = excluded.direction,
      pending = excluded.pending
  `);

  for (const a of data.accounts || []) {
    const balNum = parseFloat(a.balance) || 0;
    const lowerName = a.name.toLowerCase();
    const isCredit = /(card|visa|mastercard|amex|discover|sapphire|savor|freedom|platinum|credit)/i.test(lowerName) || balNum < 0;
    const isLoan = /(loan|mortgage|auto)/i.test(lowerName);
    const type = isCredit ? 'credit' : isLoan ? 'loan' : /(401k|ira|brokerage|invest)/i.test(lowerName) ? 'investment' : 'depository';
    const isLiability = type === 'credit' || type === 'loan' ? 1 : 0;
    const acctId = `sfin_${a.id}`;
    const maskMatch = a.name.match(/(\d{4})\s*$/);

    upsertAcct.run(
      acctId,
      a.id,
      a.org?.name || a.org?.domain || 'SimpleFIN Bank',
      a.name,
      maskMatch ? maskMatch[1] : null,
      type,
      isCredit ? 'credit card' : type,
      COLORS[acctCount % COLORS.length],
      Math.abs(balNum),
      a.currency || 'USD',
      isLiability,
      now,
      now
    );
    acctCount++;

    for (const t of a.transactions || []) {
      const rawAmt = parseFloat(t.amount) || 0;
      // SimpleFIN convention: negative = outflow (debit), positive = inflow/refund (credit)
      const direction = rawAmt > 0 ? 'credit' : 'debit';
      const rawName = t.payee || t.description || 'Unknown';
      const norm = normalizeMerchantName(rawName, aliases);
      const txDate = new Date(t.posted * 1000).toISOString().slice(0, 10);

      upsertTx.run(
        `sfin_tx_${t.id}`,
        acctId,
        t.id,
        txDate,
        Number(Math.abs(rawAmt).toFixed(2)),
        direction,
        rawName,
        norm.storeName,
        norm.storeName,
        norm.suggestedCategory,
        t.pending ? 1 : 0,
        norm.isAmazon ? 1 : 0,
        now
      );
      txCount++;
    }
  }

  reconcileAmazonTransactions();
  logAudit('SIMPLEFIN_SYNC', `Synced ${acctCount} accounts & ${txCount} transactions`);
  return { accounts: acctCount, transactions: txCount };
}

export async function syncAllSimpleFin() {
  const db = getDb();
  const rows = db
    .prepare("SELECT id FROM vault_secrets WHERE provider = 'simplefin'")
    .all() as Array<{ id: string }>;
  let accounts = 0;
  let transactions = 0;
  for (const r of rows) {
    const res = await syncSimpleFinConnection(r.id);
    accounts += res.accounts;
    transactions += res.transactions;
  }
  return { connections: rows.length, accounts, transactions };
}

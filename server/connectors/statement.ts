import crypto from 'node:crypto';
import { getDb, logAudit } from '../db/database.js';
import { normalizeMerchantName, type MerchantAlias } from '../engines/fuzzy.js';
import { reconcileAmazonTransactions } from '../engines/amazon.js';

export interface ParsedStatementTx {
  date: string;
  rawName: string;
  amount: number;
  direction: 'debit' | 'credit';
  category?: string;
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (mdy) {
    const yr = mdy[3].length === 2 ? `20${mdy[3]}` : mdy[3];
    return `${yr}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const ofx = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofx) return `${ofx[1]}-${ofx[2]}-${ofx[3]}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}

function parseNum(v: string | undefined): number {
  if (!v) return 0;
  const cleaned = v.replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function parseOfxStatement(content: string): ParsedStatementTx[] {
  const blocks = content.split(/<STMTTRN>/i).slice(1);
  const txs: ParsedStatementTx[] = [];
  for (const blk of blocks) {
    const getTag = (tag: string) => {
      const m = blk.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'));
      return m ? m[1].trim() : '';
    };
    const dt = getTag('DTPOSTED');
    const amt = parseNum(getTag('TRNAMT'));
    const name = getTag('NAME') || getTag('MEMO') || 'Unknown Transaction';
    const trnType = getTag('TRNTYPE').toUpperCase();
    if (!dt && amt === 0) continue;

    // OFX: negative TRNAMT = debit/purchase; positive TRNAMT = credit/refund/deposit
    const direction: 'debit' | 'credit' =
      trnType === 'CREDIT' || trnType === 'DEP' || amt > 0 ? 'credit' : 'debit';

    txs.push({
      date: normalizeDate(dt),
      rawName: name,
      amount: Number(Math.abs(amt).toFixed(2)),
      direction,
    });
  }
  return txs;
}

export function parseCsvStatement(
  content: string,
  invertSign = false
): ParsedStatementTx[] {
  const lines = content
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvRow(lines[0]).map((h) => h.toLowerCase().trim());
  const find = (patterns: RegExp[]) => headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const colDate = find([/transaction\s*date/i, /^date$/i, /post\s*date/i, /posted/i]);
  const colDesc = find([/description/i, /merchant/i, /payee/i, /name/i, /memo/i]);
  const colAmount = find([/^amount$/i, /transaction\s*amount/i]);
  const colDebit = find([/^debit$/i, /charges?/i, /withdrawal/i]);
  const colCredit = find([/^credit$/i, /payments?/i, /deposit/i]);
  const colType = find([/^type$/i, /transaction\s*type/i]);
  const colCategory = find([/^category$/i]);

  if (colDate < 0 || colDesc < 0) {
    throw new Error('Could not detect Date and Description columns in CSV.');
  }

  // Heuristic: Chase/Capital One/BofA credit card CSVs often use negative for purchases;
  // Amex/Discover often use positive for purchases and negative for credits.
  const txs: ParsedStatementTx[] = [];
  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvRow(lines[i]);
    if (row.length < 2) continue;
    const rawName = row[colDesc] || '';
    if (!rawName) continue;
    const date = normalizeDate(row[colDate] || '');

    let amount = 0;
    let direction: 'debit' | 'credit' = 'debit';

    if (colDebit >= 0 || colCredit >= 0) {
      const deb = Math.abs(parseNum(colDebit >= 0 ? row[colDebit] : undefined));
      const cred = Math.abs(parseNum(colCredit >= 0 ? row[colCredit] : undefined));
      if (cred > 0 && deb === 0) {
        amount = cred;
        direction = 'credit';
      } else {
        amount = deb;
        direction = 'debit';
      }
    } else if (colAmount >= 0) {
      const rawAmt = parseNum(row[colAmount]);
      const typeStr = (colType >= 0 ? row[colType] : '').toLowerCase();
      if (typeStr.includes('credit') || typeStr.includes('refund') || typeStr.includes('return') || typeStr.includes('payment')) {
        direction = 'credit';
      } else if (typeStr.includes('sale') || typeStr.includes('debit') || typeStr.includes('purchase')) {
        direction = 'debit';
      } else {
        // Default: negative = debit on checking/Chase; positive = debit if invertSign=false for CC?
        // Actually if invertSign is true, positive = credit; if false, negative = credit (standard CC export like Amex/Discover)
        const isNegative = rawAmt < 0;
        direction = invertSign ? (isNegative ? 'debit' : 'credit') : isNegative ? 'credit' : 'debit';
      }
      amount = Math.abs(rawAmt);
    }

    if (amount <= 0) continue;

    txs.push({
      date,
      rawName,
      amount: Number(amount.toFixed(2)),
      direction,
      category: colCategory >= 0 && row[colCategory] ? row[colCategory] : undefined,
    });
  }
  return txs;
}

export function importStatementTransactions(params: {
  accountId: string;
  content: string;
  format?: 'auto' | 'csv' | 'ofx';
  invertSign?: boolean;
}): { imported: number; skippedDuplicates: number } {
  const { accountId, content, format = 'auto', invertSign = false } = params;
  const db = getDb();
  const acct = db.prepare('SELECT id, name FROM accounts WHERE id = ?').get(accountId) as
    | { id: string; name: string }
    | undefined;
  if (!acct) throw new Error('Target account not found.');

  const isOfx = format === 'ofx' || (format === 'auto' && /<OFX>|<STMTTRN>/i.test(content));
  const parsed = isOfx ? parseOfxStatement(content) : parseCsvStatement(content, invertSign);
  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];

  const checkDup = db.prepare(
    'SELECT id FROM transactions WHERE account_id = ? AND date = ? AND ABS(amount - ?) < 0.01 AND direction = ? AND raw_name = ? LIMIT 1'
  );
  const ins = db.prepare(`
    INSERT INTO transactions (id, account_id, external_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, is_amazon, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);

  const now = new Date().toISOString();
  let imported = 0;
  let skippedDuplicates = 0;

  db.exec('BEGIN');
  try {
    for (const tx of parsed) {
      const exists = checkDup.get(accountId, tx.date, tx.amount, tx.direction, tx.rawName);
      if (exists) {
        skippedDuplicates++;
        continue;
      }
      const norm = normalizeMerchantName(tx.rawName, aliases);
      const isPayment = /\b(payment|autopay|thank you|online pmt)\b/i.test(tx.rawName);
      const category = isPayment
        ? 'Card Payment'
        : tx.category || norm.suggestedCategory;

      ins.run(
        `stmt-${crypto.randomUUID().slice(0, 12)}`,
        accountId,
        null,
        tx.date,
        tx.amount,
        tx.direction,
        tx.rawName,
        norm.storeName,
        norm.storeName,
        category,
        norm.isAmazon ? 1 : 0,
        now
      );
      imported++;
    }
    db.prepare('UPDATE accounts SET last_synced = ? WHERE id = ?').run(now, accountId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  reconcileAmazonTransactions();
  logAudit(
    'STATEMENT_IMPORT',
    `Imported ${imported} transactions (${skippedDuplicates} dupes skipped) into ${acct.name}`
  );
  return { imported, skippedDuplicates };
}

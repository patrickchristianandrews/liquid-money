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

// ---------- FREE SMART BANK ALERT & COPY-PASTE PARSER ($0/mo Forever) ----------

export interface SmartParsedTx {
  date: string;
  amount: number;
  direction: 'debit' | 'credit';
  rawName: string;
  cardHint: string | null;
  maskHint: string | null;
  notes?: string;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

function extractDateFromText(text: string): string {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const mdy = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/);
  if (mdy) {
    const y = mdy[3].length === 2 ? `20${mdy[3]}` : mdy[3];
    return `${y}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i);
  if (named) {
    const mm = MONTH_MAP[named[1].toLowerCase().slice(0, 3)];
    const dd = named[2].padStart(2, '0');
    const yy = named[3] || String(new Date().getFullYear());
    return `${yy}-${mm}-${dd}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function cleanMerchantCandidate(raw: string): string {
  return raw
    .replace(/^(?:google\s+wallet|apple\s+pay|wallet\s+alert|payment\s+alert)[:\-\s]+/i, '')
    .replace(/\b(on\s+your\s+.*|with\s+your\s+.*|using\s+your\s+.*|ending\s+in\s+\d{4}.*|card\s*#?\s*\d{4}.*|account\s+ending.*|for\s+\$[\d,.]+.*|on\s+\d{1,2}\/\d{1,2}.*)$/i, '')
    .replace(/^[\s\-:|•,]+|[\s\-:|•,.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSmartBankText(rawInput: string): SmartParsedTx[] {
  const text = rawInput.replace(/\r/g, '\n').trim();
  if (!text) return [];

  const results: SmartParsedTx[] = [];

  // Split into non-empty lines; if it looks like a single prose SMS/email alert, treat as 1 block
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const looksLikeAlertParagraph =
    lines.length <= 3 &&
    /(you\s+(made|spent|paid|received|sent)|charge\s+of|transaction\s+(of|with|at)|purchase\s+(of|at)|approved\s+at|card\s+ending\s+in|alert:|venmo|paypal|apple\s+pay|google\s+wallet)/i.test(
      text
    );

  const chunks = looksLikeAlertParagraph ? [text.replace(/\n+/g, ' ')] : lines;

  for (const chunk of chunks) {
    // Must contain a dollar/currency amount (supports "$42.18", "$42", "42.18", or "Spent 42 at ...")
    const amtMatch =
      chunk.match(/([+-])?\s*\$\s*([\d,]+(?:\.\d{1,2})?)/) ||
      chunk.match(/\b([+-])?(\d{1,6}\.\d{2})\b/) ||
      chunk.match(/\b(?:spent|paid|amount)\s+([+-])?([\d,]+(?:\.\d{1,2})?)\b/i);
    if (!amtMatch) continue;
    const sign = amtMatch[1] || '';
    const amount = Number(amtMatch[2].replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const isCredit =
      sign === '+' ||
      /\b(received|refund|credited|deposit|direct deposit|cash\s+tips?|paid\s+you|sent\s+you|payment\s+received)\b/i.test(
        chunk
      );

    const date = extractDateFromText(chunk);

    // Card last-4 mask hint (e.g., "ending in 4821", "••4821", "x4821", "acct 1234")
    const maskMatch =
      chunk.match(/(?:ending\s+in|last\s*4|card\s*#|••|\*{2,}|x)\s*(\d{4})\b/i);
    const maskHint = maskMatch ? maskMatch[1] : null;

    // Bank / card name hint
    const bankMatch = chunk.match(
      /\b(Chase(?:\s+Sapphire|\s+Freedom)?|Amex|American\s+Express|Capital\s+One(?:\s+Savor|\s+Venture)?|Citi(?:\s+Custom|\s+Double)?|Bank\s+of\s+America|BofA|Wells\s+Fargo|Discover|Apple\s+Card|PayPal|Venmo|Cash\s+App|Affirm|Klarna|Cash\s+on\s+Hand)\b/i
    );
    const cardHint = bankMatch ? bankMatch[1] : null;

    // Extract merchant name using common bank-alert phrasing first, then fallback to stripping amount/date
    let merchant = '';
    const phrasePatterns = [
      /\b(?:at|with|to|from)\s+([A-Za-z0-9][A-Za-z0-9 &'.\-/*#]{1,50}?)(?=\s+(?:on|for|using|with\s+(?:card|your|visa|mastercard|amex|discover|debit|credit|••|\*)|ending|was|has|is)\b|[.,!?•]|$)/i,
      /\b(?:merchant|vendor|store)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &'.\-/*#]{1,50})/i,
    ];
    for (const pat of phrasePatterns) {
      const m = chunk.match(pat);
      if (m && m[1]) {
        const cleaned = cleanMerchantCandidate(m[1]);
        if (cleaned.length >= 2 && !/^(your|card|account|chase|citi|amex)$/i.test(cleaned)) {
          merchant = cleaned;
          break;
        }
      }
    }

    if (!merchant) {
      // Tabular / copy-paste fallback: strip dates, amounts, and card mask
      const stripped = chunk
        .replace(/([+-])?\s*\$\s*[\d,]+(?:\.\d{1,2})?/g, ' ')
        .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, ' ')
        .replace(/\b\d{1,2}\/\d{1,2}\/(?:20)?\d{2}\b/g, ' ')
        .replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*20\d{2})?\b/gi, ' ')
        .replace(/(?:ending\s+in|card|••|\*{2,})\s*\d{4}/gi, ' ')
        .replace(/\b(pending|posted|debit|credit|purchase|sale)\b/gi, ' ');
      merchant = cleanMerchantCandidate(stripped).slice(0, 60);
    }

    if (!merchant) merchant = cardHint ? `${cardHint} Entry` : 'Bank Alert Entry';

    results.push({
      date,
      amount: Number(amount.toFixed(2)),
      direction: isCredit ? 'credit' : 'debit',
      rawName: merchant,
      cardHint,
      maskHint,
    });
  }

  return results;
}

export function importSmartBankText(params: {
  text: string;
  fallbackAccountId?: string;
}): {
  imported: number;
  skippedDuplicates: number;
  items: Array<{ id: string; storeName: string; amount: number; direction: string; accountName: string }>;
} {
  const db = getDb();
  const parsed = parseSmartBankText(params.text);
  if (parsed.length === 0) {
    throw new Error(
      'Could not find any transaction amounts in that text. Paste a bank alert (e.g., "You spent $14.50 at Starbucks on Chase 4821") or copied bank activity lines.'
    );
  }

  const accounts = db.prepare('SELECT id, name, institution, mask, is_liability, balance FROM accounts').all() as Array<{
    id: string;
    name: string;
    institution: string;
    mask: string | null;
    is_liability: number;
    balance: number;
  }>;

  const ensureFallbackAccount = (): { id: string; name: string } => {
    if (params.fallbackAccountId) {
      const found = accounts.find((a) => a.id === params.fallbackAccountId);
      if (found) return { id: found.id, name: found.name };
    }
    if (accounts[0]) return { id: accounts[0].id, name: accounts[0].name };
    const now = new Date().toISOString();
    const id = 'acct-cash-wallet';
    db.prepare(`
      INSERT OR IGNORE INTO accounts (id, provider, institution, name, type, subtype, color, balance, currency, is_liability, last_synced, created_at)
      VALUES (?, 'manual', 'Wallet', 'Cash & Quick Entries', 'cash', 'cash', '#10b981', 0, 'USD', 0, ?, ?)
    `).run(id, now, now);
    return { id, name: 'Cash & Quick Entries' };
  };

  const matchAccount = (tx: SmartParsedTx): { id: string; name: string } => {
    if (tx.maskHint) {
      const byMask = accounts.find((a) => a.mask && a.mask.slice(-4) === tx.maskHint);
      if (byMask) return { id: byMask.id, name: byMask.name };
    }
    if (tx.cardHint) {
      const hintLow = tx.cardHint.toLowerCase();
      const byName = accounts.find(
        (a) =>
          a.name.toLowerCase().includes(hintLow) ||
          a.institution.toLowerCase().includes(hintLow)
      );
      if (byName) return { id: byName.id, name: byName.name };
    }
    return ensureFallbackAccount();
  };

  const aliases = db.prepare('SELECT * FROM merchant_aliases').all() as unknown as MerchantAlias[];
  const checkDup = db.prepare(
    'SELECT id FROM transactions WHERE account_id = ? AND date = ? AND ABS(amount - ?) < 0.01 AND direction = ? AND lower(store_name) = lower(?) LIMIT 1'
  );
  const ins = db.prepare(`
    INSERT INTO transactions (id, account_id, date, amount, direction, raw_name, merchant_name, store_name, category, pending, notes, is_amazon, tax_tag, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);

  const now = new Date().toISOString();
  let imported = 0;
  let skippedDuplicates = 0;
  const items: Array<{ id: string; storeName: string; amount: number; direction: string; accountName: string }> = [];

  db.exec('BEGIN');
  try {
    for (const tx of parsed) {
      const acct = matchAccount(tx);
      const norm = normalizeMerchantName(tx.rawName, aliases);
      const dup = checkDup.get(acct.id, tx.date, tx.amount, tx.direction, norm.storeName);
      if (dup) {
        skippedDuplicates++;
        continue;
      }
      const isCashTips = /\b(cash\s+)?tips?\b/i.test(tx.rawName);
      const category = isCashTips
        ? 'Income'
        : tx.direction === 'credit' && /\b(deposit|payroll|salary)\b/i.test(tx.rawName)
          ? 'Income'
          : norm.suggestedCategory || 'Uncategorized';
      const id = `smart-${crypto.randomUUID().slice(0, 12)}`;
      ins.run(
        id,
        acct.id,
        tx.date,
        tx.amount,
        tx.direction,
        tx.rawName,
        norm.storeName,
        norm.storeName,
        category,
        tx.notes || 'Auto-captured via Smart Bank Alert / Shortcut',
        norm.isAmazon ? 1 : 0,
        isCashTips ? 'Cash Tips (Taxable)' : null,
        now
      );
      imported++;
      items.push({
        id,
        storeName: norm.storeName,
        amount: tx.amount,
        direction: tx.direction,
        accountName: acct.name,
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  reconcileAmazonTransactions();
  logAudit('SMART_PASTE_IMPORT', `Auto-captured ${imported} transaction(s) (${skippedDuplicates} dupes skipped)`);
  return { imported, skippedDuplicates, items };
}

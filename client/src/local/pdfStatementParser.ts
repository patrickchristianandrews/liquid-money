import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedPdfTransaction {
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // Negative = purchase/debit, Positive = credit/payment/deposit (standard invertSign=true CSV)
}

export interface PdfParseResult {
  transactions: ParsedPdfTransaction[];
  csv: string;
  pages: number;
  detectedYear: number;
  rawLineCount: number;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const SKIP_LINE_RE =
  /\b(previous\s+balance|new\s+balance|beginning\s+balance|ending\s+balance|statement\s+balance|opening\s+balance|closing\s+balance|total\s+purchases|total\s+payments|total\s+credits|total\s+deposits|total\s+withdrawals|total\s+fees|total\s+interest|total\s+charges|total\s+debits|minimum\s+payment|credit\s+limit|available\s+credit|cash\s+advance\s+limit|payment\s+due\s+date|opening\/closing\s+date|statement\s+closing|account\s+summary|account\s+number|page\s+\d+\s+of\s+\d+|annual\s+percentage\s+rate|totals\s+year[-\s]to[-\s]date|average\s+daily\s+balance|daily\s+ending\s+balance|continued\s+on\s+next\s+page)\b/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function detectStatementPeriod(lines: string[]): { year: number; endMonth: number } {
  const now = new Date();
  let year = now.getFullYear();
  let endMonth = now.getMonth() + 1;

  for (const line of lines.slice(0, 80)) {
    // Pattern 1: "03/15/2026 - 04/14/2026" or "12/15/25 - 01/14/26"
    const rangeMatch = line.match(
      /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:to|-|–|—|through)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i
    );
    if (rangeMatch) {
      const m2 = Number(rangeMatch[4]);
      const y2Raw = Number(rangeMatch[6]);
      const y2 = y2Raw < 100 ? 2000 + y2Raw : y2Raw;
      if (y2 >= 2000 && y2 <= 2099 && m2 >= 1 && m2 <= 12) {
        return { year: y2, endMonth: m2 };
      }
    }

    // Pattern 2: "Closing Date: 04/14/2026" or "Statement Date 04/14/26"
    const closeMatch = line.match(
      /(?:closing|statement|ending)\s+date[:\s]+(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i
    );
    if (closeMatch) {
      const m = Number(closeMatch[1]);
      const yRaw = Number(closeMatch[3]);
      const y = yRaw < 100 ? 2000 + yRaw : yRaw;
      if (y >= 2000 && y <= 2099 && m >= 1 && m <= 12) {
        return { year: y, endMonth: m };
      }
    }

    // Pattern 3: "March 15, 2026" or "April 2026"
    const monthYearMatch = line.match(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:\d{1,2},?\s+)?(20\d{2})\b/i
    );
    if (monthYearMatch) {
      const m = MONTH_MAP[monthYearMatch[1].toLowerCase()];
      const y = Number(monthYearMatch[2]);
      if (m && y >= 2000 && y <= 2099) {
        year = y;
        endMonth = m;
        break;
      }
    }

    // Fallback: any 4-digit 20xx year near top
    const yOnly = line.match(/\b(20[1-3]\d)\b/);
    if (yOnly) {
      year = Number(yOnly[1]);
    }
  }
  return { year, endMonth };
}

function resolveDatePrefix(
  line: string,
  statementYear: number,
  statementEndMonth: number
): { date: string; rest: string } | null {
  // 1. YYYY-MM-DD
  let m = line.match(/^(\d{4})-(\d{2})-(\d{2})\s+(.+)$/);
  if (m) {
    return { date: `${m[1]}-${m[2]}-${m[3]}`, rest: m[4].trim() };
  }

  // 2. MM/DD/YYYY or MM/DD/YY (optionally followed by a second post date MM/DD/YYYY or MM/DD)
  m = line.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s+(.+)$/);
  if (m) {
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    const yrRaw = Number(m[3]);
    const yr = yrRaw < 100 ? 2000 + yrRaw : yrRaw;
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && yr >= 2000 && yr <= 2099) {
      let rest = m[4].trim();
      // Strip optional second posting date column (e.g. "04/13/2026 STARBUCKS...")
      rest = rest.replace(/^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\s+/, '');
      return { date: `${yr}-${pad2(mo)}-${pad2(dy)}`, rest };
    }
  }

  // 3. Mon DD, YYYY or Mon DD (e.g., "Mar 18", "Apr 02, 2026")
  m = line.match(
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(20\d{2}))?\s+(.+)$/i
  );
  if (m) {
    const mo = MONTH_MAP[m[1].toLowerCase()];
    const dy = Number(m[2]);
    let yr = m[3] ? Number(m[3]) : statementYear;
    if (!m[3] && statementEndMonth <= 2 && mo >= 11) {
      yr = statementYear - 1;
    }
    if (mo && dy >= 1 && dy <= 31) {
      let rest = m[4].trim();
      // Strip optional second posting date (e.g., "Mar 19 AMAZON...")
      rest = rest.replace(
        /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+20\d{2})?\s+/i,
        ''
      );
      return { date: `${yr}-${pad2(mo)}-${pad2(dy)}`, rest };
    }
  }

  // 4. MM/DD (very common on Chase, Citi, Wells Fargo, Capital One, Discover PDFs!)
  m = line.match(/^(\d{1,2})\/(\d{1,2})\s+(.+)$/);
  if (m) {
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      let yr = statementYear;
      if (statementEndMonth <= 2 && mo >= 11) {
        yr = statementYear - 1;
      }
      let rest = m[3].trim();
      // Strip optional second posting date column (e.g., "04/14 TRADER JOE'S")
      rest = rest.replace(/^\d{1,2}\/\d{1,2}\s+/, '');
      return { date: `${yr}-${pad2(mo)}-${pad2(dy)}`, rest };
    }
  }

  return null;
}

function parseAmountToken(token: string): { value: number; explicitSign: 'neg' | 'pos' | 'none' } | null {
  const clean = token.trim();
  const isParen = /^\(.*\)$/.test(clean);
  const isTrailingCr = /cr$/i.test(clean);
  const isLeadingMinus = /^[-−]/.test(clean) || /[-−]$/.test(clean);
  const isLeadingPlus = /^\+/.test(clean);

  const numStr = clean.replace(/[$,()+−\-\s]|cr$/gi, '');
  if (!/^\d+(?:\.\d{2})$/.test(numStr)) return null;
  const val = Number(numStr);
  if (!Number.isFinite(val) || val === 0 || val > 10_000_000) return null;

  if (isLeadingMinus || isParen) {
    return { value: val, explicitSign: 'neg' };
  }
  if (isLeadingPlus || isTrailingCr) {
    return { value: val, explicitSign: 'pos' };
  }
  return { value: val, explicitSign: 'none' };
}

function escapeCsvCell(s: string): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  if (/[",\r\n]/.test(clean)) return `"${clean.replace(/"/g, '""')}"`;
  return clean;
}

/**
 * Pure, testable parser that converts visually reconstructed PDF statement lines
 * into normalized transactions and a standard Date,Description,Amount CSV
 * (where negative = purchase/debit and positive = credit/payment/deposit).
 */
export function extractTransactionsFromPdfLines(lines: string[], pageCount = 1): PdfParseResult {
  const { year, endMonth } = detectStatementPeriod(lines);
  const transactions: ParsedPdfTransaction[] = [];

  // Track section header context (credit cards & checking statements)
  let sectionMode: 'unknown' | 'debit' | 'credit' = 'unknown';

  const AMOUNT_RE =
    /(?:\(?[-+−]?\$?\d{1,3}(?:,\d{3})*\.\d{2}[-−]?\)?(?:\s*CR)?|\(?[-+−]?\$?\d+\.\d{2}[-−]?\)?(?:\s*CR)?)/gi;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line || line.length < 6) continue;

    // Detect section headers BEFORE skipping summary lines
    if (
      /^(payments\s*(and|&)\s*(other\s+)?credits?|deposits?\s*(and|&)\s*additions?|credits?\s*(and|&)\s*refunds?|direct\s+deposits?|payments\s+received)\b/i.test(
        line
      )
    ) {
      sectionMode = 'credit';
      continue;
    }
    if (
      /^(purchases?|new\s+charges?|other\s+charges?|withdrawals?\s*(and|&)\s*subtractions?|atm\s*(and|&)\s*debit\s+card|electronic\s+withdrawals?|checks?\s+paid|fees?\s+charged|debits?)\b/i.test(
        line
      )
    ) {
      sectionMode = 'debit';
      continue;
    }

    if (SKIP_LINE_RE.test(line)) continue;

    const dateParts = resolveDatePrefix(line, year, endMonth);
    if (!dateParts) continue;

    // Find all currency amounts on the row
    const matches = [...dateParts.rest.matchAll(AMOUNT_RE)];
    if (matches.length === 0) continue;

    // Checking PDFs often have TWO columns at the right edge: [Transaction Amount] [Running Balance].
    // Credit card PDFs usually have ONE amount at the right edge.
    const chosenMatch = matches.length >= 2 ? matches[matches.length - 2] : matches[matches.length - 1];
    const parsedAmt = parseAmountToken(chosenMatch[0]);
    if (!parsedAmt) continue;

    // Merchant description is everything before the chosen amount token
    const cutoffIdx = chosenMatch.index ?? dateParts.rest.length;
    let desc = dateParts.rest.slice(0, cutoffIdx).trim();
    // Clean stray trailing punctuation / reference numbers
    desc = desc.replace(/[\s\-–—|:;]+$/, '').trim();
    if (!desc || desc.length < 2) continue;
    if (SKIP_LINE_RE.test(desc)) continue;

    // Determine final signed amount (negative = debit/purchase, positive = credit/payment/deposit)
    const looksLikeCreditDesc =
      /\b(payment\s+thank\s+you|autopay\s+payment|online\s+payment|direct\s+dep|payroll|refund|return\s+credit|cashback|statement\s+credit|deposit|zelle\s+payment\s+from)\b/i.test(
        desc
      );

    let signedAmount: number;
    if (sectionMode === 'credit') {
      // Credit card PDFs list payments as "-500.00" OR "500.00" under "Payments & Credits"
      signedAmount = Math.abs(parsedAmt.value);
    } else if (sectionMode === 'debit') {
      // Under "Purchases" / "Withdrawals": a trailing CR or leading minus on a credit card statement is a refund!
      if (parsedAmt.explicitSign === 'pos' || (parsedAmt.explicitSign === 'neg' && looksLikeCreditDesc)) {
        signedAmount = Math.abs(parsedAmt.value);
      } else if (parsedAmt.explicitSign === 'neg' && /credit\s+card|purchase/i.test(line)) {
        signedAmount = Math.abs(parsedAmt.value);
      } else {
        signedAmount = -Math.abs(parsedAmt.value);
      }
    } else {
      // Unknown section: infer cleanly from explicit sign + description
      if (parsedAmt.explicitSign === 'pos') {
        signedAmount = Math.abs(parsedAmt.value);
      } else if (parsedAmt.explicitSign === 'neg') {
        // On credit card statements "-$25.00" is a credit/payment; on checking "-$25.00" is a debit.
        signedAmount = looksLikeCreditDesc ? Math.abs(parsedAmt.value) : -Math.abs(parsedAmt.value);
      } else {
        signedAmount = looksLikeCreditDesc ? Math.abs(parsedAmt.value) : -Math.abs(parsedAmt.value);
      }
    }

    transactions.push({
      date: dateParts.date,
      description: desc,
      amount: Number(signedAmount.toFixed(2)),
    });
  }

  const csvRows = ['Date,Description,Amount'];
  for (const t of transactions) {
    csvRows.push(`${t.date},${escapeCsvCell(t.description)},${t.amount.toFixed(2)}`);
  }

  return {
    transactions,
    csv: csvRows.join('\n'),
    pages: pageCount,
    detectedYear: year,
    rawLineCount: lines.length,
  };
}

/**
 * Reads a local bank/card PDF statement File 100% on-device in the browser
 * (zero server upload) and extracts all transactions into CSV format.
 */
export async function parseBankStatementPdf(file: File): Promise<PdfParseResult> {
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const allLines: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();

    // Group text spans into visual horizontal rows using their Y-coordinate
    const rowBuckets = new Map<number, Array<{ x: number; text: string }>>();

    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const transform = item.transform as number[];
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      // Snap Y to nearest 3pt band so slightly offset fonts on the same line stay together
      const yKey = Math.round(y / 3) * 3;

      // Also merge into an existing bucket within ±3pt if present
      let matchedKey = yKey;
      if (!rowBuckets.has(yKey)) {
        for (const existingY of rowBuckets.keys()) {
          if (Math.abs(existingY - y) <= 3.5) {
            matchedKey = existingY;
            break;
          }
        }
      }
      const list = rowBuckets.get(matchedKey) || [];
      list.push({ x, text: item.str });
      rowBuckets.set(matchedKey, list);
    }

    // Sort rows top-to-bottom (higher PDF Y = higher on page)
    const sortedYs = [...rowBuckets.keys()].sort((a, b) => b - a);
    for (const yKey of sortedYs) {
      const cells = rowBuckets.get(yKey)!.sort((a, b) => a.x - b.x);
      const lineText = cells
        .map((c) => c.text.trim())
        .filter(Boolean)
        .join(' ');
      if (lineText) allLines.push(lineText);
    }
  }

  return extractTransactionsFromPdfLines(allLines, pdf.numPages);
}

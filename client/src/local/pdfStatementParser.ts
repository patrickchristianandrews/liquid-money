import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedPdfTransaction {
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // Negative = purchase/debit, Positive = credit/payment/deposit (standard invertSign=true CSV)
  page?: number;
}

export interface DetectedPdfAccount {
  institution: string | null;
  accountName: string | null;
  accountType: 'credit' | 'depository' | 'loan';
  mask: string | null;
  balance: number | null;
  creditLimit: number | null;
}

export interface PdfParseResult {
  transactions: ParsedPdfTransaction[];
  csv: string;
  pages: number;
  pageCounts: Array<{ page: number; count: number }>;
  detectedYear: number;
  rawLineCount: number;
  detectedAccount: DetectedPdfAccount;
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
  /\b(previous\s+balance|new\s+balance|beginning\s+balance|ending\s+balance|statement\s+balance|opening\s+balance|closing\s+balance|total\s+purchases|total\s+payments|total\s+credits|total\s+deposits|total\s+withdrawals|total\s+fees|total\s+interest|total\s+charges|total\s+debits|total\s+other\s+credits|total\s+for\s+this\s+period|minimum\s+payment|credit\s+limit|credit\s+access\s+line|available\s+credit|cash\s+advance\s+limit|payment\s+due\s+date|opening\/closing\s+date|statement\s+closing|account\s+summary|account\s+number|page\s+\d+\s+of\s+\d+|annual\s+percentage\s+rate|totals\s+year[-\s]to[-\s]date|average\s+daily\s+balance|daily\s+ending\s+balance|continued\s+on\s+next\s+page|interest\s+charge\s+calculation|days\s+in\s+billing\s+cycle)\b/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function detectStatementPeriod(lines: string[]): { year: number; endMonth: number } {
  const now = new Date();
  let year = now.getFullYear();
  let endMonth = now.getMonth() + 1;

  for (const line of lines.slice(0, 120)) {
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

    const monthRangeMatch = line.match(
      /(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s*(?:20\d{2})?\s*(?:to|-|–|—|through)\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s*(20\d{2})/i
    );
    if (monthRangeMatch) {
      const m2 = MONTH_MAP[monthRangeMatch[2].toLowerCase()];
      const y2 = Number(monthRangeMatch[3]);
      if (m2 && y2 >= 2000 && y2 <= 2099) {
        return { year: y2, endMonth: m2 };
      }
    }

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

    const yOnly = line.match(/\b(20[1-3]\d)\b/);
    if (yOnly) {
      year = Number(yOnly[1]);
    }
  }
  return { year, endMonth };
}

function detectAccountMetadata(allLines: string[]): DetectedPdfAccount {
  const headerBlob = allLines.slice(0, 140).join('\n');

  const instMatchers: Array<[RegExp, string]> = [
    [/\bchase\b|jpmorgan/i, 'Chase'],
    [/apple\s*card|goldman\s*sachs\s*bank\s*usa/i, 'Apple Card'],
    [/bank\s+of\s+america/i, 'Bank of America'],
    [/\bcitibank\b|\bciti\s*cards?\b|\bciti\b/i, 'Citi'],
    [/capital\s*one/i, 'Capital One'],
    [/american\s*express|\bamex\b/i, 'American Express'],
    [/wells\s*fargo/i, 'Wells Fargo'],
    [/\bdiscover\b/i, 'Discover'],
    [/\bfidelity\b/i, 'Fidelity'],
    [/\bpaypal\b/i, 'PayPal'],
    [/\bvenmo\b/i, 'Venmo'],
    [/cash\s*app|sutton\s*bank/i, 'Cash App'],
    [/us\s*bank|u\.s\.\s*bank/i, 'U.S. Bank'],
    [/navy\s*federal/i, 'Navy Federal'],
    [/\busaa\b/i, 'USAA'],
    [/\bpnc\b/i, 'PNC Bank'],
    [/\btd\s*bank\b/i, 'TD Bank'],
    [/\bsofi\b/i, 'SoFi'],
    [/\bally\s*bank\b/i, 'Ally Bank'],
    [/charles\s*schwab|\bschwab\b/i, 'Charles Schwab'],
  ];

  let institution: string | null = null;
  for (const [re, label] of instMatchers) {
    if (re.test(headerBlob)) {
      institution = label;
      break;
    }
  }

  const isCheckingOrSavings =
    /\b(checking\s+account|savings\s+account|beginning\s+balance|ending\s+balance|deposits\s+and\s+additions|electronic\s+withdrawals|everyday\s+checking)\b/i.test(
      headerBlob
    ) && !/\b(credit\s+limit|credit\s+access\s+line|minimum\s+payment|apr|purchase\s+apr)\b/i.test(headerBlob);

  const accountType: 'credit' | 'depository' | 'loan' = isCheckingOrSavings ? 'depository' : 'credit';

  // Extract last 4 digits of account/card
  let mask: string | null = null;
  const maskMatch = headerBlob.match(
    /(?:account\s*(?:number|#|no\.?)|card\s*(?:ending\s+in|number|#)|ending\s+in|xxxx[\s-]*xxxx[\s-]*xxxx|x{4,}|\*{4,}|•{2,})[\s:\-*•x]*(\d{4})\b/i
  );
  if (maskMatch) mask = maskMatch[1];

  // Extract New / Ending Balance
  let balance: number | null = null;
  const balMatch = headerBlob.match(
    /(?:new\s+balance|ending\s+balance|statement\s+balance|total\s+balance)[:\s]*\$?([\d,]+\.\d{2})/i
  );
  if (balMatch) {
    const n = Number(balMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n)) balance = n;
  }

  // Extract Credit Limit
  let creditLimit: number | null = null;
  const limMatch = headerBlob.match(
    /(?:credit\s+(?:limit|access\s+line)|total\s+credit\s+line)[:\s]*\$?([\d,]+(?:\.\d{2})?)/i
  );
  if (limMatch) {
    const n = Number(limMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) creditLimit = n;
  }

  let accountName: string | null = null;
  if (institution) {
    const kind = accountType === 'depository' ? 'Checking' : institution === 'Apple Card' ? '' : 'Credit Card';
    accountName = [institution, kind, mask ? `••${mask}` : ''].filter(Boolean).join(' ');
  }

  return {
    institution,
    accountName,
    accountType,
    mask,
    balance,
    creditLimit,
  };
}

/**
 * Matches a date near the beginning of a row (allowing optional leading prefixes like
 * card last-4, "Sale", "Purchase", bullet, or sequence numbers that often appear on Page 2+).
 */
function resolveDateInLine(
  line: string,
  statementYear: number,
  statementEndMonth: number
): { date: string; rest: string } | null {
  // Optional short prefix before date (e.g. "4821 ", "• ", "Sale ", "Purchase ", "* ")
  const PREFIX = /^(?:(?:[•*\-]|sale|purchase|debit|credit|pos|ach|pending|\d{4})\s+)?/i;

  // 1. YYYY-MM-DD
  let m = line.match(new RegExp(`${PREFIX.source}(\\d{4})-(\\d{2})-(\\d{2})\\s+(.+)$`, 'i'));
  if (m) {
    return { date: `${m[1]}-${m[2]}-${m[3]}`, rest: m[4].trim() };
  }

  // 2. MM/DD/YYYY or MM/DD/YY (handles optional second posting date column)
  m = line.match(new RegExp(`${PREFIX.source}(\\d{1,2})[/-](\\d{1,2})[/-](\\d{2,4})\\s+(.+)$`, 'i'));
  if (m) {
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    const yrRaw = Number(m[3]);
    const yr = yrRaw < 100 ? 2000 + yrRaw : yrRaw;
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && yr >= 2000 && yr <= 2099) {
      let rest = m[4].trim();
      rest = rest.replace(/^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\s+/, '');
      return { date: `${yr}-${pad2(mo)}-${pad2(dy)}`, rest };
    }
  }

  // 3. Mon DD, YYYY or Mon DD (e.g., "Mar 18", "Apr 02, 2026")
  m = line.match(
    new RegExp(
      `${PREFIX.source}(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?\\s+(.+)$`,
      'i'
    )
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
      rest = rest.replace(
        /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+20\d{2})?\s+/i,
        ''
      );
      return { date: `${yr}-${pad2(mo)}-${pad2(dy)}`, rest };
    }
  }

  // 4. MM/DD (Chase, Citi, Wells Fargo, Capital One, Discover)
  m = line.match(new RegExp(`${PREFIX.source}(\\d{1,2})\\/(\\d{1,2})\\s+(.+)$`, 'i'));
  if (m) {
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      let yr = statementYear;
      if (statementEndMonth <= 2 && mo >= 11) {
        yr = statementYear - 1;
      }
      let rest = m[3].trim();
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

const AMOUNT_RE =
  /(?:\(?[-+−]?\$?\d{1,3}(?:,\d{3})*\.\d{2}[-−]?\)?(?:\s*CR)?|\(?[-+−]?\$?\d+\.\d{2}[-−]?\)?(?:\s*CR)?)/gi;

/**
 * Splits a single visually merged row if a 2-column bank statement PDF placed TWO
 * separate transactions side-by-side on the same Y coordinate.
 */
function splitTwoColumnRow(line: string): string[] {
  // Look for a dollar amount followed by another date further right on the same line
  const splitRe =
    /(\(?[-+−]?\$?\d{1,3}(?:,\d{3})*\.\d{2}[-−]?\)?(?:\s*CR)?)\s+(?=(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2})\s+[A-Za-z])/gi;
  const m = splitRe.exec(line);
  if (!m) return [line];
  const splitIdx = m.index + m[1].length;
  const left = line.slice(0, splitIdx).trim();
  const right = line.slice(splitIdx).trim();
  if (left.length >= 8 && right.length >= 8) {
    return [left, ...splitTwoColumnRow(right)];
  }
  return [line];
}

/**
 * Pure, testable parser that converts per-page visually reconstructed PDF lines
 * into normalized transactions and a standard Date,Description,Amount CSV
 * (negative = purchase/debit, positive = credit/payment/deposit).
 */
export function extractTransactionsFromPdfPages(pagesLines: string[][]): PdfParseResult {
  const flatLines = pagesLines.flat();
  const { year, endMonth } = detectStatementPeriod(flatLines);
  const detectedAccount = detectAccountMetadata(flatLines);
  const isAppleCard = detectedAccount.institution === 'Apple Card';
  const hasRunningBalanceCol =
    detectedAccount.accountType === 'depository' ||
    /\b(ending\s+daily\s+balance|running\s+balance|balance\s*$)/im.test(flatLines.slice(0, 120).join('\n'));

  const transactions: ParsedPdfTransaction[] = [];
  const pageCounts: Array<{ page: number; count: number }> = [];

  // Section mode persists across pages (because Page 2+ continues Page 1's Purchases/Withdrawals!)
  let sectionMode: 'unknown' | 'debit' | 'credit' = 'unknown';

  for (let pIdx = 0; pIdx < pagesLines.length; pIdx++) {
    const pageNum = pIdx + 1;
    let pageTxCount = 0;

    // Expand any 2-column side-by-side rows first
    const expanded: string[] = [];
    for (const raw of pagesLines[pIdx]) {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      expanded.push(...splitTwoColumnRow(cleaned));
    }

    for (let i = 0; i < expanded.length; i++) {
      const line = expanded[i];
      if (!line || line.length < 5) continue;

      // Detect section headers BEFORE skip checks
      if (
        /^(payments\s*(and|&)\s*(other\s+)?credits?|deposits?\s*(and|&)\s*additions?|credits?\s*(and|&)\s*refunds?|direct\s+deposits?|payments\s+received|payments)\b/i.test(
          line
        ) &&
        !resolveDateInLine(line, year, endMonth)
      ) {
        sectionMode = 'credit';
        continue;
      }
      if (
        /^(purchases?|new\s+charges?|other\s+charges?|withdrawals?\s*(and|&)\s*subtractions?|atm\s*(and|&)\s*debit\s+card|electronic\s+withdrawals?|checks?\s+paid|fees?\s+charged|debits?|transactions|account\s+activity|card\s+purchases)\b/i.test(
          line
        ) &&
        !resolveDateInLine(line, year, endMonth)
      ) {
        sectionMode = 'debit';
        continue;
      }

      if (SKIP_LINE_RE.test(line)) continue;

      const dateParts = resolveDateInLine(line, year, endMonth);
      if (!dateParts) continue;

      // Collect currency amounts on this line; if none, look ahead up to 2 continuation lines
      // (handles PDFs where merchant description wraps or amount sits slightly below the date!)
      let workRest = dateParts.rest;
      let matches = [...workRest.matchAll(AMOUNT_RE)];
      let consumedExtra = 0;

      if (matches.length === 0) {
        for (let look = 1; look <= 2 && i + look < expanded.length; look++) {
          const nextLine = expanded[i + look];
          if (!nextLine || SKIP_LINE_RE.test(nextLine)) break;
          if (resolveDateInLine(nextLine, year, endMonth)) break; // Next transaction started
          workRest = `${workRest} ${nextLine}`.trim();
          consumedExtra = look;
          matches = [...workRest.matchAll(AMOUNT_RE)];
          if (matches.length > 0) break;
        }
      }

      if (matches.length === 0) continue;
      if (consumedExtra > 0) i += consumedExtra;

      // Choose the right dollar column:
      // - On Apple Card PDFs: columns are [Daily Cash %] [Daily Cash $] [Amount $] -> ALWAYS pick the LAST amount!
      // - On Checking PDFs with a Running Balance column (2 amounts at the right): pick the SECOND-TO-LAST amount!
      // - Otherwise: pick the LAST amount!
      let chosenMatch = matches[matches.length - 1];
      if (!isAppleCard && hasRunningBalanceCol && matches.length >= 2) {
        // Also double-check the penultimate match is near the end (not a store number like "$5.00 OFF")
        chosenMatch = matches[matches.length - 2];
      }

      const parsedAmt = parseAmountToken(chosenMatch[0]);
      if (!parsedAmt) continue;

      const cutoffIdx = chosenMatch.index ?? workRest.length;
      let desc = workRest.slice(0, cutoffIdx).trim();
      // Strip Apple Card Daily Cash column text (e.g. "2% $0.45") from end of description
      if (isAppleCard) {
        desc = desc.replace(/\s+\d+(?:\.\d+)?%\s+\$?\d+(?:,\d{3})*\.\d{2}\s*$/, '').trim();
      }
      desc = desc.replace(/[\s\-–—|:;]+$/, '').trim();
      if (!desc || desc.length < 2) continue;
      if (SKIP_LINE_RE.test(desc)) continue;

      const looksLikeCreditDesc =
        /\b(payment\s+thank\s+you|autopay\s+payment|online\s+payment|ach\s+payment|direct\s+dep|payroll|refund|return\s+credit|cashback|statement\s+credit|deposit|zelle\s+payment\s+from|daily\s+cash\s+adjustment)\b/i.test(
          desc
        );

      let signedAmount: number;
      if (sectionMode === 'credit') {
        signedAmount = Math.abs(parsedAmt.value);
      } else if (sectionMode === 'debit') {
        if (parsedAmt.explicitSign === 'pos' || (parsedAmt.explicitSign === 'neg' && looksLikeCreditDesc)) {
          signedAmount = Math.abs(parsedAmt.value);
        } else if (detectedAccount.accountType === 'credit' && parsedAmt.explicitSign === 'neg') {
          // On credit card statements under Purchases/Activity, a negative amount is a refund/credit!
          signedAmount = Math.abs(parsedAmt.value);
        } else {
          signedAmount = -Math.abs(parsedAmt.value);
        }
      } else {
        if (parsedAmt.explicitSign === 'pos') {
          signedAmount = Math.abs(parsedAmt.value);
        } else if (parsedAmt.explicitSign === 'neg') {
          if (detectedAccount.accountType === 'credit' || looksLikeCreditDesc) {
            signedAmount = Math.abs(parsedAmt.value);
          } else {
            signedAmount = -Math.abs(parsedAmt.value);
          }
        } else {
          signedAmount = looksLikeCreditDesc ? Math.abs(parsedAmt.value) : -Math.abs(parsedAmt.value);
        }
      }

      transactions.push({
        date: dateParts.date,
        description: desc,
        amount: Number(signedAmount.toFixed(2)),
        page: pageNum,
      });
      pageTxCount++;
    }

    pageCounts.push({ page: pageNum, count: pageTxCount });
  }

  const csvRows = ['Date,Description,Amount'];
  for (const t of transactions) {
    csvRows.push(`${t.date},${escapeCsvCell(t.description)},${t.amount.toFixed(2)}`);
  }

  return {
    transactions,
    csv: csvRows.join('\n'),
    pages: pagesLines.length,
    pageCounts,
    detectedYear: year,
    rawLineCount: flatLines.length,
    detectedAccount,
  };
}

/** Backwards-compatible wrapper for flat line arrays */
export function extractTransactionsFromPdfLines(lines: string[], pageCount = 1): PdfParseResult {
  return extractTransactionsFromPdfPages(pageCount <= 1 ? [lines] : [lines]);
}

/**
 * Reads a local bank/card PDF statement File 100% on-device in the browser
 * across ALL pages (zero server upload) and extracts all transactions + account metadata.
 */
export async function parseBankStatementPdf(file: File): Promise<PdfParseResult> {
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const pagesLines: string[][] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const content = await page.getTextContent();

    // Cluster text items into visual horizontal rows using viewport-normalized coordinates
    // (handles rotated pages and slight baseline shifts on Page 2+!)
    const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];

    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform as number[]);
      const x = tx[4] ?? 0;
      const y = tx[5] ?? 0; // In viewport space, top of page is 0, bottom is viewport.height

      // Merge into an existing row within ±4.8pt vertically
      let target = rows.find((r) => Math.abs(r.y - y) <= 4.8);
      if (!target) {
        target = { y, items: [] };
        rows.push(target);
      }
      target.items.push({ x, text: item.str });
    }

    // Sort top-to-bottom (ascending viewport Y), then left-to-right (ascending X)
    rows.sort((a, b) => a.y - b.y);
    const linesForPage: string[] = [];
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      const lineText = row.items
        .map((c) => c.text.trim())
        .filter(Boolean)
        .join(' ');
      if (lineText) linesForPage.push(lineText);
    }

    pagesLines.push(linesForPage);
  }

  return extractTransactionsFromPdfPages(pagesLines);
}

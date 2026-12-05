export interface FuzzyScoreBreakdown {
  score: number;
  levenshtein: number;
  jaroWinkler: number;
  tokenJaccard: number;
  substringBoost: number;
}

export interface MerchantAlias {
  id: string;
  pattern: string;
  canonical_name: string;
  default_category: string | null;
}

function cleanForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function levenshteinSimilarity(rawA: string, rawB: string): number {
  const a = cleanForCompare(rawA);
  const b = cleanForCompare(rawB);
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshteinDistance(a, b) / maxLen;
}

export function jaroWinkler(rawA: string, rawB: string): number {
  const a = cleanForCompare(rawA);
  const b = cleanForCompare(rawB);
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;

  const matchDist = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = new Array<boolean>(a.length).fill(false);
  const bMatches = new Array<boolean>(b.length).fill(false);

  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / a.length +
      matches / b.length +
      (matches - transpositions / 2) / matches) /
    3;

  let prefix = 0;
  const maxPrefix = Math.min(4, a.length, b.length);
  for (let i = 0; i < maxPrefix; i++) {
    if (a[i] === b[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

export function tokenJaccard(rawA: string, rawB: string): number {
  const tokensA = new Set(cleanForCompare(rawA).split(' ').filter((t) => t.length > 1));
  const tokensB = new Set(cleanForCompare(rawB).split(' ').filter((t) => t.length > 1));
  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function compositeFuzzyScore(rawA: string, rawB: string): FuzzyScoreBreakdown {
  const a = cleanForCompare(rawA);
  const b = cleanForCompare(rawB);
  if (!a || !b) {
    return { score: 0, levenshtein: 0, jaroWinkler: 0, tokenJaccard: 0, substringBoost: 0 };
  }
  if (a === b) {
    return { score: 1, levenshtein: 1, jaroWinkler: 1, tokenJaccard: 1, substringBoost: 1 };
  }

  const lev = levenshteinSimilarity(a, b);
  const jw = jaroWinkler(a, b);
  const jac = tokenJaccard(a, b);

  // Check substring / subsequence match for short queries like "strbks" or "amzon"
  let substringBoost = 0;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.includes(shorter) && shorter.length >= 3) {
    substringBoost = Math.min(0.96, 0.72 + (shorter.length / longer.length) * 0.24);
  } else if (shorter.length >= 3) {
    // Subsequence check (e.g. "strbks" inside "starbucks")
    let si = 0;
    for (let li = 0; li < longer.length && si < shorter.length; li++) {
      if (longer[li] === shorter[si]) si++;
    }
    if (si === shorter.length) {
      substringBoost = Math.min(0.88, 0.62 + (shorter.length / longer.length) * 0.26);
    }
  }

  // Also compare best token match when searching a multi-word target with a single word
  let bestTokenMatch = 0;
  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  if (aTokens.length === 1 && bTokens.length > 1) {
    for (const bt of bTokens) {
      const tScore = 0.5 * levenshteinSimilarity(aTokens[0], bt) + 0.5 * jaroWinkler(aTokens[0], bt);
      if (tScore > bestTokenMatch) bestTokenMatch = tScore;
    }
  }

  const blended = 0.35 * lev + 0.4 * jw + 0.25 * jac;
  const score = Math.min(1, Math.max(blended, substringBoost, bestTokenMatch * 0.92));

  return {
    score: Number(score.toFixed(4)),
    levenshtein: Number(lev.toFixed(4)),
    jaroWinkler: Number(jw.toFixed(4)),
    tokenJaccard: Number(jac.toFixed(4)),
    substringBoost: Number(substringBoost.toFixed(4)),
  };
}

interface BrandRule {
  regex: RegExp;
  canonical: string;
  category: string;
  isAmazon?: boolean;
}

const KNOWN_BRANDS: BrandRule[] = [
  { regex: /\b(amzn|amazon\.com|amazon\s*mktp|amazon\s*prime|prime\s*video|amazon\s*fresh|amz\*)/i, canonical: 'Amazon', category: 'Shopping', isAmazon: true },
  { regex: /\b(whole\s*foods|wholefds|wfm)\b/i, canonical: 'Whole Foods Market', category: 'Groceries' },
  { regex: /\b(trader\s*joe'?s?|trader\s*joe\s*s)\b/i, canonical: "Trader Joe's", category: 'Groceries' },
  { regex: /\b(starbucks|sbux)\b/i, canonical: 'Starbucks', category: 'Coffee & Cafes' },
  { regex: /\b(blue\s*bottle)\b/i, canonical: 'Blue Bottle Coffee', category: 'Coffee & Cafes' },
  { regex: /\b(sweetgreen)\b/i, canonical: 'Sweetgreen', category: 'Dining' },
  { regex: /\b(chipotle)\b/i, canonical: 'Chipotle', category: 'Dining' },
  { regex: /\b(costco\s*whse|costco\s*gas|costco)\b/i, canonical: 'Costco', category: 'Groceries' },
  { regex: /\b(target\b|tgt\b)/i, canonical: 'Target', category: 'Shopping' },
  { regex: /\b(wal-?mart|wm\s*supercenter)\b/i, canonical: 'Walmart', category: 'Groceries' },
  { regex: /\b(uber\s*\*?\s*eats)\b/i, canonical: 'Uber Eats', category: 'Dining' },
  { regex: /\b(uber\s*\*?\s*trip|\buber\b)/i, canonical: 'Uber', category: 'Transportation' },
  { regex: /\b(doordash|dd\s*\*)/i, canonical: 'DoorDash', category: 'Dining' },
  { regex: /\b(netflix)\b/i, canonical: 'Netflix', category: 'Subscriptions' },
  { regex: /\b(spotify)\b/i, canonical: 'Spotify', category: 'Subscriptions' },
  { regex: /\b(apple\.com\/bill|apple\s*store|itunes)\b/i, canonical: 'Apple', category: 'Subscriptions' },
  { regex: /\b(delta\s*air|united\s*air|american\s*air|southwest\s*air|jetblue)\b/i, canonical: 'Airlines & Travel', category: 'Travel' },
  { regex: /\b(shell\s*oil|chevron|exxon|mobil|bp#|sunoco)\b/i, canonical: 'Gas & Fuel', category: 'Transportation' },
  { regex: /\b(equinox|planet\s*fitness|la\s*fitness|orangetheory|ymca|peloton)\b/i, canonical: 'Fitness & Gym', category: 'Health & Fitness' },
  { regex: /\b(cvs|walgreens|rite\s*aid)\b/i, canonical: 'Pharmacy', category: 'Health & Fitness' },
  { regex: /\b(comcast|xfinity|verizon|at&t|t-mobile|coned|pg&e)\b/i, canonical: 'Utilities & Telecom', category: 'Utilities' },
];

const US_STATES =
  /\s+(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|US|USA)$/i;

function titleCase(str: string): string {
  return str
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function normalizeMerchantName(
  rawName: string,
  aliases: MerchantAlias[] = []
): { storeName: string; isAmazon: boolean; suggestedCategory: string } {
  const trimmed = (rawName || '').trim();
  const isAmazon = /\b(amzn|amazon|amz\*|prime\s*video)\b/i.test(trimmed);

  // 1. Check user custom aliases first (exact substring or high fuzzy match)
  for (const alias of aliases) {
    const p = alias.pattern.toLowerCase().trim();
    if (!p) continue;
    if (trimmed.toLowerCase().includes(p)) {
      return {
        storeName: alias.canonical_name,
        isAmazon: isAmazon || alias.canonical_name.toLowerCase().includes('amazon'),
        suggestedCategory: alias.default_category || 'Uncategorized',
      };
    }
    if (compositeFuzzyScore(trimmed, alias.pattern).score >= 0.86) {
      return {
        storeName: alias.canonical_name,
        isAmazon: isAmazon || alias.canonical_name.toLowerCase().includes('amazon'),
        suggestedCategory: alias.default_category || 'Uncategorized',
      };
    }
  }

  // 2. Check known brand rules
  for (const rule of KNOWN_BRANDS) {
    if (rule.regex.test(trimmed)) {
      return {
        storeName: rule.canonical,
        isAmazon: Boolean(rule.isAmazon) || isAmazon,
        suggestedCategory: rule.category,
      };
    }
  }

  // 3. Generic descriptor cleanup
  let cleaned = trimmed
    .replace(/^(SQ\s*\*|TST\s*\*|SP\s+|PP\s*\*|PAYPAL\s*\*|APLPAY\s+|POS\s+DEBIT\s+|CHECKCARD\s+\d+\s+|PURCHASE\s+|ACH\s+)/i, '')
    .replace(/\*[A-Z0-9]{4,}\b/gi, '')
    .replace(/\b(STORE|MKT|LOC|UNIT|BRANCH)?\s*#?\d{3,}\b/gi, '')
    .replace(/\b\d{2}\/\d{2}\b/g, '')
    .replace(US_STATES, '')
    .replace(/[^a-zA-Z0-9&'\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing city words if leftover is >3 words
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length > 4) {
    cleaned = words.slice(0, 3).join(' ');
  }

  const storeName = cleaned ? titleCase(cleaned) : trimmed || 'Unknown Merchant';
  return {
    storeName,
    isAmazon,
    suggestedCategory: 'Uncategorized',
  };
}

export interface StoreMergeSuggestion {
  id: string;
  primaryStore: string;
  variants: Array<{
    storeName: string;
    count: number;
    totalSpend: number;
    similarity: number;
  }>;
  combinedCount: number;
  combinedSpend: number;
  avgSimilarity: number;
}

export function findStoreMergeSuggestions(
  txs: Array<{ store_name: string; amount: number }>
): StoreMergeSuggestion[] {
  const stats = new Map<string, { count: number; spend: number }>();
  for (const tx of txs) {
    const key = tx.store_name;
    const prev = stats.get(key) || { count: 0, spend: 0 };
    prev.count += 1;
    prev.spend += tx.amount > 0 ? tx.amount : 0;
    stats.set(key, prev);
  }

  const names = Array.from(stats.keys());
  const visited = new Set<string>();
  const suggestions: StoreMergeSuggestion[] = [];

  for (let i = 0; i < names.length; i++) {
    const a = names[i];
    if (visited.has(a)) continue;

    const cluster: Array<{ storeName: string; count: number; totalSpend: number; similarity: number }> = [
      {
        storeName: a,
        count: stats.get(a)!.count,
        totalSpend: Number(stats.get(a)!.spend.toFixed(2)),
        similarity: 1,
      },
    ];

    for (let j = i + 1; j < names.length; j++) {
      const b = names[j];
      if (visited.has(b)) continue;
      const res = compositeFuzzyScore(a, b);
      if (res.score >= 0.72) {
        cluster.push({
          storeName: b,
          count: stats.get(b)!.count,
          totalSpend: Number(stats.get(b)!.spend.toFixed(2)),
          similarity: res.score,
        });
      }
    }

    if (cluster.length > 1) {
      for (const c of cluster) visited.add(c.storeName);
      cluster.sort((x, y) => y.count - x.count || x.storeName.length - y.storeName.length);
      const primaryStore = cluster[0].storeName;
      const simOthers = cluster.slice(1).map((v) => v.similarity);
      const avgSimilarity =
        simOthers.reduce((acc, s) => acc + s, 0) / Math.max(1, simOthers.length);

      suggestions.push({
        id: `merge-${i}`,
        primaryStore,
        variants: cluster,
        combinedCount: cluster.reduce((s, v) => s + v.count, 0),
        combinedSpend: Number(cluster.reduce((s, v) => s + v.totalSpend, 0).toFixed(2)),
        avgSimilarity: Number(avgSimilarity.toFixed(3)),
      });
    }
  }

  return suggestions.sort((a, b) => b.avgSimilarity - a.avgSimilarity);
}

export interface DuplicateCandidate {
  id: string;
  txA: { id: string; date: string; amount: number; store_name: string; raw_name: string; account_name?: string };
  txB: { id: string; date: string; amount: number; store_name: string; raw_name: string; account_name?: string };
  similarity: number;
  dayDiff: number;
  amountDiff: number;
  reason: string;
}

export function findPotentialDuplicates(
  txs: Array<{
    id: string;
    date: string;
    amount: number;
    store_name: string;
    raw_name: string;
    account_name?: string;
    pending?: number;
  }>
): DuplicateCandidate[] {
  const candidates: DuplicateCandidate[] = [];
  const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      const dA = new Date(a.date).getTime();
      const dB = new Date(b.date).getTime();
      const dayDiff = Math.abs(Math.round((dB - dA) / (86400 * 1000)));
      if (dayDiff > 3) break;

      const amountDiff = Math.abs(a.amount - b.amount);
      const maxAmt = Math.max(Math.abs(a.amount), Math.abs(b.amount), 1);
      if (amountDiff > 0.05 && amountDiff / maxAmt > 0.01) continue;

      const nameSim = Math.max(
        compositeFuzzyScore(a.store_name, b.store_name).score,
        compositeFuzzyScore(a.raw_name, b.raw_name).score
      );
      if (nameSim >= 0.7) {
        const reason =
          a.pending !== b.pending
            ? 'Pending vs posted duplicate'
            : dayDiff === 0
              ? 'Same-day identical charge'
              : `Matching charge ${dayDiff}d apart`;
        candidates.push({
          id: `dup-${a.id}-${b.id}`,
          txA: a,
          txB: b,
          similarity: Number(nameSim.toFixed(3)),
          dayDiff,
          amountDiff: Number(amountDiff.toFixed(2)),
          reason,
        });
      }
    }
  }
  return candidates;
}

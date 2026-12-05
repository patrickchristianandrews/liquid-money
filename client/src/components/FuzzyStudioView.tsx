import React, { useEffect, useState, useCallback } from 'react';
import { Sparkles, GitMerge, Copy, Plus, Trash2, Search } from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type Transaction } from '../types';

interface Props {
  onDataChanged: () => void;
}

interface MergeSuggestion {
  id: string;
  primaryStore: string;
  variants: Array<{ storeName: string; count: number; totalSpend: number; similarity: number }>;
  combinedCount: number;
  combinedSpend: number;
  avgSimilarity: number;
}

interface DuplicateCandidate {
  id: string;
  txA: { id: string; date: string; amount: number; store_name: string; raw_name: string; account_name?: string };
  txB: { id: string; date: string; amount: number; store_name: string; raw_name: string; account_name?: string };
  similarity: number;
  dayDiff: number;
  amountDiff: number;
  reason: string;
}

interface AliasRule {
  id: string;
  pattern: string;
  canonical_name: string;
  default_category: string | null;
}

interface FuzzySearchMatch {
  transaction: Transaction;
  matchedField: string;
  matchedText: string;
  breakdown: {
    score: number;
    levenshtein: number;
    jaroWinkler: number;
    tokenJaccard: number;
    substringBoost: number;
  };
}

export const FuzzyStudioView: React.FC<Props> = ({ onDataChanged }) => {
  const [mergeSuggestions, setMergeSuggestions] = useState<MergeSuggestion[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [aliases, setAliases] = useState<AliasRule[]>([]);
  const [query, setQuery] = useState('strbks');
  const [minScore, setMinScore] = useState(0.45);
  const [matches, setMatches] = useState<FuzzySearchMatch[]>([]);
  const [pattern, setPattern] = useState('');
  const [canonical, setCanonical] = useState('');
  const [defaultCat, setDefaultCat] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const loadAnalysis = useCallback(async () => {
    const res = await api<{
      mergeSuggestions: MergeSuggestion[];
      potentialDuplicates: DuplicateCandidate[];
      aliases: AliasRule[];
    }>('/fuzzy/analysis');
    setMergeSuggestions(res.mergeSuggestions);
    setDuplicates(res.potentialDuplicates);
    setAliases(res.aliases);
  }, []);

  const runSearch = useCallback(async () => {
    if (!query.trim()) {
      setMatches([]);
      return;
    }
    const res = await api<{ matches: FuzzySearchMatch[] }>(
      `/fuzzy/search?q=${encodeURIComponent(query.trim())}&minScore=${minScore}`
    );
    setMatches(res.matches);
  }, [query, minScore]);

  useEffect(() => {
    loadAnalysis();
  }, [loadAnalysis]);

  useEffect(() => {
    const t = setTimeout(runSearch, 180);
    return () => clearTimeout(t);
  }, [runSearch]);

  const handleMerge = async (s: MergeSuggestion) => {
    const sources = s.variants.map((v) => v.storeName).filter((n) => n !== s.primaryStore);
    const res = await api<{ updatedRows: number }>('/stores/merge', {
      method: 'POST',
      body: JSON.stringify({ targetStore: s.primaryStore, sourceStores: sources, saveAlias: true }),
    });
    setNotice(`Merged ${sources.join(', ')} into "${s.primaryStore}" (${res.updatedRows} transactions updated + alias rule saved).`);
    await loadAnalysis();
    onDataChanged();
  };

  const handleDeleteDup = async (txId: string) => {
    await api(`/transactions/${txId}`, { method: 'DELETE' });
    setNotice('Removed duplicate transaction.');
    await loadAnalysis();
    onDataChanged();
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pattern.trim() || !canonical.trim()) return;
    const res = await api<{ applied: number }>('/fuzzy/aliases', {
      method: 'POST',
      body: JSON.stringify({
        pattern: pattern.trim(),
        canonical_name: canonical.trim(),
        default_category: defaultCat.trim() || undefined,
      }),
    });
    setNotice(`Saved alias rule "${pattern}" → "${canonical}" (updated ${res.applied} existing transactions).`);
    setPattern('');
    setCanonical('');
    setDefaultCat('');
    await loadAnalysis();
    onDataChanged();
  };

  const handleDeleteAlias = async (id: string) => {
    await api(`/fuzzy/aliases/${id}`, { method: 'DELETE' });
    await loadAnalysis();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Fuzzy Matching Studio</h1>
          <p className="page-subtitle">
            Multi-algorithm matching (Levenshtein + Jaro-Winkler + Token Jaccard + Subsequence) to
            search messy bank descriptors, merge store variants, and catch duplicate charges.
          </p>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      {/* Interactive Fuzzy Search Playground */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <Sparkles size={16} color="#06b6d4" /> Interactive Fuzzy Transaction & Item Matcher
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
            <span style={{ color: 'var(--text-muted)' }}>Threshold: {Math.round(minScore * 100)}%</span>
            <input
              type="range"
              min="0.3"
              max="0.9"
              step="0.05"
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div style={{ position: 'relative', flex: '1 1 280px' }}>
            <Search
              size={15}
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 34 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='Try typos like "strbks", "whol fods", "swetgrn", or Amazon items like "headphons"...'
            />
          </div>
          {['strbks', 'whol fods', 'joes piza', 'headphons', 'amzon'].map((ex) => (
            <button key={ex} type="button" className="btn btn-sm" onClick={() => setQuery(ex)}>
              Try "{ex}"
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Score</th>
                <th>Matched Via</th>
                <th>Store & Card</th>
                <th>Algorithm Breakdown</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {matches.slice(0, 12).map((m) => (
                <tr key={m.transaction.id}>
                  <td>
                    <span className="pill pill-fuzzy mono">
                      {Math.round(m.breakdown.score * 100)}%
                    </span>
                  </td>
                  <td>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{m.matchedField}</div>
                    <strong style={{ fontSize: 13 }}>{m.matchedText}</strong>
                  </td>
                  <td>
                    <div>{m.transaction.store_name}</div>
                    <span className="account-tag" style={{ marginTop: 4, fontSize: 11 }}>
                      <span
                        className="account-dot"
                        style={{ background: m.transaction.account_color }}
                      />
                      {m.transaction.account_name}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    JW {Math.round(m.breakdown.jaroWinkler * 100)}% · Lev{' '}
                    {Math.round(m.breakdown.levenshtein * 100)}% · Jac{' '}
                    {Math.round(m.breakdown.tokenJaccard * 100)}%
                    {m.breakdown.substringBoost > 0
                      ? ` · Sub ${Math.round(m.breakdown.substringBoost * 100)}%`
                      : ''}
                  </td>
                  <td
                    className={`mono ${m.transaction.direction === 'credit' ? 'amount-credit' : 'amount-debit'}`}
                    style={{ textAlign: 'right' }}
                  >
                    {m.transaction.direction === 'credit'
                      ? `+${fmtMoney(m.transaction.amount)}`
                      : `-${fmtMoney(m.transaction.amount)}`}
                  </td>
                </tr>
              ))}
              {matches.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                    No fuzzy matches above {Math.round(minScore * 100)}% threshold.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Store Merge Suggestions */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <GitMerge size={16} color="#10b981" /> Auto-Detected Store Merge Suggestions (
              {mergeSuggestions.length})
            </div>
          </div>

          {mergeSuggestions.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              All store names are clean and consolidated — no fuzzy duplicates detected!
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {mergeSuggestions.map((s) => (
                <div
                  key={s.id}
                  style={{
                    padding: 14,
                    borderRadius: 11,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 8,
                    }}
                  >
                    <div>
                      <strong>Merge into "{s.primaryStore}"</strong>
                      <span className="pill pill-fuzzy" style={{ marginLeft: 8 }}>
                        {Math.round(s.avgSimilarity * 100)}% similar
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-emerald btn-sm"
                      onClick={() => handleMerge(s)}
                    >
                      <GitMerge size={13} /> Merge & Save Rule
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {s.variants.map((v) => (
                      <span key={v.storeName} className="pill pill-debit">
                        {v.storeName} ({v.count} tx · {fmtMoney(v.totalSpend)})
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Potential Duplicate Detector */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Copy size={16} color="#f59e0b" /> Potential Duplicate Charges ({duplicates.length})
            </div>
          </div>

          {duplicates.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No duplicate or pending-vs-posted charge collisions detected.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {duplicates.map((d) => (
                <div
                  key={d.id}
                  style={{
                    padding: 14,
                    borderRadius: 11,
                    background: 'var(--bg-subtle)',
                    border: '1px solid rgba(245, 158, 11, 0.28)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 8,
                    }}
                  >
                    <span className="pill pill-amazon">{d.reason}</span>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {Math.round(d.similarity * 100)}% match
                    </span>
                  </div>
                  {[d.txA, d.txB].map((t) => (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 0',
                        borderTop: '1px solid var(--border)',
                        fontSize: 12.5,
                      }}
                    >
                      <div>
                        <span className="mono" style={{ color: 'var(--text-muted)', marginRight: 8 }}>
                          {t.date}
                        </span>
                        <strong>{t.raw_name}</strong>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="mono">{fmtMoney(t.amount)}</span>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteDup(t.id)}
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Custom Merchant Normalization Rules */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">Custom Store Alias Rules ({aliases.length})</div>
          </div>

          <form
            onSubmit={handleAddAlias}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}
          >
            <input
              className="input"
              style={{ flex: '1 1 200px' }}
              placeholder="Raw bank pattern (e.g., TST* SWEETGRN)"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              required
            />
            <input
              className="input"
              style={{ flex: '1 1 180px' }}
              placeholder="Canonical Store Name (e.g., Sweetgreen)"
              value={canonical}
              onChange={(e) => setCanonical(e.target.value)}
              required
            />
            <input
              className="input"
              style={{ flex: '1 1 150px' }}
              placeholder="Default Category (optional)"
              value={defaultCat}
              onChange={(e) => setDefaultCat(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              <Plus size={14} /> Add & Apply Rule
            </button>
          </form>

          {aliases.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {aliases.map((a) => (
                <span key={a.id} className="account-tag" style={{ gap: 8 }}>
                  <span className="mono" style={{ color: 'var(--text-muted)' }}>
                    "{a.pattern}"
                  </span>
                  → <strong>{a.canonical_name}</strong>
                  {a.default_category && (
                    <span style={{ color: '#818cf8' }}>({a.default_category})</span>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 2 }}
                    onClick={() => handleDeleteAlias(a.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

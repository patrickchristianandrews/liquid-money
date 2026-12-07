import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Gauge,
  ExternalLink,
  Plus,
  Trash2,
  ShieldCheck,
  TrendingUp,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface ScoreRow {
  id: string;
  score: number;
  bureau: string;
  model: string;
  source: string | null;
  recorded_date: string;
  notes: string | null;
}

interface CompanyProgress {
  key: string;
  name: string;
  bureau: string;
  model: string;
  latestScore: number;
  latestDate: string;
  firstScore: number;
  firstDate: string;
  deltaFromFirst: number;
  deltaFromPrev: number | null;
  high: number;
  low: number;
  count: number;
  history: Array<{ id: string; date: string; score: number; model: string; source: string | null }>;
}

interface CreditScorePayload {
  averageScore: number | null;
  tier: { label: string; color: string };
  latestByBureau: Record<string, ScoreRow>;
  scores: ScoreRow[];
  history: Array<{ date: string; score: number }>;
  historyByBureau?: Record<
    string,
    Array<{ id: string; date: string; score: number; model: string; source: string | null }>
  >;
  companies?: CompanyProgress[];
  overallUtilization: number;
  totalCreditLimit: number;
  creditCardDebt: number;
  tips: Array<{ title: string; detail: string; estImpact: string }>;
}

const FREE_PORTALS = [
  {
    name: 'Experian Free (FICO 8)',
    sourceName: 'Experian Free',
    bureau: 'Experian',
    model: 'FICO 8',
    url: 'https://www.experian.com/consumer-products/free-credit-report.html',
    note: 'Free real FICO Score 8 — no credit card required',
  },
  {
    name: 'Credit Karma (TransUnion)',
    sourceName: 'Credit Karma',
    bureau: 'TransUnion',
    model: 'VantageScore 3.0',
    url: 'https://www.creditkarma.com/',
    note: 'Free weekly TransUnion & Equifax VantageScore 3.0',
  },
  {
    name: 'myEquifax Free',
    sourceName: 'myEquifax Free',
    bureau: 'Equifax',
    model: 'VantageScore 3.0',
    url: 'https://my.equifax.com/',
    note: 'Direct Equifax reports & free VantageScore',
  },
  {
    name: 'AnnualCreditReport.com',
    sourceName: 'AnnualCreditReport.com',
    bureau: 'Experian',
    model: 'FICO 8',
    url: 'https://www.annualcreditreport.com/',
    note: 'Official federally authorized free weekly 3-bureau reports',
  },
  {
    name: 'Chase Credit Journey',
    sourceName: 'Chase Credit Journey',
    bureau: 'Experian',
    model: 'VantageScore 3.0',
    url: 'https://www.chase.com/personal/credit-cards/free-credit-score',
    note: 'Free for anyone (no Chase card needed)',
  },
  {
    name: 'Capital One CreditWise',
    sourceName: 'Capital One CreditWise',
    bureau: 'TransUnion',
    model: 'VantageScore 3.0',
    url: 'https://www.capitalone.com/creditwise/',
    note: 'Free for anyone (no Capital One card needed)',
  },
  {
    name: 'Discover Credit Scorecard',
    sourceName: 'Discover Credit Scorecard',
    bureau: 'Experian',
    model: 'FICO 8',
    url: 'https://www.discover.com/free-credit-score/',
    note: 'Free FICO 8 score',
  },
  {
    name: 'Amex MyCredit Guide',
    sourceName: 'Amex MyCredit Guide',
    bureau: 'TransUnion',
    model: 'VantageScore 3.0',
    url: 'https://www.americanexpress.com/en-us/credit-cards/features-benefits/free-credit-score/',
    note: 'Free for anyone',
  },
];

type PopupState =
  | { kind: 'average' }
  | { kind: 'bureau'; bureau: string }
  | { kind: 'company'; companyKey: string }
  | { kind: 'tip'; tip: { title: string; detail: string; estImpact: string } }
  | null;

function renderScoreChart(points: Array<{ date: string; score: number }>, color = '#10b981') {
  if (points.length < 2) return null;
  const w = 520;
  const h = 165;
  const padL = 42;
  const padR = 22;
  const padT = 22;
  const padB = 26;
  const vals = points.map((x) => x.score);
  const min = Math.max(300, Math.floor((Math.min(...vals) - 20) / 10) * 10);
  const max = Math.min(850, Math.ceil((Math.max(...vals) + 20) / 10) * 10);
  const span = Math.max(10, max - min);
  const pts = points.map((p, i) => ({
    ...p,
    x: padL + (i / (points.length - 1)) * (w - padL - padR),
    y: h - padB - ((p.score - min) / span) * (h - padT - padB),
  }));
  const line = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const mid = Math.round((min + max) / 2);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 155 }}>
      {[max, mid, min].map((tick) => {
        const y = h - padB - ((tick - min) / span) * (h - padT - padB);
        return (
          <g key={tick}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(148,163,184,0.14)" strokeDasharray="3 3" />
            <text x={padL - 7} y={y + 4} textAnchor="end" fill="#64748b" fontSize="10.5">
              {tick}
            </text>
          </g>
        );
      })}
      <polyline points={line} fill="none" stroke={color} strokeWidth="2.8" strokeLinejoin="round" />
      {pts.map((p, idx) => {
        const showLabel =
          pts.length <= 7 || idx === 0 || idx === pts.length - 1 || idx % Math.ceil(pts.length / 6) === 0;
        return (
          <g key={`${p.date}-${idx}`}>
            <circle cx={p.x} cy={p.y} r="4.2" fill={color} stroke="#0b0f17" strokeWidth="2" />
            {showLabel && (
              <>
                <text x={p.x} y={p.y - 9} textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="600">
                  {p.score}
                </text>
                <text x={p.x} y={h - 6} textAnchor="middle" fill="#94a3b8" fontSize="10">
                  {p.date.slice(0, 7)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export const CreditScoreView: React.FC = () => {
  const [data, setData] = useState<CreditScorePayload | null>(null);
  const [score, setScore] = useState('');
  const [bureau, setBureau] = useState('Experian');
  const [model, setModel] = useState('FICO 8');
  const [sourceChoice, setSourceChoice] = useState('Experian Free');
  const [customSource, setCustomSource] = useState('');
  const [recordedDate, setRecordedDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [chartFilter, setChartFilter] = useState<string>('__all__');
  const [popup, setPopup] = useState<PopupState>(null);

  // Quick-add form inside any Company/Bureau detail popup
  const [quickScore, setQuickScore] = useState('');
  const [quickDate, setQuickDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickNotes, setQuickNotes] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api<CreditScorePayload>('/credit-scores');
    setData(res);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const companyOptions = useMemo(() => {
    const set = new Set<string>(FREE_PORTALS.map((p) => p.sourceName));
    for (const c of data?.companies || []) set.add(c.name);
    for (const s of data?.scores || []) {
      if (s.source?.trim()) set.add(s.source.trim());
    }
    return Array.from(set);
  }, [data]);

  const handleSourceDropdownChange = (val: string) => {
    setSourceChoice(val);
    const portal = FREE_PORTALS.find((p) => p.sourceName === val);
    if (portal) {
      setBureau(portal.bureau);
      setModel(portal.model);
      return;
    }
    const existingComp = data?.companies?.find((c) => c.name === val);
    if (existingComp) {
      setBureau(existingComp.bureau);
      setModel(existingComp.model);
    }
  };

  const submitScore = async (params: {
    scoreVal: number;
    bureauVal: string;
    modelVal: string;
    sourceVal: string;
    dateVal: string;
    notesVal?: string;
  }) => {
    setError(null);
    setNotice(null);
    await api('/credit-scores', {
      method: 'POST',
      body: JSON.stringify({
        score: params.scoreVal,
        bureau: params.bureauVal,
        model: params.modelVal,
        source: params.sourceVal.trim() || params.bureauVal,
        recorded_date: params.dateVal,
        notes: params.notesVal?.trim() || null,
      }),
    });
    setNotice(
      `Logged ${params.sourceVal || params.bureauVal} (${params.bureauVal} · ${params.modelVal}): ${params.scoreVal} on ${params.dateVal}.`
    );
    await load();
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const resolvedSource =
        sourceChoice === '__custom__' ? customSource.trim() || bureau : sourceChoice;
      await submitScore({
        scoreVal: Number(score),
        bureauVal: bureau,
        modelVal: model,
        sourceVal: resolvedSource,
        dateVal: recordedDate,
        notesVal: notes,
      });
      setScore('');
      setNotes('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleQuickAddInPopup = async (
    e: React.FormEvent,
    defaults: { bureau: string; model: string; source: string }
  ) => {
    e.preventDefault();
    try {
      await submitScore({
        scoreVal: Number(quickScore),
        bureauVal: defaults.bureau,
        modelVal: defaults.model,
        sourceVal: defaults.source,
        dateVal: quickDate,
        notesVal: quickNotes,
      });
      setQuickScore('');
      setQuickNotes('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    await api(`/credit-scores/${id}`, { method: 'DELETE' });
    await load();
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Loading credit score hub...</div>;

  const bureaus = ['Experian', 'TransUnion', 'Equifax'];
  const companies = data.companies || [];

  // Build selected trend chart series
  const activeChartPoints = (() => {
    if (chartFilter === '__all__') return data.history;
    if (chartFilter.startsWith('bureau:')) {
      const b = chartFilter.slice('bureau:'.length);
      return (data.historyByBureau?.[b] || []).map((x) => ({ date: x.date, score: x.score }));
    }
    if (chartFilter.startsWith('company:')) {
      const key = chartFilter.slice('company:'.length);
      const comp = companies.find((c) => c.key === key);
      return (comp?.history || []).map((x) => ({ date: x.date, score: x.score }));
    }
    return data.history;
  })();

  const gaugePct = data.averageScore
    ? Math.max(0, Math.min(100, ((data.averageScore - 300) / 550) * 100))
    : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Free 3-Bureau Credit Score Hub</h2>
          <p className="page-subtitle">
            Track scores over time for the same company or bureau — click any block to view its full
            history chart and log a new score to track your progress.
          </p>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* Privacy Explainer Banner */}
      <div className="alert-banner alert-violet" style={{ marginBottom: 18 }}>
        <ShieldCheck size={16} />
        <span>
          <strong>Why Liquid Money never asks for your SSN:</strong> Grab your{' '}
          <strong>100% free soft-pull score</strong> from any portal below and log scores over time
          for the same company — your SSN stays completely out of the app while Liquid Money tracks
          your progress and credit utilization boosters privately.
        </span>
      </div>

      {/* Top 3-Bureau + Average Clickable KPI Strip */}
      <div className="kpi-grid">
        <div
          className="kpi-card clickable-block"
          onClick={() => setPopup({ kind: 'average' })}
          title="Click to view 3-bureau breakdown"
        >
          <div className="kpi-label">
            <span>3-Bureau Average</span>
            <Gauge size={15} color={data.tier.color} />
          </div>
          <div className="kpi-value mono" style={{ color: data.tier.color }}>
            {data.averageScore ?? '—'}
          </div>
          <div className="bar-track" style={{ height: 6, marginTop: 8 }}>
            <div
              className="bar-fill"
              style={{
                width: `${gaugePct}%`,
                background: 'linear-gradient(90deg, #f43f5e, #f59e0b, #10b981)',
              }}
            />
          </div>
          <div className="kpi-sub" style={{ color: data.tier.color, fontWeight: 600 }}>
            {data.tier.label} · Click for details
          </div>
        </div>

        {bureaus.map((b) => {
          const row = data.latestByBureau[b];
          const bHist = data.historyByBureau?.[b] || [];
          const delta = bHist.length >= 2 ? bHist[bHist.length - 1].score - bHist[0].score : null;
          return (
            <div
              key={b}
              className="kpi-card clickable-block"
              onClick={() => {
                setQuickDate(new Date().toISOString().slice(0, 10));
                setQuickScore('');
                setPopup({ kind: 'bureau', bureau: b });
              }}
              title={`Click to view ${b} progress over time & log another score`}
            >
              <div className="kpi-label">
                <span>{b}</span>
                <span className="pill pill-debit" style={{ fontSize: 10.5 }}>
                  {row?.model || 'Not logged'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <div className="kpi-value mono" style={{ color: row ? '#f8fafc' : 'var(--text-dim)' }}>
                  {row ? row.score : '—'}
                </div>
                {delta !== null && (
                  <span
                    className={`pill ${delta >= 0 ? 'pill-credit' : 'pill-debit'} mono`}
                    style={{ fontSize: 11 }}
                  >
                    {delta >= 0 ? `+${delta}` : delta} pts
                  </span>
                )}
              </div>
              <div className="kpi-sub">
                {row
                  ? `${bHist.length} entry${bHist.length === 1 ? '' : 's'} · Latest ${row.recorded_date} · Click to track`
                  : 'Click to log your first score'}
              </div>
            </div>
          );
        })}
      </div>

      {/* Company-by-Company Progress Over Time Strip */}
      {companies.length > 0 && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <div className="card-title">
              <TrendingUp size={16} color="#10b981" /> Progress Over Time by Company / Source
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Click any company block to see its chart &amp; log a new score for that same company
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(225px, 1fr))', gap: 10 }}>
            {companies.map((c) => (
              <div
                key={c.key}
                className="clickable-block"
                onClick={() => {
                  setQuickDate(new Date().toISOString().slice(0, 10));
                  setQuickScore('');
                  setPopup({ kind: 'company', companyKey: c.key });
                }}
                style={{
                  padding: 13,
                  borderRadius: 11,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <strong style={{ fontSize: 13.5 }}>{c.name}</strong>
                  <span className="pill pill-fuzzy" style={{ fontSize: 10.5 }}>
                    {c.bureau}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4 }}>
                  <span className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
                    {c.latestScore}
                  </span>
                  {c.count >= 2 && (
                    <span
                      className={`pill mono ${c.deltaFromFirst >= 0 ? 'pill-credit' : 'pill-debit'}`}
                      style={{ fontSize: 11 }}
                    >
                      {c.deltaFromFirst >= 0 ? `+${c.deltaFromFirst}` : c.deltaFromFirst} pts overall
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {c.count} score{c.count === 1 ? '' : 's'} · {c.firstDate === c.latestDate ? c.latestDate : `${c.firstDate} → ${c.latestDate}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="dashboard-grid">
        {/* 1. Quick-Log Score Form (Supports Same Company Over Time via Dropdown!) + Trend Chart */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Plus size={16} color="#6366f1" /> Log a Credit Score (Track Progress Over Time)
            </div>
          </div>
          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 11, marginBottom: 16 }}>
            <div className="form-grid">
              <div className="field">
                <label>Company / Source (Pick Same Company to Track Progress)</label>
                <select
                  className="select"
                  value={sourceChoice}
                  onChange={(e) => handleSourceDropdownChange(e.target.value)}
                >
                  {companyOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value="__custom__">+ Other Company / Bank App...</option>
                </select>
              </div>
              <div className="field">
                <label>Credit Score (300–850)</label>
                <input
                  type="number"
                  min="300"
                  max="850"
                  className="input mono"
                  placeholder="e.g., 752"
                  value={score}
                  onChange={(e) => setScore(e.target.value)}
                  required
                />
              </div>
            </div>

            {sourceChoice === '__custom__' && (
              <div className="field">
                <label>Company Name</label>
                <input
                  className="input"
                  placeholder="e.g., Wells Fargo FICO, SoFi, Navy Federal"
                  value={customSource}
                  onChange={(e) => setCustomSource(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>Bureau</label>
                <select className="select" value={bureau} onChange={(e) => setBureau(e.target.value)}>
                  <option value="Experian">Experian</option>
                  <option value="TransUnion">TransUnion</option>
                  <option value="Equifax">Equifax</option>
                </select>
              </div>
              <div className="field">
                <label>Scoring Model</label>
                <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="FICO 8">FICO Score 8</option>
                  <option value="VantageScore 3.0">VantageScore 3.0</option>
                  <option value="FICO 9">FICO Score 9</option>
                  <option value="FICO 10T">FICO 10T</option>
                </select>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Date Checked (Pick Past Dates to Add History)</label>
                <input
                  type="date"
                  className="input"
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Note (optional)</label>
                <input
                  className="input"
                  placeholder="e.g., Paid off Chase card"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
              <Plus size={14} /> Save Score to History
            </button>
          </form>

          <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <TrendingUp size={14} color="#10b981" /> Score Progress Chart
              </div>
              <select
                className="select"
                style={{ fontSize: 12, padding: '4px 8px', maxWidth: 230 }}
                value={chartFilter}
                onChange={(e) => setChartFilter(e.target.value)}
              >
                <option value="__all__">All Bureaus Combined</option>
                {bureaus.map((b) => (
                  <option key={b} value={`bureau:${b}`}>
                    Bureau: {b}
                  </option>
                ))}
                {companies.map((c) => (
                  <option key={c.key} value={`company:${c.key}`}>
                    Company: {c.name} ({c.bureau})
                  </option>
                ))}
              </select>
            </div>
            {renderScoreChart(activeChartPoints) || (
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0 }}>
                Log 2 or more scores on different dates for the same company or bureau to see your
                progress line chart here.
              </p>
            )}
          </div>
        </div>

        {/* 2. Direct Free Credit Score Portals */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ExternalLink size={16} color="#10b981" /> Pull Free Credit Scores (Soft Pull Only)
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: 9 }}>
            {FREE_PORTALS.map((p) => (
              <a
                key={p.name}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="clickable-block"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  textDecoration: 'none',
                  color: 'var(--text)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
                  <span>{p.name}</span>
                  <ExternalLink size={12} color="#818cf8" />
                </div>
                <div style={{ fontSize: 11.5, color: '#34d399' }}>{p.bureau}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{p.note}</div>
              </a>
            ))}
          </div>
        </div>

        {/* 3. Live Utilization-Based Score Boost Tips */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <Sparkles size={16} color="#f59e0b" /> How to Boost Your Score Based on Your Live Credit Cards
            </div>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Current Utilization: {data.overallUtilization}% ({fmtMoney(data.creditCardDebt)} /{' '}
              {fmtMoney(data.totalCreditLimit)})
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 12 }}>
            {data.tips.map((t, i) => (
              <div
                key={i}
                className="clickable-block"
                onClick={() => setPopup({ kind: 'tip', tip: t })}
                style={{
                  padding: 13,
                  borderRadius: 11,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5, gap: 6 }}>
                  <strong style={{ fontSize: 13.5 }}>{t.title}</strong>
                  <span className="pill pill-credit mono">{t.estImpact}</span>
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0 }}>{t.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Full Credit Score History Table */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">All Logged Credit Scores ({data.scores.length})</div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Company / Source</th>
                  <th>Bureau</th>
                  <th>Model</th>
                  <th style={{ textAlign: 'right' }}>Score</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {data.scores.map((s) => (
                  <tr
                    key={s.id}
                    className="clickable-row"
                    onClick={() => {
                      const compName = (s.source && s.source.trim()) || s.bureau;
                      const key = `${compName.toLowerCase()}::${s.bureau.toLowerCase()}`;
                      setQuickDate(new Date().toISOString().slice(0, 10));
                      setQuickScore('');
                      setPopup({ kind: 'company', companyKey: key });
                    }}
                  >
                    <td className="mono" style={{ fontSize: 12.5 }}>{s.recorded_date}</td>
                    <td>
                      <strong>{s.source || s.bureau}</strong>
                      {s.notes && <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{s.notes}</div>}
                    </td>
                    <td>{s.bureau}</td>
                    <td style={{ color: 'var(--text-muted)' }}>{s.model}</td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: '#34d399' }}>
                      {s.score}
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title="Delete score entry"
                        onClick={() => handleDelete(s.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
                {data.scores.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                      No credit scores logged yet — pull a free score above and log it here to start tracking progress!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* CLICKABLE BLOCK DETAIL POPUP MODAL */}
      {popup && (
        <div className="modal-backdrop" onClick={() => setPopup(null)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>
                {popup.kind === 'average'
                  ? '3-Bureau Credit Score Breakdown'
                  : popup.kind === 'bureau'
                    ? `${popup.bureau} — Progress Over Time`
                    : popup.kind === 'company'
                      ? `${companies.find((c) => c.key === popup.companyKey)?.name || 'Company'} — Progress Over Time`
                      : popup.tip.title}
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPopup(null)}>
                <X size={16} />
              </button>
            </div>

            {popup.kind === 'average' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {bureaus.map((b) => {
                    const row = data.latestByBureau[b];
                    return (
                      <div key={b} style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{b}</div>
                        <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>
                          {row ? row.score : '—'}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{row?.recorded_date || 'Not logged'}</div>
                      </div>
                    );
                  })}
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', fontSize: 12.5, lineHeight: 1.55 }}>
                  <strong>Score Tiers:</strong> 800–850 Exceptional · 740–799 Very Good · 670–739 Good · 580–669 Fair · 300–579 Needs Work.
                  <br />
                  <strong>Your Live Credit Utilization:</strong> {data.overallUtilization}% ({fmtMoney(data.creditCardDebt)} / {fmtMoney(data.totalCreditLimit)})
                </div>
                {renderScoreChart(data.history)}
              </div>
            )}

            {popup.kind === 'tip' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span className="pill pill-credit mono" style={{ alignSelf: 'flex-start' }}>
                  Estimated Impact: {popup.tip.estImpact}
                </span>
                <p style={{ fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6, margin: 0 }}>
                  {popup.tip.detail}
                </p>
              </div>
            )}

            {(popup.kind === 'bureau' || popup.kind === 'company') && (() => {
              const comp =
                popup.kind === 'company'
                  ? companies.find((c) => c.key === popup.companyKey)
                  : null;
              const targetBureau = comp ? comp.bureau : popup.kind === 'bureau' ? popup.bureau : 'Experian';
              const targetSource = comp ? comp.name : targetBureau;
              const targetModel = comp ? comp.model : data.latestByBureau[targetBureau]?.model || 'FICO 8';
              const hist = comp
                ? comp.history
                : data.historyByBureau?.[targetBureau] || [];
              const first = hist[0];
              const latest = hist[hist.length - 1];
              const delta = hist.length >= 2 ? latest.score - first.score : null;

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Latest Score</div>
                      <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: '#34d399' }}>
                        {latest ? latest.score : '—'}
                      </div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Total Progress</div>
                      <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: delta !== null && delta < 0 ? '#fda4af' : '#38bdf8' }}>
                        {delta !== null ? `${delta >= 0 ? '+' : ''}${delta} pts` : 'Log 2+'}
                      </div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>High / Low</div>
                      <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>
                        {hist.length > 0
                          ? `${Math.max(...hist.map((h) => h.score))} / ${Math.min(...hist.map((h) => h.score))}`
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {renderScoreChart(hist.map((h) => ({ date: h.date, score: h.score })))}

                  {/* Quick-Add Another Score for THIS Same Company / Bureau */}
                  <form
                    onSubmit={(e) =>
                      handleQuickAddInPopup(e, {
                        bureau: targetBureau,
                        model: targetModel,
                        source: targetSource,
                      })
                    }
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'rgba(99, 102, 241, 0.08)',
                      border: '1px solid rgba(99, 102, 241, 0.28)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13 }}>
                      + Add Another Score for {targetSource} ({targetBureau})
                    </strong>
                    <div className="form-grid">
                      <input
                        type="number"
                        min="300"
                        max="850"
                        className="input mono"
                        placeholder="New score (300–850)"
                        value={quickScore}
                        onChange={(e) => setQuickScore(e.target.value)}
                        required
                      />
                      <input
                        type="date"
                        className="input"
                        value={quickDate}
                        onChange={(e) => setQuickDate(e.target.value)}
                        required
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        style={{ flex: '1 1 180px' }}
                        placeholder="Optional note (e.g., After paying down balance)"
                        value={quickNotes}
                        onChange={(e) => setQuickNotes(e.target.value)}
                      />
                      <button type="submit" className="btn btn-emerald btn-sm">
                        <Plus size={13} /> Add Score
                      </button>
                    </div>
                  </form>

                  {/* Historical Entries List */}
                  {hist.length > 0 && (
                    <div className="table-wrap" style={{ maxHeight: 200, overflowY: 'auto' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Model</th>
                            <th style={{ textAlign: 'right' }}>Score</th>
                            <th style={{ width: 40 }}></th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...hist].reverse().map((h) => (
                            <tr key={h.id}>
                              <td className="mono" style={{ fontSize: 12.5 }}>{h.date}</td>
                              <td style={{ color: 'var(--text-muted)' }}>{h.model}</td>
                              <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: '#34d399' }}>
                                {h.score}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => handleDelete(h.id)}
                                  title="Delete entry"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};

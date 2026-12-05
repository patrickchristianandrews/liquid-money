import React, { useEffect, useState, useCallback } from 'react';
import {
  Gauge,
  ExternalLink,
  Plus,
  Trash2,
  ShieldCheck,
  TrendingUp,
  Sparkles,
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

interface CreditScorePayload {
  averageScore: number | null;
  tier: { label: string; color: string };
  latestByBureau: Record<string, ScoreRow>;
  scores: ScoreRow[];
  history: Array<{ date: string; score: number }>;
  overallUtilization: number;
  totalCreditLimit: number;
  creditCardDebt: number;
  tips: Array<{ title: string; detail: string; estImpact: string }>;
}

const FREE_PORTALS = [
  {
    name: 'Experian Free (FICO 8)',
    bureau: 'Experian',
    url: 'https://www.experian.com/consumer-products/free-credit-report.html',
    note: 'Free real FICO Score 8 — no credit card required',
  },
  {
    name: 'Credit Karma',
    bureau: 'TransUnion & Equifax',
    url: 'https://www.creditkarma.com/',
    note: 'Free weekly TransUnion & Equifax VantageScore 3.0',
  },
  {
    name: 'myEquifax Free',
    bureau: 'Equifax',
    url: 'https://my.equifax.com/',
    note: 'Direct Equifax reports & free VantageScore',
  },
  {
    name: 'AnnualCreditReport.com',
    bureau: 'All 3 Bureaus',
    url: 'https://www.annualcreditreport.com/',
    note: 'Official federally authorized free weekly 3-bureau reports',
  },
  {
    name: 'Chase Credit Journey',
    bureau: 'Experian',
    url: 'https://www.chase.com/personal/credit-cards/free-credit-score',
    note: 'Free for anyone (no Chase card needed)',
  },
  {
    name: 'Capital One CreditWise',
    bureau: 'TransUnion',
    url: 'https://www.capitalone.com/creditwise/',
    note: 'Free for anyone (no Capital One card needed)',
  },
  {
    name: 'Discover Credit Scorecard',
    bureau: 'Experian FICO',
    url: 'https://www.discover.com/free-credit-score/',
    note: 'Free FICO 8 score',
  },
  {
    name: 'Amex MyCredit Guide',
    bureau: 'TransUnion',
    url: 'https://www.americanexpress.com/en-us/credit-cards/features-benefits/free-credit-score/',
    note: 'Free for anyone',
  },
];

export const CreditScoreView: React.FC = () => {
  const [data, setData] = useState<CreditScorePayload | null>(null);
  const [score, setScore] = useState('');
  const [bureau, setBureau] = useState('Experian');
  const [model, setModel] = useState('FICO 8');
  const [source, setSource] = useState('Experian Free');
  const [recordedDate, setRecordedDate] = useState(new Date().toISOString().slice(0, 10));
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api<CreditScorePayload>('/credit-scores');
    setData(res);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api('/credit-scores', {
        method: 'POST',
        body: JSON.stringify({
          score: Number(score),
          bureau,
          model,
          source: source.trim() || null,
          recorded_date: recordedDate,
        }),
      });
      setScore('');
      setNotice(`Logged ${bureau} ${model} score (${score}) privately inside your local vault.`);
      await load();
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

  // Score Trend SVG
  const chart = (() => {
    if (data.history.length < 2) return null;
    const w = 520;
    const h = 155;
    const padX = 28;
    const padY = 18;
    const vals = data.history.map((x) => x.score);
    const min = Math.max(300, Math.min(...vals) - 25);
    const max = Math.min(850, Math.max(...vals) + 25);
    const span = Math.max(10, max - min);
    const pts = data.history.map((p, i) => ({
      ...p,
      x: padX + (i / (data.history.length - 1)) * (w - padX * 2),
      y: h - padY - ((p.score - min) / span) * (h - padY * 2),
    }));
    const line = pts.map((p) => `${p.x},${p.y}`).join(' ');
    return { w, h, pts, line };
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
            Pull your free official scores (soft pull — zero credit impact, zero SSN stored in
            VaultLedger), track all 3 bureaus over time, and see how card utilization impacts your
            score.
          </p>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* Privacy Explainer Banner */}
      <div className="alert-banner alert-violet" style={{ marginBottom: 18 }}>
        <ShieldCheck size={16} />
        <span>
          <strong>Why VaultLedger never asks for your SSN:</strong> Experian, TransUnion, and
          Equifax require SSNs &amp; commercial contracts for direct bureau APIs. Instead, grab your{' '}
          <strong>100% free soft-pull score</strong> from any official portal below and log it here
          — your SSN stays completely out of the app while VaultLedger tracks your 3-bureau trend
          and card-utilization score boosters privately.
        </span>
      </div>

      {/* Top 3-Bureau + Average KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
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
            {data.tier.label} (300–850 scale)
          </div>
        </div>

        {bureaus.map((b) => {
          const row = data.latestByBureau[b];
          return (
            <div key={b} className="kpi-card">
              <div className="kpi-label">
                <span>{b}</span>
                <span className="pill pill-debit" style={{ fontSize: 10.5 }}>
                  {row?.model || 'Not logged'}
                </span>
              </div>
              <div className="kpi-value mono" style={{ color: row ? '#f8fafc' : 'var(--text-dim)' }}>
                {row ? row.score : '—'}
              </div>
              <div className="kpi-sub">
                {row ? `${row.recorded_date} · ${row.source || 'Manual'}` : 'Click a free portal below'}
              </div>
            </div>
          );
        })}
      </div>

      <div className="dashboard-grid">
        {/* 1. Direct Free Credit Score Portals */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ExternalLink size={16} color="#10b981" /> Pull Free Credit Scores (Soft Pull Only)
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 9 }}>
            {FREE_PORTALS.map((p) => (
              <a
                key={p.name}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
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

        {/* 2. Quick-Log Score Form + Trend Chart */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Plus size={16} color="#6366f1" /> Log Your Latest Free Score
            </div>
          </div>
          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 11, marginBottom: 16 }}>
            <div className="form-grid">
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
              <div className="field">
                <label>Bureau</label>
                <select
                  className="select"
                  value={bureau}
                  onChange={(e) => setBureau(e.target.value)}
                >
                  <option value="Experian">Experian</option>
                  <option value="TransUnion">TransUnion</option>
                  <option value="Equifax">Equifax</option>
                </select>
              </div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Scoring Model</label>
                <select
                  className="select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="FICO 8">FICO Score 8</option>
                  <option value="VantageScore 3.0">VantageScore 3.0</option>
                  <option value="FICO 9">FICO Score 9</option>
                </select>
              </div>
              <div className="field">
                <label>Date Checked</label>
                <input
                  type="date"
                  className="input"
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label>Free Portal Source</label>
              <input
                className="input"
                placeholder="e.g., Experian Free, Credit Karma, Chase Credit Journey"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
              <Plus size={14} /> Save Score to Vault
            </button>
          </form>

          {chart && (
            <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                <TrendingUp size={14} color="#10b981" /> Score History Trend
              </div>
              <svg viewBox={`0 0 ${chart.w} ${chart.h}`} style={{ width: '100%', height: 140 }}>
                <polyline
                  points={chart.line}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
                {chart.pts.map((p, idx) => (
                  <g key={idx}>
                    <circle cx={p.x} cy={p.y} r="4.2" fill="#10b981" stroke="#0b0f17" strokeWidth="2" />
                    <text x={p.x} y={p.y - 9} textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="600">
                      {p.score}
                    </text>
                    <text x={p.x} y={chart.h - 2} textAnchor="middle" fill="#94a3b8" fontSize="10">
                      {p.date.slice(0, 7)}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          )}
        </div>

        {/* 3. Live Utilization-Based Score Boost Tips */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <Sparkles size={16} color="#f59e0b" /> How to Boost Your Score Based on Your Live
              Credit Cards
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
                style={{
                  padding: 13,
                  borderRadius: 11,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <strong style={{ fontSize: 13.5 }}>{t.title}</strong>
                  <span className="pill pill-credit mono">{t.estImpact}</span>
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{t.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Score History Log */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">Logged Score History ({data.scores.length})</div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Bureau</th>
                  <th>Model</th>
                  <th>Source</th>
                  <th style={{ textAlign: 'right' }}>Score</th>
                  <th style={{ textAlign: 'right' }}>Remove</th>
                </tr>
              </thead>
              <tbody>
                {data.scores.map((s) => (
                  <tr key={s.id}>
                    <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      {s.recorded_date}
                    </td>
                    <td>
                      <strong>{s.bureau}</strong>
                    </td>
                    <td>
                      <span className="pill pill-debit">{s.model}</span>
                    </td>
                    <td style={{ color: 'var(--text-muted)' }}>{s.source || '—'}</td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: '#34d399' }}>
                      {s.score}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleDelete(s.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

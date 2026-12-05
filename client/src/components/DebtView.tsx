import React, { useEffect, useState, useCallback } from 'react';
import { CreditCard, Flame, TrendingDown, Calculator } from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type DebtResponse } from '../types';

export const DebtView: React.FC = () => {
  const [extraPayment, setExtraPayment] = useState(300);
  const [debt, setDebt] = useState<DebtResponse | null>(null);

  const load = useCallback(async () => {
    const res = await api<DebtResponse>(`/debt?extra=${extraPayment}`);
    setDebt(res);
  }, [extraPayment]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  if (!debt) return <div style={{ color: 'var(--text-muted)' }}>Calculating debt payoff models...</div>;

  const { baseline, avalanche, snowball } = debt.simulations;

  // Build SVG payoff curve comparing baseline vs avalanche vs snowball with Y-axis dollar scale
  const chart = (() => {
    const w = 680;
    const h = 215;
    const padLeft = 60;
    const padRight = 18;
    const padTop = 26;
    const padBottom = 26;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;
    const maxMonths = Math.max(baseline.months, avalanche.months, snowball.months, 12);
    const rawMax = Math.max(debt.totalDebt, 100);
    const rawStep = rawMax / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
    const norm = rawStep / mag;
    const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    const step = niceNorm * mag;
    const maxDebt = Math.ceil(rawMax / step) * step;

    const yTicks: Array<{ val: number; y: number; label: string }> = [];
    for (let v = 0; v <= maxDebt + step * 0.01; v += step) {
      const y = padTop + plotH - (v / maxDebt) * plotH;
      const lbl =
        v >= 1000 ? `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `$${Math.round(v)}`;
      yTicks.push({ val: Math.round(v), y, label: lbl });
    }

    const xTicks: Array<{ m: number; x: number; label: string }> = [];
    const xCount = 5;
    for (let i = 0; i <= xCount; i++) {
      const m = Math.round((i / xCount) * maxMonths);
      const x = padLeft + (m / maxMonths) * plotW;
      xTicks.push({ m, x, label: m === 0 ? 'Now' : `${m}m` });
    }

    const toPts = (timeline: Array<{ month: number; remainingDebt: number }>) =>
      timeline
        .map((p) => {
          const x = padLeft + (p.month / maxMonths) * plotW;
          const y = padTop + plotH - (p.remainingDebt / maxDebt) * plotH;
          return `${x},${y}`;
        })
        .join(' ');

    return {
      w,
      h,
      padLeft,
      padRight,
      padTop,
      plotH,
      maxMonths,
      yTicks,
      xTicks,
      baseLine: toPts(baseline.timeline),
      avaLine: toPts(avalanche.timeline),
      snowLine: toPts(snowball.timeline),
    };
  })();

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Debt & Payoff Planner</h1>
          <p className="page-subtitle">
            Monitor per-card utilization, APR interest burn, and simulate Avalanche vs. Snowball
            payoff strategies.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Total Debt (Cards + Loans)</span>
            <TrendingDown size={15} color="#f43f5e" />
          </div>
          <div className="kpi-value mono" style={{ color: '#fda4af' }}>
            {fmtMoney(debt.totalDebt)}
          </div>
          <div className="kpi-sub">Weighted avg APR: {debt.weightedApr}%</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Credit Card Utilization</span>
            <CreditCard size={15} color="#f59e0b" />
          </div>
          <div
            className="kpi-value mono"
            style={{
              color:
                debt.overallUtilization < 15
                  ? '#34d399'
                  : debt.overallUtilization < 30
                    ? '#fbbf24'
                    : '#fda4af',
            }}
          >
            {debt.overallUtilization}%
          </div>
          <div className="kpi-sub">
            {fmtMoney(debt.creditCardDebt)} of {fmtMoney(debt.totalCreditLimit)} limit
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Estimated Interest Burn</span>
            <Flame size={15} color="#f97316" />
          </div>
          <div className="kpi-value mono" style={{ color: '#fb923c' }}>
            {fmtMoney(debt.monthlyInterestBurn)}/mo
          </div>
          <div className="kpi-sub">~{fmtMoney(debt.annualInterestBurn)}/year at current balances</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Extra Payment Savings</span>
            <Calculator size={15} color="#10b981" />
          </div>
          <div className="kpi-value mono" style={{ color: '#34d399' }}>
            {fmtMoney(debt.simulations.extraPaymentInterestSaved)}
          </div>
          <div className="kpi-sub">
            Debt-free {debt.simulations.monthsSaved} months sooner (+${extraPayment}/mo)
          </div>
        </div>
      </div>

      {/* Interactive Payoff Simulator */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <Calculator size={16} color="#10b981" /> Avalanche vs. Snowball Payoff Simulator
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Extra Monthly Payment: <strong className="mono" style={{ color: '#34d399' }}>${extraPayment}/mo</strong>
            </span>
            <input
              type="range"
              min="0"
              max="2000"
              step="50"
              value={extraPayment}
              onChange={(e) => setExtraPayment(Number(e.target.value))}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
          <div style={{ padding: 14, borderRadius: 11, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Minimums Only (Baseline)</div>
            <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {baseline.months} months
            </div>
            <div style={{ fontSize: 12.5, color: '#fda4af', marginTop: 2 }}>
              Total interest: {fmtMoney(baseline.totalInterest)}
            </div>
          </div>

          <div style={{ padding: 14, borderRadius: 11, background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
            <div style={{ fontSize: 12, color: '#6ee7b7', fontWeight: 600 }}>
              Avalanche (Highest APR First) ★ Optimal
            </div>
            <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {avalanche.months} months
            </div>
            <div style={{ fontSize: 12.5, color: '#a7f3d0', marginTop: 2 }}>
              Total interest: {fmtMoney(avalanche.totalInterest)}
            </div>
          </div>

          <div style={{ padding: 14, borderRadius: 11, background: 'rgba(99, 102, 241, 0.08)', border: '1px solid rgba(99, 102, 241, 0.3)' }}>
            <div style={{ fontSize: 12, color: '#c7d2fe', fontWeight: 600 }}>
              Snowball (Lowest Balance First)
            </div>
            <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {snowball.months} months
            </div>
            <div style={{ fontSize: 12.5, color: '#cbd5e1', marginTop: 2 }}>
              Total interest: {fmtMoney(snowball.totalInterest)}
              {debt.simulations.avalancheVsSnowballSavings > 0 && (
                <span> (Avalanche saves {fmtMoney(debt.simulations.avalancheVsSnowballSavings)})</span>
              )}
            </div>
          </div>
        </div>

        <svg viewBox={`0 0 ${chart.w} ${chart.h}`} style={{ width: '100%', height: 215, overflow: 'visible' }}>
          {/* Left Y-Axis Scale & Gridlines */}
          {chart.yTicks.map((t) => (
            <g key={t.val}>
              <line
                x1={chart.padLeft}
                x2={chart.w - chart.padRight}
                y1={t.y}
                y2={t.y}
                stroke="rgba(148, 163, 184, 0.16)"
                strokeWidth="1"
              />
              <text
                x={chart.padLeft - 8}
                y={t.y + 3.5}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {t.label}
              </text>
            </g>
          ))}
          <line
            x1={chart.padLeft}
            x2={chart.padLeft}
            y1={chart.padTop}
            y2={chart.padTop + chart.plotH}
            stroke="rgba(148, 163, 184, 0.3)"
            strokeWidth="1"
          />
          {chart.xTicks.map((xt) => (
            <text
              key={xt.m}
              x={xt.x}
              y={chart.h - 6}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="10"
            >
              {xt.label}
            </text>
          ))}
          <polyline
            points={chart.baseLine}
            fill="none"
            stroke="#64748b"
            strokeWidth="2"
            strokeDasharray="5 4"
          />
          <polyline points={chart.snowLine} fill="none" stroke="#818cf8" strokeWidth="2.4" />
          <polyline points={chart.avaLine} fill="none" stroke="#10b981" strokeWidth="3" />
          <text x={chart.padLeft} y="14" fill="#94a3b8" fontSize="11">
            Dashed Gray: Minimums ({baseline.months}m) · Purple: Snowball ({snowball.months}m) · Green: Avalanche ({avalanche.months}m)
          </text>
        </svg>
      </div>

      {/* Credit Cards Breakdown */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <CreditCard size={16} color="#6366f1" /> Credit Cards ({debt.creditCards.length})
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Credit Card</th>
                <th>Utilization</th>
                <th>APR</th>
                <th>Min Payment</th>
                <th>Est. Monthly Interest</th>
                <th style={{ textAlign: 'right' }}>Balance / Limit</th>
              </tr>
            </thead>
            <tbody>
              {debt.creditCards.map((c) => {
                const barColor =
                  c.utilization < 15 ? '#10b981' : c.utilization < 30 ? '#f59e0b' : '#f43f5e';
                return (
                  <tr key={c.id}>
                    <td>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: c.color }} />
                        <strong>{c.name}</strong> {c.mask ? `••${c.mask}` : ''}
                      </span>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 3 }}>
                        {c.institution} · {c.provider}
                      </div>
                    </td>
                    <td style={{ minWidth: 165 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ color: barColor, fontWeight: 600 }}>{c.utilization}%</span>
                        <span style={{ color: 'var(--text-dim)' }}>
                          {c.utilization < 15 ? 'Optimal' : c.utilization < 30 ? 'Good' : 'High'}
                        </span>
                      </div>
                      <div className="bar-track" style={{ height: 6 }}>
                        <div
                          className="bar-fill"
                          style={{ width: `${Math.min(100, c.utilization)}%`, background: barColor }}
                        />
                      </div>
                    </td>
                    <td className="mono">{c.apr != null ? `${c.apr}%` : '—'}</td>
                    <td className="mono">{c.min_payment != null ? fmtMoney(c.min_payment) : '—'}</td>
                    <td className="mono" style={{ color: '#fb923c' }}>
                      {fmtMoney(c.monthlyInterest)}/mo
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      <strong>{fmtMoney(c.balance)}</strong>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                        of {c.credit_limit ? fmtMoney(c.credit_limit) : 'No limit set'}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Loans */}
      {debt.loans.length > 0 && (
        <div className="card">
          <div className="card-header">
            <div className="card-title">Installment Loans ({debt.loans.length})</div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Loan</th>
                  <th>APR</th>
                  <th>Monthly Payment</th>
                  <th style={{ textAlign: 'right' }}>Remaining Balance</th>
                </tr>
              </thead>
              <tbody>
                {debt.loans.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: l.color }} />
                        <strong>{l.name}</strong> {l.mask ? `••${l.mask}` : ''}
                      </span>
                    </td>
                    <td className="mono">{l.apr != null ? `${l.apr}%` : '—'}</td>
                    <td className="mono">{l.min_payment != null ? fmtMoney(l.min_payment) : '—'}</td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {fmtMoney(l.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

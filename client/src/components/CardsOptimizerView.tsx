import React, { useState } from 'react';
import { Award, Calendar, AlertTriangle, Sliders, Sparkles } from 'lucide-react';
import { fmtMoney, type OverviewResponse } from '../types';

interface Props {
  rewards: OverviewResponse['rewards'];
  cycles: OverviewResponse['statementCycles'];
  promoAlerts: OverviewResponse['promoAlerts'];
}

export const CardsOptimizerView: React.FC<Props> = ({ rewards, cycles, promoAlerts }) => {
  // Interactive pre-statement-close payment simulator per card
  const [simPay, setSimPay] = useState<Record<string, number>>({});

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Card Optimizer, Cycles & 0% Promos</h1>
          <p className="page-subtitle">
            Maximize credit card rewards, time payments before statement close to boost your credit
            score, and beat 0% APR deferred-interest deadlines.
          </p>
        </div>
      </div>

      {/* Rewards KPI Row */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Wallet Rewards Efficiency</span>
            <Award size={15} color="#10b981" />
          </div>
          <div className="kpi-value mono" style={{ color: '#34d399' }}>
            {rewards.efficiencyPct}%
          </div>
          <div className="kpi-sub">
            Earned ~{fmtMoney(rewards.actualRewards)} vs {fmtMoney(rewards.optimalRewards)} optimal
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Missed Rewards (Annualized)</span>
            <Sparkles size={15} color="#f59e0b" />
          </div>
          <div className="kpi-value mono" style={{ color: '#fbbf24' }}>
            {fmtMoney(rewards.annualizedMissedRewards)}/yr
          </div>
          <div className="kpi-sub">{rewards.opportunities.length} category-card swap(s) found</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Active 0% APR / Isolated Plans</span>
            <AlertTriangle size={15} color="#c084fc" />
          </div>
          <div className="kpi-value mono" style={{ color: '#d8b4fe' }}>
            {promoAlerts.length}
          </div>
          <div className="kpi-sub">
            {promoAlerts.filter((p) => p.urgency === 'critical').length} urgent (&lt;45 days)
          </div>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* 1. Rewards Swap Recommendations */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <Award size={16} color="#10b981" /> Credit Card Rewards Optimizer
            </div>
          </div>

          {rewards.opportunities.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Nice work — every purchase is already on the highest-earning card in your wallet!
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>You Used</th>
                    <th>Switch To (Best in Wallet)</th>
                    <th style={{ textAlign: 'right' }}>Analyzed Spend</th>
                    <th style={{ textAlign: 'right' }}>Est. Annual Gain</th>
                  </tr>
                </thead>
                <tbody>
                  {rewards.opportunities.map((o, i) => (
                    <tr key={i}>
                      <td>
                        <strong>{o.category}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{o.txCount} tx</div>
                      </td>
                      <td>
                        {o.usedCard}{' '}
                        <span className="pill pill-debit mono">{o.usedRate}%</span>
                      </td>
                      <td>
                        <span className="account-tag">
                          <span className="account-dot" style={{ background: o.bestCardColor }} />
                          <strong>{o.bestCard}</strong>
                        </span>{' '}
                        <span className="pill pill-credit mono">{o.bestRate}%</span>
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {fmtMoney(o.spend)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', color: '#34d399', fontWeight: 600 }}>
                        +{fmtMoney(o.annualizedMissed)}/yr
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 2. Statement Closing Date & Utilization-Drop Simulator */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <Sliders size={16} color="#06b6d4" /> Statement Cycle Calendar & Utilization-Drop
              Simulator
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
            Credit bureaus see your balance on the <strong>Statement Closing Date</strong> (not the
            due date). Slide how much you pay <em>before</em> statement close to preview your new
            reported utilization.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {cycles.map((c) => {
              const pay = simPay[c.id] ?? 0;
              const newBal = Math.max(0, c.balance - pay);
              const newUtil =
                c.credit_limit > 0 ? Number(((newBal / c.credit_limit) * 100).toFixed(1)) : 0;
              const barColor =
                newUtil < 10 ? '#10b981' : newUtil < 30 ? '#f59e0b' : '#f43f5e';
              return (
                <div
                  key={c.id}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      marginBottom: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: c.color }} />
                        <strong>{c.name}</strong> {c.mask ? `••${c.mask}` : ''}
                      </span>
                      {c.nextStatementClose && (
                        <span className="pill pill-fuzzy">
                          <Calendar size={11} /> Closes {c.nextStatementClose.date} (in{' '}
                          {c.nextStatementClose.daysUntil}d)
                        </span>
                      )}
                      {c.nextPaymentDue && (
                        <span className="pill pill-debit">
                          Due {c.nextPaymentDue.date} (in {c.nextPaymentDue.daysUntil}d)
                        </span>
                      )}
                    </div>
                    <div className="mono" style={{ fontSize: 13 }}>
                      Reported Utilization:{' '}
                      <strong style={{ color: barColor }}>{newUtil}%</strong>{' '}
                      <span style={{ color: 'var(--text-dim)' }}>
                        (was {c.utilization}%)
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 12,
                      marginBottom: 8,
                      fontSize: 12.5,
                    }}
                  >
                    <span style={{ color: 'var(--text-muted)', minWidth: 165 }}>
                      Pre-Close Payment: <strong className="mono">{fmtMoney(pay)}</strong>
                    </span>
                    <input
                      type="range"
                      min="0"
                      max={Math.ceil(c.balance)}
                      step="25"
                      value={pay}
                      style={{ flex: '1 1 180px' }}
                      onChange={(e) =>
                        setSimPay((p) => ({ ...p, [c.id]: Number(e.target.value) }))
                      }
                    />
                    {c.payBeforeCloseFor30Pct > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setSimPay((p) => ({ ...p, [c.id]: Math.ceil(c.payBeforeCloseFor30Pct) }))
                        }
                      >
                        Hit &lt;30% ({fmtMoney(c.payBeforeCloseFor30Pct)})
                      </button>
                    )}
                    {c.payBeforeCloseFor10Pct > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setSimPay((p) => ({ ...p, [c.id]: Math.ceil(c.payBeforeCloseFor10Pct) }))
                        }
                      >
                        Hit &lt;10% ({fmtMoney(c.payBeforeCloseFor10Pct)})
                      </button>
                    )}
                  </div>

                  <div className="bar-track" style={{ height: 7 }}>
                    <div
                      className="bar-fill"
                      style={{ width: `${Math.min(100, newUtil)}%`, background: barColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. 0% APR Promo & Payment-Plan Expiration Countdowns */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <AlertTriangle size={16} color="#f59e0b" /> 0% APR Promo & Payment-Plan Expiration
              Alerts
            </div>
          </div>

          {promoAlerts.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No isolated payment plans active. Flag any transaction as Isolated in Transactions to
              track promotional APR deadlines here.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Plan & Card</th>
                    <th>Promo Deadline</th>
                    <th>Est. Remaining</th>
                    <th>Required Monthly Payoff</th>
                    <th style={{ textAlign: 'right' }}>Deferred Interest Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {promoAlerts.map((p) => {
                    const pillCls =
                      p.urgency === 'critical'
                        ? 'alert-error'
                        : p.urgency === 'warning'
                          ? 'pill-amazon'
                          : 'pill-credit';
                    return (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.store_name}</strong>
                          <div style={{ fontSize: 12, color: '#d8b4fe' }}>
                            {p.plan_label || 'Isolated Planned Purchase'}
                          </div>
                          <span className="account-tag" style={{ marginTop: 4, fontSize: 11 }}>
                            <span className="account-dot" style={{ background: p.account_color }} />
                            {p.account_name}
                          </span>
                        </td>
                        <td>
                          {p.plan_promo_end ? (
                            <span className={`pill ${pillCls}`} style={{ marginBottom: 0 }}>
                              {p.plan_promo_end} ({p.daysUntilPromoEnd}d left)
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-dim)' }}>No promo date set</span>
                          )}
                        </td>
                        <td className="mono">{fmtMoney(p.estRemainingBalance)}</td>
                        <td className="mono" style={{ fontWeight: 600, color: '#34d399' }}>
                          {fmtMoney(p.requiredMonthlyToBeatPromo)}/mo
                        </td>
                        <td className="mono" style={{ textAlign: 'right', color: '#fda4af' }}>
                          ~{fmtMoney(p.deferredInterestRisk)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

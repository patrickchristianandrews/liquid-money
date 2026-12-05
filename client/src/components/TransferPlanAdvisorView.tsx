import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeftRight,
  Award,
  CheckCircle2,
  AlertTriangle,
  CreditCard,
  X,
  Wallet,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface Props {
  onDataChanged: () => void;
  onNavigate: (tab: string) => void;
}

interface FlaggedTx {
  id: string;
  date: string;
  amount: number;
  store_name: string;
  category: string;
  plan_intent: 'balance_transfer' | 'payment_plan';
  account_id: string;
  account_name: string;
  account_mask: string | null;
  account_color: string;
  account_apr: number | null;
}

interface AdvisorOption {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  recommended: boolean;
  fiscalScore: number;
  fiscalGrade: string;
  fiscalColor: string;
  fiscalLabel: string;
  monthlyPayment: number;
  termMonths: number;
  upfrontFee: number;
  totalInterest: number;
  totalCost: number;
  savingsVsCurrent: number;
  surplusSharePct: number;
  targetAccountName?: string;
  targetAccountColor?: string;
  pros: string[];
  risks: string[];
}

interface AdvisorPayload {
  flaggedTransactions: FlaggedTx[];
  targetAmount: number;
  weightedCurrentApr: number;
  openCards: Array<{
    id: string;
    name: string;
    mask: string | null;
    color: string;
    apr: number;
    limit: number;
    balance: number;
    availableCredit: number;
    utilBefore: number;
    utilAfter: number;
    fits: boolean;
    isSource: boolean;
  }>;
  fiscalProfile: {
    activeCycleName: string;
    monthlyIncome: number;
    estMonthlySpend: number;
    existingDebtMinimums: number;
    existingPlanMonthly: number;
    freeMonthlySurplus: number;
    liquidCash: number;
    emergencyMonthsNow: number;
    existingPlanBurdenPct: number;
    overallUtilization: number;
  };
  options: AdvisorOption[];
}

export const TransferPlanAdvisorView: React.FC<Props> = ({ onDataChanged, onNavigate }) => {
  const [data, setData] = useState<AdvisorPayload | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customAmount, setCustomAmount] = useState('');
  const [initialized, setInitialized] = useState(false);

  const load = useCallback(async (ids?: string[], customAmt?: string) => {
    const body: Record<string, unknown> = {};
    if (ids && ids.length > 0) body.selectedTxIds = ids;
    if (customAmt && Number(customAmt) > 0) body.customAmount = Number(customAmt);
    const res = await api<AdvisorPayload>('/transfer-advisor', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setData(res);
    if (!initialized && res.flaggedTransactions.length > 0) {
      setSelectedIds(res.flaggedTransactions.map((t) => t.id));
      setInitialized(true);
    }
  }, [initialized]);

  useEffect(() => {
    const t = setTimeout(() => load(selectedIds, customAmount), 180);
    return () => clearTimeout(t);
  }, [selectedIds, customAmount, load]);

  const toggleFlagged = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const clearFlag = async (id: string) => {
    await api('/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ ids: [id], action: 'plan_intent', planIntent: null }),
    });
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    await load();
    onDataChanged();
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Analyzing open accounts & fiscal ratings...</div>;

  const fp = data.fiscalProfile;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>
            Balance Transfer &amp; Payment-Plan Advisor
          </h2>
          <p className="page-subtitle">
            Ranks the smartest strategy across your open accounts &amp; cash reserves — graded with{' '}
            <strong>A+ to F Fiscal Responsibility Ratings</strong> based on your real spending cycle
            and income.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => onNavigate('transactions')}
        >
          <ArrowLeftRight size={14} /> Flag More Transactions
        </button>
      </div>

      {/* Your Live Financial Reality Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Amount Being Evaluated</span>
            <ArrowLeftRight size={15} color="#6366f1" />
          </div>
          <div className="kpi-value mono">{fmtMoney(data.targetAmount)}</div>
          <div className="kpi-sub">
            Weighted current APR: <strong className="mono">{data.weightedCurrentApr}%</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Free Monthly Surplus</span>
            <Sparkles size={15} color="#10b981" />
          </div>
          <div
            className="kpi-value mono"
            style={{ color: fp.freeMonthlySurplus >= 0 ? '#34d399' : '#fda4af' }}
          >
            {fmtMoney(fp.freeMonthlySurplus)}/mo
          </div>
          <div className="kpi-sub">
            Income {fmtMoney(fp.monthlyIncome)} − Spend {fmtMoney(fp.estMonthlySpend)} − Plans/Mins
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Liquid Cash &amp; Runway</span>
            <Wallet size={15} color="#06b6d4" />
          </div>
          <div className="kpi-value mono">{fmtMoney(fp.liquidCash)}</div>
          <div className="kpi-sub">{fp.emergencyMonthsNow} months emergency cushion</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Active Plan Burden</span>
            <CreditCard size={15} color="#f59e0b" />
          </div>
          <div className="kpi-value mono" style={{ color: fp.existingPlanBurdenPct > 20 ? '#fda4af' : '#fbbf24' }}>
            {fp.existingPlanBurdenPct}%
          </div>
          <div className="kpi-sub">
            {fmtMoney(fp.existingPlanMonthly)}/mo in existing plans · {fp.overallUtilization}% card util
          </div>
        </div>
      </div>

      {/* Flagged Transactions Picker + Custom Amount Override */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <ArrowLeftRight size={16} color="#a855f7" /> Flagged Transactions for Balance Transfer /
            Payment Plan ({data.flaggedTransactions.length})
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Or test custom $:</span>
            <input
              type="number"
              className="input mono"
              style={{ width: 125, padding: '5px 8px', fontSize: 12.5 }}
              placeholder="Custom $"
              value={customAmount}
              onChange={(e) => setCustomAmount(e.target.value)}
            />
          </div>
        </div>

        {data.flaggedTransactions.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            No transactions flagged yet. Go to <strong>Transactions → Ledger</strong>, check any
            transaction(s), and flag them for <em>Balance Transfer</em> or <em>Payment Plan</em> —
            or type a custom dollar amount above to simulate options right now.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.flaggedTransactions.map((tx) => {
              const checked = selectedIds.includes(tx.id);
              return (
                <div
                  key={tx.id}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 10,
                    background: checked ? 'rgba(99, 102, 241, 0.1)' : 'var(--bg-subtle)',
                    border: checked
                      ? '1px solid rgba(99, 102, 241, 0.4)'
                      : '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleFlagged(tx.id)}
                      style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6366f1' }}
                    />
                    <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {tx.date}
                    </span>
                    <strong>{tx.store_name}</strong>
                    <span
                      className={`pill ${tx.plan_intent === 'balance_transfer' ? 'pill-fuzzy' : 'pill-isolated'}`}
                    >
                      {tx.plan_intent === 'balance_transfer' ? 'Balance Transfer' : 'Payment Plan'}
                    </span>
                    <span className="account-tag" style={{ fontSize: 11 }}>
                      <span className="account-dot" style={{ background: tx.account_color }} />
                      {tx.account_name} ({tx.account_apr ?? 24.99}% APR)
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <strong className="mono">{fmtMoney(tx.amount)}</strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Remove flag"
                      onClick={() => clearFlag(tx.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Ranked Strategy Options with A+ to F Fiscal Responsibility Ratings */}
      {data.options.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 18 }}>
          {data.options.map((opt) => (
            <div
              key={opt.id}
              className="card"
              style={{
                borderColor: opt.recommended ? 'rgba(16, 185, 129, 0.55)' : undefined,
                background: opt.recommended ? 'rgba(16, 185, 129, 0.05)' : undefined,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 14,
                  marginBottom: 12,
                }}
              >
                <div style={{ flex: '1 1 320px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                    {opt.recommended && (
                      <span className="pill pill-credit">
                        <Award size={12} /> BEST OPTION FOR YOUR SITUATION
                      </span>
                    )}
                    <strong style={{ fontSize: 16 }}>{opt.title}</strong>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{opt.subtitle}</div>
                </div>

                {/* Fiscal Responsibility Grade Badge */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '8px 14px',
                    borderRadius: 12,
                    background: 'var(--bg-subtle)',
                    border: `1px solid ${opt.fiscalColor}`,
                  }}
                >
                  <div
                    className="mono"
                    style={{ fontSize: 26, fontWeight: 800, color: opt.fiscalColor, lineHeight: 1 }}
                  >
                    {opt.fiscalGrade}
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 600 }}>
                      Fiscal Rating
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: opt.fiscalColor }}>
                      {opt.fiscalLabel} ({opt.fiscalScore}/100)
                    </div>
                  </div>
                </div>
              </div>

              {/* Financial Breakdown Row */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  marginBottom: 12,
                  fontSize: 12.5,
                }}
              >
                <div>
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Monthly Payment</span>
                  <strong className="mono">
                    {opt.monthlyPayment > 0 ? `${fmtMoney(opt.monthlyPayment)}/mo` : 'Paid in Full'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Fees + Interest</span>
                  <strong className="mono" style={{ color: opt.upfrontFee + opt.totalInterest > 0 ? '#fbbf24' : '#34d399' }}>
                    {fmtMoney(opt.upfrontFee + opt.totalInterest)}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Savings vs Current APR</span>
                  <strong className="mono" style={{ color: opt.savingsVsCurrent > 0 ? '#34d399' : 'var(--text-muted)' }}>
                    {opt.savingsVsCurrent > 0 ? `+${fmtMoney(opt.savingsVsCurrent)}` : '$0.00'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Surplus Consumed</span>
                  <strong className="mono">
                    {opt.monthlyPayment > 0 ? `${opt.surplusSharePct}%` : '0%'}
                  </strong>
                </div>
              </div>

              {/* Pros & Risks */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10, fontSize: 12.5 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {opt.pros.map((p, i) => (
                    <div key={i} style={{ display: 'flex', gap: 6, color: '#a7f3d0' }}>
                      <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>{p}</span>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {opt.risks.map((r, i) => (
                    <div key={i} style={{ display: 'flex', gap: 6, color: '#fde68a' }}>
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>{r}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Open Accounts Headroom Comparison */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <CreditCard size={16} color="#06b6d4" /> Your Open Credit Accounts — Headroom &amp;
            Transfer Capacity
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Open Account</th>
                <th>APR</th>
                <th>Available Credit</th>
                <th>Utilization Impact</th>
                <th style={{ textAlign: 'right' }}>Capacity</th>
              </tr>
            </thead>
            <tbody>
              {data.openCards.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span className="account-tag">
                      <span className="account-dot" style={{ background: c.color }} />
                      <strong>{c.name}</strong> {c.mask ? `••${c.mask}` : ''}
                    </span>
                    {c.isSource && (
                      <span className="pill pill-debit" style={{ marginLeft: 7 }}>
                        Source Card
                      </span>
                    )}
                  </td>
                  <td className="mono">{c.apr}%</td>
                  <td className="mono">{fmtMoney(c.availableCredit)}</td>
                  <td className="mono">
                    {c.utilBefore}% →{' '}
                    <strong style={{ color: c.utilAfter > 30 ? '#fda4af' : '#34d399' }}>
                      {c.utilAfter}%
                    </strong>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {c.fits ? (
                      <span className="pill pill-credit">Fits ({fmtMoney(data.targetAmount)})</span>
                    ) : (
                      <span className="pill pill-debit">Not enough headroom</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState, useCallback } from 'react';
import { PiggyBank, Target, Plus, Trash2, CalendarClock } from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface Props {
  onDataChanged: () => void;
}

interface BudgetsPayload {
  monthCount: number;
  budgets: Array<{
    id: string;
    category: string;
    monthly_limit: number;
    monthlyAvgSpend: number;
    remaining: number;
    pctUsed: number;
    status: 'healthy' | 'near' | 'over';
  }>;
  sinkingFunds: Array<{
    id: string;
    name: string;
    target_amount: number;
    current_saved: number;
    monthly_contribution: number;
    target_date: string | null;
    color: string;
    notes: string | null;
    pctFunded: number;
    monthsLeft: number | null;
    neededPerMonth: number | null;
    linkedPurchases: Array<{
      id: string;
      store_name: string;
      amount: number;
      date: string;
      plan_label: string | null;
    }>;
  }>;
  availableCategories: string[];
}

export const BudgetsFundsView: React.FC<Props> = ({ onDataChanged }) => {
  const [data, setData] = useState<BudgetsPayload | null>(null);
  const [cat, setCat] = useState('');
  const [limit, setLimit] = useState('');
  const [showFundModal, setShowFundModal] = useState(false);
  const [fundForm, setFundForm] = useState({
    name: '',
    target_amount: '',
    current_saved: '0',
    monthly_contribution: '100',
    target_date: '',
    color: '#a855f7',
    notes: '',
  });

  const load = useCallback(async () => {
    const res = await api<BudgetsPayload>('/budgets');
    setData(res);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cat.trim() || !limit) return;
    await api('/budgets', {
      method: 'POST',
      body: JSON.stringify({ category: cat.trim(), monthly_limit: Number(limit) }),
    });
    setCat('');
    setLimit('');
    await load();
    onDataChanged();
  };

  const handleDeleteBudget = async (id: string) => {
    await api(`/budgets/${id}`, { method: 'DELETE' });
    await load();
  };

  const handleAddFund = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/sinking-funds', {
      method: 'POST',
      body: JSON.stringify({
        ...fundForm,
        target_amount: Number(fundForm.target_amount),
        current_saved: Number(fundForm.current_saved || 0),
        monthly_contribution: Number(fundForm.monthly_contribution || 0),
      }),
    });
    setShowFundModal(false);
    setFundForm({
      name: '',
      target_amount: '',
      current_saved: '0',
      monthly_contribution: '100',
      target_date: '',
      color: '#a855f7',
      notes: '',
    });
    await load();
    onDataChanged();
  };

  const bumpFund = async (id: string, current: number, delta: number) => {
    await api(`/sinking-funds/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ current_saved: Math.max(0, current + delta) }),
    });
    await load();
  };

  const deleteFund = async (id: string) => {
    await api(`/sinking-funds/${id}`, { method: 'DELETE' });
    await load();
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Loading budgets & sinking funds...</div>;

  const totalBudgeted = data.budgets.reduce((s, b) => s + b.monthly_limit, 0);
  const totalBudgetSpend = data.budgets.reduce((s, b) => s + b.monthlyAvgSpend, 0);
  const totalFundsSaved = data.sinkingFunds.reduce((s, f) => s + f.current_saved, 0);
  const totalFundsTarget = data.sinkingFunds.reduce((s, f) => s + f.target_amount, 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Smart Budgets & Sinking Funds</h1>
          <p className="page-subtitle">
            Monthly targets use true receipt-unpacked categories and automatically exclude isolated
            payment plans — while Sinking Funds pre-save for big planned purchases.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowFundModal(true)}
        >
          <Plus size={14} /> New Sinking Fund
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Monthly Budgeted</div>
          <div className="kpi-value mono">{fmtMoney(totalBudgeted)}</div>
          <div className="kpi-sub">Across {data.budgets.length} true categories</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Monthly Avg Spend (Budgeted)</div>
          <div
            className="kpi-value mono"
            style={{ color: totalBudgetSpend <= totalBudgeted ? '#34d399' : '#fda4af' }}
          >
            {fmtMoney(totalBudgetSpend)}
          </div>
          <div className="kpi-sub">Normalized over {data.monthCount} active month(s)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Sinking Funds Saved</div>
          <div className="kpi-value mono" style={{ color: '#d8b4fe' }}>
            {fmtMoney(totalFundsSaved)}
          </div>
          <div className="kpi-sub">
            {totalFundsTarget > 0 ? Math.round((totalFundsSaved / totalFundsTarget) * 100) : 0}% of{' '}
            {fmtMoney(totalFundsTarget)} goal
          </div>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Category Budgets */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Target size={16} color="#10b981" /> True Category Budgets
            </div>
          </div>

          <form
            onSubmit={handleSaveBudget}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}
          >
            <input
              className="input"
              list="budget-cats"
              style={{ flex: '1 1 160px' }}
              placeholder="Category (e.g., Groceries)"
              value={cat}
              onChange={(e) => setCat(e.target.value)}
              required
            />
            <datalist id="budget-cats">
              {data.availableCategories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <input
              type="number"
              className="input"
              style={{ width: 130 }}
              placeholder="Monthly $"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Set Limit
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {data.budgets.map((b) => {
              const barColor =
                b.status === 'over' ? '#f43f5e' : b.status === 'near' ? '#f59e0b' : '#10b981';
              return (
                <div key={b.id}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 13.5,
                      marginBottom: 5,
                    }}
                  >
                    <strong>{b.category}</strong>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="mono" style={{ fontSize: 12.5 }}>
                        {fmtMoney(b.monthlyAvgSpend)} / {fmtMoney(b.monthly_limit)}{' '}
                        <span style={{ color: barColor }}>({b.pctUsed}%)</span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 2 }}
                        onClick={() => handleDeleteBudget(b.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="bar-track" style={{ height: 7 }}>
                    <div
                      className="bar-fill"
                      style={{ width: `${Math.min(100, b.pctUsed)}%`, background: barColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sinking Funds */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <PiggyBank size={16} color="#c084fc" /> Sinking Funds (For Planned Buys)
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {data.sinkingFunds.map((f) => (
              <div
                key={f.id}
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
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span className="account-dot" style={{ background: f.color }} />
                      <strong>{f.name}</strong>
                    </div>
                    {f.notes && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        {f.notes}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => bumpFund(f.id, f.current_saved, 100)}
                    >
                      +$100
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => deleteFund(f.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5 }}>
                  <span className="mono">
                    <strong>{fmtMoney(f.current_saved)}</strong> of {fmtMoney(f.target_amount)}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {f.pctFunded}% funded
                    {f.neededPerMonth !== null && ` · need ${fmtMoney(f.neededPerMonth)}/mo`}
                  </span>
                </div>
                <div className="bar-track" style={{ height: 7 }}>
                  <div
                    className="bar-fill"
                    style={{ width: `${f.pctFunded}%`, background: f.color }}
                  />
                </div>

                {f.linkedPurchases.length > 0 && (
                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                    {f.linkedPurchases.map((lp) => (
                      <div
                        key={lp.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          color: '#d8b4fe',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <CalendarClock size={12} /> {lp.store_name} ({lp.plan_label || lp.date})
                        </span>
                        <span className="mono">{fmtMoney(lp.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {showFundModal && (
        <div className="modal-backdrop" onClick={() => setShowFundModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 14 }}>Create Sinking Fund</h3>
            <form onSubmit={handleAddFund} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Fund Name</label>
                <input
                  className="input"
                  placeholder="e.g., Car Insurance & Maintenance"
                  value={fundForm.name}
                  onChange={(e) => setFundForm({ ...fundForm, name: e.target.value })}
                  required
                />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Target Amount ($)</label>
                  <input
                    type="number"
                    className="input"
                    value={fundForm.target_amount}
                    onChange={(e) => setFundForm({ ...fundForm, target_amount: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Currently Saved ($)</label>
                  <input
                    type="number"
                    className="input"
                    value={fundForm.current_saved}
                    onChange={(e) => setFundForm({ ...fundForm, current_saved: e.target.value })}
                  />
                </div>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Target Date (optional)</label>
                  <input
                    type="date"
                    className="input"
                    value={fundForm.target_date}
                    onChange={(e) => setFundForm({ ...fundForm, target_date: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Accent Color</label>
                  <input
                    type="color"
                    className="input"
                    style={{ height: 38, padding: 4 }}
                    value={fundForm.color}
                    onChange={(e) => setFundForm({ ...fundForm, color: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Notes</label>
                <input
                  className="input"
                  value={fundForm.notes}
                  onChange={(e) => setFundForm({ ...fundForm, notes: e.target.value })}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowFundModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create Fund
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

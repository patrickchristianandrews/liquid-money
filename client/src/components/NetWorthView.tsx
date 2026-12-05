import React, { useState } from 'react';
import { Plus, Camera, Trash2, TrendingUp } from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type OverviewResponse } from '../types';
import { NetWorthChart } from './NetWorthChart';

interface Props {
  netWorth: OverviewResponse['netWorth'];
  onDataChanged: () => void;
}

export const NetWorthView: React.FC<Props> = ({ netWorth, onDataChanged }) => {
  const [showAdd, setShowAdd] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    institution: '',
    mask: '',
    type: 'other_asset',
    subtype: 'misc',
    balance: '',
    credit_limit: '',
    apr: '',
    min_payment: '',
    color: '#10b981',
  });

  const ASSET_PRESETS = [
    { label: '💵 Cash on Hand', name: 'Cash on Hand', inst: 'Physical Cash', type: 'cash', subtype: 'cash', color: '#10b981' },
    { label: '🅿️ PayPal', name: 'PayPal Balance', inst: 'PayPal', type: 'depository', subtype: 'p2p', color: '#3b82f6' },
    { label: '📲 Venmo / Cash App', name: 'Venmo / Cash App', inst: 'P2P Wallet', type: 'depository', subtype: 'p2p', color: '#06b6d4' },
    { label: '📅 Affirm / Klarna (BNPL)', name: 'Affirm / Klarna Balance', inst: 'BNPL Service', type: 'loan', subtype: 'bnpl', color: '#6366f1' },
    { label: '🎁 Gift Card / Credit', name: 'Gift Cards & Store Credit', inst: 'Retail Credit', type: 'other_asset', subtype: 'gift_card', color: '#f59e0b' },
    { label: '🏠 Home / Real Estate', name: 'Primary Residence Equity', inst: 'Real Estate', type: 'property', subtype: 'real_estate', color: '#8b5cf6' },
    { label: '🚗 Vehicle', name: 'Vehicle Value', inst: 'Auto Asset', type: 'property', subtype: 'vehicle', color: '#3b82f6' },
    { label: '🪙 Crypto / Metals', name: 'Crypto / Gold & Silver', inst: 'Self-Custody', type: 'crypto', subtype: 'crypto_metals', color: '#f97316' },
    { label: '⌚ Collectibles / Gear', name: 'Collectibles / Watches / Gear', inst: 'Personal Property', type: 'other_asset', subtype: 'collectibles', color: '#ec4899' },
    { label: '🤝 Money Owed (IOU)', name: 'Receivable / Money Owed', inst: 'Personal IOU', type: 'other_asset', subtype: 'receivable', color: '#14b8a6' },
    { label: '✨ Custom Misc Service', name: '', inst: 'External Service', type: 'other_asset', subtype: 'misc', color: '#a855f7' },
    { label: '💳 Credit Card', name: '', inst: '', type: 'credit', subtype: 'credit card', color: '#6366f1' },
    { label: '🏡 Mortgage (Home Loan)', name: 'Primary Home Mortgage', inst: 'Mortgage Lender', type: 'loan', subtype: 'mortgage', color: '#f97316' },
    { label: '📉 Loan / Debt', name: '', inst: '', type: 'loan', subtype: 'loan', color: '#ef4444' },
  ];

  const assets = netWorth.accounts.filter((a) => a.is_liability === 0 && a.type !== 'credit' && a.type !== 'loan');
  const liabilities = netWorth.accounts.filter((a) => a.is_liability === 1 || a.type === 'credit' || a.type === 'loan');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/accounts', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        balance: Number(form.balance || 0),
        credit_limit: form.credit_limit ? Number(form.credit_limit) : null,
        apr: form.apr ? Number(form.apr) : null,
        min_payment: form.min_payment ? Number(form.min_payment) : null,
      }),
    });
    setShowAdd(false);
    setForm({
      name: '',
      institution: '',
      mask: '',
      type: 'other_asset',
      subtype: 'misc',
      balance: '',
      credit_limit: '',
      apr: '',
      min_payment: '',
      color: '#10b981',
    });
    setNotice('Account added to your net worth balance sheet.');
    onDataChanged();
  };

  const handleSnapshot = async () => {
    await api('/net-worth/snapshot', { method: 'POST' });
    setNotice('Recorded today’s Net Worth snapshot.');
    onDataChanged();
  };

  const handleDelete = async (id: string) => {
    await api(`/accounts/${id}`, { method: 'DELETE' });
    onDataChanged();
  };

  const handleUpdateBalance = async (id: string, current: number) => {
    const val = window.prompt('Update account balance ($):', String(current));
    if (val === null) return;
    const num = parseFloat(val);
    if (!Number.isFinite(num)) return;
    await api(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify({ balance: Math.abs(num) }) });
    onDataChanged();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Net Worth Balance Sheet</h1>
          <p className="page-subtitle">
            Track banks, credit cards, cash on hand, P2P wallets, gift cards, real estate, vehicles,
            collectibles, crypto, or any external thing of value.
          </p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-sm" onClick={handleSnapshot}>
            <Camera size={14} /> Record Snapshot
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}>
            <Plus size={14} /> Add Asset / Cash / Misc
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Net Worth</div>
          <div className="kpi-value mono" style={{ color: netWorth.netWorth >= 0 ? '#34d399' : '#fda4af' }}>
            {fmtMoney(netWorth.netWorth)}
          </div>
          <div className="kpi-sub">Assets minus all liabilities</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Assets</div>
          <div className="kpi-value mono" style={{ color: '#34d399' }}>
            {fmtMoney(netWorth.totalAssets)}
          </div>
          <div className="kpi-sub">
            Cash {fmtMoney(netWorth.liquidCash)} · Invest {fmtMoney(netWorth.investments)}
            {(netWorth.otherAssets ?? 0) > 0 && ` · Other ${fmtMoney(netWorth.otherAssets || 0)}`}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Liabilities</div>
          <div className="kpi-value mono" style={{ color: '#fda4af' }}>
            {fmtMoney(netWorth.totalLiabilities)}
          </div>
          <div className="kpi-sub">
            Credit Cards {fmtMoney(netWorth.creditCardDebt)} · Loans {fmtMoney(netWorth.loansDebt)}
          </div>
        </div>
      </div>

      {/* Scaled Net Worth Trajectory & Future Forecast */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div className="card-title">
            <TrendingUp size={16} color="#10b981" /> Net Worth Trajectory &amp; Future Forecast
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Includes projected savings, investment compounding &amp; monthly mortgage/debt principal paydown
          </span>
        </div>
        <NetWorthChart netWorth={netWorth} expanded={true} />
      </div>

      <div className="dashboard-grid">
        {/* Assets */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <TrendingUp size={16} color="#10b981" /> Assets ({assets.length})
            </div>
            <strong className="mono" style={{ color: '#34d399' }}>
              {fmtMoney(netWorth.totalAssets)}
            </strong>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: a.color }} />
                        <strong>{a.name}</strong> {a.mask ? `••${a.mask}` : ''}
                      </span>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 3 }}>
                        {a.institution} · {a.subtype || a.type}
                      </div>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 600, color: '#34d399' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm mono"
                        style={{ color: '#34d399' }}
                        onClick={() => handleUpdateBalance(a.id, a.balance)}
                        title="Click to update balance"
                      >
                        {fmtMoney(a.balance)}
                      </button>
                    </td>
                    <td style={{ textAlign: 'right', width: 40 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleDelete(a.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Liabilities */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Liabilities ({liabilities.length})</div>
            <strong className="mono" style={{ color: '#fda4af' }}>
              -{fmtMoney(netWorth.totalLiabilities)}
            </strong>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {liabilities.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: a.color }} />
                        <strong>{a.name}</strong> {a.mask ? `••${a.mask}` : ''}
                      </span>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 3 }}>
                        {a.institution} · {a.apr ? `${a.apr}% APR` : a.type}
                      </div>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm mono"
                        style={{ color: '#fda4af' }}
                        onClick={() => handleUpdateBalance(a.id, a.balance)}
                        title="Click to update balance"
                      >
                        -{fmtMoney(a.balance)}
                      </button>
                    </td>
                    <td style={{ textAlign: 'right', width: 40 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleDelete(a.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>
              Add Account, Cash, or Any External Asset
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
              Pick a quick preset or type any custom thing of value (cash, Venmo, gift cards,
              property, vehicles, collectibles, crypto, IOUs, or liabilities).
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
              {ASSET_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="btn btn-sm"
                  style={{
                    fontSize: 11.5,
                    borderColor: form.subtype === p.subtype && form.type === p.type ? p.color : undefined,
                  }}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      name: p.name || prev.name,
                      institution: p.inst,
                      type: p.type,
                      subtype: p.subtype,
                      color: p.color,
                    }))
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>
            <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Asset / Account Name</label>
                  <input
                    className="input"
                    placeholder="e.g., Safe Cash, Gold Coins, Honda CR-V, Venmo"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Source / Custodian / Category</label>
                  <input
                    className="input"
                    placeholder="e.g., Physical Cash, Self-Custody, Chase"
                    value={form.institution}
                    onChange={(e) => setForm({ ...form, institution: e.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Asset / Liability Class</label>
                  <select
                    className="select"
                    value={form.type}
                    onChange={(e) => setForm({ ...form, type: e.target.value })}
                  >
                    <option value="cash">Cash / Physical Wallet (Liquid Asset)</option>
                    <option value="depository">Checking / Savings / Venmo / PayPal (Liquid Asset)</option>
                    <option value="investment">Brokerage / Stocks (Investment Asset)</option>
                    <option value="retirement">401(k) / IRA / HSA (Retirement Asset)</option>
                    <option value="crypto">Crypto / Precious Metals (Investment Asset)</option>
                    <option value="property">Home / Real Estate / Vehicle (Property Asset)</option>
                    <option value="other_asset">Gift Card / Collectible / IOU / Misc Thing of Value</option>
                    <option value="credit">Credit Card (Liability)</option>
                    <option value="loan">Loan / Mortgage / Debt (Liability)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Last 4 Digits (optional)</label>
                  <input
                    className="input"
                    maxLength={4}
                    placeholder="4821"
                    value={form.mask}
                    onChange={(e) => setForm({ ...form, mask: e.target.value })}
                  />
                </div>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Current Balance ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    value={form.balance}
                    onChange={(e) => setForm({ ...form, balance: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Tag Accent Color</label>
                  <input
                    type="color"
                    className="input"
                    style={{ height: 38, padding: 4 }}
                    value={form.color}
                    onChange={(e) => setForm({ ...form, color: e.target.value })}
                  />
                </div>
              </div>
              {(form.type === 'credit' || form.type === 'loan') && (
                <div className="form-grid">
                  <div className="field">
                    <label>Credit Limit ($)</label>
                    <input
                      type="number"
                      className="input"
                      value={form.credit_limit}
                      onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>APR (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      className="input"
                      value={form.apr}
                      onChange={(e) => setForm({ ...form, apr: e.target.value })}
                    />
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowAdd(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

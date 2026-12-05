import React, { useEffect, useState, useCallback } from 'react';
import {
  Calculator,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  CalendarClock,
  PiggyBank,
  CreditCard,
  Wallet,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type Account } from '../types';

interface Props {
  accounts: Account[];
  onDataChanged: () => void;
  onNavigate: (tab: string) => void;
}

interface AffordabilityResult {
  itemName: string;
  price: number;
  paymentMode: 'cash' | 'card' | 'plan';
  sinkingFundApplied: number;
  netPriceAfterFund: number;
  upfrontCash: number;
  financedAmount: number;
  planMonths: number;
  planApr: number;
  newMonthlyPayment: number;
  totalInterestCost: number;
  totalCostWithInterest: number;
  score: number;
  verdict: 'comfortable' | 'stretch' | 'high_risk';
  baseline: {
    monthlyIncome: number;
    incomeWasEstimated: boolean;
    estMonthlyEverydaySpend: number;
    existingDebtMinimums: number;
    existingPlanMonthly: number;
    currentMonthlySurplus: number;
    surplusAfterPurchase: number;
    pctOfSurplusUsed: number;
    liquidCashBefore: number;
    cashAfterUpfront: number;
    emergencyMonthsBefore: number;
    emergencyMonthsAfter: number;
  };
  cardImpact: {
    accountId: string;
    accountName: string;
    color: string;
    limit: number;
    utilBefore: number;
    utilAfter: number;
    overallUtilBefore: number;
    overallUtilAfter: number;
  } | null;
  saveInstead: {
    suggestedMonthlySave: number;
    monthsToSaveCash: number;
  };
  reasons: Array<{ type: 'good' | 'warn' | 'risk'; text: string }>;
}

interface FundOption {
  id: string;
  name: string;
  current_saved: number;
}

export const AffordabilityPlannerView: React.FC<Props> = ({
  accounts,
  onDataChanged,
  onNavigate,
}) => {
  const creditCards = accounts.filter((a) => a.type === 'credit');
  const [funds, setFunds] = useState<FundOption[]>([]);

  const [itemName, setItemName] = useState('OLED TV / New Laptop');
  const [price, setPrice] = useState('1200');
  const [paymentMode, setPaymentMode] = useState<'cash' | 'card' | 'plan'>('plan');
  const [accountId, setAccountId] = useState(creditCards[0]?.id || accounts[0]?.id || '');
  const [planMonths, setPlanMonths] = useState('12');
  const [planApr, setPlanApr] = useState('0');
  const [downPayment, setDownPayment] = useState('0');
  const [sinkingFundId, setSinkingFundId] = useState('');
  const [monthlyIncomeOverride, setMonthlyIncomeOverride] = useState('');

  const [result, setResult] = useState<AffordabilityResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<{ sinkingFunds: FundOption[] }>('/budgets')
      .then((res) => setFunds(res.sinkingFunds || []))
      .catch(() => {});
  }, []);

  const evaluate = useCallback(async () => {
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0) return;
    const res = await api<AffordabilityResult>('/affordability/check', {
      method: 'POST',
      body: JSON.stringify({
        itemName: itemName.trim() || 'Planned Purchase',
        price: p,
        paymentMode,
        accountId: paymentMode !== 'cash' ? accountId : undefined,
        planMonths: Number(planMonths || 12),
        planApr: Number(planApr || 0),
        downPayment: Number(downPayment || 0),
        sinkingFundId: sinkingFundId || undefined,
        monthlyIncomeOverride: monthlyIncomeOverride ? Number(monthlyIncomeOverride) : undefined,
      }),
    });
    setResult(res);
  }, [
    itemName,
    price,
    paymentMode,
    accountId,
    planMonths,
    planApr,
    downPayment,
    sinkingFundId,
    monthlyIncomeOverride,
  ]);

  useEffect(() => {
    const t = setTimeout(evaluate, 200);
    return () => clearTimeout(t);
  }, [evaluate]);

  const handleLogIsolatedPlan = async () => {
    if (!result) return;
    const targetAcct = accountId || accounts[0]?.id;
    if (!targetAcct) return;
    const promoEnd = new Date();
    promoEnd.setMonth(promoEnd.getMonth() + result.planMonths);
    await api('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        account_id: targetAcct,
        date: new Date().toISOString().slice(0, 10),
        raw_name: result.itemName,
        store_name: result.itemName,
        amount: result.price,
        direction: 'debit',
        category: 'Planned Purchase',
        is_isolated: true,
        plan_label:
          paymentMode === 'plan'
            ? `${result.planApr}% APR ${result.planMonths}-Mo Plan — ${result.itemName}`
            : `Planned Purchase — ${result.itemName}`,
        plan_total_months: paymentMode === 'plan' ? result.planMonths : null,
        plan_current_month: paymentMode === 'plan' ? 1 : null,
        plan_apr: paymentMode === 'plan' ? result.planApr : null,
        plan_promo_end: paymentMode === 'plan' ? promoEnd.toISOString().slice(0, 10) : null,
        sinking_fund_id: sinkingFundId || null,
      }),
    });
    setNotice(`Added "${result.itemName}" as an Isolated Planned Purchase in your ledger.`);
    onDataChanged();
  };

  const handleCreateSinkingFund = async () => {
    if (!result) return;
    const targetDate = new Date();
    targetDate.setMonth(targetDate.getMonth() + Math.max(1, result.saveInstead.monthsToSaveCash));
    await api('/sinking-funds', {
      method: 'POST',
      body: JSON.stringify({
        name: `Save for: ${result.itemName}`,
        target_amount: result.price,
        current_saved: Number(downPayment || 0),
        monthly_contribution: result.saveInstead.suggestedMonthlySave,
        target_date: targetDate.toISOString().slice(0, 10),
        color: '#10b981',
        notes: 'Created from Can I Afford This? planner',
      }),
    });
    setNotice(`Created Sinking Fund goal for "${result.itemName}" (${result.saveInstead.monthsToSaveCash} months to buy 100% cash).`);
    onDataChanged();
  };

  const verdictStyle = (() => {
    if (!result) return { color: '#94a3b8', bg: 'var(--bg-subtle)', label: 'Calculating...' };
    if (result.verdict === 'comfortable') {
      return {
        color: '#34d399',
        bg: 'rgba(16, 185, 129, 0.1)',
        border: 'rgba(16, 185, 129, 0.4)',
        label: 'YES — COMFORTABLY AFFORDABLE',
        icon: <CheckCircle2 size={22} color="#34d399" />,
      };
    }
    if (result.verdict === 'stretch') {
      return {
        color: '#fbbf24',
        bg: 'rgba(245, 158, 11, 0.1)',
        border: 'rgba(245, 158, 11, 0.4)',
        label: 'CAUTION — DOABLE BUT TIGHT',
        icon: <AlertTriangle size={22} color="#fbbf24" />,
      };
    }
    return {
      color: '#fda4af',
      bg: 'rgba(244, 63, 94, 0.1)',
      border: 'rgba(244, 63, 94, 0.4)',
      label: 'HIGH RISK — BETTER TO WAIT OR SAVE',
      icon: <XCircle size={22} color="#f43f5e" />,
    };
  })();

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>"Can I Afford This?" Purchase & Payment-Plan Planner</h2>
          <p className="page-subtitle">
            Test any purchase or payment plan against your real cash reserves, monthly surplus,
            existing payment plans, and credit card utilization before buying.
          </p>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      <div className="dashboard-grid">
        {/* Left: Interactive Purchase & Payment-Plan Inputs */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Calculator size={16} color="#6366f1" /> Describe the Purchase
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label>What are you buying?</label>
                <input
                  className="input"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g., New Laptop, Tires, Vacation"
                />
              </div>
              <div className="field">
                <label>Total Price ($)</label>
                <input
                  type="number"
                  min="1"
                  step="10"
                  className="input mono"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>How would you pay?</label>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={paymentMode === 'cash' ? 'active' : ''}
                  onClick={() => setPaymentMode('cash')}
                >
                  Pay Cash Today
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={paymentMode === 'card' ? 'active' : ''}
                  onClick={() => setPaymentMode('card')}
                >
                  Credit Card
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={paymentMode === 'plan' ? 'active' : ''}
                  onClick={() => setPaymentMode('plan')}
                >
                  Payment Plan
                </button>
              </div>
            </div>

            {paymentMode !== 'cash' && (
              <div className="field">
                <label>Credit Card (to check utilization impact)</label>
                <select
                  className="select"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  {creditCards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.mask ? `(••${c.mask})` : ''} — Bal {fmtMoney(c.balance)}
                      {c.credit_limit ? ` / ${fmtMoney(c.credit_limit)}` : ''}
                    </option>
                  ))}
                  {creditCards.length === 0 && <option value="">No credit cards yet</option>}
                </select>
              </div>
            )}

            {paymentMode === 'plan' && (
              <div className="form-grid">
                <div className="field">
                  <label>Installment Months</label>
                  <select
                    className="select"
                    value={planMonths}
                    onChange={(e) => setPlanMonths(e.target.value)}
                  >
                    <option value="3">3 months</option>
                    <option value="6">6 months</option>
                    <option value="12">12 months</option>
                    <option value="18">18 months</option>
                    <option value="24">24 months</option>
                    <option value="36">36 months</option>
                  </select>
                </div>
                <div className="field">
                  <label>Plan APR (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="40"
                    step="0.25"
                    className="input mono"
                    value={planApr}
                    onChange={(e) => setPlanApr(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>Down Payment ($)</label>
                <input
                  type="number"
                  min="0"
                  className="input mono"
                  value={downPayment}
                  onChange={(e) => setDownPayment(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Apply Sinking Fund (optional)</label>
                <select
                  className="select"
                  value={sinkingFundId}
                  onChange={(e) => setSinkingFundId(e.target.value)}
                >
                  <option value="">None (pay from cash/card)</option>
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({fmtMoney(f.current_saved)} saved)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label>
                Monthly Take-Home Income Override (optional — auto-detected:{' '}
                <span className="mono">
                  {result ? fmtMoney(result.baseline.monthlyIncome) : '...'}
                </span>
                )
              </label>
              <input
                type="number"
                className="input mono"
                placeholder="Leave blank to use detected income"
                value={monthlyIncomeOverride}
                onChange={(e) => setMonthlyIncomeOverride(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Right: Live Affordability Verdict & Financial Situation Impact */}
        {result && (
          <div
            className="card"
            style={{
              background: verdictStyle.bg,
              borderColor: verdictStyle.border,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {verdictStyle.icon}
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.06em', color: verdictStyle.color }}>
                    {verdictStyle.label}
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>
                    {result.itemName} · <span className="mono">{fmtMoney(result.price)}</span>
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Affordability Score</div>
                <div className="mono" style={{ fontSize: 28, fontWeight: 800, color: verdictStyle.color }}>
                  {result.score}
                  <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>/100</span>
                </div>
              </div>
            </div>

            {/* Key Impact Numbers */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 10,
                marginBottom: 14,
              }}
            >
              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Wallet size={12} /> Cash Reserve After
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 700, marginTop: 3 }}>
                  {fmtMoney(result.baseline.cashAfterUpfront)}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {result.baseline.emergencyMonthsAfter} mo runway (was {result.baseline.emergencyMonthsBefore} mo)
                </div>
              </div>

              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <CalendarClock size={12} />{' '}
                  {result.paymentMode === 'plan' ? `${result.planMonths}-Mo Installment` : 'Monthly Surplus'}
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 700, marginTop: 3 }}>
                  {result.paymentMode === 'plan'
                    ? `${fmtMoney(result.newMonthlyPayment)}/mo`
                    : `${fmtMoney(result.baseline.currentMonthlySurplus)}/mo`}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {result.paymentMode === 'plan'
                    ? `Surplus left: ${fmtMoney(result.baseline.surplusAfterPurchase)}/mo`
                    : `Interest cost: ${fmtMoney(result.totalInterestCost)}`}
                </div>
              </div>

              {result.cardImpact && (
                <div
                  style={{
                    gridColumn: '1 / -1',
                    padding: 11,
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CreditCard size={14} color={result.cardImpact.color} />
                    <strong>{result.cardImpact.accountName}</strong> Utilization Impact
                  </span>
                  <span className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
                    {result.cardImpact.utilBefore}% →{' '}
                    <span
                      style={{
                        color:
                          result.cardImpact.utilAfter > 30 ? '#fda4af' : '#34d399',
                      }}
                    >
                      {result.cardImpact.utilAfter}%
                    </span>{' '}
                    <span style={{ color: 'var(--text-dim)', fontWeight: 400, fontSize: 11.5 }}>
                      (Overall {result.cardImpact.overallUtilBefore}% → {result.cardImpact.overallUtilAfter}%)
                    </span>
                  </span>
                </div>
              )}
            </div>

            {/* Detailed Reasons */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 14 }}>
              {result.reasons.map((r, idx) => (
                <div
                  key={idx}
                  style={{
                    fontSize: 12.5,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 7,
                    color:
                      r.type === 'good' ? '#a7f3d0' : r.type === 'warn' ? '#fde68a' : '#fecdd3',
                  }}
                >
                  <span>{r.type === 'good' ? '✓' : r.type === 'warn' ? '⚠' : '✕'}</span>
                  <span>{r.text}</span>
                </div>
              ))}
            </div>

            {/* Save Instead Suggestion */}
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 9,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                fontSize: 12.5,
                color: 'var(--text-muted)',
                marginBottom: 14,
              }}
            >
              <strong>Save-First Option:</strong> Setting aside{' '}
              <strong className="mono" style={{ color: '#34d399' }}>
                {fmtMoney(result.saveInstead.suggestedMonthlySave)}/mo
              </strong>{' '}
              lets you buy this 100% cash in{' '}
              <strong>{result.saveInstead.monthsToSaveCash} month(s)</strong> with zero debt.
            </div>

            {/* 1-Click Actions */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleLogIsolatedPlan}
              >
                <CalendarClock size={14} /> Log as Isolated Payment Plan
              </button>
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                onClick={handleCreateSinkingFund}
              >
                <PiggyBank size={14} /> Create Sinking Fund Goal
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('optimizer')}
              >
                View 0% Promos →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

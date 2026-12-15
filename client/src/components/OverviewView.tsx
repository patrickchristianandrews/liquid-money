import React, { useState } from 'react';
import {
  TrendingUp,
  CreditCard,
  Wallet,
  Sparkles,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
  CalendarClock,
  Store,
  AlertTriangle,
  CheckCircle2,
  Info,
  Package,
  RefreshCw,
  Trash2,
  X,
  Home,
  PiggyBank,
  Scale,
  Users,
  Upload,
  Plus,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type OverviewResponse } from '../types';
import { NetWorthChart } from './NetWorthChart';

interface Props {
  data: OverviewResponse;
  includeIsolated: boolean;
  onToggleIsolated: (val: boolean) => void;
  onNavigate: (tab: string) => void;
  onRefresh: () => void;
}

type PanelId =
  | 'networth'
  | 'accounts'
  | 'categories'
  | 'stores'
  | 'insights'
  | 'isolated'
  | 'recurring';

export const OverviewView: React.FC<Props> = ({
  data,
  includeIsolated,
  onToggleIsolated,
  onNavigate,
  onRefresh,
}) => {
  // Expandable dashboard state: compact vs expanded mode + per-panel collapse & wide-span expand
  const isNarrowScreen = typeof window !== 'undefined' && window.innerWidth <= 640;
  const [dashboardMode, setDashboardMode] = useState<'compact' | 'expanded'>('compact');
  const [collapsed, setCollapsed] = useState<Record<PanelId, boolean>>({
    networth: false,
    accounts: false,
    categories: false,
    stores: isNarrowScreen,
    insights: isNarrowScreen,
    isolated: isNarrowScreen,
    recurring: isNarrowScreen,
  });
  const [widePanels, setWidePanels] = useState<Record<PanelId, boolean>>({
    networth: false,
    accounts: false,
    categories: false,
    stores: false,
    insights: false,
    isolated: true,
    recurring: true,
  });

  const toggleCollapse = (id: PanelId) =>
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleWide = (id: PanelId) =>
    setWidePanels((prev) => ({ ...prev, [id]: !prev[id] }));

  const applyDashboardMode = (mode: 'compact' | 'expanded') => {
    setDashboardMode(mode);
    if (mode === 'expanded') {
      setCollapsed({
        networth: false,
        accounts: false,
        categories: false,
        stores: false,
        insights: false,
        isolated: false,
        recurring: false,
      });
      setWidePanels({
        networth: true,
        accounts: true,
        categories: false,
        stores: false,
        insights: true,
        isolated: true,
        recurring: true,
      });
    } else {
      setCollapsed({
        networth: false,
        accounts: false,
        categories: false,
        stores: false,
        insights: false,
        isolated: false,
        recurring: true,
      });
      setWidePanels({
        networth: false,
        accounts: false,
        categories: false,
        stores: false,
        insights: false,
        isolated: true,
        recurring: true,
      });
    }
  };

  const [clearingDemo, setClearingDemo] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [blockPopup, setBlockPopup] = useState<
    | { kind: 'networth' }
    | { kind: 'debt' }
    | { kind: 'spend' }
    | { kind: 'isolated' }
    | { kind: 'cycle'; metric: 'income' | 'spend' | 'pace' | 'left' }
    | { kind: 'account'; acct: OverviewResponse['insights']['spendByAccount'][number] }
    | { kind: 'category'; cat: OverviewResponse['insights']['trueCategories'][number] }
    | { kind: 'store'; store: OverviewResponse['insights']['topStores'][number] }
    | { kind: 'insight'; card: OverviewResponse['insights']['cards'][number] }
    | { kind: 'recurring'; rec: OverviewResponse['insights']['recurring'][number] }
    | null
  >(null);

  const handleClearDemo = async (mode: 'demo_only' | 'all') => {
    setClearingDemo(true);
    try {
      await api('/connectors/demo/clear', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      onRefresh();
    } finally {
      setClearingDemo(false);
    }
  };

  const handleLoadSample = async () => {
    setLoadingSample(true);
    try {
      await api('/connectors/demo/reset', { method: 'POST' });
      onRefresh();
    } finally {
      setLoadingSample(false);
    }
  };

  const {
    netWorth,
    debt,
    insights,
    promoAlerts = [],
    priceCreep = [],
    rewards,
    cycleAnalytics,
    billReminders,
    hasDemoData,
  } = data;

  const isEmptyVault = netWorth.accounts.length === 0;

  const PanelControls: React.FC<{ id: PanelId }> = ({ id }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <button
        type="button"
        className="btn btn-ghost btn-sm hide-mobile"
        title={widePanels[id] ? 'Restore standard width' : 'Expand panel full width'}
        onClick={() => toggleWide(id)}
      >
        {widePanels[id] ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        title={collapsed[id] ? 'Expand section' : 'Collapse section'}
        onClick={() => toggleCollapse(id)}
      >
        {collapsed[id] ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
      </button>
    </div>
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Home</h1>
          <p className="page-subtitle">
            {isEmptyVault
              ? 'Welcome to Liquid Money — everything stays private on your device.'
              : 'Your net worth, cards, and everyday spending at a glance.'}
          </p>
        </div>

        {!isEmptyVault && (
          <div className="toolbar">
            <div className="segmented hide-mobile" title="Switch between compact and expanded dashboard layouts">
              <button
                type="button"
                className={dashboardMode === 'compact' ? 'active' : ''}
                onClick={() => applyDashboardMode('compact')}
              >
                Compact
              </button>
              <button
                type="button"
                className={dashboardMode === 'expanded' ? 'active' : ''}
                onClick={() => applyDashboardMode('expanded')}
              >
                Expanded View
              </button>
            </div>

            {insights.isolatedSummary.count > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${includeIsolated ? 'btn-primary' : ''}`}
                onClick={() => onToggleIsolated(!includeIsolated)}
                title="Show or hide 0% / payment-plan purchases inside everyday spending totals"
              >
                <CalendarClock size={14} />
                {includeIsolated ? 'Payment Plans: Shown' : 'Payment Plans: Hidden'}
              </button>
            )}

            <button type="button" className="btn btn-sm" onClick={onRefresh}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        )}
      </div>

      {/* Friendly First-Time Empty State — No intimidating $0.00 charts */}
      {isEmptyVault && (
        <div
          className="card"
          style={{
            marginBottom: 18,
            padding: '24px 20px',
            borderColor: 'rgba(16, 185, 129, 0.45)',
            background: 'linear-gradient(180deg, rgba(16, 185, 129, 0.08), rgba(20, 28, 44, 0.96))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Sparkles size={20} color="#34d399" />
            <h2 style={{ fontSize: 19, fontWeight: 700 }}>Welcome to Liquid Money!</h2>
          </div>
          <p style={{ fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.55, marginBottom: 18, maxWidth: 620 }}>
            Your private vault is locked and ready. Add your first bank statement or account in under
            30 seconds — or load a sample profile to explore first.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="btn btn-emerald"
              onClick={() => onNavigate('connect')}
            >
              <Upload size={16} /> Upload Bank Statement (PDF / CSV)
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate('connect')}
            >
              <Plus size={16} /> Add Account Manually
            </button>
            <button
              type="button"
              className="btn"
              disabled={loadingSample}
              onClick={handleLoadSample}
            >
              <Sparkles size={15} /> {loadingSample ? 'Loading Sample...' : 'Preview Sample Data'}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('cashflow')}>
              <Scale size={14} color="#10b981" /> Set Up Paychecks &amp; Bills
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('mortgage')}>
              <Home size={14} color="#6366f1" /> Track Mortgage
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('retirement')}>
              <PiggyBank size={14} color="#06b6d4" /> Track 401(k)
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('family')}>
              <Users size={14} color="#a855f7" /> Add Partner / Family
            </button>
          </div>
        </div>
      )}

      {/* Sample Data Banner — 1-Click Clear to Start Setting Up Your Real Finances */}
      {hasDemoData && (
        <div
          className="alert-banner alert-violet"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
            <Sparkles size={16} />
            <span>
              <strong>Sample Profile Active:</strong> Exploring how Liquid Money works? Clear the
              example data in one click whenever you&apos;re ready to set up your real accounts.
            </span>
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={clearingDemo}
              onClick={() => handleClearDemo('demo_only')}
            >
              <Trash2 size={13} /> {clearingDemo ? 'Clearing...' : 'Clear Sample Data'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${confirmClearAll ? 'btn-danger' : 'btn-primary'}`}
              disabled={clearingDemo}
              onClick={async () => {
                if (!confirmClearAll) {
                  setConfirmClearAll(true);
                  return;
                }
                setConfirmClearAll(false);
                await handleClearDemo('all');
                onNavigate('connect');
              }}
            >
              {confirmClearAll ? 'Tap Again to Wipe All & Start Blank' : 'Start Blank & Connect Accounts →'}
            </button>
          </div>
        </div>
      )}

      {!isEmptyVault && (
        <>
          {/* Primary 2x2 KPI Strip — Front & Center Above the Fold */}
          <div className="kpi-grid">
            <div className="kpi-card clickable-block" onClick={() => setBlockPopup({ kind: 'networth' })}>
              <div className="kpi-label">
                <span>Net Worth</span>
                <TrendingUp size={15} color="#10b981" />
              </div>
              <div className="kpi-value mono" style={{ color: netWorth.netWorth >= 0 ? '#34d399' : '#fda4af' }}>
                {fmtMoney(netWorth.netWorth)}
              </div>
              <div className="kpi-sub">
                Assets {fmtMoney(netWorth.totalAssets)} − Debt {fmtMoney(netWorth.totalLiabilities)}
              </div>
            </div>

            <div className="kpi-card clickable-block" onClick={() => setBlockPopup({ kind: 'debt' })}>
              <div className="kpi-label">
                <span>Credit Card Debt</span>
                <CreditCard size={15} color="#f59e0b" />
              </div>
              <div className="kpi-value mono" style={{ color: '#fbbf24' }}>
                {fmtMoney(netWorth.creditCardDebt)}
              </div>
              <div className="kpi-sub">
                {debt.overallUtilization}% of {fmtMoney(debt.totalCreditLimit)} limit
              </div>
            </div>

            <div className="kpi-card clickable-block" onClick={() => setBlockPopup({ kind: 'spend' })}>
              <div className="kpi-label">
                <span>Everyday Spend</span>
                <Wallet size={15} color="#818cf8" />
              </div>
              <div className="kpi-value mono">{fmtMoney(insights.totalSpending)}</div>
              <div className="kpi-sub">
                Spent {fmtMoney(insights.totalDebits)}
                {insights.totalCredits > 0 && (
                  <>
                    {' '}· <span style={{ color: '#34d399' }}>Refunds +{fmtMoney(insights.totalCredits)}</span>
                  </>
                )}
              </div>
            </div>

            <div className="kpi-card clickable-block" onClick={() => setBlockPopup({ kind: 'isolated' })}>
              <div className="kpi-label">
                <span>Payment Plans</span>
                <CalendarClock size={15} color="#c084fc" />
              </div>
              <div className="kpi-value mono" style={{ color: '#d8b4fe' }}>
                {fmtMoney(insights.isolatedSummary.total)}
              </div>
              <div className="kpi-sub">
                {insights.isolatedSummary.count} active plan{insights.isolatedSummary.count === 1 ? '' : 's'}
              </div>
            </div>
          </div>

          {/* Money Hub — 1-Tap Quick Access */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 155px), 1fr))',
              gap: 10,
              marginBottom: 16,
            }}
          >
            <button
              type="button"
              className="card clickable-block"
              style={{ textAlign: 'left', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
              onClick={() => onNavigate('cashflow')}
            >
              <Scale size={18} color="#10b981" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Paychecks &amp; Bills</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Spend vs. Incoming</div>
              </div>
            </button>
            <button
              type="button"
              className="card clickable-block"
              style={{ textAlign: 'left', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
              onClick={() => onNavigate('mortgage')}
            >
              <Home size={18} color="#6366f1" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Mortgage &amp; Home</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>P&amp;I, Escrow &amp; Payoff</div>
              </div>
            </button>
            <button
              type="button"
              className="card clickable-block"
              style={{ textAlign: 'left', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
              onClick={() => onNavigate('retirement')}
            >
              <PiggyBank size={18} color="#06b6d4" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>401(k) &amp; Savings</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Match &amp; 2026 Limits</div>
              </div>
            </button>
            <button
              type="button"
              className="card clickable-block"
              style={{ textAlign: 'left', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
              onClick={() => onNavigate('family')}
            >
              <Users size={18} color="#a855f7" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Family / Partner</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Private or Joint Vault</div>
              </div>
            </button>
          </div>

      {/* Active Custom Spending Cycle Bar — Projected Income, Cycle Spend & Spend Left (/day) */}
      {cycleAnalytics && (() => {
        const cp = cycleAnalytics.currentPeriod;
        const projInc = cp.projectedCycleIncome ?? cp.income;
        const projIncDay = cp.projectedIncomePerDay ?? 0;
        const budDay = cp.budgetedSpendPerDay ?? 0;
        const spendLeft = cp.currentSpendLeft ?? 0;
        const remDay = cp.remainingSpendPerDay ?? 0;
        const paceDiff = cp.dailySpendVsBudget ?? 0;
        const overPace = budDay > 0 && paceDiff > 0;
        return (
          <div
            className="card"
            style={{
              marginBottom: 16,
              padding: '14px 16px',
              borderColor: 'rgba(99, 102, 241, 0.3)',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }}>
                <span className="pill pill-fuzzy">
                  <CalendarClock size={12} /> {cycleAnalytics.activeCycle.name}
                </span>
                <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  {cp.start} → {cp.end} · Day {cp.daysElapsed}/{cp.daysTotal} ({cp.daysRemaining}d left)
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onNavigate('cycles')}
              >
                Daily Breakdown &amp; Cycles →
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))',
                gap: 10,
              }}
            >
              <div
                className="clickable-block"
                onClick={() => setBlockPopup({ kind: 'cycle', metric: 'income' })}
                style={{ padding: '9px 12px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Projected Income</div>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                  <strong className="mono" style={{ fontSize: 15.5, color: '#34d399' }}>
                    {fmtMoney(projInc)}
                  </strong>
                  <span className="mono" style={{ fontSize: 11.5, color: '#34d399' }}>
                    {fmtMoney(projIncDay)}/d
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  Logged: {fmtMoney(cp.income)}
                </div>
              </div>

              <div
                className="clickable-block"
                onClick={() => setBlockPopup({ kind: 'cycle', metric: 'spend' })}
                style={{ padding: '9px 12px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Projected Spend</div>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                  <strong className="mono" style={{ fontSize: 15.5, color: overPace ? '#fda4af' : '#fbbf24' }}>
                    {fmtMoney(cp.projectedEndOfCycleSpend)}
                  </strong>
                  <span className="mono" style={{ fontSize: 11.5, color: overPace ? '#fda4af' : '#34d399' }}>
                    {fmtMoney(cp.dailyBurnRate)}/d
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  Spent so far: {fmtMoney(cp.netSpend)}
                </div>
              </div>

              <div
                className="clickable-block"
                onClick={() => setBlockPopup({ kind: 'cycle', metric: 'pace' })}
                style={{ padding: '9px 12px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Daily Pace vs. Budgeted</div>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                  <strong className="mono" style={{ fontSize: 16, color: overPace ? '#fda4af' : '#34d399' }}>
                    {fmtMoney(cp.dailyBurnRate)}/d
                  </strong>
                  <span className="mono" style={{ fontSize: 12, color: '#a5b4fc' }}>
                    vs {fmtMoney(budDay)}/d
                  </span>
                </div>
                <div style={{ fontSize: 11, color: overPace ? '#fda4af' : '#34d399', marginTop: 2 }}>
                  {budDay > 0
                    ? paceDiff <= 0
                      ? `${fmtMoney(Math.abs(paceDiff))}/day under budget`
                      : `+${fmtMoney(paceDiff)}/day over budget`
                    : 'Set budgets for daily target'}
                </div>
              </div>

              <div
                className="clickable-block"
                onClick={() => setBlockPopup({ kind: 'cycle', metric: 'left' })}
                style={{ padding: '9px 12px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Current Spend Left</div>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                  <strong className="mono" style={{ fontSize: 16, color: spendLeft >= 0 ? '#38bdf8' : '#fda4af' }}>
                    {fmtMoney(spendLeft)}
                  </strong>
                  <span className="mono" style={{ fontSize: 12, color: spendLeft >= 0 ? '#38bdf8' : '#fda4af' }}>
                    {fmtMoney(remDay)}/day
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {cp.daysRemaining > 0
                    ? `Across ${cp.daysRemaining} remaining day${cp.daysRemaining === 1 ? '' : 's'}`
                    : 'Final day of cycle'}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Alert Ribbon: Upcoming Bills Due, Urgent 0% APR Promos, Price Creep, Missed Rewards */}
      {((billReminders && (billReminders.overdueCount > 0 || billReminders.dueWithin7DaysCount > 0)) ||
        promoAlerts.some((p) => p.urgency === 'critical') ||
        priceCreep.length > 0 ||
        (rewards && rewards.annualizedMissedRewards >= 20)) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          {billReminders && (billReminders.overdueCount > 0 || billReminders.dueWithin7DaysCount > 0) && (
            <button
              type="button"
              className={`alert-banner ${billReminders.overdueCount > 0 ? 'alert-error' : 'alert-violet'}`}
              style={{ margin: 0, cursor: 'pointer', flex: '1 1 280px', textAlign: 'left' }}
              onClick={() => onNavigate('recurring')}
            >
              <CalendarClock size={15} />
              <span>
                <strong>
                  {billReminders.overdueCount > 0
                    ? `${billReminders.overdueCount} Overdue Bill${billReminders.overdueCount > 1 ? 's' : ''}`
                    : `${billReminders.dueWithin7DaysCount} Bill${billReminders.dueWithin7DaysCount > 1 ? 's' : ''} Due in 7 Days`}
                  :
                </strong>{' '}
                <strong className="mono">{fmtMoney(billReminders.dueWithin7DaysTotal)}</strong> total
                {billReminders.nextUrgentBill && (
                  <>
                    {' '}
                    · Next: <strong>{billReminders.nextUrgentBill.name}</strong> (
                    {fmtMoney(billReminders.nextUrgentBill.amount)}{' '}
                    {billReminders.nextUrgentBill.daysUntilDue < 0
                      ? `${Math.abs(billReminders.nextUrgentBill.daysUntilDue)}d overdue`
                      : billReminders.nextUrgentBill.daysUntilDue === 0
                        ? 'due today'
                        : `in ${billReminders.nextUrgentBill.daysUntilDue}d`}
                    )
                  </>
                )}
              </span>
            </button>
          )}
          {promoAlerts
            .filter((p) => p.urgency === 'critical')
            .map((p) => (
              <button
                key={p.id}
                type="button"
                className="alert-banner alert-error"
                style={{ margin: 0, cursor: 'pointer', flex: '1 1 260px', textAlign: 'left' }}
                onClick={() => onNavigate('optimizer')}
              >
                <AlertTriangle size={15} />
                <span>
                  <strong>0% Promo Expiring in {p.daysUntilPromoEnd}d:</strong> {p.store_name} — pay{' '}
                  <strong className="mono">{fmtMoney(p.requiredMonthlyToBeatPromo)}/mo</strong> to avoid ~
                  {fmtMoney(p.deferredInterestRisk)} deferred interest.
                </span>
              </button>
            ))}
          {priceCreep.slice(0, 1).map((pc) => (
            <button
              key={pc.storeName}
              type="button"
              className="alert-banner alert-violet"
              style={{ margin: 0, cursor: 'pointer', flex: '1 1 260px', textAlign: 'left' }}
              onClick={() => onNavigate('recurring')}
            >
              <AlertTriangle size={15} />
              <span>
                <strong>Subscription Price Creep:</strong> {pc.storeName} rose from{' '}
                {fmtMoney(pc.previousAmount)} → {fmtMoney(pc.latestAmount)} (+{pc.pctIncrease}% / +
                {fmtMoney(pc.annualImpact)}/yr).
              </span>
            </button>
          ))}
          {rewards && rewards.annualizedMissedRewards >= 20 && (
            <button
              type="button"
              className="alert-banner alert-success"
              style={{ margin: 0, cursor: 'pointer', flex: '1 1 260px', textAlign: 'left' }}
              onClick={() => onNavigate('optimizer')}
            >
              <Sparkles size={15} />
              <span>
                <strong>Card Rewards Opportunity:</strong> Earn{' '}
                <strong className="mono">+{fmtMoney(rewards.annualizedMissedRewards)}/yr</strong> by
                swapping cards on {rewards.opportunities.length} category(s).
              </span>
            </button>
          )}
        </div>
      )}

      {/* Expandable Modular Dashboard Grid */}
      <div className="dashboard-grid">
        {/* 1. Net Worth Trend */}
        <section className={`card ${widePanels.networth ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <TrendingUp size={16} color="#10b981" /> Net Worth Trajectory
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('networth')}
              >
                Details
              </button>
              <PanelControls id="networth" />
            </div>
          </div>

          {!collapsed.networth && (
            <>
              <NetWorthChart netWorth={netWorth} expanded={widePanels.networth} />

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
                  gap: 10,
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: '1px solid var(--border)',
                  fontSize: 12.5,
                }}
              >
                <button
                  type="button"
                  className="clickable-block"
                  style={{ background: 'transparent', border: '1px solid transparent', borderRadius: 8, padding: '6px 8px', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}
                  onClick={() => onNavigate('cashflow')}
                >
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Liquid Cash →</span>
                  <strong className="mono">{fmtMoney(netWorth.liquidCash)}</strong>
                </button>
                <button
                  type="button"
                  className="clickable-block"
                  style={{ background: 'transparent', border: '1px solid transparent', borderRadius: 8, padding: '6px 8px', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}
                  onClick={() => onNavigate('retirement')}
                >
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Investments →</span>
                  <strong className="mono">{fmtMoney(netWorth.investments)}</strong>
                </button>
                <button
                  type="button"
                  className="clickable-block"
                  style={{ background: 'transparent', border: '1px solid transparent', borderRadius: 8, padding: '6px 8px', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}
                  onClick={() => onNavigate('mortgage')}
                >
                  <span style={{ color: 'var(--text-dim)', display: 'block' }}>Total Loans →</span>
                  <strong className="mono" style={{ color: '#fda4af' }}>
                    {fmtMoney(netWorth.loansDebt)}
                  </strong>
                </button>
              </div>
            </>
          )}
        </section>

        {/* 2. Spending by Card & Account */}
        <section className={`card ${widePanels.accounts ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <CreditCard size={16} color="#6366f1" /> Spending by Card &amp; Account
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('transactions')}
              >
                All Activity
              </button>
              <PanelControls id="accounts" />
            </div>
          </div>

          {!collapsed.accounts && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              {insights.spendByAccount.map((a) => {
                const maxNet = Math.max(...insights.spendByAccount.map((x) => Math.abs(x.net)), 1);
                const pct = Math.min(100, (Math.max(0, a.net) / maxNet) * 100);
                return (
                  <div
                    key={a.accountId}
                    className="clickable-block"
                    onClick={() => setBlockPopup({ kind: 'account', acct: a })}
                    style={{ padding: '6px 8px', borderRadius: 9, border: '1px solid transparent' }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 4,
                        fontSize: 13,
                      }}
                    >
                      <span className="account-tag" style={{ minWidth: 0 }}>
                        <span className="account-dot" style={{ background: a.color }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {a.accountName} {a.mask ? `••${a.mask}` : ''}
                        </span>
                      </span>
                      <span className="mono" style={{ fontWeight: 600, flexShrink: 0 }}>
                        {fmtMoney(a.net)}
                        {a.credits > 0 && (
                          <span style={{ color: '#34d399', fontSize: 11.5, marginLeft: 8 }}>
                            (−{fmtMoney(a.credits)} cr)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="bar-track" style={{ height: 6 }}>
                      <div className="bar-fill" style={{ width: `${pct}%`, background: a.color }} />
                    </div>
                  </div>
                );
              })}
              {insights.spendByAccount.length === 0 && (
                <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>No spending recorded yet.</p>
              )}
            </div>
          )}
        </section>

        {/* 3. Spending by Category */}
        <section className={`card ${widePanels.categories ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <Package size={16} color="#f59e0b" /> Spending by Category
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('amazon')}
              >
                Receipts
              </button>
              <PanelControls id="categories" />
            </div>
          </div>

          {!collapsed.categories && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {insights.trueCategories.slice(0, widePanels.categories ? 12 : 7).map((c, idx) => {
                const palette = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#a855f7', '#3b82f6'];
                return (
                  <div
                    key={c.category}
                    className="clickable-block"
                    onClick={() => setBlockPopup({ kind: 'category', cat: c })}
                    style={{ padding: '6px 8px', borderRadius: 9, border: '1px solid transparent' }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 13,
                        marginBottom: 4,
                      }}
                    >
                      <span>{c.category}</span>
                      <span className="mono">
                        {fmtMoney(c.amount)}{' '}
                        <span style={{ color: 'var(--text-dim)', fontSize: 11.5 }}>({c.pct}%)</span>
                      </span>
                    </div>
                    <div className="bar-track" style={{ height: 6 }}>
                      <div
                        className="bar-fill"
                        style={{
                          width: `${Math.min(100, c.pct * 2.2)}%`,
                          background: palette[idx % palette.length],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 4. Top Stores */}
        <section className={`card ${widePanels.stores ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <Store size={16} color="#06b6d4" /> Top Stores (Net of Refunds)
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('stores')}
              >
                All Stores
              </button>
              <PanelControls id="stores" />
            </div>
          </div>

          {!collapsed.stores && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Store</th>
                    <th>Visits</th>
                    <th style={{ textAlign: 'right' }}>Net Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {insights.topStores.slice(0, widePanels.stores ? 8 : 6).map((s) => (
                    <tr
                      key={s.storeName}
                      className="clickable-row"
                      onClick={() => setBlockPopup({ kind: 'store', store: s })}
                    >
                      <td>
                        <strong>{s.storeName}</strong>
                        {s.credits > 0 && (
                          <span className="pill pill-credit" style={{ marginLeft: 8 }}>
                            +{fmtMoney(s.credits)} refund
                          </span>
                        )}
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>
                        {s.count} · avg {fmtMoney(s.avg)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtMoney(s.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 5. Isolated / Planned Purchases & Payment Plans */}
        {insights.isolatedSummary.count > 0 && (
          <section className={`card ${widePanels.isolated ? 'card-expanded-span' : ''}`}>
            <div className="card-header">
              <div className="card-title">
                <CalendarClock size={16} color="#c084fc" /> Payment Plans &amp; Planned Purchases
                <span className="pill pill-isolated">{insights.isolatedSummary.count} active</span>
              </div>
              <PanelControls id="isolated" />
            </div>

            {!collapsed.isolated && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Store & Plan Label</th>
                      <th>Account / Card</th>
                      <th>Plan Progress</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {insights.isolatedSummary.items.map((it) => {
                      const pct =
                        it.plan_total_months && it.plan_current_month
                          ? Math.min(100, Math.round((it.plan_current_month / it.plan_total_months) * 100))
                          : null;
                      return (
                        <tr key={it.id}>
                          <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                            {it.date}
                          </td>
                          <td>
                            <strong>{it.store_name}</strong>
                            {it.plan_label && (
                              <div style={{ fontSize: 12, color: '#d8b4fe' }}>{it.plan_label}</div>
                            )}
                          </td>
                          <td>
                            <span className="account-tag">
                              <span className="account-dot" style={{ background: it.account_color }} />
                              {it.account_name} {it.account_mask ? `••${it.account_mask}` : ''}
                            </span>
                          </td>
                          <td style={{ minWidth: 160 }}>
                            {pct !== null ? (
                              <div>
                                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                                  Month {it.plan_current_month} of {it.plan_total_months} ·{' '}
                                  {it.plan_apr ?? 0}% APR
                                </div>
                                <div className="bar-track" style={{ height: 6 }}>
                                  <div
                                    className="bar-fill"
                                    style={{ width: `${pct}%`, background: '#a855f7' }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="pill pill-isolated">One-off Planned</span>
                            )}
                          </td>
                          <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                            {fmtMoney(it.amount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* 6. Automated Financial Insights */}
        <section className={`card ${widePanels.insights ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <Sparkles size={16} color="#818cf8" /> Smart Financial Insights
            </div>
            <PanelControls id="insights" />
          </div>

          {!collapsed.insights && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: widePanels.insights ? 'repeat(auto-fit, minmax(290px, 1fr))' : '1fr',
                gap: 12,
              }}
            >
              {insights.cards.map((c) => {
                const icon =
                  c.severity === 'alert' || c.severity === 'warning' ? (
                    <AlertTriangle size={16} color={c.severity === 'alert' ? '#f43f5e' : '#f59e0b'} />
                  ) : c.severity === 'positive' ? (
                    <CheckCircle2 size={16} color="#10b981" />
                  ) : (
                    <Info size={16} color="#6366f1" />
                  );
                return (
                  <div
                    key={c.id}
                    className="clickable-block"
                    onClick={() => setBlockPopup({ kind: 'insight', card: c })}
                    style={{
                      padding: '13px 15px',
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
                        marginBottom: 6,
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                        }}
                      >
                        {icon} {c.tag}
                      </span>
                      {c.metric && (
                        <span className="mono" style={{ fontSize: 12, fontWeight: 600, color: '#e2e8f0' }}>
                          {c.metric}
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{c.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{c.summary}</div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 7. Recurring Subscriptions (Expandable) */}
        <section className={`card ${widePanels.recurring ? 'card-expanded-span' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <RefreshCw size={15} color="#10b981" /> Detected Recurring Subscriptions & Bills (
              {insights.recurring.length})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('recurring')}
              >
                Manage Subscriptions →
              </button>
              <PanelControls id="recurring" />
            </div>
          </div>

          {!collapsed.recurring && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Merchant</th>
                    <th>Occurrences</th>
                    <th>Last Charge</th>
                    <th style={{ textAlign: 'right' }}>Monthly Avg</th>
                    <th style={{ textAlign: 'right' }}>Annualized</th>
                  </tr>
                </thead>
                <tbody>
                  {insights.recurring.map((r) => (
                    <tr
                      key={r.storeName}
                      className="clickable-row"
                      onClick={() => setBlockPopup({ kind: 'recurring', rec: r })}
                    >
                      <td>
                        <strong>{r.storeName}</strong>
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>{r.occurrences}x</td>
                      <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                        {r.lastDate}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {fmtMoney(r.amount)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', color: '#fbbf24', fontWeight: 600 }}>
                        {fmtMoney(r.annualEstimate)}/yr
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
        </>
      )}

      {/* CLICKABLE BLOCK DETAIL POPUP MODAL */}
      {blockPopup && (
        <div className="modal-backdrop" onClick={() => setBlockPopup(null)}>
          <div className="modal-card" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>
                {blockPopup.kind === 'networth'
                  ? 'Net Worth Breakdown'
                  : blockPopup.kind === 'debt'
                    ? 'Credit Card Debt & Utilization'
                    : blockPopup.kind === 'spend'
                      ? 'Net Everyday Spend Details'
                      : blockPopup.kind === 'isolated'
                        ? 'Isolated & Planned Purchases'
                        : blockPopup.kind === 'cycle'
                          ? `${cycleAnalytics?.activeCycle.name || 'Spending Cycle'} — Details`
                          : blockPopup.kind === 'account'
                            ? `${blockPopup.acct.accountName} — Spend Details`
                            : blockPopup.kind === 'category'
                              ? `${blockPopup.cat.category} — Category Breakdown`
                              : blockPopup.kind === 'store'
                                ? `${blockPopup.store.storeName} — Store Summary`
                                : blockPopup.kind === 'insight'
                                  ? blockPopup.card.title
                                  : `${blockPopup.rec.storeName} — Recurring Charge`}
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBlockPopup(null)}>
                <X size={16} />
              </button>
            </div>

            {blockPopup.kind === 'networth' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Total Assets</div>
                    <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: '#34d399' }}>{fmtMoney(netWorth.totalAssets)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Total Debt</div>
                    <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: '#fda4af' }}>{fmtMoney(netWorth.totalLiabilities)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Net Worth</div>
                    <div className="mono" style={{ fontSize: 18, fontWeight: 700 }}>{fmtMoney(netWorth.netWorth)}</div>
                  </div>
                </div>
                <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
                  <table>
                    <thead><tr><th>Account</th><th>Type</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead>
                    <tbody>
                      {netWorth.accounts.map((a) => (
                        <tr key={a.id}>
                          <td><strong>{a.name}</strong> {a.mask ? `••${a.mask}` : ''}</td>
                          <td style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>{a.type}</td>
                          <td className="mono" style={{ textAlign: 'right', fontWeight: 600, color: a.is_liability ? '#fda4af' : '#34d399' }}>
                            {a.is_liability ? `-${fmtMoney(a.balance)}` : fmtMoney(a.balance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('networth'); }}>
                  Open Full Net Worth Forecast →
                </button>
              </div>
            )}

            {blockPopup.kind === 'debt' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)', fontSize: 12.5 }}>
                  <strong>Overall Utilization:</strong> {debt.overallUtilization}% ({fmtMoney(netWorth.creditCardDebt)} / {fmtMoney(debt.totalCreditLimit)}) ·{' '}
                  <strong>Est. Interest:</strong> ~{fmtMoney(debt.monthlyInterestBurn)}/mo ({fmtMoney(debt.annualInterestBurn)}/yr)
                </div>
                <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
                  <table>
                    <thead><tr><th>Card</th><th>Util</th><th>APR</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead>
                    <tbody>
                      {debt.creditCards.map((c) => (
                        <tr key={c.id}>
                          <td><strong>{c.name}</strong></td>
                          <td className="mono">{c.utilization}%</td>
                          <td className="mono">{c.apr ? `${c.apr}%` : '—'}</td>
                          <td className="mono" style={{ textAlign: 'right', fontWeight: 600, color: '#fbbf24' }}>{fmtMoney(c.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('debt'); }}>
                  Open Debt Payoff Simulator →
                </button>
              </div>
            )}

            {blockPopup.kind === 'spend' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Total Debits</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(insights.totalDebits)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Refunds / Credits</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700, color: '#34d399' }}>+{fmtMoney(insights.totalCredits)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Net Spend</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(insights.totalSpending)}</div>
                  </div>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Top categories: {insights.trueCategories.slice(0, 4).map((c) => `${c.category} (${fmtMoney(c.amount)})`).join(' · ') || 'None yet'}
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('transactions'); }}>
                  View All Transactions →
                </button>
              </div>
            )}

            {blockPopup.kind === 'isolated' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
                  Isolated purchases (like 0% APR financing or big one-off buys) are ring-fenced so they don&apos;t distort your everyday monthly spending baseline.
                </p>
                {insights.isolatedSummary.items.length === 0 ? (
                  <p style={{ fontSize: 13 }}>No isolated purchases right now.</p>
                ) : (
                  <div className="table-wrap" style={{ maxHeight: 230, overflowY: 'auto' }}>
                    <table>
                      <thead><tr><th>Date</th><th>Item / Plan</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
                      <tbody>
                        {insights.isolatedSummary.items.map((it) => (
                          <tr key={it.id}>
                            <td className="mono" style={{ fontSize: 12 }}>{it.date}</td>
                            <td><strong>{it.store_name}</strong>{it.plan_label ? ` · ${it.plan_label}` : ''}</td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{fmtMoney(it.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {blockPopup.kind === 'cycle' && cycleAnalytics && (() => {
              const cp = cycleAnalytics.currentPeriod;
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', fontSize: 13, lineHeight: 1.6 }}>
                    <div><strong>Active Cycle:</strong> {cycleAnalytics.activeCycle.name} ({cp.start} → {cp.end})</div>
                    <div><strong>Progress:</strong> Day {cp.daysElapsed} of {cp.daysTotal} ({cp.daysRemaining} day(s) left)</div>
                    <div><strong>Projected Income:</strong> {fmtMoney(cp.projectedCycleIncome ?? cp.income)} ({fmtMoney(cp.projectedIncomePerDay ?? 0)}/day · Logged: {fmtMoney(cp.income)})</div>
                    <div><strong>Projected Spend:</strong> {fmtMoney(cp.projectedEndOfCycleSpend)} ({fmtMoney(cp.dailyBurnRate)}/day · Spent so far: {fmtMoney(cp.netSpend)})</div>
                    <div><strong>Budgeted Daily Target:</strong> {fmtMoney(cp.budgetedSpendPerDay ?? 0)}/day</div>
                    <div><strong>Current Spend Left:</strong> {fmtMoney(cp.currentSpendLeft ?? 0)} ({fmtMoney(cp.remainingSpendPerDay ?? 0)}/day remaining)</div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('cycles'); }}>
                    Open Day-by-Day Cycle Breakdown →
                  </button>
                </div>
              );
            })()}

            {blockPopup.kind === 'account' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Debits</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(blockPopup.acct.debits)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Credits / Refunds</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700, color: '#34d399' }}>+{fmtMoney(blockPopup.acct.credits)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Net Spend</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(blockPopup.acct.net)}</div>
                  </div>
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('transactions'); }}>
                  View Ledger Transactions →
                </button>
              </div>
            )}

            {blockPopup.kind === 'category' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', fontSize: 13, lineHeight: 1.6 }}>
                  <div><strong>Category:</strong> {blockPopup.cat.category}</div>
                  <div><strong>Total Spend:</strong> <span className="mono">{fmtMoney(blockPopup.cat.amount)}</span></div>
                  <div><strong>Share of Everyday Spend:</strong> <span className="mono">{blockPopup.cat.pct}%</span></div>
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('transactions'); }}>
                  Inspect Transactions →
                </button>
              </div>
            )}

            {blockPopup.kind === 'store' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Net Spend</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(blockPopup.store.total)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Visits</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{blockPopup.store.count}x</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Avg Ticket</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(blockPopup.store.avg)}</div>
                  </div>
                </div>
                {blockPopup.store.credits > 0 && (
                  <div style={{ fontSize: 12.5, color: '#34d399' }}>
                    Includes +{fmtMoney(blockPopup.store.credits)} in refunds/credits.
                  </div>
                )}
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('stores'); }}>
                  Open Store Analytics →
                </button>
              </div>
            )}

            {blockPopup.kind === 'insight' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className="pill pill-fuzzy">{blockPopup.card.tag}</span>
                  {blockPopup.card.metric && <span className="pill pill-credit mono">{blockPopup.card.metric}</span>}
                </div>
                <p style={{ fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6, margin: 0 }}>
                  {blockPopup.card.summary}
                </p>
              </div>
            )}

            {blockPopup.kind === 'recurring' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Per Charge</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{fmtMoney(blockPopup.rec.amount)}</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Annualized</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700, color: '#fbbf24' }}>{fmtMoney(blockPopup.rec.annualEstimate)}/yr</div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Occurrences</div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>{blockPopup.rec.occurrences}x</div>
                  </div>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Last billed: <span className="mono">{blockPopup.rec.lastDate}</span>
                </div>
                <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => { setBlockPopup(null); onNavigate('recurring'); }}>
                  Manage / Dismiss in Subscriptions →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

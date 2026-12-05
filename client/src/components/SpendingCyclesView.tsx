import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  CalendarRange,
  Plus,
  CheckCircle2,
  Trash2,
  TrendingUp,
  Clock,
  SlidersHorizontal,
  DollarSign,
  Gauge,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type CycleDailyRow } from '../types';

interface Props {
  onDataChanged: () => void;
}

interface CycleRow {
  id: string;
  name: string;
  mode: 'monthly_day' | 'biweekly' | 'custom_days';
  start_day: number | null;
  anchor_date: string | null;
  length_days: number | null;
  is_active: number;
}

interface CyclePeriod {
  start: string;
  end: string;
  label: string;
  debits: number;
  credits: number;
  netSpend: number;
  income: number;
  surplus: number;
  isolatedTotal: number;
  txCount: number;
}

interface CyclePayload {
  cycles: CycleRow[];
  activeCycle: CycleRow;
  includeIsolated: boolean;
  customTargets: { expectedIncome: number | null; spendBudget: number | null };
  currentPeriod: CyclePeriod & {
    daysTotal: number;
    daysElapsed: number;
    daysRemaining: number;
    pctElapsed: number;
    dailyBurnRate: number;
    projectedEndOfCycleSpend: number;
    previousNetSpend: number;
    deltaVsPrevPct: number | null;
    projectedCycleIncome: number;
    projectedIncomePerDay: number;
    actualIncomePerDay: number;
    remainingProjectedIncome: number;
    projectedIncomeSource: 'custom' | 'historical_avg' | 'logged_income' | 'none';
    cycleBudget: number;
    budgetSource: 'custom' | 'category_budgets' | 'projected_income' | 'none';
    categoryBudgetCount: number;
    budgetedSpendPerDay: number;
    budgetExpectedToDate: number;
    currentSpendLeft: number;
    remainingSpendPerDay: number;
    dailySpendVsBudget: number;
    dailySpendVsBudgetPct: number | null;
    cumulativePaceVariance: number;
    budgetUsedPct: number;
    projectedCycleSurplus: number;
    projectedSurplusPerDay: number;
  };
  dailyBreakdown: CycleDailyRow[];
  history: CyclePeriod[];
}

function fmtShortAxis(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function niceUpperScale(maxVal: number) {
  const safeMax = Math.max(20, maxVal * 1.12);
  const rawStep = safeMax / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;
  const niceMax = Math.ceil(safeMax / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= niceMax + step * 0.01; v += step) {
    ticks.push(Math.round(v));
  }
  return { niceMax, ticks };
}

export const SpendingCyclesView: React.FC<Props> = ({ onDataChanged }) => {
  const [data, setData] = useState<CyclePayload | null>(null);
  const [includeIsolated, setIncludeIsolated] = useState(false);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'monthly_day' | 'biweekly' | 'custom_days'>('monthly_day');
  const [startDay, setStartDay] = useState('15');
  const [anchorDate, setAnchorDate] = useState(new Date().toISOString().slice(0, 10));
  const [lengthDays, setLengthDays] = useState('28');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Target override editor
  const [showTargets, setShowTargets] = useState(false);
  const [targetIncome, setTargetIncome] = useState('');
  const [targetBudget, setTargetBudget] = useState('');

  // Daily breakdown filters & hover state
  const [dayFilter, setDayFilter] = useState<'all' | 'elapsed' | 'activity' | 'upcoming'>('all');
  const [hoveredDay, setHoveredDay] = useState<CycleDailyRow | null>(null);

  const load = useCallback(async () => {
    const res = await api<CyclePayload>(`/cycles?includeIsolated=${includeIsolated}`);
    setData(res);
    setTargetIncome(res.customTargets?.expectedIncome ? String(res.customTargets.expectedIncome) : '');
    setTargetBudget(res.customTargets?.spendBudget ? String(res.customTargets.spendBudget) : '');
  }, [includeIsolated]);

  useEffect(() => {
    load();
  }, [load]);

  const handleActivate = async (id: string, label: string) => {
    await api(`/cycles/${id}/activate`, { method: 'POST' });
    setNotice(`Switched active spending cycle to "${label}". Overview & daily projections now operate on this cycle.`);
    await load();
    onDataChanged();
  };

  const handleSaveTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setError(null);
    try {
      await api(`/cycles/${data.activeCycle.id}/targets`, {
        method: 'PUT',
        body: JSON.stringify({
          expectedIncome: targetIncome.trim() === '' ? null : Number(targetIncome),
          spendBudget: targetBudget.trim() === '' ? null : Number(targetBudget),
        }),
      });
      setNotice('Updated cycle income & spend budget targets.');
      setShowTargets(false);
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleResetTargets = async () => {
    if (!data) return;
    await api(`/cycles/${data.activeCycle.id}/targets`, {
      method: 'PUT',
      body: JSON.stringify({ expectedIncome: null, spendBudget: null }),
    });
    setNotice('Reset targets to automatic calculation from your transactions & category budgets.');
    setShowTargets(false);
    await load();
    onDataChanged();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api('/cycles', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          mode,
          start_day: mode === 'monthly_day' ? Number(startDay) : null,
          anchor_date: mode !== 'monthly_day' ? anchorDate : null,
          length_days: mode === 'biweekly' ? 14 : Number(lengthDays || 30),
          activate: true,
        }),
      });
      setNotice(`Created and activated custom cycle "${name.trim()}".`);
      setName('');
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api(`/cycles/${id}`, { method: 'DELETE' });
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const filteredDays = useMemo(() => {
    if (!data?.dailyBreakdown) return [];
    const list = data.dailyBreakdown;
    if (dayFilter === 'elapsed') return list.filter((d) => !d.isFuture);
    if (dayFilter === 'upcoming') return list.filter((d) => d.isFuture);
    if (dayFilter === 'activity') return list.filter((d) => d.txCount > 0 || d.actualIncome > 0 || d.isToday);
    return list;
  }, [data, dayFilter]);

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Loading custom spending cycles...</div>;

  const cur = data.currentPeriod;
  const maxHistSpend = Math.max(...data.history.map((h) => h.netSpend), 1);
  const overDailyBudget = cur.budgetedSpendPerDay > 0 && cur.dailySpendVsBudget > 0;
  const budgetSourceLabel =
    cur.budgetSource === 'custom'
      ? 'Custom cycle budget'
      : cur.budgetSource === 'category_budgets'
        ? `From ${cur.categoryBudgetCount} category budget${cur.categoryBudgetCount === 1 ? '' : 's'}`
        : cur.budgetSource === 'projected_income'
          ? 'Based on projected income'
          : 'No budget set yet';
  const incomeSourceLabel =
    cur.projectedIncomeSource === 'custom'
      ? 'Custom target'
      : cur.projectedIncomeSource === 'historical_avg'
        ? 'Cycle avg history'
        : cur.projectedIncomeSource === 'logged_income'
          ? 'Logged this cycle'
          : 'Log income or set target';

  // Build Daily Spend vs. Daily Budget & Projected Income SVG Chart with Left Y-Axis Scale
  const days = data.dailyBreakdown || [];
  const chartW = 780;
  const chartH = 225;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxBarVal = Math.max(
    cur.budgetedSpendPerDay,
    cur.projectedIncomePerDay,
    cur.dailyBurnRate,
    ...days.map((d) => Math.max(0, d.projectedSpend))
  );
  const { niceMax, ticks: yTicks } = niceUpperScale(maxBarVal);
  const mapY = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1, niceMax)) * plotH;
  const colW = days.length > 0 ? plotW / days.length : plotW;
  const barW = Math.max(4, Math.min(20, colW * 0.68));

  const maxDailyMetric = Math.max(
    cur.projectedIncomePerDay,
    cur.budgetedSpendPerDay,
    cur.dailyBurnRate,
    Math.max(0, cur.remainingSpendPerDay),
    1
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Spending Cycles &amp; Daily Pace Breakdown</h2>
          <p className="page-subtitle">
            Track projected income, cycle spend, current spend left, and your daily spend rate vs.
            budgeted spend per day — broken down day by day on your custom pay cycle.
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className={`btn btn-sm ${showTargets ? 'btn-primary' : ''}`}
            onClick={() => setShowTargets((s) => !s)}
          >
            <SlidersHorizontal size={14} /> Customize Income / Budget
          </button>
          <button
            type="button"
            className={`btn btn-sm ${includeIsolated ? 'btn-primary' : ''}`}
            onClick={() => setIncludeIsolated(!includeIsolated)}
          >
            {includeIsolated ? 'Isolated Plans: Included' : 'Isolated Plans: Excluded'}
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* Optional Inline Target Override Form */}
      {showTargets && (
        <form
          onSubmit={handleSaveTargets}
          className="card"
          style={{ marginBottom: 16, borderColor: 'rgba(99, 102, 241, 0.45)' }}
        >
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div className="card-title">
              <SlidersHorizontal size={15} color="#818cf8" /> Optional Cycle Income &amp; Budget Targets ({data.activeCycle.name})
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetTargets}>
              Reset to Auto
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, alignItems: 'end' }}>
            <div className="field">
              <label>Expected Cycle Income ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input mono"
                placeholder={`Auto: ${cur.projectedCycleIncome}`}
                value={targetIncome}
                onChange={(e) => setTargetIncome(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Cycle Spend Budget ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input mono"
                placeholder={`Auto: ${cur.cycleBudget}`}
                value={targetBudget}
                onChange={(e) => setTargetBudget(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Save Targets
            </button>
          </div>
        </form>
      )}

      {/* Active Cycle Summary Strip (4 High-Signal KPI Cards) */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Active Cycle Window</span>
            <Clock size={15} color="#6366f1" />
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>{data.activeCycle.name}</div>
          <div className="mono" style={{ fontSize: 12, color: '#818cf8', marginTop: 2 }}>
            {cur.start} → {cur.end}
          </div>
          <div className="bar-track" style={{ height: 6, marginTop: 8 }}>
            <div className="bar-fill" style={{ width: `${cur.pctElapsed}%`, background: '#6366f1' }} />
          </div>
          <div className="kpi-sub">
            Day {cur.daysElapsed} of {cur.daysTotal} ({cur.daysRemaining}d remaining · {cur.pctElapsed}%)
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Projected Cycle Income</span>
            <DollarSign size={15} color="#10b981" />
          </div>
          <div className="kpi-value mono" style={{ color: '#34d399' }}>
            {fmtMoney(cur.projectedCycleIncome)}
          </div>
          <div className="kpi-sub">
            <strong className="mono" style={{ color: '#34d399' }}>
              {fmtMoney(cur.projectedIncomePerDay)}/day
            </strong>{' '}
            · Logged {fmtMoney(cur.income)}
            {cur.remainingProjectedIncome > 0 && ` · ${fmtMoney(cur.remainingProjectedIncome)} expected`}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{incomeSourceLabel}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Projected Cycle Spend</span>
            <TrendingUp size={15} color={overDailyBudget ? '#fb7185' : '#f59e0b'} />
          </div>
          <div className="kpi-value mono" style={{ color: overDailyBudget ? '#fda4af' : '#fbbf24' }}>
            {fmtMoney(cur.projectedEndOfCycleSpend)}
          </div>
          <div className="kpi-sub">
            Actual{' '}
            <strong className="mono" style={{ color: overDailyBudget ? '#fda4af' : '#34d399' }}>
              {fmtMoney(cur.dailyBurnRate)}/day
            </strong>{' '}
            vs Budget{' '}
            <strong className="mono" style={{ color: '#a5b4fc' }}>
              {fmtMoney(cur.budgetedSpendPerDay)}/day
            </strong>
          </div>
          <div style={{ fontSize: 11, color: overDailyBudget ? '#fda4af' : '#34d399', marginTop: 2 }}>
            {cur.budgetedSpendPerDay > 0
              ? cur.dailySpendVsBudget <= 0
                ? `${fmtMoney(Math.abs(cur.dailySpendVsBudget))}/day under budget (${cur.dailySpendVsBudgetPct}%)`
                : `+${fmtMoney(cur.dailySpendVsBudget)}/day over budget (+${cur.dailySpendVsBudgetPct}%)`
              : `Spent so far: ${fmtMoney(cur.netSpend)}`}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Current Spend Left</span>
            <Gauge size={15} color={cur.currentSpendLeft >= 0 ? '#38bdf8' : '#fb7185'} />
          </div>
          <div
            className="kpi-value mono"
            style={{ color: cur.currentSpendLeft >= 0 ? '#38bdf8' : '#fda4af' }}
          >
            {fmtMoney(cur.currentSpendLeft)}
          </div>
          <div className="kpi-sub">
            Safe pace:{' '}
            <strong
              className="mono"
              style={{ color: cur.remainingSpendPerDay >= 0 ? '#38bdf8' : '#fda4af' }}
            >
              {fmtMoney(cur.remainingSpendPerDay)}/day
            </strong>{' '}
            for {cur.daysRemaining > 0 ? `${cur.daysRemaining}d left` : 'today'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
            Budget {fmtMoney(cur.cycleBudget)} ({cur.budgetUsedPct}% used) · {budgetSourceLabel}
          </div>
        </div>
      </div>

      {/* Daily Pace Comparison + Scaled Daily Chart */}
      <div className="dashboard-grid" style={{ marginBottom: 16 }}>
        {/* Daily Rate Comparison Card (Spend/day vs Budgeted/day vs Income/day vs Remaining/day) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Gauge size={16} color="#38bdf8" /> Daily Pace: Actual vs. Budgeted vs. Income
            </div>
            <span className={`pill ${overDailyBudget ? 'pill-isolated' : 'pill-credit'}`}>
              {cur.budgetedSpendPerDay <= 0
                ? 'Set Budget'
                : overDailyBudget
                  ? 'Over Daily Pace'
                  : 'On / Under Budget'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            {[
              {
                label: 'Projected Income / Day',
                value: cur.projectedIncomePerDay,
                sub: `${fmtMoney(cur.projectedCycleIncome)} across ${cur.daysTotal}d`,
                color: '#10b981',
              },
              {
                label: 'Budgeted Spend / Day',
                value: cur.budgetedSpendPerDay,
                sub: `${fmtMoney(cur.cycleBudget)} total cycle budget`,
                color: '#818cf8',
              },
              {
                label: 'Actual Spend / Day (so far)',
                value: cur.dailyBurnRate,
                sub: `${fmtMoney(cur.netSpend)} across ${cur.daysElapsed} elapsed day${cur.daysElapsed === 1 ? '' : 's'}`,
                color: overDailyBudget ? '#fb7185' : '#fbbf24',
              },
              {
                label: 'Safe Spend Left / Day',
                value: Math.max(0, cur.remainingSpendPerDay),
                displayValue: cur.remainingSpendPerDay,
                sub:
                  cur.daysRemaining > 0
                    ? `${fmtMoney(cur.currentSpendLeft)} left ÷ ${cur.daysRemaining} remaining days`
                    : `${fmtMoney(cur.currentSpendLeft)} left for final day`,
                color: cur.remainingSpendPerDay >= 0 ? '#38bdf8' : '#fb7185',
              },
            ].map((row) => {
              const widthPct = Math.min(100, (Math.max(0, row.value) / maxDailyMetric) * 100);
              const disp = row.displayValue !== undefined ? row.displayValue : row.value;
              return (
                <div key={row.label}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                    <span style={{ fontWeight: 600 }}>{row.label}</span>
                    <strong className="mono" style={{ color: row.color }}>
                      {fmtMoney(disp)}/day
                    </strong>
                  </div>
                  <div className="bar-track" style={{ height: 8 }}>
                    <div className="bar-fill" style={{ width: `${widthPct}%`, background: row.color }} />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 3 }}>{row.sub}</div>
                </div>
              );
            })}
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--border)',
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: 10,
              fontSize: 12,
            }}
          >
            <div>
              <span style={{ color: 'var(--text-dim)', display: 'block' }}>Expected Budget to Date</span>
              <strong className="mono">{fmtMoney(cur.budgetExpectedToDate)}</strong>
              <span
                className="mono"
                style={{
                  display: 'block',
                  fontSize: 11,
                  color: cur.cumulativePaceVariance <= 0 ? '#34d399' : '#fda4af',
                }}
              >
                {cur.cumulativePaceVariance <= 0
                  ? `${fmtMoney(Math.abs(cur.cumulativePaceVariance))} ahead of budget`
                  : `${fmtMoney(cur.cumulativePaceVariance)} over pace so far`}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-dim)', display: 'block' }}>Projected Cycle Surplus</span>
              <strong
                className="mono"
                style={{ color: cur.projectedCycleSurplus >= 0 ? '#34d399' : '#fda4af' }}
              >
                {cur.projectedCycleSurplus >= 0 ? '+' : ''}
                {fmtMoney(cur.projectedCycleSurplus)}
              </strong>
              <span className="mono" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>
                {cur.projectedSurplusPerDay >= 0 ? '+' : ''}
                {fmtMoney(cur.projectedSurplusPerDay)}/day net cashflow
              </span>
            </div>
          </div>
        </div>

        {/* Visual Day-by-Day Spend vs Daily Budget & Projected Income Chart (with Y-Axis Scale) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <TrendingUp size={16} color="#818cf8" /> Daily Spend vs. Budgeted &amp; Projected Income / Day
            </div>
          </div>

          {/* Legend */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: '#34d399', display: 'inline-block' }} />
              Under Daily Budget
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: '#fb7185', display: 'inline-block' }} />
              Over Daily Budget
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(148,163,184,0.35)', display: 'inline-block' }} />
              Future Pace
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 12, borderTop: '2px dashed #818cf8', display: 'inline-block' }} />
              Budget/Day ({fmtMoney(cur.budgetedSpendPerDay)})
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 12, borderTop: '2px dashed #10b981', display: 'inline-block' }} />
              Income/Day ({fmtMoney(cur.projectedIncomePerDay)})
            </span>
          </div>

          {/* Hover Tooltip Strip */}
          <div
            style={{
              minHeight: 26,
              padding: '4px 10px',
              marginBottom: 6,
              borderRadius: 8,
              background: hoveredDay ? 'rgba(99, 102, 241, 0.1)' : 'rgba(255,255,255,0.02)',
              fontSize: 12,
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            {hoveredDay ? (
              <>
                <span>
                  <strong>
                    Day {hoveredDay.dayNumber} · {hoveredDay.weekday}, {hoveredDay.dayLabel}
                  </strong>{' '}
                  {hoveredDay.isToday && <span className="pill pill-fuzzy">Today</span>}
                  {hoveredDay.isFuture && <span className="pill">Projected</span>}
                </span>
                <span className="mono">
                  Spend <strong>{fmtMoney(hoveredDay.projectedSpend)}</strong> vs Budget{' '}
                  <span style={{ color: '#a5b4fc' }}>{fmtMoney(hoveredDay.budgetedSpend)}</span> · Left{' '}
                  <strong style={{ color: hoveredDay.spendLeftAfterDay >= 0 ? '#38bdf8' : '#fda4af' }}>
                    {fmtMoney(hoveredDay.spendLeftAfterDay)}
                  </strong>
                </span>
              </>
            ) : (
              <span style={{ color: 'var(--text-dim)' }}>
                Hover any day bar to inspect exact daily spend, budget variance, and spend left
              </span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            style={{ width: '100%', height: 225, display: 'block', overflow: 'visible' }}
            onMouseLeave={() => setHoveredDay(null)}
          >
            {/* Left Y-Axis Scale & Horizontal Gridlines */}
            {yTicks.map((tv) => {
              const y = mapY(tv);
              return (
                <g key={tv}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    stroke="rgba(148, 163, 184, 0.15)"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize="10.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {fmtShortAxis(tv)}
                  </text>
                </g>
              );
            })}
            <line
              x1={padL}
              x2={padL}
              y1={padT}
              y2={padT + plotH}
              stroke="rgba(148, 163, 184, 0.3)"
              strokeWidth="1"
            />

            {/* Daily Bars */}
            {days.map((d, idx) => {
              const cx = padL + idx * colW + colW / 2;
              const val = Math.max(0, d.projectedSpend);
              const barH = (val / Math.max(1, niceMax)) * plotH;
              const by = padT + plotH - barH;
              const isOver = cur.budgetedSpendPerDay > 0 && d.projectedSpend > cur.budgetedSpendPerDay;
              const fill = d.isFuture
                ? 'rgba(148, 163, 184, 0.32)'
                : d.isToday
                  ? '#6366f1'
                  : isOver
                    ? '#fb7185'
                    : '#34d399';
              const showLabel =
                days.length <= 16 ||
                idx === 0 ||
                idx === days.length - 1 ||
                d.isToday ||
                idx % Math.ceil(days.length / 8) === 0;

              return (
                <g
                  key={d.date}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredDay(d)}
                >
                  <rect
                    x={cx - barW / 2}
                    y={by}
                    width={barW}
                    height={Math.max(1.5, barH)}
                    rx={2.5}
                    fill={fill}
                    opacity={hoveredDay?.date === d.date ? 1 : 0.88}
                  />
                  {/* Invisible full-column hover target */}
                  <rect
                    x={padL + idx * colW}
                    y={padT}
                    width={colW}
                    height={plotH}
                    fill="transparent"
                  />
                  {showLabel && (
                    <text
                      x={cx}
                      y={chartH - 7}
                      textAnchor="middle"
                      fill={d.isToday ? '#a5b4fc' : '#94a3b8'}
                      fontSize="9.5"
                      fontWeight={d.isToday ? '700' : '400'}
                    >
                      {d.dayLabel.replace(' ', '')}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Budgeted Spend/Day Reference Line */}
            {cur.budgetedSpendPerDay > 0 && (
              <line
                x1={padL}
                x2={chartW - padR}
                y1={mapY(cur.budgetedSpendPerDay)}
                y2={mapY(cur.budgetedSpendPerDay)}
                stroke="#818cf8"
                strokeWidth="1.8"
                strokeDasharray="5 4"
              />
            )}

            {/* Projected Income/Day Reference Line */}
            {cur.projectedIncomePerDay > 0 && (
              <line
                x1={padL}
                x2={chartW - padR}
                y1={mapY(cur.projectedIncomePerDay)}
                y2={mapY(cur.projectedIncomePerDay)}
                stroke="#10b981"
                strokeWidth="1.8"
                strokeDasharray="4 4"
              />
            )}
          </svg>
        </div>

        {/* Full Day-by-Day Breakdown Table */}
        <div className="card card-expanded-span">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="card-title">
              Day-by-Day Cycle Breakdown ({cur.start} → {cur.end})
            </div>
            <div className="segmented">
              {(
                [
                  ['all', `All (${days.length}d)`],
                  ['elapsed', `Elapsed (${cur.daysElapsed}d)`],
                  ['activity', 'With Activity'],
                  ['upcoming', `Upcoming (${cur.daysRemaining}d)`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={dayFilter === k ? 'active' : ''}
                  onClick={() => setDayFilter(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap" style={{ maxHeight: 390, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Day &amp; Date</th>
                  <th style={{ textAlign: 'right' }}>Income (Actual / Proj)</th>
                  <th style={{ textAlign: 'right' }}>Day Spend</th>
                  <th style={{ textAlign: 'right' }}>Budget / Day</th>
                  <th style={{ textAlign: 'right' }}>Spend vs. Budget</th>
                  <th style={{ textAlign: 'right' }}>Cum. Spend / Budget</th>
                  <th style={{ textAlign: 'right' }}>Spend Left</th>
                </tr>
              </thead>
              <tbody>
                {filteredDays.map((d) => {
                  const overDay = d.budgetedSpend > 0 && d.dailyDiffVsBudget > 0;
                  return (
                    <tr
                      key={d.date}
                      style={{
                        background: d.isToday
                          ? 'rgba(99, 102, 241, 0.12)'
                          : d.isFuture
                            ? 'rgba(255, 255, 255, 0.01)'
                            : undefined,
                        opacity: d.isFuture ? 0.78 : 1,
                      }}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-dim)', minWidth: 32 }}>
                            D{d.dayNumber}
                          </span>
                          <strong>
                            {d.weekday}, {d.dayLabel}
                          </strong>
                          {d.isToday && <span className="pill pill-fuzzy">Today</span>}
                          {d.isFuture && <span className="pill">Proj</span>}
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-dim)', paddingLeft: 38 }}>
                          {d.date}
                          {!d.isFuture && d.txCount > 0 ? ` · ${d.txCount} tx` : ''}
                        </div>
                      </td>

                      <td className="mono" style={{ textAlign: 'right' }}>
                        {d.actualIncome > 0 ? (
                          <div style={{ color: '#34d399', fontWeight: 600 }}>+{fmtMoney(d.actualIncome)}</div>
                        ) : null}
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {fmtMoney(d.projectedIncome)}/d proj
                        </div>
                      </td>

                      <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {d.isFuture ? (
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>{fmtMoney(d.projectedSpend)}</span>
                            <div style={{ fontSize: 10.5, color: '#38bdf8' }}>
                              Safe: {fmtMoney(d.recommendedSpend)}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span>{fmtMoney(d.actualSpend)}</span>
                            {d.credits > 0 && (
                              <div style={{ fontSize: 10.5, color: '#34d399' }}>
                                cr +{fmtMoney(d.credits)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="mono" style={{ textAlign: 'right', color: '#a5b4fc' }}>
                        {fmtMoney(d.budgetedSpend)}
                      </td>

                      <td
                        className="mono"
                        style={{
                          textAlign: 'right',
                          fontWeight: 600,
                          color: overDay ? '#fda4af' : '#34d399',
                        }}
                      >
                        {d.dailyDiffVsBudget > 0 ? '+' : ''}
                        {fmtMoney(d.dailyDiffVsBudget)}
                      </td>

                      <td className="mono" style={{ textAlign: 'right', fontSize: 12 }}>
                        <div>{fmtMoney(d.cumulativeSpend)}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                          of {fmtMoney(d.cumulativeBudget)}
                        </div>
                      </td>

                      <td
                        className="mono"
                        style={{
                          textAlign: 'right',
                          fontWeight: 700,
                          color: d.spendLeftAfterDay >= 0 ? '#38bdf8' : '#fda4af',
                        }}
                      >
                        {fmtMoney(d.spendLeftAfterDay)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Saved Cycles Switcher */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <CalendarRange size={16} color="#10b981" /> Your Saved Cycles ({data.cycles.length})
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {data.cycles.map((c) => {
              const active = c.is_active === 1;
              const desc =
                c.mode === 'monthly_day'
                  ? `Monthly starting on Day ${c.start_day || 1}`
                  : c.mode === 'biweekly'
                    ? `Bi-Weekly (every 14 days from ${c.anchor_date})`
                    : `Every ${c.length_days} days from ${c.anchor_date}`;
              return (
                <div
                  key={c.id}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 11,
                    background: active ? 'rgba(99, 102, 241, 0.12)' : 'var(--bg-subtle)',
                    border: active ? '1px solid rgba(99, 102, 241, 0.45)' : '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <strong>{c.name}</strong>
                      {active && (
                        <span className="pill pill-credit">
                          <CheckCircle2 size={11} /> Active
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{desc}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {!active && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleActivate(c.id, c.name)}
                      >
                        Use Cycle
                      </button>
                    )}
                    {data.cycles.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleDelete(c.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Create Custom Cycle Form */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Plus size={16} color="#6366f1" /> Create Custom Spending Cycle
            </div>
          </div>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div className="field">
              <label>Cycle Name</label>
              <input
                className="input"
                placeholder="e.g., Payday Cycle (25th–24th) or Bi-Weekly Friday Pay"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label>Cycle Schedule Type</label>
              <select
                className="select"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'monthly_day' | 'biweekly' | 'custom_days')}
              >
                <option value="monthly_day">Monthly on Custom Start Day (e.g., 15th–14th)</option>
                <option value="biweekly">Bi-Weekly Paycheck (Every 14 Days)</option>
                <option value="custom_days">Custom Number of Days (7–90 Days)</option>
              </select>
            </div>

            {mode === 'monthly_day' ? (
              <div className="field">
                <label>Start Day of Month (1–28)</label>
                <input
                  type="number"
                  min="1"
                  max="28"
                  className="input mono"
                  value={startDay}
                  onChange={(e) => setStartDay(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div className="form-grid">
                <div className="field">
                  <label>Anchor Payday / Start Date</label>
                  <input
                    type="date"
                    className="input"
                    value={anchorDate}
                    onChange={(e) => setAnchorDate(e.target.value)}
                    required
                  />
                </div>
                {mode === 'custom_days' && (
                  <div className="field">
                    <label>Cycle Length (Days)</label>
                    <input
                      type="number"
                      min="7"
                      max="90"
                      className="input mono"
                      value={lengthDays}
                      onChange={(e) => setLengthDays(e.target.value)}
                      required
                    />
                  </div>
                )}
              </div>
            )}

            <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              <Plus size={14} /> Create &amp; Activate Cycle
            </button>
          </form>
        </div>

        {/* 6-Cycle Historical Spending Comparison */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">Last 6 Cycles Breakdown ({data.activeCycle.name})</div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cycle Window</th>
                  <th>Spending Pace</th>
                  <th>Transactions</th>
                  <th style={{ textAlign: 'right' }}>Income</th>
                  <th style={{ textAlign: 'right' }}>Net Spend</th>
                  <th style={{ textAlign: 'right' }}>Surplus</th>
                </tr>
              </thead>
              <tbody>
                {[...data.history].reverse().map((h, i) => {
                  const pct = Math.min(100, (h.netSpend / maxHistSpend) * 100);
                  return (
                    <tr key={h.start}>
                      <td>
                        <strong>{h.label}</strong>
                        {i === 0 && (
                          <span className="pill pill-fuzzy" style={{ marginLeft: 8 }}>
                            Current
                          </span>
                        )}
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                          {h.start} → {h.end}
                        </div>
                      </td>
                      <td style={{ minWidth: 160 }}>
                        <div className="bar-track" style={{ height: 7 }}>
                          <div
                            className="bar-fill"
                            style={{
                              width: `${pct}%`,
                              background: i === 0 ? '#6366f1' : '#10b981',
                            }}
                          />
                        </div>
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>{h.txCount} tx</td>
                      <td className="mono" style={{ textAlign: 'right', color: '#34d399' }}>
                        {fmtMoney(h.income)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtMoney(h.netSpend)}
                      </td>
                      <td
                        className="mono"
                        style={{
                          textAlign: 'right',
                          fontWeight: 600,
                          color: h.surplus >= 0 ? '#34d399' : '#fda4af',
                        }}
                      >
                        {h.surplus >= 0 ? `+${fmtMoney(h.surplus)}` : fmtMoney(h.surplus)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

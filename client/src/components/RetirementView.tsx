import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  PiggyBank,
  Plus,
  Pencil,
  Trash2,
  TrendingUp,
  Sparkles,
  X,
  Building2,
  ShieldCheck,
  Link2,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface RetirementPlan {
  id: string;
  account_id: string | null;
  name: string;
  account_type: string;
  typeLabel: string;
  color: string;
  institution: string | null;
  balance: number;
  monthly_contribution: number;
  employer_match_monthly: number;
  employer_match_pct: number;
  annual_salary: number;
  expected_return_pct: number;
  annual_irs_limit: number | null;
  notes: string | null;
  monthlyEmployee: number;
  monthlyEmployer: number;
  monthlyTotal: number;
  annualEmployee: number;
  annualEmployer: number;
  annualTotal: number;
  irsCountedAnnual?: number;
  employerCountsTowardLimit?: boolean;
  irsLimit: number | null;
  irsPct: number | null;
  irsRemaining: number | null;
  projected5y: number;
  projected10y: number;
  projected20y: number;
  projected30y: number;
}

interface UnlinkedAccount {
  id: string;
  institution: string;
  name: string;
  type: string;
  subtype: string | null;
  balance: number;
}

interface ProjectionPoint {
  year: number;
  startingPrincipal: number;
  employeeContributions: number;
  employerMatch: number;
  investmentGrowth: number;
  totalBalance: number;
}

interface IrsBucket {
  label: string;
  contributed: number;
  limit: number;
  pct: number;
  remaining: number;
}

interface RetirementPayload {
  plans: RetirementPlan[];
  unlinkedAccounts: UnlinkedAccount[];
  summary: {
    totalBalance: number;
    totalMonthlyEmployee: number;
    totalMonthlyEmployer: number;
    totalMonthlyCombined: number;
    totalAnnualEmployee: number;
    totalAnnualEmployer: number;
    totalAnnualCombined: number;
    weightedReturnPct: number;
    projected5y: number;
    projected10y: number;
    projected20y: number;
    projected30y: number;
  };
  irsLimits2026: {
    employerPlans: IrsBucket;
    ira: IrsBucket;
    hsa: IrsBucket;
  };
  projectionSeries: ProjectionPoint[];
  realProjectionSeries?: ProjectionPoint[];
}

const ACCOUNT_TYPE_OPTIONS = [
  { value: '401k', label: '401(k) — Employer Plan ($24,500 2026 limit)' },
  { value: 'roth_ira', label: 'Roth IRA — Tax-Free Growth ($7,500 2026 limit)' },
  { value: 'trad_ira', label: 'Traditional IRA ($7,500 2026 limit)' },
  { value: '403b', label: '403(b) / 457(b) ($24,500 2026 limit)' },
  { value: 'hsa', label: 'HSA — Health Savings ($4,400 indiv / $8,750 family)' },
  { value: '529', label: '529 Education Savings Plan' },
  { value: 'brokerage', label: 'Taxable Brokerage / Stocks / ETFs' },
  { value: 'pension', label: 'Pension / Cash Balance Plan' },
  { value: 'other', label: 'Other Investment Account' },
];

const PROVIDER_PRESETS = [
  'Fidelity',
  'Vanguard',
  'Charles Schwab',
  'Empower Retirement',
  'Principal',
  'T. Rowe Price',
  'Merrill / Bank of America',
  'TIAA',
  'Robinhood',
  'Betterment / Wealthfront',
  'Employer Plan / Other',
];

export const RetirementView: React.FC<{ onDataChanged?: () => void }> = ({ onDataChanged }) => {
  const [data, setData] = useState<RetirementPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [horizon, setHorizon] = useState<5 | 10 | 20 | 30>(20);
  const [adjustInflation, setAdjustInflation] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [detailPopup, setDetailPopup] = useState<{ title: string; subtitle?: string; rows: Array<{ label: string; value: string; tone?: string }>; note?: string; plan?: RetirementPlan } | null>(null);

  // Form fields
  const [accountType, setAccountType] = useState('401k');
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('Fidelity');
  const [customInstitution, setCustomInstitution] = useState('');
  const [balance, setBalance] = useState('');
  const [monthlyContribution, setMonthlyContribution] = useState('');
  const [matchMode, setMatchMode] = useState<'monthly' | 'pct'>('monthly');
  const [employerMatchMonthly, setEmployerMatchMonthly] = useState('');
  const [employerMatchPct, setEmployerMatchPct] = useState('');
  const [annualSalary, setAnnualSalary] = useState('');
  const [expectedReturnPct, setExpectedReturnPct] = useState('7.0');
  const [annualIrsLimit, setAnnualIrsLimit] = useState('');
  const [notes, setNotes] = useState('');
  const [linkAccountId, setLinkAccountId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<RetirementPayload>('/retirement');
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setLinkAccountId(null);
    setAccountType('401k');
    setName('');
    setInstitution('Fidelity');
    setCustomInstitution('');
    setBalance('');
    setMonthlyContribution('');
    setMatchMode('monthly');
    setEmployerMatchMonthly('');
    setEmployerMatchPct('');
    setAnnualSalary('');
    setExpectedReturnPct('7.0');
    setAnnualIrsLimit('');
    setNotes('');
  };

  const openAdd = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (p: RetirementPlan) => {
    setEditingId(p.id);
    setLinkAccountId(p.account_id);
    setAccountType(p.account_type);
    setName(p.name);
    if (p.institution && PROVIDER_PRESETS.includes(p.institution)) {
      setInstitution(p.institution);
      setCustomInstitution('');
    } else {
      setInstitution('Employer Plan / Other');
      setCustomInstitution(p.institution || '');
    }
    setBalance(String(p.balance));
    setMonthlyContribution(String(p.monthly_contribution || ''));
    if (p.employer_match_monthly > 0) {
      setMatchMode('monthly');
      setEmployerMatchMonthly(String(p.employer_match_monthly));
      setEmployerMatchPct('');
      setAnnualSalary('');
    } else if (p.employer_match_pct > 0) {
      setMatchMode('pct');
      setEmployerMatchMonthly('');
      setEmployerMatchPct(String(p.employer_match_pct));
      setAnnualSalary(String(p.annual_salary || ''));
    } else {
      setMatchMode('monthly');
      setEmployerMatchMonthly('');
      setEmployerMatchPct('');
      setAnnualSalary('');
    }
    setExpectedReturnPct(String(p.expected_return_pct ?? 7));
    setAnnualIrsLimit(p.annual_irs_limit ? String(p.annual_irs_limit) : '');
    setNotes(p.notes || '');
    setDetailPopup(null);
    setShowForm(true);
  };

  const openFromUnlinked = (acc: UnlinkedAccount) => {
    resetForm();
    const guessType =
      /401k|401\(k\)/i.test(acc.name)
        ? '401k'
        : /roth/i.test(acc.name)
        ? 'roth_ira'
        : /ira/i.test(acc.name)
        ? 'trad_ira'
        : /hsa/i.test(acc.name)
        ? 'hsa'
        : acc.type === 'investment'
        ? 'brokerage'
        : '401k';
    setLinkAccountId(acc.id);
    setAccountType(guessType);
    setName(acc.name);
    if (PROVIDER_PRESETS.includes(acc.institution)) {
      setInstitution(acc.institution);
    } else {
      setInstitution('Employer Plan / Other');
      setCustomInstitution(acc.institution);
    }
    setBalance(String(acc.balance));
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const resolvedInstitution =
        institution === 'Employer Plan / Other' ? customInstitution.trim() || 'Employer Plan' : institution;
      const payload = {
        accountId: linkAccountId,
        name: name.trim() || ACCOUNT_TYPE_OPTIONS.find((o) => o.value === accountType)?.label.split(' — ')[0] || 'Retirement Account',
        accountType,
        institution: resolvedInstitution,
        balance: Number(balance || 0),
        monthlyContribution: Number(monthlyContribution || 0),
        employerMatchMonthly: matchMode === 'monthly' ? Number(employerMatchMonthly || 0) : 0,
        employerMatchPct: matchMode === 'pct' ? Number(employerMatchPct || 0) : 0,
        annualSalary: matchMode === 'pct' ? Number(annualSalary || 0) : 0,
        expectedReturnPct: Number(expectedReturnPct || 7),
        annualIrsLimit: annualIrsLimit.trim() ? Number(annualIrsLimit) : null,
        notes: notes.trim() || undefined,
      };
      if (editingId) {
        await api(`/retirement/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/retirement', { method: 'POST', body: JSON.stringify(payload) });
      }
      setShowForm(false);
      resetForm();
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    try {
      await api(`/retirement/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setDetailPopup(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const activeSeries = useMemo(() => {
    if (!data) return [];
    return adjustInflation && data.realProjectionSeries?.length
      ? data.realProjectionSeries
      : data.projectionSeries || [];
  }, [data, adjustInflation]);

  const activePoint = useMemo(() => {
    if (!activeSeries.length) return null;
    return activeSeries[Math.min(horizon, activeSeries.length - 1)] || null;
  }, [activeSeries, horizon]);

  const chartPoints = useMemo(() => {
    if (!activeSeries.length) return [];
    return activeSeries.slice(0, horizon + 1);
  }, [activeSeries, horizon]);

  // Live 20-year preview inside Add/Edit modal
  const liveModalPreview = useMemo(() => {
    const startBal = Math.max(0, Number(balance) || 0);
    const empMo = Math.max(0, Number(monthlyContribution) || 0);
    const sal = Math.max(0, Number(annualSalary) || 0);
    const mPct = Math.max(0, Number(employerMatchPct) || 0);
    const matchMo =
      matchMode === 'monthly'
        ? Math.max(0, Number(employerMatchMonthly) || 0)
        : empMo > 0 && sal > 0 && mPct > 0
        ? Math.min(empMo, (sal * (mPct / 100)) / 12)
        : 0;
    const rate = Math.max(0, Math.min(0.25, (Number(expectedReturnPct) || 0) / 100));
    const moRate = Math.pow(1 + rate, 1 / 12) - 1;
    let b = startBal;
    for (let i = 0; i < 240; i++) b = b * (1 + moRate) + empMo + matchMo;
    return { projected20y: Math.round(b), matchMo: Math.round(matchMo * 100) / 100 };
  }, [balance, monthlyContribution, matchMode, employerMatchMonthly, employerMatchPct, annualSalary, expectedReturnPct]);

  if (loading && !data) {
    return (
      <div className="panel" style={{ textAlign: 'center', padding: 32 }}>
        <p className="muted">Loading your retirement &amp; investment accounts…</p>
      </div>
    );
  }

  const s = data?.summary;
  const maxChartVal = Math.max(1, ...chartPoints.map((p) => p.totalBalance));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header */}
      <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 19 }}>
            <PiggyBank size={20} color="var(--green)" /> 401(k), Retirement &amp; Investments
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Track balances, monthly contributions, employer match &amp; 2026 IRS limits — automatically synced to your Net Worth.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openAdd}>
          <Plus size={15} /> Add 401(k) / Retirement Account
        </button>
      </div>

      {error && (
        <div className="panel" style={{ borderColor: 'var(--red)', color: 'var(--red)' }}>
          {error}
        </div>
      )}

      {/* Unlinked existing retirement/investment accounts prompt */}
      {data && data.unlinkedAccounts.length > 0 && (
        <div className="panel" style={{ borderColor: 'rgba(16,185,129,0.45)', background: 'rgba(16,185,129,0.06)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
                <Link2 size={15} color="var(--green)" /> Found {data.unlinkedAccounts.length} Investment Account{data.unlinkedAccounts.length > 1 ? 's' : ''} in Your Vault
              </strong>
              <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                Click one to add your monthly contribution &amp; employer match without duplicating its balance:
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {data.unlinkedAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: 12 }}
                  onClick={() => openFromUnlinked(acc)}
                >
                  + Track {acc.name} ({fmtMoney(acc.balance)})
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4 Clickable KPI Cards */}
      {s && (
        <div className="kpi-grid">
          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setDetailPopup({
                title: 'Total Retirement & Investment Balance',
                subtitle: `${data?.plans.length || 0} tracked account(s) synced to Net Worth`,
                rows: [
                  ...(data?.plans || []).map((p) => ({
                    label: `${p.name} (${p.typeLabel})`,
                    value: fmtMoney(p.balance),
                  })),
                  { label: 'Combined Total', value: fmtMoney(s.totalBalance), tone: 'var(--green)' },
                ],
                note: 'Every balance here automatically updates your Net Worth and 5-Year Wealth Forecast.',
              })
            }
          >
            <div className="kpi-label">Total Retirement Balance</div>
            <div className="kpi-value" style={{ color: 'var(--green)' }}>{fmtMoney(s.totalBalance)}</div>
            <div className="kpi-sub">{data?.plans.length || 0} account{data?.plans.length === 1 ? '' : 's'} · tap for details</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setDetailPopup({
                title: 'Your Monthly Contributions',
                subtitle: 'Employee deferrals & personal investment contributions',
                rows: [
                  { label: 'Monthly Contribution', value: `${fmtMoney(s.totalMonthlyEmployee)}/mo` },
                  { label: 'Annual Contribution', value: `${fmtMoney(s.totalAnnualEmployee)}/yr` },
                  { label: 'Employer Match (Free Money)', value: `+${fmtMoney(s.totalMonthlyEmployer)}/mo`, tone: 'var(--green)' },
                  { label: 'Combined Total Saved', value: `${fmtMoney(s.totalMonthlyCombined)}/mo (${fmtMoney(s.totalAnnualCombined)}/yr)`, tone: 'var(--accent)' },
                ],
              })
            }
          >
            <div className="kpi-label">Your Monthly Savings</div>
            <div className="kpi-value">{fmtMoney(s.totalMonthlyEmployee)}<span style={{ fontSize: 13, fontWeight: 400 }}>/mo</span></div>
            <div className="kpi-sub">{fmtMoney(s.totalAnnualEmployee)}/yr · tap for breakdown</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setDetailPopup({
                title: 'Employer Match ("Free Money")',
                subtitle: '401(k) match does NOT reduce your $24,500 employee cap (HSA employer funds do count toward HSA cap)',
                rows: [
                  { label: 'Monthly Employer Match', value: `${fmtMoney(s.totalMonthlyEmployer)}/mo`, tone: 'var(--green)' },
                  { label: 'Annual Employer Match', value: `${fmtMoney(s.totalAnnualEmployer)}/yr`, tone: 'var(--green)' },
                  ...(data?.plans || [])
                    .filter((p) => p.monthlyEmployer > 0)
                    .map((p) => ({
                      label: p.name,
                      value: `+${fmtMoney(p.monthlyEmployer)}/mo`,
                    })),
                ],
              })
            }
          >
            <div className="kpi-label">Employer Match</div>
            <div className="kpi-value" style={{ color: 'var(--cyan)' }}>+{fmtMoney(s.totalMonthlyEmployer)}<span style={{ fontSize: 13, fontWeight: 400 }}>/mo</span></div>
            <div className="kpi-sub">+{fmtMoney(s.totalAnnualEmployer)}/yr free match</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              activePoint &&
              setDetailPopup({
                title: `Projected Balance in ${horizon} Years`,
                subtitle: `Assuming ${s.weightedReturnPct}% weighted average annual return`,
                rows: [
                  { label: 'Starting Balance Today', value: fmtMoney(activePoint.startingPrincipal) },
                  { label: `Your Contributions (${horizon}y)`, value: `+${fmtMoney(activePoint.employeeContributions)}` },
                  { label: `Employer Match (${horizon}y)`, value: `+${fmtMoney(activePoint.employerMatch)}`, tone: 'var(--cyan)' },
                  {
                    label: 'Compound Market Growth',
                    value: `${activePoint.investmentGrowth >= 0 ? '+' : ''}${fmtMoney(activePoint.investmentGrowth)}`,
                    tone: activePoint.investmentGrowth >= 0 ? 'var(--green)' : 'var(--red)',
                  },
                  { label: `Total in ${horizon} Years`, value: fmtMoney(activePoint.totalBalance), tone: 'var(--green)' },
                ],
                note: 'Projection compounds monthly using each account’s individual expected annual return rate.',
              })
            }
          >
            <div className="kpi-label">Projected in {horizon} Years</div>
            <div className="kpi-value" style={{ color: 'var(--accent)' }}>{fmtMoney(activePoint?.totalBalance || 0)}</div>
            <div className="kpi-sub">@ {s.weightedReturnPct}% avg return · tap breakdown</div>
          </div>
        </div>
      )}

      {/* Compound Growth Projector Chart */}
      {data && data.plans.length > 0 && activePoint && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
                <TrendingUp size={16} color="var(--green)" /> Compound Growth Forecast
              </h3>
              <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                Starting {fmtMoney(activePoint.startingPrincipal)} + Contributions {fmtMoney(activePoint.employeeContributions + activePoint.employerMatch)} + Growth <strong style={{ color: 'var(--green)' }}>{fmtMoney(activePoint.investmentGrowth)}</strong>
              </p>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className={`btn ${adjustInflation ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => setAdjustInflation((v) => !v)}
                title="Adjust projection for 3% annual inflation to show today's purchasing power"
              >
                {adjustInflation ? "Today's Dollars (3% infl.)" : 'Future Dollars'}
              </button>
              {([5, 10, 20, 30] as const).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  className={`btn ${horizon === yr ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => setHorizon(yr)}
                >
                  {yr}Y
                </button>
              ))}
            </div>
          </div>

          <div style={{ width: '100%', overflowX: 'auto' }}>
            <svg viewBox="0 0 640 200" style={{ width: '100%', height: 'auto', minHeight: 155, display: 'block' }}>
              {[0.25, 0.5, 0.75, 1].map((frac) => (
                <g key={frac}>
                  <line
                    x1="60"
                    x2="625"
                    y1={165 - frac * 138}
                    y2={165 - frac * 138}
                    stroke="rgba(148,163,184,0.14)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x="54"
                    y={170 - frac * 138}
                    textAnchor="end"
                    fontSize="14"
                    fill="var(--text-muted)"
                  >
                    {maxChartVal * frac >= 1_000_000
                      ? `$${((maxChartVal * frac) / 1_000_000).toFixed(1)}M`
                      : `$${Math.round((maxChartVal * frac) / 1000)}k`}
                  </text>
                </g>
              ))}
              {/* Total balance area */}
              <path
                d={
                  `M 60 165 ` +
                  chartPoints
                    .map((p, idx) => {
                      const x = 60 + (idx / Math.max(1, chartPoints.length - 1)) * 565;
                      const y = 165 - (p.totalBalance / maxChartVal) * 138;
                      return `L ${x.toFixed(1)} ${y.toFixed(1)}`;
                    })
                    .join(' ') +
                  ` L 625 165 Z`
                }
                fill="rgba(16,185,129,0.18)"
              />
              {/* Contributions + principal baseline area */}
              <path
                d={
                  `M 60 165 ` +
                  chartPoints
                    .map((p, idx) => {
                      const x = 60 + (idx / Math.max(1, chartPoints.length - 1)) * 565;
                      const contrib = p.startingPrincipal + p.employeeContributions + p.employerMatch;
                      const y = 165 - (contrib / maxChartVal) * 138;
                      return `L ${x.toFixed(1)} ${y.toFixed(1)}`;
                    })
                    .join(' ') +
                  ` L 625 165 Z`
                }
                fill="rgba(99,102,241,0.22)"
              />
              {/* Total balance line */}
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                points={chartPoints
                  .map((p, idx) => {
                    const x = 60 + (idx / Math.max(1, chartPoints.length - 1)) * 565;
                    const y = 165 - (p.totalBalance / maxChartVal) * 138;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
              />
              {/* X-axis ticks */}
              {chartPoints
                .filter((_, idx) => idx === 0 || idx === chartPoints.length - 1 || idx % Math.max(1, Math.floor(horizon / 5)) === 0)
                .map((p) => {
                  const x = 60 + (p.year / Math.max(1, horizon)) * 565;
                  return (
                    <text key={p.year} x={x} y="190" textAnchor="middle" fontSize="14" fill="var(--text-muted)">
                      {p.year === 0 ? 'Today' : `+${p.year}y`}
                    </text>
                  );
                })}
            </svg>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: '#10b981', display: 'inline-block' }} />
              Total Projected Value (with compound growth)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: '#6366f1', display: 'inline-block' }} />
              Principal + Contributions + Employer Match
            </span>
          </div>
        </div>
      )}

      {/* 2026 IRS Annual Contribution Limit Trackers */}
      {data && data.plans.length > 0 && (
        <div className="panel">
          <h3 style={{ margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
            <ShieldCheck size={16} color="var(--cyan)" /> 2026 IRS Annual Contribution Limits
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {[data.irsLimits2026.employerPlans, data.irsLimits2026.ira, data.irsLimits2026.hsa].map((b) => {
              const over = b.contributed > b.limit;
              return (
                <div
                  key={b.label}
                  className="clickable-block"
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'rgba(15,23,42,0.45)',
                    border: `1px solid ${over ? 'rgba(239,68,68,0.5)' : 'var(--border)'}`,
                  }}
                  onClick={() =>
                    setDetailPopup({
                      title: b.label,
                      subtitle: '2026 IRS Employee Contribution Pace',
                      rows: [
                        { label: 'Annual Pace (Monthly × 12)', value: fmtMoney(b.contributed) },
                        { label: '2026 Standard Limit', value: fmtMoney(b.limit) },
                        { label: 'Progress', value: `${b.pct}%`, tone: over ? 'var(--red)' : 'var(--green)' },
                        {
                          label: over ? 'Over Standard Limit By' : 'Remaining Room This Year',
                          value: over ? fmtMoney(b.contributed - b.limit) : fmtMoney(b.remaining),
                          tone: over ? 'var(--red)' : 'var(--cyan)',
                        },
                      ],
                      note: '2026 IRS catch-up rules: 401(k)/403(b) +$8,000 at age 50+ (+$11,250 ages 60–63); IRA +$1,100 at age 50+; HSA +$1,000 at age 55+ (family HSA cap is $8,750 — enter custom limit on your HSA if on a family plan). Employer 401(k) match does not reduce your $24,500 limit, but employer HSA contributions DO count toward your HSA limit.',
                    })
                  }
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                    <span style={{ fontWeight: 600 }}>{b.label}</span>
                    <span style={{ color: over ? 'var(--red)' : 'var(--text-muted)' }}>{b.pct}%</span>
                  </div>
                  <div className="progress-track" style={{ height: 7, marginBottom: 6 }}>
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.min(100, b.pct)}%`,
                        background: over ? 'var(--red)' : b.pct >= 90 ? 'var(--green)' : 'var(--cyan)',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }} className="muted">
                    <span>{fmtMoney(b.contributed)} / {fmtMoney(b.limit)}</span>
                    <span>{over ? 'Over std cap' : `${fmtMoney(b.remaining)} left`}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Accounts List */}
      <div className="panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>Your Retirement &amp; Investment Accounts</h3>
          <span className="muted" style={{ fontSize: 12 }}>Tap any account for growth breakdown</span>
        </div>

        {!data || data.plans.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '28px 16px' }}>
            <Sparkles size={28} color="var(--green)" style={{ marginBottom: 8 }} />
            <h3 style={{ margin: '0 0 6px' }}>No 401(k) or Retirement Accounts Added Yet</h3>
            <p className="muted" style={{ maxWidth: 440, margin: '0 auto 14px', fontSize: 13 }}>
              Add your 401(k), Roth IRA, Traditional IRA, HSA, or brokerage account to see your contributions, employer match, IRS limit room, and long-term growth.
            </p>
            <button type="button" className="btn btn-primary" onClick={openAdd}>
              <Plus size={15} /> Add Your First 401(k) / IRA
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
            {data.plans.map((p) => (
              <div
                key={p.id}
                className="clickable-block"
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(15,23,42,0.5)',
                  border: '1px solid var(--border)',
                  borderLeft: `4px solid ${p.color}`,
                }}
                onClick={() =>
                  setDetailPopup({
                    title: p.name,
                    subtitle: `${p.typeLabel} · ${p.institution || 'Manual'}`,
                    plan: p,
                    rows: [
                      { label: 'Current Balance', value: fmtMoney(p.balance), tone: 'var(--green)' },
                      { label: 'Your Monthly Contribution', value: `${fmtMoney(p.monthlyEmployee)}/mo (${fmtMoney(p.annualEmployee)}/yr)` },
                      { label: 'Employer Match', value: `+${fmtMoney(p.monthlyEmployer)}/mo (+${fmtMoney(p.annualEmployer)}/yr)`, tone: 'var(--cyan)' },
                      { label: 'Expected Annual Return', value: `${p.expected_return_pct}%` },
                      { label: 'Projected in 5 Years', value: fmtMoney(p.projected5y) },
                      { label: 'Projected in 10 Years', value: fmtMoney(p.projected10y) },
                      { label: 'Projected in 20 Years', value: fmtMoney(p.projected20y), tone: 'var(--green)' },
                      { label: 'Projected in 30 Years', value: fmtMoney(p.projected30y), tone: 'var(--green)' },
                    ],
                    note: p.notes || undefined,
                  })
                }
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{p.name}</div>
                    <div className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                      <Building2 size={12} /> {p.institution || 'Manual'} · <span className="badge">{p.typeLabel}</span>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, fontSize: 17, color: 'var(--green)' }}>{fmtMoney(p.balance)}</div>
                    <div className="muted" style={{ fontSize: 11 }}>{p.expected_return_pct}% est/yr</div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 12, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.12)' }}>
                  <span>You: <strong>{fmtMoney(p.monthlyEmployee)}/mo</strong></span>
                  <span style={{ color: 'var(--cyan)' }}>Match: <strong>+{fmtMoney(p.monthlyEmployer)}/mo</strong></span>
                  <span style={{ color: 'var(--green)' }}>20Y: <strong>{fmtMoney(p.projected20y)}</strong></span>
                </div>

                {p.irsLimit && p.irsPct != null && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }} className="muted">
                      <span>{p.employerCountsTowardLimit ? 'Annual Limit (You + Employer)' : 'Annual Limit Pace'}</span>
                      <span>{fmtMoney(p.irsCountedAnnual ?? p.annualEmployee)} / {fmtMoney(p.irsLimit)} ({p.irsPct}%)</span>
                    </div>
                    <div className="progress-track" style={{ height: 5 }}>
                      <div className="progress-fill" style={{ width: `${Math.min(100, p.irsPct)}%`, background: p.color }} />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editingId ? 'Edit Retirement / Investment Account' : 'Add 401(k) / Retirement Account'}</h3>
              <button type="button" className="btn btn-secondary" style={{ padding: 6 }} onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Account Type
                <select className="input" value={accountType} onChange={(e) => setAccountType(e.target.value)}>
                  {ACCOUNT_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Account Name
                  <input
                    className="input"
                    placeholder="e.g. Work 401(k)"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Provider / Custodian
                  <select className="input" value={institution} onChange={(e) => setInstitution(e.target.value)}>
                    {PROVIDER_PRESETS.map((pr) => (
                      <option key={pr} value={pr}>{pr}</option>
                    ))}
                  </select>
                </label>
              </div>

              {institution === 'Employer Plan / Other' && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Custom Institution Name
                  <input
                    className="input"
                    placeholder="e.g. Guidant, Alight, Vanguard"
                    value={customInstitution}
                    onChange={(e) => setCustomInstitution(e.target.value)}
                  />
                </label>
              )}

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Current Balance ($)
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="45000"
                    value={balance}
                    onChange={(e) => setBalance(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Your Monthly Contribution ($)
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="600"
                    value={monthlyContribution}
                    onChange={(e) => setMonthlyContribution(e.target.value)}
                  />
                </label>
              </div>

              <div style={{ padding: 10, borderRadius: 10, background: 'rgba(15,23,42,0.5)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Employer Match (Optional)</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn ${matchMode === 'monthly' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() => setMatchMode('monthly')}
                    >
                      $/month
                    </button>
                    <button
                      type="button"
                      className={`btn ${matchMode === 'pct' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() => setMatchMode('pct')}
                    >
                      % of Salary
                    </button>
                  </div>
                </div>
                {matchMode === 'monthly' ? (
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="e.g. 250 ($/month employer match)"
                    value={employerMatchMonthly}
                    onChange={(e) => setEmployerMatchMonthly(e.target.value)}
                  />
                ) : (
                  <div className="form-grid">
                    <input
                      className="input"
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      placeholder="Match % (e.g. 4)"
                      value={employerMatchPct}
                      onChange={(e) => setEmployerMatchPct(e.target.value)}
                    />
                    <input
                      className="input"
                      type="number"
                      step="100"
                      min="0"
                      placeholder="Annual Salary (e.g. 85000)"
                      value={annualSalary}
                      onChange={(e) => setAnnualSalary(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Expected Annual Return (%)
                  <input
                    className="input"
                    type="number"
                    step="0.1"
                    min="0"
                    max="25"
                    value={expectedReturnPct}
                    onChange={(e) => setExpectedReturnPct(e.target.value)}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Custom Annual Limit ($ optional)
                  <input
                    className="input"
                    type="number"
                    step="100"
                    min="0"
                    placeholder="Auto 2026 IRS limit"
                    value={annualIrsLimit}
                    onChange={(e) => setAnnualIrsLimit(e.target.value)}
                  />
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Notes (optional)
                <input
                  className="input"
                  placeholder="e.g. Target Date 2055 Index Fund, 100% vested"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>

              {(Number(balance) > 0 || Number(monthlyContribution) > 0) && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(16,185,129,0.1)',
                    border: '1px solid rgba(16,185,129,0.35)',
                    fontSize: 12.5,
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 6,
                  }}
                >
                  <span>
                    Live 20-Year Estimate: <strong style={{ color: 'var(--green)' }}>{fmtMoney(liveModalPreview.projected20y)}</strong>
                  </span>
                  {liveModalPreview.matchMo > 0 && (
                    <span style={{ color: 'var(--cyan)' }}>Match: +{fmtMoney(liveModalPreview.matchMo)}/mo</span>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Clickable Detail Popup */}
      {detailPopup && (
        <div className="modal-backdrop" onClick={() => { setDetailPopup(null); setConfirmDeleteId(null); }}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>{detailPopup.title}</h3>
                {detailPopup.subtitle && <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>{detailPopup.subtitle}</p>}
              </div>
              <button type="button" className="btn btn-secondary" style={{ padding: 6 }} onClick={() => { setDetailPopup(null); setConfirmDeleteId(null); }}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {detailPopup.rows.map((r) => (
                <div
                  key={r.label}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(15,23,42,0.45)',
                    fontSize: 13,
                  }}
                >
                  <span className="muted">{r.label}</span>
                  <strong style={{ color: r.tone || 'var(--text)' }}>{r.value}</strong>
                </div>
              ))}
            </div>
            {detailPopup.note && (
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{detailPopup.note}</p>
            )}
            {detailPopup.plan && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => handleDelete(detailPopup.plan!.id)}
                >
                  <Trash2 size={14} /> {confirmDeleteId === detailPopup.plan!.id ? 'Tap Again to Delete' : 'Delete'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => openEdit(detailPopup.plan!)}
                >
                  <Pencil size={14} /> Edit Account
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

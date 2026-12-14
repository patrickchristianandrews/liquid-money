import React, { useEffect, useState, useCallback } from 'react';
import {
  Home,
  Plus,
  Pencil,
  Trash2,
  Calculator,
  Calendar,
  Sparkles,
  X,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface ScheduleRow {
  monthIndex: number;
  date: string;
  scheduledPI: number;
  interestPaid: number;
  scheduledPrincipal: number;
  extraPrincipal: number;
  totalPrincipal: number;
  endingBalance: number;
}

interface AnnualRow {
  year: number;
  principalPaid: number;
  extraPrincipalPaid: number;
  interestPaid: number;
  endingBalance: number;
}

interface SimResult {
  negativeAmortization: boolean;
  paidOff?: boolean;
  monthsToPayoff: number;
  yearsToPayoff: number;
  payoffDate: string | null;
  totalInterestPaid: number;
  totalPrincipalPaid: number;
  totalPaid: number;
  totalPmiPaid: number;
  pmiDropOffDate: string | null;
  pmiRequest80Date: string | null;
  next24Months: ScheduleRow[];
  annualSchedule: AnnualRow[];
  balanceCurve: Array<{ monthIndex: number; date: string; balance: number }>;
}

interface MortgageItem {
  id: string;
  name: string;
  lender: string | null;
  homeValue: number;
  original_balance: number;
  balance: number;
  interestRate: number;
  maturity_date: string | null;
  term_months: number;
  remainingMonthsEstimate: number;
  computedStandardPI: number;
  monthlyPI: number;
  monthlyTaxEscrow: number;
  monthlyInsurance: number;
  monthlyPmi: number;
  monthlyPmiHoa: number;
  monthlyEscrowTotal: number;
  totalMonthlyPayment: number;
  due_day: number;
  extraMonthlyPrincipal: number;
  totalMonthlyWithExtra: number;
  notes: string | null;
  breakdownThisMonth: {
    principal: number;
    extraPrincipal: number;
    totalPrincipal: number;
    interest: number;
    taxEscrow: number;
    insurance: number;
    pmi: number;
    pmiHoa: number;
    principalPctOfPI: number;
    interestPctOfPI: number;
  };
  homeEquity: number;
  ltvPct: number | null;
  equityPct: number | null;
  baseline: SimResult;
  accelerated: SimResult;
  savingsWithSavedExtra: {
    monthsSaved: number;
    yearsSaved: number;
    interestSaved: number;
    pmiSaved: number;
  };
}

interface MortgagePayload {
  mortgages: MortgageItem[];
  summary: {
    count: number;
    totalBalance: number;
    totalHomeValue: number;
    totalEquity: number;
    totalMonthlyPITI: number;
    totalMonthlyPI: number;
    totalMonthlyInterest: number;
    totalMonthlyPrincipal: number;
    totalMonthlyEscrow: number;
  };
}

interface SimComparison {
  baseline: SimResult;
  accelerated: SimResult;
  monthsSaved: number;
  yearsSaved: number;
  interestSaved: number;
  pmiSaved?: number;
}

const LENDER_PRESETS = [
  'Rocket Mortgage',
  'Chase Home Lending',
  'Wells Fargo',
  'Bank of America',
  'Mr. Cooper',
  'UWM (United Wholesale)',
  'Freedom Mortgage',
  'Pennymac',
  'LoanDepot',
  'Local Credit Union / Other',
];

function formatPayoffYm(ym: string | null | undefined): string {
  if (!ym) return 'Does not pay off';
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function formatMonthsHuman(months: number): string {
  if (months <= 0) return '0 months';
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  if (yrs === 0) return `${rem} mo${rem === 1 ? '' : 's'}`;
  if (rem === 0) return `${yrs} yr${yrs === 1 ? '' : 's'}`;
  return `${yrs} yr${yrs === 1 ? '' : 's'} ${rem} mo${rem === 1 ? '' : 's'}`;
}

export const MortgageView: React.FC<{ onDataChanged?: () => void }> = ({ onDataChanged }) => {
  const [data, setData] = useState<MortgagePayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scheduleMode, setScheduleMode] = useState<'monthly' | 'annual'>('monthly');

  // Interactive extra-principal calculator state
  const [calcExtraMonthly, setCalcExtraMonthly] = useState('250');
  const [calcExtraAnnual, setCalcExtraAnnual] = useState('0');
  const [calcOneTime, setCalcOneTime] = useState('0');
  const [sim, setSim] = useState<SimComparison | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [savedExtraToast, setSavedExtraToast] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Form modal
  const [showForm, setShowForm] = useState(false);
  const [showMoreFields, setShowMoreFields] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fName, setFName] = useState('Primary Home Mortgage');
  const [fLender, setFLender] = useState('Rocket Mortgage');
  const [fCustomLender, setFCustomLender] = useState('');
  const [fBalance, setFBalance] = useState('');
  const [fHomeValue, setFHomeValue] = useState('');
  const [fRate, setFRate] = useState('6.5');
  const [fTermMonths, setFTermMonths] = useState('360');
  const [fMaturity, setFMaturity] = useState('');
  const [fMonthlyPI, setFMonthlyPI] = useState('');
  const [fTaxEscrow, setFTaxEscrow] = useState('');
  const [fInsurance, setFInsurance] = useState('');
  const [fPmi, setFPmi] = useState('');
  const [fPmiHoa, setFPmiHoa] = useState('');
  const [fDueDay, setFDueDay] = useState('1');
  const [fExtraMonthly, setFExtraMonthly] = useState('0');
  const [fNotes, setFNotes] = useState('');

  // Clickable detail popup
  const [popup, setPopup] = useState<{ title: string; subtitle?: string; rows: Array<{ label: string; value: string; tone?: string }>; note?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<MortgagePayload>('/mortgages');
      setData(res);
      if (res.mortgages.length > 0) {
        setSelectedId((prev) => (prev && res.mortgages.some((m) => m.id === prev) ? prev : res.mortgages[0].id));
      } else {
        setSelectedId(null);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const active = data?.mortgages.find((m) => m.id === selectedId) || data?.mortgages[0] || null;

  // Sync calculator default when switching mortgages
  useEffect(() => {
    setConfirmDeleteId(null);
    if (!active) {
      setSim(null);
      return;
    }
    setCalcExtraMonthly(String(active.extraMonthlyPrincipal > 0 ? active.extraMonthlyPrincipal : 250));
    setCalcExtraAnnual('0');
    setCalcOneTime('0');
  }, [active?.id]);

  // Run live simulation whenever calculator inputs change
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSimBusy(true);
      try {
        const res = await api<SimComparison>('/mortgages/simulate', {
          method: 'POST',
          body: JSON.stringify({
            balance: active.balance,
            interestRate: active.interestRate,
            monthlyPI: active.monthlyPI,
            homeValue: active.homeValue,
            monthlyPmi: active.monthlyPmi || 0,
            extraMonthlyPrincipal: Math.max(0, Number(calcExtraMonthly) || 0),
            extraAnnualLumpSum: Math.max(0, Number(calcExtraAnnual) || 0),
            oneTimeLumpSum: Math.max(0, Number(calcOneTime) || 0),
          }),
        });
        if (!cancelled) setSim(res);
      } catch {
        // Ignore transient typing error
      } finally {
        if (!cancelled) setSimBusy(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active?.id, active?.balance, active?.interestRate, active?.monthlyPI, active?.homeValue, active?.monthlyPmi, calcExtraMonthly, calcExtraAnnual, calcOneTime]);

  const openAdd = () => {
    setEditingId(null);
    setShowMoreFields(false);
    setFName('Primary Home Mortgage');
    setFLender('Rocket Mortgage');
    setFCustomLender('');
    setFBalance('');
    setFHomeValue('');
    setFRate('6.5');
    setFTermMonths('360');
    setFMaturity('');
    setFMonthlyPI('');
    setFTaxEscrow('');
    setFInsurance('');
    setFPmi('');
    setFPmiHoa('');
    setFDueDay('1');
    setFExtraMonthly('0');
    setFNotes('');
    setShowForm(true);
  };

  const openEdit = (m: MortgageItem) => {
    setEditingId(m.id);
    setShowMoreFields(true);
    setFName(m.name);
    if (m.lender && LENDER_PRESETS.includes(m.lender)) {
      setFLender(m.lender);
      setFCustomLender('');
    } else {
      setFLender('Local Credit Union / Other');
      setFCustomLender(m.lender || '');
    }
    setFBalance(String(m.balance));
    setFHomeValue(m.homeValue > 0 ? String(m.homeValue) : '');
    setFRate(String(m.interestRate));
    setFTermMonths(String(m.term_months || 360));
    setFMaturity(m.maturity_date || '');
    // Leave blank when P&I matches auto-calculated payment so editing rate/term/balance auto-recalculates cleanly
    setFMonthlyPI(Math.abs(m.monthlyPI - m.computedStandardPI) < 0.05 ? '' : String(m.monthlyPI));
    setFTaxEscrow(String(m.monthlyTaxEscrow || ''));
    setFInsurance(String(m.monthlyInsurance || ''));
    setFPmi(String(m.monthlyPmi || ''));
    setFPmiHoa(String(m.monthlyPmiHoa || ''));
    setFDueDay(String(m.due_day || 1));
    setFExtraMonthly(String(m.extraMonthlyPrincipal || 0));
    setFNotes(m.notes || '');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const resolvedLender = fLender === 'Local Credit Union / Other' ? fCustomLender.trim() || 'Mortgage Lender' : fLender;
      const payload = {
        name: fName.trim() || 'Home Mortgage',
        lender: resolvedLender,
        balance: Number(fBalance || 0),
        homeValue: Number(fHomeValue || 0),
        interestRate: Number(fRate || 0),
        termMonths: Number(fTermMonths || 360),
        maturityDate: fMaturity.trim() || null,
        monthlyPI: fMonthlyPI.trim() ? Number(fMonthlyPI) : 0,
        monthlyTaxEscrow: Number(fTaxEscrow || 0),
        monthlyInsurance: Number(fInsurance || 0),
        monthlyPmi: Number(fPmi || 0),
        monthlyPmiHoa: Number(fPmiHoa || 0),
        dueDay: Number(fDueDay || 1),
        extraMonthlyPrincipal: Number(fExtraMonthly || 0),
        notes: fNotes.trim() || undefined,
      };
      if (editingId) {
        await api(`/mortgages/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/mortgages', { method: 'POST', body: JSON.stringify(payload) });
      }
      setShowForm(false);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveCalculatorExtra = async () => {
    if (!active) return;
    const extraVal = Math.max(0, Number(calcExtraMonthly) || 0);
    await api(`/mortgages/${active.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ extraMonthlyPrincipal: extraVal }),
    });
    setSavedExtraToast(true);
    setTimeout(() => setSavedExtraToast(false), 2500);
    await load();
    onDataChanged?.();
  };

  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    try {
      await api(`/mortgages/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (loading && !data) {
    return (
      <div className="panel" style={{ textAlign: 'center', padding: 32 }}>
        <p className="muted">Loading mortgage &amp; amortization calculator…</p>
      </div>
    );
  }

  const activeSim = sim || (active ? { baseline: active.baseline, accelerated: active.accelerated, ...active.savingsWithSavedExtra } : null);
  const maxCurveMonths = Math.max(1, activeSim?.baseline.monthsToPayoff || 1);
  const maxCurveBal = Math.max(1, active?.balance || 1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header */}
      <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 19 }}>
            <Home size={20} color="var(--accent)" /> Mortgage &amp; Payoff Center
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Full monthly payment breakdown (loan + taxes + insurance), monthly principal vs. interest split, payoff date &amp; extra-payment calculator.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {data && data.mortgages.length > 1 && (
            <select
              className="input"
              style={{ width: 'auto', minWidth: 180 }}
              value={active?.id || ''}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              {data.mortgages.map((m) => (
                <option key={m.id} value={m.id}>{m.name} ({fmtMoney(m.balance)})</option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <Plus size={15} /> Add Mortgage
          </button>
        </div>
      </div>

      {error && <div className="panel" style={{ borderColor: 'var(--red)', color: 'var(--red)' }}>{error}</div>}

      {!active ? (
        <div className="panel" style={{ textAlign: 'center', padding: '32px 16px' }}>
          <Home size={32} color="var(--accent)" style={{ marginBottom: 8 }} />
          <h3 style={{ margin: '0 0 6px' }}>Add Your Mortgage to Unlock Full Payment &amp; Payoff Insights</h3>
          <p className="muted" style={{ maxWidth: 460, margin: '0 auto 14px', fontSize: 13 }}>
            Enter your balance, interest rate, maturity date, and escrow (taxes &amp; insurance) to see exactly how much goes to interest vs. principal every month — and how much extra principal saves you!
          </p>
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <Plus size={15} /> Add Your Mortgage
          </button>
        </div>
      ) : (
        <>
          {/* Negative amortization warning */}
          {active.baseline.negativeAmortization && (
            <div className="panel" style={{ borderColor: 'var(--red)', background: 'rgba(239,68,68,0.08)', display: 'flex', gap: 10, alignItems: 'center' }}>
              <AlertTriangle size={20} color="var(--red)" />
              <div style={{ fontSize: 13 }}>
                <strong>Check your Monthly P&amp;I amount:</strong> Your entered P&amp;I ({fmtMoney(active.monthlyPI)}) is lower than this month&apos;s interest ({fmtMoney(active.breakdownThisMonth.interest)}). Edit the mortgage or leave P&amp;I blank to auto-calculate the exact amortizing payment ({fmtMoney(active.computedStandardPI)}).
              </div>
            </div>
          )}

          {/* Selected Mortgage Title Strip */}
          <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 16 }}>{active.name}</strong>
                <span className="badge">{active.lender || 'Lender'}</span>
                <span className="badge" style={{ color: 'var(--amber)' }}>{active.interestRate}% APR</span>
                {active.maturity_date && (
                  <span className="badge">Matures {formatPayoffYm(active.maturity_date.slice(0, 7))}</span>
                )}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                Due day {active.due_day} of each month · Synced automatically to Net Worth &amp; Fixed Bills
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => openEdit(active)}>
                <Pencil size={14} /> Edit
              </button>
              <button type="button" className="btn btn-danger" onClick={() => handleDelete(active.id)}>
                <Trash2 size={14} /> {confirmDeleteId === active.id ? 'Tap Again to Delete' : 'Delete'}
              </button>
            </div>
          </div>

          {/* 4 Clickable KPI Cards */}
          <div className="kpi-grid">
            <div
              className="kpi-card clickable-block"
              onClick={() =>
                setPopup({
                  title: 'Mortgage Balance & Home Equity',
                  subtitle: active.name,
                  rows: [
                    { label: 'Remaining Principal Balance', value: fmtMoney(active.balance), tone: 'var(--red)' },
                    ...(active.homeValue > 0
                      ? [
                          { label: 'Estimated Home Value', value: fmtMoney(active.homeValue) },
                          { label: 'Your Home Equity', value: fmtMoney(active.homeEquity), tone: 'var(--green)' },
                          { label: 'Loan-to-Value (LTV)', value: `${active.ltvPct}%`, tone: (active.ltvPct || 0) > 80 ? 'var(--amber)' : 'var(--green)' },
                        ]
                      : []),
                    { label: 'Interest Rate (APR)', value: `${active.interestRate}%` },
                  ],
                  note:
                    active.ltvPct && active.ltvPct > 80
                      ? 'Once your LTV drops to 80% or below, you can usually request PMI removal from your lender.'
                      : 'Both your mortgage balance and home value (if entered) automatically stay synced in Net Worth.',
                })
              }
            >
              <div className="kpi-label">Remaining Balance</div>
              <div className="kpi-value" style={{ color: 'var(--red)' }}>{fmtMoney(active.balance)}</div>
              <div className="kpi-sub">
                {active.homeValue > 0
                  ? `Equity: ${fmtMoney(active.homeEquity)} (${active.equityPct}%)`
                  : `${active.interestRate}% APR · tap details`}
              </div>
            </div>

            <div
              className="kpi-card clickable-block"
              onClick={() =>
                setPopup({
                  title: 'Full Monthly Mortgage Payment',
                  subtitle: `Due on the ${active.due_day}${active.due_day === 1 ? 'st' : active.due_day === 2 ? 'nd' : active.due_day === 3 ? 'rd' : 'th'} of each month`,
                  rows: [
                    { label: 'Loan Payment (Principal & Interest)', value: fmtMoney(active.monthlyPI) },
                    { label: 'Property Taxes (Escrow)', value: fmtMoney(active.monthlyTaxEscrow) },
                    { label: 'Homeowners Insurance', value: fmtMoney(active.monthlyInsurance) },
                    ...(active.monthlyPmi > 0 ? [{ label: 'PMI (Drops at 78% LTV)', value: fmtMoney(active.monthlyPmi), tone: 'var(--amber)' }] : []),
                    ...(active.monthlyPmiHoa > 0 ? [{ label: 'HOA / Other Escrow', value: fmtMoney(active.monthlyPmiHoa) }] : []),
                    { label: 'Total Monthly Payment', value: fmtMoney(active.totalMonthlyPayment), tone: 'var(--accent)' },
                    ...(active.extraMonthlyPrincipal > 0
                      ? [{ label: 'Saved Extra Principal / mo', value: `+${fmtMoney(active.extraMonthlyPrincipal)}`, tone: 'var(--green)' }]
                      : []),
                  ],
                })
              }
            >
              <div className="kpi-label">Total Monthly Payment</div>
              <div className="kpi-value">{fmtMoney(active.totalMonthlyPayment)}<span style={{ fontSize: 13, fontWeight: 400 }}>/mo</span></div>
              <div className="kpi-sub">Loan (P&amp;I) {fmtMoney(active.monthlyPI)} + Escrow {fmtMoney(active.monthlyEscrowTotal)}</div>
            </div>

            <div
              className="kpi-card clickable-block"
              onClick={() =>
                setPopup({
                  title: "This Month's Principal vs. Interest",
                  subtitle: 'How every dollar of your P&I payment is split right now',
                  rows: [
                    { label: 'Goes to Loan Interest (Bank)', value: `${fmtMoney(active.breakdownThisMonth.interest)} (${active.breakdownThisMonth.interestPctOfPI}%)`, tone: 'var(--red)' },
                    { label: 'Goes to Principal (Your Equity)', value: `${fmtMoney(active.breakdownThisMonth.principal)} (${active.breakdownThisMonth.principalPctOfPI}%)`, tone: 'var(--green)' },
                    ...(active.extraMonthlyPrincipal > 0
                      ? [{ label: 'Extra Principal (100% Equity!)', value: `+${fmtMoney(active.extraMonthlyPrincipal)}`, tone: 'var(--green)' }]
                      : []),
                    { label: 'Total Equity Gained This Month', value: fmtMoney(active.breakdownThisMonth.totalPrincipal), tone: 'var(--green)' },
                  ],
                  note: 'Every extra dollar paid toward principal permanently removes that dollar from future interest calculations!',
                })
              }
            >
              <div className="kpi-label">This Month: Equity vs. Interest</div>
              <div className="kpi-value" style={{ fontSize: 19 }}>
                <span style={{ color: 'var(--green)' }}>{fmtMoney(active.breakdownThisMonth.principal)}</span>
                <span className="muted" style={{ fontSize: 13 }}> / </span>
                <span style={{ color: 'var(--red)' }}>{fmtMoney(active.breakdownThisMonth.interest)}</span>
              </div>
              <div className="kpi-sub">
                {active.breakdownThisMonth.principalPctOfPI}% principal · {active.breakdownThisMonth.interestPctOfPI}% interest
              </div>
            </div>

            <div
              className="kpi-card clickable-block"
              onClick={() =>
                setPopup({
                  title: 'Estimated Payoff Date & Lifetime Interest',
                  subtitle: 'Based on your current balance, APR, and monthly P&I',
                  rows: [
                    { label: 'Standard Payoff Date', value: formatPayoffYm(active.baseline.payoffDate) },
                    { label: 'Time Remaining (Standard)', value: formatMonthsHuman(active.baseline.monthsToPayoff) },
                    { label: 'Remaining Interest (Standard)', value: fmtMoney(active.baseline.totalInterestPaid), tone: 'var(--red)' },
                    ...(active.extraMonthlyPrincipal > 0
                      ? [
                          { label: 'Payoff With Your Extra Principal', value: formatPayoffYm(active.accelerated.payoffDate), tone: 'var(--green)' },
                          { label: 'Interest You Save', value: fmtMoney(active.savingsWithSavedExtra.interestSaved), tone: 'var(--green)' },
                        ]
                      : []),
                  ],
                })
              }
            >
              <div className="kpi-label">Estimated Payoff Date</div>
              <div className="kpi-value" style={{ color: 'var(--cyan)', fontSize: 21 }}>
                {formatPayoffYm(active.accelerated.payoffDate)}
              </div>
              <div className="kpi-sub">
                {formatMonthsHuman(active.accelerated.monthsToPayoff)} left · {fmtMoney(active.accelerated.totalInterestPaid)} interest
              </div>
            </div>
          </div>

          {/* Visual PITI Monthly Breakdown Bar */}
          <div className="panel">
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Where Your {fmtMoney(active.totalMonthlyPayment)} Monthly Payment Goes</h3>
            <div style={{ display: 'flex', height: 22, borderRadius: 8, overflow: 'hidden', background: 'rgba(15,23,42,0.7)', marginBottom: 12 }}>
              {[
                { label: 'Principal (Equity)', val: active.breakdownThisMonth.principal, color: '#10b981' },
                { label: 'Interest', val: active.breakdownThisMonth.interest, color: '#ef4444' },
                { label: 'Property Taxes', val: active.monthlyTaxEscrow, color: '#f59e0b' },
                { label: 'Home Insurance', val: active.monthlyInsurance, color: '#3b82f6' },
                { label: 'PMI (Drops at 78% LTV)', val: active.monthlyPmi || 0, color: '#ec4899' },
                { label: 'HOA / Other', val: active.monthlyPmiHoa, color: '#a855f7' },
              ]
                .filter((seg) => seg.val > 0)
                .map((seg) => {
                  const barTotal = Math.max(
                    1,
                    active.breakdownThisMonth.principal +
                      active.breakdownThisMonth.interest +
                      active.monthlyTaxEscrow +
                      active.monthlyInsurance +
                      (active.monthlyPmi || 0) +
                      active.monthlyPmiHoa
                  );
                  const pct = (seg.val / barTotal) * 100;
                  return (
                    <div
                      key={seg.label}
                      title={`${seg.label}: ${fmtMoney(seg.val)} (${pct.toFixed(1)}%)`}
                      style={{ width: `${pct}%`, background: seg.color, transition: 'width 0.3s ease' }}
                    />
                  );
                })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              {[
                { label: 'Principal (Equity)', val: active.breakdownThisMonth.principal, color: '#10b981' },
                { label: 'Loan Interest', val: active.breakdownThisMonth.interest, color: '#ef4444' },
                { label: 'Escrow Taxes', val: active.monthlyTaxEscrow, color: '#f59e0b' },
                { label: 'Home Insurance', val: active.monthlyInsurance, color: '#3b82f6' },
                ...((active.monthlyPmi || 0) > 0 ? [{ label: 'PMI', val: active.monthlyPmi, color: '#ec4899' }] : []),
                ...(active.monthlyPmiHoa > 0 ? [{ label: 'HOA / Other', val: active.monthlyPmiHoa, color: '#a855f7' }] : []),
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'rgba(15,23,42,0.45)',
                    fontSize: 12,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 2, background: item.color, display: 'inline-block' }} />
                    {item.label}
                  </span>
                  <strong>{fmtMoney(item.val)}</strong>
                </div>
              ))}
            </div>
          </div>

          {/* Interactive Extra Principal Payoff Calculator */}
          <div className="panel" style={{ borderColor: 'rgba(16,185,129,0.35)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 7, fontSize: 16 }}>
                  <Calculator size={17} color="var(--green)" /> Extra Principal Payoff Calculator
                </h3>
                <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                  Test how extra monthly or lump-sum principal payments shrink your payoff date and slash total interest!
                </p>
              </div>
              <button
                type="button"
                className={`btn ${savedExtraToast ? 'btn-emerald' : 'btn-secondary'}`}
                style={{ fontSize: 12 }}
                onClick={saveCalculatorExtra}
              >
                <CheckCircle2 size={14} color="var(--green)" />{' '}
                {savedExtraToast ? 'Monthly Extra Plan Saved!' : `Save +$${Number(calcExtraMonthly || 0)}/mo Plan`}
              </button>
            </div>

            {/* Quick preset chips */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {[100, 250, 500, 1000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  className={`btn ${Number(calcExtraMonthly) === amt ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setCalcExtraMonthly(String(amt))}
                >
                  +${amt}/mo
                </button>
              ))}
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => {
                  setCalcExtraMonthly('0');
                  setCalcExtraAnnual(String(Math.round(active.monthlyPI)));
                }}
              >
                +1 Extra Loan Payment / Year ({fmtMoney(active.monthlyPI)})
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => {
                  setCalcExtraMonthly('0');
                  setCalcExtraAnnual('0');
                  setCalcOneTime('0');
                }}
              >
                Reset
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, marginBottom: 14 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                Extra Monthly Principal ($/mo)
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="25"
                  value={calcExtraMonthly}
                  onChange={(e) => setCalcExtraMonthly(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                Extra Annual Lump Sum ($/yr)
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="250"
                  value={calcExtraAnnual}
                  onChange={(e) => setCalcExtraAnnual(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                One-Time Principal Payment ($)
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="500"
                  value={calcOneTime}
                  onChange={(e) => setCalcOneTime(e.target.value)}
                />
              </label>
            </div>

            {/* Calculator Impact Summary */}
            {activeSim && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 14 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.35)' }}>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {(activeSim.pmiSaved || 0) > 0 ? 'Interest + PMI Saved' : 'Total Interest Saved'}
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--green)' }}>
                      {simBusy ? '…' : fmtMoney(activeSim.interestSaved + (activeSim.pmiSaved || 0))}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {(activeSim.pmiSaved || 0) > 0
                        ? `Interest ${fmtMoney(activeSim.interestSaved)} + PMI ${fmtMoney(activeSim.pmiSaved || 0)}`
                        : `vs. ${fmtMoney(activeSim.baseline.totalInterestPaid)} standard`}
                    </div>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'rgba(6,182,212,0.1)', border: '1px solid rgba(6,182,212,0.35)' }}>
                    <div className="muted" style={{ fontSize: 11 }}>Time Shaved Off</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--cyan)' }}>
                      {simBusy ? '…' : formatMonthsHuman(activeSim.monthsSaved)}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {activeSim.monthsSaved} fewer monthly payments
                    </div>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'rgba(15,23,42,0.5)', border: '1px solid var(--border)' }}>
                    <div className="muted" style={{ fontSize: 11 }}>New Payoff Date</div>
                    <div style={{ fontSize: 20, fontWeight: 800 }}>
                      {formatPayoffYm(activeSim.accelerated.payoffDate)}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Standard: {formatPayoffYm(activeSim.baseline.payoffDate)}
                    </div>
                  </div>
                </div>

                {/* Statutory PMI Drop-Off Milestone Banner */}
                {(active.monthlyPmi || 0) > 0 && active.homeValue > 0 && activeSim.accelerated.pmiDropOffDate && (
                  <div
                    style={{
                      padding: '9px 12px',
                      borderRadius: 9,
                      background: 'rgba(236,72,153,0.1)',
                      border: '1px solid rgba(236,72,153,0.35)',
                      fontSize: 12,
                      marginBottom: 12,
                    }}
                  >
                    <strong>PMI Drop-Off Tracker:</strong> At your selected payment, you reach <strong>20% equity (80% LTV)</strong> (can request PMI removal) in{' '}
                    <strong>{formatPayoffYm(activeSim.accelerated.pmiRequest80Date || activeSim.accelerated.pmiDropOffDate)}</strong> and automatic{' '}
                    <strong>22% equity (78% LTV)</strong> drop-off in <strong>{formatPayoffYm(activeSim.accelerated.pmiDropOffDate)}</strong> — freeing{' '}
                    <strong>{fmtMoney(active.monthlyPmi)}/mo</strong>!
                  </div>
                )}

                {/* Original vs Accelerated SVG Curve */}
                {activeSim.baseline.balanceCurve.length > 1 && (
                  <div style={{ width: '100%', overflowX: 'auto' }}>
                    <svg viewBox="0 0 640 190" style={{ width: '100%', height: 'auto', minHeight: 150, display: 'block' }}>
                      {[0.25, 0.5, 0.75, 1].map((frac) => (
                        <g key={frac}>
                          <line
                            x1="60"
                            x2="625"
                            y1={150 - frac * 124}
                            y2={150 - frac * 124}
                            stroke="rgba(148,163,184,0.14)"
                            strokeDasharray="3 3"
                          />
                          <text x="54" y={155 - frac * 124} textAnchor="end" fontSize="14" fill="var(--text-muted)">
                            ${Math.round((maxCurveBal * frac) / 1000)}k
                          </text>
                        </g>
                      ))}
                      {/* Baseline curve (dashed) */}
                      <polyline
                        fill="none"
                        stroke="#94a3b8"
                        strokeWidth="2"
                        strokeDasharray="5 4"
                        points={activeSim.baseline.balanceCurve
                          .map((pt) => {
                            const x = 60 + (pt.monthIndex / maxCurveMonths) * 565;
                            const y = 150 - (pt.balance / maxCurveBal) * 124;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      {/* Accelerated curve */}
                      <polyline
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="2.8"
                        points={activeSim.accelerated.balanceCurve
                          .map((pt) => {
                            const x = 60 + (pt.monthIndex / maxCurveMonths) * 565;
                            const y = 150 - (pt.balance / maxCurveBal) * 124;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      <text x="60" y="176" fontSize="14" fill="var(--text-muted)">Today</text>
                      {activeSim.monthsSaved > 0 && activeSim.accelerated.monthsToPayoff / maxCurveMonths < 0.8 && (
                        <text
                          x={60 + (activeSim.accelerated.monthsToPayoff / maxCurveMonths) * 565}
                          y="176"
                          textAnchor="middle"
                          fontSize="14"
                          fill="#10b981"
                        >
                          {formatPayoffYm(activeSim.accelerated.payoffDate)}
                        </text>
                      )}
                      <text x="625" y="176" textAnchor="end" fontSize="14" fill="var(--text-muted)">
                        {formatPayoffYm(activeSim.baseline.payoffDate)}
                      </text>
                    </svg>
                    <div style={{ display: 'flex', gap: 16, fontSize: 12, marginTop: 4 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 14, height: 2, background: '#94a3b8', display: 'inline-block' }} /> Standard Schedule
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 14, height: 3, background: '#10b981', display: 'inline-block' }} /> With Extra Principal
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Month-by-Month / Annual Amortization Table */}
          {activeSim && (
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <div>
                  <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
                    <Calendar size={16} color="var(--cyan)" /> Principal vs. Interest Schedule
                  </h3>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                    Reflects your calculator settings (
                    {Number(calcExtraMonthly) > 0 || Number(calcExtraAnnual) > 0 || Number(calcOneTime) > 0
                      ? [
                          Number(calcExtraMonthly) > 0 ? `+$${calcExtraMonthly}/mo` : '',
                          Number(calcExtraAnnual) > 0 ? `+$${calcExtraAnnual}/yr` : '',
                          Number(calcOneTime) > 0 ? `+$${calcOneTime} once` : '',
                        ]
                          .filter(Boolean)
                          .join(', ')
                      : 'standard schedule'}
                    )
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn ${scheduleMode === 'monthly' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => setScheduleMode('monthly')}
                  >
                    Next 24 Months
                  </button>
                  <button
                    type="button"
                    className={`btn ${scheduleMode === 'annual' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => setScheduleMode('annual')}
                  >
                    Year-by-Year
                  </button>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                {scheduleMode === 'monthly' ? (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th>To Principal</th>
                        <th>Extra Principal</th>
                        <th>To Interest</th>
                        <th>Remaining Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSim.accelerated.next24Months.map((row) => (
                        <tr
                          key={row.monthIndex}
                          className="clickable-row"
                          onClick={() =>
                            setPopup({
                              title: `Payment #${row.monthIndex} — ${formatPayoffYm(row.date)}`,
                              subtitle: active.name,
                              rows: [
                                { label: 'Scheduled P&I', value: fmtMoney(row.scheduledPI) },
                                { label: 'Scheduled Principal (Equity)', value: fmtMoney(row.scheduledPrincipal), tone: 'var(--green)' },
                                { label: 'Extra Principal', value: fmtMoney(row.extraPrincipal), tone: 'var(--cyan)' },
                                { label: 'Loan Interest', value: fmtMoney(row.interestPaid), tone: 'var(--red)' },
                                { label: 'Escrow (Taxes + Ins + PMI/HOA)', value: fmtMoney(active.monthlyEscrowTotal) },
                                { label: 'Ending Balance', value: fmtMoney(row.endingBalance) },
                              ],
                            })
                          }
                        >
                          <td><strong>{formatPayoffYm(row.date)}</strong></td>
                          <td style={{ color: 'var(--green)', fontWeight: 600 }}>{fmtMoney(row.scheduledPrincipal)}</td>
                          <td style={{ color: 'var(--cyan)' }}>{row.extraPrincipal > 0 ? `+${fmtMoney(row.extraPrincipal)}` : '—'}</td>
                          <td style={{ color: 'var(--red)' }}>{fmtMoney(row.interestPaid)}</td>
                          <td>{fmtMoney(row.endingBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Year</th>
                        <th>Principal Paid</th>
                        <th>Extra Principal</th>
                        <th>Interest Paid</th>
                        <th>Year-End Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSim.accelerated.annualSchedule.map((yr) => (
                        <tr key={yr.year}>
                          <td><strong>{yr.year}</strong></td>
                          <td style={{ color: 'var(--green)', fontWeight: 600 }}>{fmtMoney(yr.principalPaid)}</td>
                          <td style={{ color: 'var(--cyan)' }}>{yr.extraPrincipalPaid > 0 ? `+${fmtMoney(yr.extraPrincipalPaid)}` : '—'}</td>
                          <td style={{ color: 'var(--red)' }}>{fmtMoney(yr.interestPaid)}</td>
                          <td>{fmtMoney(yr.endingBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Add / Edit Mortgage Modal */}
      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal" style={{ maxWidth: 560, maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editingId ? 'Edit Mortgage' : 'Add Mortgage'}</h3>
              <button type="button" className="btn btn-secondary" style={{ padding: 6 }} onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Mortgage Name
                  <input className="input" value={fName} onChange={(e) => setFName(e.target.value)} required />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Lender / Servicer
                  <select className="input" value={fLender} onChange={(e) => setFLender(e.target.value)}>
                    {LENDER_PRESETS.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </label>
              </div>

              {fLender === 'Local Credit Union / Other' && (
                <input
                  className="input"
                  placeholder="Enter your lender / servicer name"
                  value={fCustomLender}
                  onChange={(e) => setFCustomLender(e.target.value)}
                />
              )}

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Current Loan Balance ($)
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="320000"
                    value={fBalance}
                    onChange={(e) => setFBalance(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Interest Rate (APR %)
                  <input
                    className="input"
                    type="number"
                    step="0.001"
                    min="0"
                    max="30"
                    placeholder="6.5"
                    value={fRate}
                    onChange={(e) => setFRate(e.target.value)}
                    required
                  />
                </label>
              </div>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Loan Term
                  <select className="input" value={fTermMonths} onChange={(e) => setFTermMonths(e.target.value)}>
                    <option value="360">30-Year Fixed</option>
                    <option value="240">20-Year Fixed</option>
                    <option value="180">15-Year Fixed</option>
                    <option value="120">10-Year Fixed</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Estimated Home Value ($ optional)
                  <input
                    className="input"
                    type="number"
                    step="100"
                    min="0"
                    placeholder="450000 (shows equity)"
                    value={fHomeValue}
                    onChange={(e) => setFHomeValue(e.target.value)}
                  />
                </label>
              </div>

              <div style={{ padding: 12, borderRadius: 10, background: 'rgba(15,23,42,0.5)', border: '1px solid var(--border)' }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Monthly Escrow (Taxes &amp; Insurance)</div>
                <div className="form-grid">
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    Property Tax Escrow ($/mo)
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="350"
                      value={fTaxEscrow}
                      onChange={(e) => setFTaxEscrow(e.target.value)}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    Homeowners Insurance ($/mo)
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="160"
                      value={fInsurance}
                      onChange={(e) => setFInsurance(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setShowMoreFields((v) => !v)}
              >
                {showMoreFields ? 'Hide optional details ▲' : 'More details: Maturity Date, Custom P&I, PMI/HOA ▼'}
              </button>

              {showMoreFields && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 10, background: 'rgba(15,23,42,0.4)', border: '1px solid var(--border)' }}>
                  <div className="form-grid">
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      Maturity Date (overrides loan term)
                      <input
                        className="input"
                        type="date"
                        value={fMaturity}
                        onChange={(e) => setFMaturity(e.target.value)}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      Custom Loan Payment P&amp;I ($/mo — blank = auto)
                      <input
                        className="input"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Auto-calculated if blank"
                        value={fMonthlyPI}
                        onChange={(e) => setFMonthlyPI(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="form-grid">
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      PMI Insurance ($/mo — auto drops at 78% LTV)
                      <input
                        className="input"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0"
                        value={fPmi}
                        onChange={(e) => setFPmi(e.target.value)}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      HOA / Other Escrow ($/mo)
                      <input
                        className="input"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0"
                        value={fPmiHoa}
                        onChange={(e) => setFPmiHoa(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="form-grid">
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      Monthly Due Day (1–31)
                      <input
                        className="input"
                        type="number"
                        min="1"
                        max="31"
                        value={fDueDay}
                        onChange={(e) => setFDueDay(e.target.value)}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      Extra Monthly Principal ($ optional)
                      <input
                        className="input"
                        type="number"
                        step="10"
                        min="0"
                        value={fExtraMonthly}
                        onChange={(e) => setFExtraMonthly(e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Live Estimated Monthly Payment Preview */}
              {Number(fBalance) > 0 && (() => {
                const P = Math.max(0, Number(fBalance) || 0);
                const r = Math.max(0, Number(fRate) || 0) / 100 / 12;
                let N = Math.max(1, Number(fTermMonths) || 360);
                if (fMaturity && /^\d{4}-\d{2}/.test(fMaturity)) {
                  const nowD = new Date();
                  const diffM = (Number(fMaturity.slice(0, 4)) - nowD.getFullYear()) * 12 + (Number(fMaturity.slice(5, 7)) - 1 - nowD.getMonth());
                  if (diffM > 0) N = Math.min(600, diffM);
                }
                const calcPI = Number(fMonthlyPI) > 0 ? Number(fMonthlyPI) : r > 0 ? (P * (r * Math.pow(1 + r, N))) / (Math.pow(1 + r, N) - 1) : P / N;
                const esc = (Number(fTaxEscrow) || 0) + (Number(fInsurance) || 0) + (Number(fPmi) || 0) + (Number(fPmiHoa) || 0);
                return (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'rgba(99,102,241,0.12)',
                      border: '1px solid rgba(99,102,241,0.35)',
                      fontSize: 12.5,
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 6,
                    }}
                  >
                    <span>Loan (P&amp;I): <strong>{fmtMoney(calcPI)}/mo</strong></span>
                    <span>Total Est. Payment: <strong style={{ color: 'var(--green)' }}>{fmtMoney(calcPI + esc)}/mo</strong></span>
                  </div>
                );
              })()}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editingId ? 'Save Mortgage' : 'Add Mortgage'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Popup */}
      {popup && (
        <div className="modal-backdrop" onClick={() => setPopup(null)}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>{popup.title}</h3>
                {popup.subtitle && <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>{popup.subtitle}</p>}
              </div>
              <button type="button" className="btn btn-secondary" style={{ padding: 6 }} onClick={() => setPopup(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {popup.rows.map((r) => (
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
            {popup.note && <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{popup.note}</p>}
          </div>
        </div>
      )}
    </div>
  );
};

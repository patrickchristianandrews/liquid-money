import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Plus,
  Trash2,
  Pencil,
  Receipt,
  Wallet,
  X,
  CheckCircle2,
  Scale,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney } from '../types';

interface IncomeSource {
  id: string;
  name: string;
  source_type: string;
  typeLabel: string;
  amount: number;
  cadence: string;
  account_id: string | null;
  tax_tag: string | null;
  next_pay_date: string | null;
  active: boolean;
  notes: string | null;
  monthlyEquivalent: number;
}

interface FixedBill {
  id: string;
  billKey: string;
  paidThisMonth: boolean;
  name: string;
  category: string;
  source: 'mortgage' | 'bill' | 'subscription';
  amount: number;
  cadence: string;
  monthlyAmount: number;
  dueDay: number | null;
  autopay: boolean;
  notes: string | null;
}

interface CashflowPayload {
  currentMonth: string;
  incomeBasis: 'planned' | 'ledger_avg' | 'none';
  summary: {
    monthlyIncoming: number;
    plannedMonthlyIncoming: number;
    actualMonthlyAvgIncome: number;
    loggedIncomeThisMonth: number;
    loggedSpendThisMonth: number;
    monthlyFixedBills: number;
    monthlyVariableSpend: number;
    totalMonthlyOutflow: number;
    monthlyNetSurplus: number;
    savingsRatePct: number | null;
    totalSavingsRateWithRetirementPct: number | null;
    spendRatioPct: number | null;
    monthlyRetirementContrib: number;
    monthlyEmployerMatch: number;
  };
  incomeSources: IncomeSource[];
  fixedBills: FixedBill[];
  variableCategories: Array<{ category: string; monthlyAvg: number }>;
}

const INCOME_TYPE_OPTIONS = [
  { value: 'w2', label: 'W-2 Paycheck (Salary / Hourly)' },
  { value: 'tips', label: 'Cash / Card Tips' },
  { value: 'freelance_1099', label: '1099 / Freelance / Contract' },
  { value: 'side_hustle', label: 'Side Hustle / Small Business' },
  { value: 'rental', label: 'Rental Property Income' },
  { value: 'dividends', label: 'Dividends / Savings Interest' },
  { value: 'bonus', label: 'Bonus / Commission' },
  { value: 'reimbursement', label: 'Reimbursement / Support' },
  { value: 'other', label: 'Other Income Source' },
];

const BILL_PRESETS = [
  { key: 'rent', name: 'Rent', category: 'Housing', dueDay: 1 },
  { key: 'electric', name: 'Electric & Gas Utilities', category: 'Bills & Utilities', dueDay: 15 },
  { key: 'water', name: 'Water / Trash / Sewer', category: 'Bills & Utilities', dueDay: 15 },
  { key: 'internet', name: 'Internet / Wi-Fi', category: 'Bills & Utilities', dueDay: 10 },
  { key: 'phone', name: 'Cell Phone Plan', category: 'Bills & Utilities', dueDay: 12 },
  { key: 'car_payment', name: 'Car Payment', category: 'Auto & Transport', dueDay: 5 },
  { key: 'auto_ins', name: 'Auto Insurance', category: 'Insurance', dueDay: 1 },
  { key: 'health_ins', name: 'Health / Dental Insurance', category: 'Insurance', dueDay: 1 },
  { key: 'home_ins', name: 'Renters / Home Insurance', category: 'Insurance', dueDay: 1 },
  { key: 'childcare', name: 'Childcare / Tuition', category: 'Family & Childcare', dueDay: 1 },
  { key: 'student_loan', name: 'Student Loan Payment', category: 'Debt Payment', dueDay: 18 },
  { key: 'gym', name: 'Gym / Fitness', category: 'Health & Fitness', dueDay: 1 },
  { key: 'custom', name: '', category: 'Bills & Utilities', dueDay: 1 },
];

const CADENCE_LABELS: Record<string, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 Weeks',
  semimonthly: 'Twice a Month (1st & 15th)',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly',
  once: 'One-Time',
};

export const CashflowView: React.FC<{ onDataChanged?: () => void; onNavigate?: (tab: string) => void }> = ({
  onDataChanged,
  onNavigate,
}) => {
  const [data, setData] = useState<CashflowPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add Income modal
  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [incType, setIncType] = useState('w2');
  const [incName, setIncName] = useState('');
  const [incAmount, setIncAmount] = useState('');
  const [incCadence, setIncCadence] = useState('biweekly');
  const [incDate, setIncDate] = useState('');
  const [incLogTx, setIncLogTx] = useState(false);
  const [incNotes, setIncNotes] = useState('');
  const [savingInc, setSavingInc] = useState(false);

  // Add / Edit Bill modal
  const [showBillModal, setShowBillModal] = useState(false);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [billPreset, setBillPreset] = useState('rent');
  const [billName, setBillName] = useState('Rent');
  const [billCategory, setBillCategory] = useState('Housing');
  const [billAmount, setBillAmount] = useState('');
  const [billCadence, setBillCadence] = useState('monthly');
  const [billDueDay, setBillDueDay] = useState('1');
  const [billAutopay, setBillAutopay] = useState(true);
  const [billNotes, setBillNotes] = useState('');
  const [savingBill, setSavingBill] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Clickable detail popup
  const [popup, setPopup] = useState<{
    title: string;
    subtitle?: string;
    rows: Array<{ label: string; value: string; tone?: string }>;
    note?: string;
    income?: IncomeSource;
    bill?: FixedBill;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<CashflowPayload>('/cashflow');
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

  const openAddIncome = () => {
    setEditingIncomeId(null);
    setIncType('w2');
    setIncName('');
    setIncAmount('');
    setIncCadence('biweekly');
    setIncDate(new Date().toISOString().slice(0, 10));
    setIncLogTx(false);
    setIncNotes('');
    setShowIncomeModal(true);
  };

  const openEditIncome = (src: IncomeSource) => {
    setEditingIncomeId(src.id);
    setIncType(src.source_type);
    setIncName(src.name);
    setIncAmount(String(src.amount));
    setIncCadence(src.cadence);
    setIncDate(src.next_pay_date || '');
    setIncLogTx(false);
    setIncNotes(src.notes || '');
    setPopup(null);
    setShowIncomeModal(true);
  };

  const saveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInc(true);
    setError(null);
    try {
      const payload = {
        name: incName.trim() || INCOME_TYPE_OPTIONS.find((o) => o.value === incType)?.label || 'Income',
        sourceType: incType,
        amount: Number(incAmount || 0),
        cadence: incCadence,
        nextPayDate: incDate.trim() || null,
        notes: incNotes.trim() || undefined,
        logImmediateTransaction: !editingIncomeId && incLogTx,
      };
      if (editingIncomeId) {
        await api(`/income-sources/${editingIncomeId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/income-sources', { method: 'POST', body: JSON.stringify(payload) });
      }
      setShowIncomeModal(false);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingInc(false);
    }
  };

  const deleteIncome = async (id: string) => {
    if (confirmDeleteId !== `inc:${id}`) {
      setConfirmDeleteId(`inc:${id}`);
      return;
    }
    try {
      await api(`/income-sources/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setPopup(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleBillPresetChange = (key: string) => {
    setBillPreset(key);
    const p = BILL_PRESETS.find((b) => b.key === key);
    if (p) {
      setBillName(p.name);
      setBillCategory(p.category);
      setBillDueDay(String(p.dueDay));
    }
  };

  const openAddBill = (presetKey = 'rent') => {
    setEditingBillId(null);
    handleBillPresetChange(presetKey);
    setBillAmount('');
    setBillCadence('monthly');
    setBillAutopay(true);
    setBillNotes('');
    setShowBillModal(true);
  };

  const openEditBill = (b: FixedBill) => {
    setEditingBillId(b.id);
    setBillPreset('custom');
    setBillName(b.name);
    setBillCategory(b.category);
    setBillAmount(String(b.amount));
    setBillCadence(b.cadence || 'monthly');
    setBillDueDay(String(b.dueDay || 1));
    setBillAutopay(b.autopay);
    setBillNotes(b.notes || '');
    setPopup(null);
    setShowBillModal(true);
  };

  const saveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBill(true);
    setError(null);
    try {
      const payload = {
        name: billName.trim() || 'Monthly Bill',
        amount: Number(billAmount || 0),
        due_day: Number(billDueDay || 1),
        cadence: billCadence,
        category: billCategory,
        autopay: billAutopay,
        notes: billNotes.trim() || null,
      };
      if (editingBillId) {
        await api(`/reminders/${editingBillId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/reminders', { method: 'POST', body: JSON.stringify(payload) });
      }
      setShowBillModal(false);
      setEditingBillId(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingBill(false);
    }
  };

  const deleteBill = async (id: string) => {
    if (confirmDeleteId !== `bill:${id}`) {
      setConfirmDeleteId(`bill:${id}`);
      return;
    }
    try {
      await api(`/reminders/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setPopup(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleBillPaid = async (b: FixedBill, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!data) return;
    try {
      await api('/reminders/toggle-paid', {
        method: 'POST',
        body: JSON.stringify({
          billKey: b.billKey,
          periodKey: data.currentMonth,
          paid: !b.paidThisMonth,
        }),
      });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const previewMonthly = (amtStr: string, cad: string): number => {
    const v = Math.max(0, Number(amtStr) || 0);
    if (cad === 'weekly') return (v * 52) / 12;
    if (cad === 'biweekly') return (v * 26) / 12;
    if (cad === 'semimonthly') return v * 2;
    if (cad === 'quarterly') return v / 3;
    if (cad === 'annual') return v / 12;
    return v;
  };

  if (loading && !data) {
    return (
      <div className="panel" style={{ textAlign: 'center', padding: 32 }}>
        <p className="muted">Calculating your incoming vs. spending cashflow…</p>
      </div>
    );
  }

  const s = data?.summary;
  const maxCompare = Math.max(1, s?.monthlyIncoming || 0, s?.totalMonthlyOutflow || 0);
  const incomingBarPct = s ? Math.min(100, (s.monthlyIncoming / maxCompare) * 100) : 0;
  const fixedBarPct = s ? Math.min(100, (s.monthlyFixedBills / maxCompare) * 100) : 0;
  const varBarPct = s ? Math.min(100 - fixedBarPct, (s.monthlyVariableSpend / maxCompare) * 100) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header + 1-Tap Action Buttons */}
      <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 19 }}>
            <Scale size={20} color="var(--green)" /> Income, Bills &amp; Spend vs. Incoming
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Add paychecks, tips, side income, rent, utilities, car payment &amp; insurance — see your exact monthly surplus at a glance.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={openAddIncome}>
            <ArrowDownCircle size={15} /> Add Income
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => openAddBill('rent')}>
            <Plus size={15} /> Add Bill (Rent, Car, Utilities…)
          </button>
        </div>
      </div>

      {error && <div className="panel" style={{ borderColor: 'var(--red)', color: 'var(--red)' }}>{error}</div>}

      {/* Visual Spend vs. Incoming Comparison Bar */}
      {s && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <strong style={{ fontSize: 16 }}>Monthly Incoming vs. Spending</strong>
              <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                {data?.incomeBasis === 'planned'
                  ? '(using your added income sources)'
                  : data?.incomeBasis === 'ledger_avg'
                  ? '(estimated from imported deposits — add your paychecks for exact planning)'
                  : '(add an income source to compare)'}
              </span>
            </div>
            <span
              className="badge"
              style={{
                background: s.monthlyNetSurplus >= 0 ? 'rgba(16,185,129,0.16)' : 'rgba(239,68,68,0.16)',
                color: s.monthlyNetSurplus >= 0 ? 'var(--green)' : 'var(--red)',
                fontWeight: 700,
              }}
            >
              {s.monthlyNetSurplus >= 0 ? '+' : ''}
              {fmtMoney(s.monthlyNetSurplus)}/mo
              {s.savingsRatePct != null
                ? ` (${Math.abs(s.savingsRatePct)}% ${s.monthlyNetSurplus >= 0 ? 'leftover' : 'over income'})`
                : ' (add income to see %)'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                <span style={{ color: 'var(--green)', fontWeight: 600 }}>Incoming Money</span>
                <strong>{fmtMoney(s.monthlyIncoming)}/mo</strong>
              </div>
              <div className="progress-track" style={{ height: 14 }}>
                <div className="progress-fill" style={{ width: `${incomingBarPct}%`, background: 'var(--green)' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, fontSize: 13, marginBottom: 4 }}>
                <span style={{ color: 'var(--amber)', fontWeight: 600 }}>Total Spending</span>
                <strong className="mono">{fmtMoney(s.totalMonthlyOutflow)}/mo</strong>
              </div>
              <div style={{ display: 'flex', height: 14, borderRadius: 99, overflow: 'hidden', background: 'rgba(15,23,42,0.75)' }}>
                <div style={{ width: `${fixedBarPct}%`, background: '#f59e0b' }} title={`Fixed Bills: ${fmtMoney(s.monthlyFixedBills)}`} />
                <div style={{ width: `${varBarPct}%`, background: '#ef4444' }} title={`Everyday Spend: ${fmtMoney(s.monthlyVariableSpend)}`} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
                <span>Fixed Bills: <strong className="mono">{fmtMoney(s.monthlyFixedBills)}</strong></span>
                <span>Everyday Spend: <strong className="mono">{fmtMoney(s.monthlyVariableSpend)}</strong></span>
              </div>
            </div>
          </div>

          {s.monthlyRetirementContrib > 0 && (
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--cyan)' }}>
              Plus <strong>{fmtMoney(s.monthlyRetirementContrib)}/mo</strong> going into 401(k)/Retirement (+{fmtMoney(s.monthlyEmployerMatch)}/mo employer match).
            </div>
          )}
        </div>
      )}

      {/* 4 Clickable KPI Cards */}
      {s && (
        <div className="kpi-grid">
          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setPopup({
                title: 'Monthly Incoming Breakdown',
                subtitle: `Current month: ${data?.currentMonth}`,
                rows: [
                  { label: 'Planned Monthly Income Sources', value: fmtMoney(s.plannedMonthlyIncoming), tone: 'var(--green)' },
                  { label: '90-Day Avg Imported Deposits', value: fmtMoney(s.actualMonthlyAvgIncome) },
                  { label: 'Deposits Logged So Far This Month', value: fmtMoney(s.loggedIncomeThisMonth), tone: 'var(--cyan)' },
                  { label: 'Active Basis Used Above', value: fmtMoney(s.monthlyIncoming), tone: 'var(--green)' },
                ],
                note: 'When you add planned paychecks or side income, we use that as your monthly baseline and track your actual deposits separately to avoid double-counting.',
              })
            }
          >
            <div className="kpi-label">Monthly Incoming</div>
            <div className="kpi-value mono" style={{ color: 'var(--green)' }}>{fmtMoney(s.monthlyIncoming)}</div>
            <div className="kpi-sub">Logged this month: {fmtMoney(s.loggedIncomeThisMonth)}</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setPopup({
                title: 'Fixed Monthly Bills',
                subtitle: 'Mortgages + Rent + Utilities + Car + Insurance + Subscriptions (deduplicated)',
                rows: [
                  ...(data?.fixedBills || []).map((b) => ({
                    label: `${b.name} (${b.source})`,
                    value: `${fmtMoney(b.monthlyAmount)}/mo`,
                  })),
                  { label: 'Total Fixed Bills', value: `${fmtMoney(s.monthlyFixedBills)}/mo`, tone: 'var(--amber)' },
                ],
              })
            }
          >
            <div className="kpi-label">Fixed Monthly Bills</div>
            <div className="kpi-value mono" style={{ color: 'var(--amber)' }}>{fmtMoney(s.monthlyFixedBills)}</div>
            <div className="kpi-sub">{data?.fixedBills.length || 0} recurring bill{data?.fixedBills.length === 1 ? '' : 's'}</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setPopup({
                title: 'Everyday Variable Spend',
                subtitle: '90-day monthly average (excluding tracked bills & transfers so nothing is double-counted)',
                rows: [
                  ...(data?.variableCategories.slice(0, 8) || []).map((c) => ({
                    label: c.category,
                    value: `${fmtMoney(c.monthlyAvg)}/mo`,
                  })),
                  { label: 'Total Everyday Variable Avg', value: `${fmtMoney(s.monthlyVariableSpend)}/mo`, tone: 'var(--red)' },
                ],
              })
            }
          >
            <div className="kpi-label">Everyday Variable Spend</div>
            <div className="kpi-value mono" style={{ color: 'var(--red)' }}>{fmtMoney(s.monthlyVariableSpend)}</div>
            <div className="kpi-sub">Groceries, dining, shopping</div>
          </div>

          <div
            className="kpi-card clickable-block"
            onClick={() =>
              setPopup({
                title: 'Monthly Net Cashflow',
                subtitle: 'Incoming minus Fixed Bills & Everyday Spend',
                rows: [
                  { label: 'Monthly Incoming', value: `+${fmtMoney(s.monthlyIncoming)}`, tone: 'var(--green)' },
                  { label: 'Fixed Bills', value: `-${fmtMoney(s.monthlyFixedBills)}`, tone: 'var(--amber)' },
                  { label: 'Everyday Variable Spend', value: `-${fmtMoney(s.monthlyVariableSpend)}`, tone: 'var(--red)' },
                  {
                    label: s.monthlyNetSurplus >= 0 ? 'Net Monthly Surplus' : 'Net Monthly Shortfall',
                    value: `${s.monthlyNetSurplus >= 0 ? '+' : ''}${fmtMoney(s.monthlyNetSurplus)}`,
                    tone: s.monthlyNetSurplus >= 0 ? 'var(--green)' : 'var(--red)',
                  },
                  { label: 'Cash Savings Rate', value: s.savingsRatePct != null ? `${s.savingsRatePct}%` : 'No income set' },
                  ...(s.monthlyRetirementContrib > 0 && s.totalSavingsRateWithRetirementPct != null
                    ? [{ label: 'Total Savings Rate (incl. 401k/IRA)', value: `${s.totalSavingsRateWithRetirementPct}%`, tone: 'var(--cyan)' }]
                    : []),
                ],
              })
            }
          >
            <div className="kpi-label">{s.monthlyNetSurplus >= 0 ? 'Monthly Surplus' : 'Monthly Shortfall'}</div>
            <div className="kpi-value mono" style={{ color: s.monthlyNetSurplus >= 0 ? 'var(--green)' : 'var(--red)' }}>
              {s.monthlyNetSurplus >= 0 ? '+' : ''}{fmtMoney(s.monthlyNetSurplus)}
            </div>
            <div className="kpi-sub">
              {s.savingsRatePct != null
                ? s.monthlyRetirementContrib > 0 && s.totalSavingsRateWithRetirementPct != null
                  ? `Cash ${s.savingsRatePct}% · Total w/ 401k ${s.totalSavingsRateWithRetirementPct}%`
                  : `Cash savings rate: ${s.savingsRatePct}%`
                : 'Add income to track savings %'}
            </div>
          </div>
        </div>
      )}

      {/* Quick-Add Common Bills Strip — shown cleanly when user has no bills yet */}
      {(!data || data.fixedBills.length === 0) && (
        <div className="panel">
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Quick-Add Any Monthly Bill (1 Tap):</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {BILL_PRESETS.filter((p) => p.key !== 'custom').slice(0, 9).map((preset) => (
              <button
                key={preset.key}
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openAddBill(preset.key)}
              >
                + {preset.name}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => openAddBill('custom')}
            >
              + Any Other Bill
            </button>
          </div>
        </div>
      )}

      {/* Two-Column: Income Sources & Fixed Bills */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 16 }}>
        {/* Income Sources */}
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
              <Wallet size={16} color="var(--green)" /> Income Sources
            </h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={openAddIncome}>
              <Plus size={13} /> Add
            </button>
          </div>
          {!data || data.incomeSources.length === 0 ? (
            <div style={{ padding: '18px 8px', textAlign: 'center' }}>
              <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
                Add your paycheck, tips, freelance, rental, or any income source to power your Spend vs. Incoming bar.
              </p>
              <button type="button" className="btn btn-primary" onClick={openAddIncome}>
                <ArrowDownCircle size={14} /> Add Income Source
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.incomeSources.map((src) => (
                <div
                  key={src.id}
                  className="clickable-row"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(15,23,42,0.45)',
                    border: '1px solid var(--border)',
                    opacity: src.active ? 1 : 0.55,
                  }}
                  onClick={() =>
                    setPopup({
                      title: src.name,
                      subtitle: src.typeLabel,
                      income: src,
                      rows: [
                        { label: 'Amount Per Payout', value: fmtMoney(src.amount) },
                        { label: 'Frequency', value: CADENCE_LABELS[src.cadence] || src.cadence },
                        { label: 'Monthly Equivalent', value: `${fmtMoney(src.monthlyEquivalent)}/mo`, tone: 'var(--green)' },
                        {
                          label: src.cadence === 'once' ? 'One-Time Total' : 'Annualized Total',
                          value: src.cadence === 'once' ? fmtMoney(src.amount) : `${fmtMoney(src.monthlyEquivalent * 12)}/yr`,
                          tone: 'var(--green)',
                        },
                      ],
                      note: src.notes || undefined,
                    })
                  }
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{src.name}</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {src.typeLabel} · {fmtMoney(src.amount)} ({CADENCE_LABELS[src.cadence] || src.cadence})
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong style={{ color: 'var(--green)', fontSize: 14 }}>+{fmtMoney(src.monthlyEquivalent)}/mo</strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Fixed Monthly Bills */}
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
              <Receipt size={16} color="var(--amber)" /> Fixed Monthly Bills
              {data && data.fixedBills.length > 0 && (
                <span className="badge" style={{ fontSize: 10.5, color: 'var(--green)' }}>
                  {data.fixedBills.filter((b) => b.paidThisMonth).length}/{data.fixedBills.length} paid
                </span>
              )}
            </h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openAddBill('rent')}>
              <Plus size={13} /> Add Bill
            </button>
          </div>
          {!data || data.fixedBills.length === 0 ? (
            <div style={{ padding: '18px 8px', textAlign: 'center' }}>
              <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
                Add rent, utilities, car payment, insurance, or any regular bill. Mortgages you add automatically appear here too!
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => openAddBill('rent')}>
                <Plus size={14} /> Add Your First Bill
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.fixedBills.map((b) => (
                <div
                  key={b.id}
                  className="clickable-row"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(15,23,42,0.45)',
                    border: '1px solid var(--border)',
                  }}
                  onClick={() =>
                    setPopup({
                      title: b.name,
                      subtitle: `${b.category} · ${b.source === 'mortgage' ? 'Synced from Mortgage Center' : b.source === 'subscription' ? 'Auto-detected subscription' : 'Added Bill'}`,
                      bill: b,
                      rows: [
                        { label: 'Bill Amount', value: fmtMoney(b.amount) },
                        { label: 'Frequency', value: CADENCE_LABELS[b.cadence] || b.cadence },
                        { label: 'Monthly Cost', value: `${fmtMoney(b.monthlyAmount)}/mo`, tone: 'var(--amber)' },
                        ...(b.dueDay ? [{ label: 'Due Day', value: `Day ${b.dueDay} of month` }] : []),
                        { label: 'Auto-Pay', value: b.autopay ? 'Yes' : 'Manual' },
                      ],
                      note: b.notes || undefined,
                    })
                  }
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                    <button
                      type="button"
                      aria-label={b.paidThisMonth ? `Unmark ${b.name} paid` : `Mark ${b.name} paid this month`}
                      title={b.paidThisMonth ? 'Marked paid this month (tap to undo)' : 'Mark paid this month'}
                      onClick={(e) => toggleBillPaid(b, e)}
                      style={{
                        width: 40,
                        height: 40,
                        margin: '-6px 0 -6px -6px',
                        borderRadius: 99,
                        border: 'none',
                        background: 'transparent',
                        display: 'grid',
                        placeItems: 'center',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      <span
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 99,
                          border: `1.5px solid ${b.paidThisMonth ? 'var(--green)' : 'var(--border-strong)'}`,
                          background: b.paidThisMonth ? 'rgba(16,185,129,0.2)' : 'transparent',
                          color: 'var(--green)',
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        {b.paidThisMonth && <CheckCircle2 size={15} />}
                      </span>
                    </button>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 14,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          textDecoration: b.paidThisMonth ? 'line-through' : 'none',
                          opacity: b.paidThisMonth ? 0.65 : 1,
                        }}
                      >
                        {b.name}
                      </div>
                      <div className="muted" style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                        <span className="badge" style={{ fontSize: 10 }}>
                          {b.source === 'mortgage' ? 'Mortgage' : b.source === 'subscription' ? 'Sub' : b.category}
                        </span>
                        <span>
                          {b.paidThisMonth ? 'Paid · ' : ''}
                          {b.dueDay ? `Due day ${b.dueDay}` : 'Recurring'} · {b.notes || CADENCE_LABELS[b.cadence] || b.cadence}
                        </span>
                      </div>
                    </div>
                  </div>
                  <strong className="mono" style={{ color: b.paidThisMonth ? 'var(--green)' : 'var(--amber)', fontSize: 14, flexShrink: 0, marginLeft: 8 }}>
                    -{fmtMoney(b.monthlyAmount)}/mo
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Everyday Variable Spend Categories */}
      {data && data.variableCategories.length > 0 && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
              <ArrowUpCircle size={16} color="var(--red)" /> Everyday Variable Spending (Monthly Avg)
            </h3>
            <span className="muted" style={{ fontSize: 12 }}>Excludes tracked fixed bills above</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
            {data.variableCategories.slice(0, 8).map((c) => (
              <div
                key={c.category}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: 'rgba(15,23,42,0.45)',
                  border: '1px solid var(--border)',
                  fontSize: 13,
                }}
              >
                <span>{c.category}</span>
                <strong>{fmtMoney(c.monthlyAvg)}/mo</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Income Modal */}
      {showIncomeModal && (
        <div className="modal-backdrop" onClick={() => setShowIncomeModal(false)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{editingIncomeId ? 'Edit Income Source' : 'Add Income (Any Source)'}</h3>
              <button type="button" className="btn btn-secondary btn-sm" style={{ minWidth: 40, minHeight: 40, justifyContent: 'center' }} onClick={() => setShowIncomeModal(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={saveIncome} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Income Type
                <select className="input" value={incType} onChange={(e) => setIncType(e.target.value)}>
                  {INCOME_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Label / Employer / Source
                <input
                  className="input"
                  placeholder="e.g. Main Paycheck, Weekend Tips, Etsy Shop"
                  value={incName}
                  onChange={(e) => setIncName(e.target.value)}
                  required
                />
              </label>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Take-Home Amount ($)
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="2400"
                    value={incAmount}
                    onChange={(e) => setIncAmount(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  How Often?
                  <select className="input" value={incCadence} onChange={(e) => setIncCadence(e.target.value)}>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Every 2 Weeks (Bi-Weekly)</option>
                    <option value="semimonthly">Twice a Month (1st &amp; 15th)</option>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="annual">Once a Year</option>
                    <option value="once">One-Time Deposit</option>
                  </select>
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Pay Date (optional)
                <input className="input" type="date" value={incDate} onChange={(e) => setIncDate(e.target.value)} />
              </label>

              {!editingIncomeId && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={incLogTx} onChange={(e) => setIncLogTx(e.target.checked)} />
                  <span>Also log this deposit into my transactions ledger right now</span>
                </label>
              )}

              {Number(incAmount) > 0 && (
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 9,
                    background: 'rgba(16,185,129,0.1)',
                    border: '1px solid rgba(16,185,129,0.3)',
                    fontSize: 12.5,
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>Monthly Equivalent:</span>
                  <strong style={{ color: 'var(--green)' }}>
                    {incCadence === 'once'
                      ? `${fmtMoney(Number(incAmount))} (one-time)`
                      : `${fmtMoney(previewMonthly(incAmount, incCadence))}/mo · ${fmtMoney(previewMonthly(incAmount, incCadence) * 12)}/yr`}
                  </strong>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowIncomeModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingInc}>
                  {savingInc ? 'Saving…' : editingIncomeId ? 'Save Changes' : 'Save Income'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Bill Modal */}
      {showBillModal && (
        <div className="modal-backdrop" onClick={() => setShowBillModal(false)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{editingBillId ? 'Edit Bill' : 'Add Regular Bill'}</h3>
              <button type="button" className="btn btn-secondary btn-sm" style={{ minWidth: 40, minHeight: 40, justifyContent: 'center' }} onClick={() => setShowBillModal(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={saveBill} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              {!editingBillId && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Bill Type Preset
                  <select className="input" value={billPreset} onChange={(e) => handleBillPresetChange(e.target.value)}>
                    {BILL_PRESETS.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.key === 'custom' ? 'Custom / Other Bill' : `${p.name} (${p.category})`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                Bill Name
                <input
                  className="input"
                  placeholder="e.g. Apartment Rent, Geico Auto, ConEd Electric"
                  value={billName}
                  onChange={(e) => setBillName(e.target.value)}
                  required
                />
              </label>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Amount ($)
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="1650"
                    value={billAmount}
                    onChange={(e) => setBillAmount(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Frequency
                  <select className="input" value={billCadence} onChange={(e) => setBillCadence(e.target.value)}>
                    <option value="monthly">Monthly</option>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Every 2 Weeks</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="annual">Yearly</option>
                  </select>
                </label>
              </div>

              <div className="form-grid">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Category
                  <select className="input" value={billCategory} onChange={(e) => setBillCategory(e.target.value)}>
                    <option value="Housing">Housing / Rent</option>
                    <option value="Bills & Utilities">Bills &amp; Utilities</option>
                    <option value="Auto & Transport">Auto &amp; Car Payment</option>
                    <option value="Insurance">Insurance</option>
                    <option value="Family & Childcare">Family &amp; Childcare</option>
                    <option value="Debt Payment">Loan / Debt Payment</option>
                    <option value="Health & Fitness">Health &amp; Fitness</option>
                    <option value="Subscriptions">Subscriptions</option>
                    <option value="Other">Other</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  Due Day (1–31)
                  <input
                    className="input"
                    type="number"
                    min="1"
                    max="31"
                    value={billDueDay}
                    onChange={(e) => setBillDueDay(e.target.value)}
                  />
                </label>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={billAutopay} onChange={(e) => setBillAutopay(e.target.checked)} />
                <span>Auto-pay enabled</span>
              </label>

              {Number(billAmount) > 0 && billCadence !== 'monthly' && (
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 9,
                    background: 'rgba(245,158,11,0.1)',
                    border: '1px solid rgba(245,158,11,0.3)',
                    fontSize: 12.5,
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>Normalized Monthly Cost:</span>
                  <strong style={{ color: 'var(--amber)' }}>{fmtMoney(previewMonthly(billAmount, billCadence))}/mo</strong>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowBillModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingBill}>
                  <CheckCircle2 size={14} /> {savingBill ? 'Saving…' : 'Save Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Popup */}
      {popup && (
        <div className="modal-backdrop" onClick={() => { setPopup(null); setConfirmDeleteId(null); }}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>{popup.title}</h3>
                {popup.subtitle && <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>{popup.subtitle}</p>}
              </div>
              <button type="button" className="btn btn-secondary btn-sm" style={{ minWidth: 40, minHeight: 40, justifyContent: 'center' }} onClick={() => { setPopup(null); setConfirmDeleteId(null); }}>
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

            {popup.income && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button type="button" className="btn btn-danger" onClick={() => deleteIncome(popup.income!.id)}>
                  <Trash2 size={14} /> {confirmDeleteId === `inc:${popup.income!.id}` ? 'Tap Again to Delete' : 'Delete'}
                </button>
                <button type="button" className="btn btn-primary" onClick={() => openEditIncome(popup.income!)}>
                  <Pencil size={14} /> Edit
                </button>
              </div>
            )}

            {popup.bill && popup.bill.source === 'bill' && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button type="button" className="btn btn-danger" onClick={() => deleteBill(popup.bill!.id)}>
                  <Trash2 size={14} /> {confirmDeleteId === `bill:${popup.bill!.id}` ? 'Tap Again to Delete' : 'Delete Bill'}
                </button>
                <button type="button" className="btn btn-primary" onClick={() => openEditBill(popup.bill!)}>
                  <Pencil size={14} /> Edit Bill
                </button>
              </div>
            )}

            {popup.bill && popup.bill.source !== 'bill' && onNavigate && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const dest = popup.bill!.source === 'mortgage' ? 'mortgage' : 'recurring';
                    setPopup(null);
                    setConfirmDeleteId(null);
                    onNavigate(dest);
                  }}
                >
                  {popup.bill.source === 'mortgage' ? 'Manage in Mortgage Center →' : 'Manage in Subscriptions →'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

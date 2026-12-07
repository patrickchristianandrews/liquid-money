import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Repeat,
  Plus,
  AlertTriangle,
  Calendar,
  TrendingUp,
  ChevronDown,
  ChevronRight,
  EyeOff,
  RotateCcw,
  Trash2,
  Sparkles,
  Bell,
  CheckCircle2,
  Circle,
  X,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type Account, type BillReminderItem, type BillRemindersSummary } from '../types';

interface Props {
  accounts: Account[];
  onDataChanged: () => void;
}

interface RecurringItem {
  storeName: string;
  category: string;
  cadence: 'weekly' | 'biweekly' | 'monthly' | 'annual';
  latestAmount: number;
  monthlyCost: number;
  annualCost: number;
  occurrences: number;
  lastDate: string;
  nextEstimatedDate: string;
  daysUntilNext: number;
  accountId: string | null;
  accountName: string;
  accountMask: string | null;
  accountColor: string;
  source: 'detected' | 'manual';
  notes: string | null;
  detectionReason?: string;
  confidence?: 'high' | 'medium';
  priceChange: {
    previousAmount: number;
    delta: number;
    pctIncrease: number;
    annualImpact: number;
  } | null;
  history: Array<{ date: string; amount: number; rawName?: string }>;
}

interface RecurringPayload {
  totalMonthly: number;
  totalAnnual: number;
  priceCreepAnnualTotal: number;
  priceCreepCount: number;
  upcomingNext14Days: { count: number; total: number };
  subscriptions: RecurringItem[];
  dismissed: Array<{ storeName: string; category: string; latestAmount: number; occurrences: number }>;
}

export const RecurringView: React.FC<Props> = ({ accounts, onDataChanged }) => {
  const [data, setData] = useState<RecurringPayload | null>(null);
  const [reminders, setReminders] = useState<BillRemindersSummary | null>(null);
  const [billFilter, setBillFilter] = useState<'upcoming' | 'urgent' | 'paid'>('upcoming');
  const [showAddBill, setShowAddBill] = useState(false);
  const [billForm, setBillForm] = useState({
    name: '',
    amount: '',
    cadence: 'monthly' as 'monthly' | 'once',
    due_day: '1',
    due_date: new Date().toISOString().slice(0, 10),
    category: 'Bills & Utilities',
    account_id: accounts[0]?.id || '',
    autopay: false,
    remind_days_before: '5',
    notes: '',
  });
  const [checkedCancel, setCheckedCancel] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailPopup, setDetailPopup] = useState<
    | { kind: 'sub'; item: RecurringItem }
    | { kind: 'bill'; bill: BillReminderItem }
    | { kind: 'kpi'; metric: 'monthly' | 'annual' | 'upcoming14' | 'creep' | 'due7' | 'due30' | 'paid' }
    | null
  >(null);
  const [editSubAmt, setEditSubAmt] = useState('');
  const [editSubCadence, setEditSubCadence] = useState<'weekly' | 'biweekly' | 'monthly' | 'annual'>('monthly');

  const [form, setForm] = useState({
    storeName: '',
    amount: '',
    cadence: 'monthly',
    billingDay: '1',
    accountId: accounts[0]?.id || '',
    category: 'Subscriptions',
    notes: '',
  });

  const load = useCallback(async () => {
    const [res, rem] = await Promise.all([
      api<RecurringPayload>('/recurring'),
      api<BillRemindersSummary>('/reminders'),
    ]);
    setData(res);
    setReminders(rem);
  }, []);

  const handleToggleBillPaid = async (b: BillReminderItem) => {
    await api('/reminders/toggle-paid', {
      method: 'POST',
      body: JSON.stringify({
        billKey: b.billKey,
        periodKey: b.periodKey,
        paid: !b.isPaid,
      }),
    });
    setNotice(b.isPaid ? `Marked "${b.name}" as unpaid.` : `Marked "${b.name}" as PAID for ${b.periodKey}.`);
    await load();
    onDataChanged();
  };

  const handleAddBill = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/reminders', {
      method: 'POST',
      body: JSON.stringify({
        ...billForm,
        amount: Number(billForm.amount),
        due_day: Number(billForm.due_day || 1),
        remind_days_before: Number(billForm.remind_days_before || 5),
      }),
    });
    setShowAddBill(false);
    setNotice(`Added payment reminder for "${billForm.name}".`);
    setBillForm({
      name: '',
      amount: '',
      cadence: 'monthly',
      due_day: '1',
      due_date: new Date().toISOString().slice(0, 10),
      category: 'Bills & Utilities',
      account_id: accounts[0]?.id || '',
      autopay: false,
      remind_days_before: '5',
      notes: '',
    });
    await load();
    onDataChanged();
  };

  const handleDeleteBill = async (id: string, name: string) => {
    await api(`/reminders/${id}`, { method: 'DELETE' });
    setNotice(`Removed payment reminder "${name}".`);
    await load();
    onDataChanged();
  };

  const handleEnableBrowserAlerts = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotice('Your browser does not support local desktop notifications, so reminders will show directly in Liquid Money.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      const dueCount = reminders?.dueWithin7DaysCount ?? 0;
      const body =
        dueCount > 0 && reminders?.nextUrgentBill
          ? `${dueCount} bill(s) due within 7 days (${fmtMoney(reminders.dueWithin7DaysTotal)}). Next: ${reminders.nextUrgentBill.name} (${fmtMoney(reminders.nextUrgentBill.amount)}).`
          : 'All caught up! Local bill reminders are enabled on this device.';
      new Notification('Liquid Money — Bill Payment Reminder', { body });
      setNotice('Local device bill alerts enabled (100% private — no cloud push servers).');
    } else {
      setNotice('Browser notifications were declined; in-app bill reminder banners remain active.');
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  const toggleCancelSim = (name: string) => {
    setCheckedCancel((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const cancelSavings = useMemo(() => {
    if (!data) return { count: 0, monthly: 0, annual: 0 };
    const picked = data.subscriptions.filter((s) => checkedCancel.has(s.storeName));
    return {
      count: picked.length,
      monthly: Number(picked.reduce((s, x) => s + x.monthlyCost, 0).toFixed(2)),
      annual: Number(picked.reduce((s, x) => s + x.annualCost, 0).toFixed(2)),
    };
  }, [data, checkedCancel]);

  const handleDismiss = async (storeName: string) => {
    await api('/recurring/status', {
      method: 'POST',
      body: JSON.stringify({ storeName, status: 'dismissed' }),
    });
    setCheckedCancel((p) => {
      const n = new Set(p);
      n.delete(storeName);
      return n;
    });
    setNotice(`Dismissed "${storeName}" from recurring charges (you can restore it anytime below).`);
    await load();
    onDataChanged();
  };

  const handleRestore = async (storeName: string) => {
    await api('/recurring/status', {
      method: 'POST',
      body: JSON.stringify({ storeName, status: 'active' }),
    });
    setNotice(`Restored "${storeName}" to active recurring charges.`);
    await load();
    onDataChanged();
  };

  const handleDeleteManual = async (storeName: string) => {
    await api(`/recurring/${encodeURIComponent(storeName)}`, { method: 'DELETE' });
    setNotice(`Removed manual subscription "${storeName}".`);
    await load();
    onDataChanged();
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/recurring', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        amount: Number(form.amount),
        billingDay: Number(form.billingDay || 1),
      }),
    });
    setShowAdd(false);
    setNotice(`Added "${form.storeName}" to Recurring Charges & Subscriptions.`);
    setForm({
      storeName: '',
      amount: '',
      cadence: 'monthly',
      billingDay: '1',
      accountId: accounts[0]?.id || '',
      category: 'Subscriptions',
      notes: '',
    });
    await load();
    onDataChanged();
  };

  const handleSaveSubOverride = async (item: RecurringItem) => {
    await api('/recurring', {
      method: 'POST',
      body: JSON.stringify({
        storeName: item.storeName,
        amount: Number(editSubAmt || item.latestAmount),
        cadence: editSubCadence,
        billingDay: Number(item.nextEstimatedDate.slice(8, 10)) || 1,
        accountId: item.accountId || undefined,
        category: item.category,
        notes: item.notes || undefined,
      }),
    });
    setNotice(`Updated "${item.storeName}" (${fmtMoney(Number(editSubAmt || item.latestAmount))} · ${editSubCadence}).`);
    setDetailPopup(null);
    await load();
    onDataChanged();
  };

  const openSubDetail = (item: RecurringItem) => {
    setEditSubAmt(String(item.latestAmount));
    setEditSubCadence(item.cadence);
    setDetailPopup({ kind: 'sub', item });
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Analyzing recurring charges...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Upcoming Bills Due &amp; Recurring Subscriptions</h2>
          <p className="page-subtitle">
            Never miss a payment — tracks upcoming credit card due dates, custom bills (rent,
            utilities, quarterly taxes), and auto-detected subscriptions with mark-paid tracking.
          </p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-sm" onClick={handleEnableBrowserAlerts}>
            <Bell size={14} /> Device Alerts
          </button>
          <button type="button" className="btn btn-emerald btn-sm" onClick={() => setShowAddBill(true)}>
            <Plus size={14} /> Add Bill Reminder
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}>
            <Plus size={14} /> Add Subscription
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      {/* Upcoming Bills Due & Payment Reminders Panel */}
      {reminders && (
        <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(99, 102, 241, 0.35)' }}>
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="card-title">
              <Bell size={16} color="#fbbf24" /> Payment Reminders &amp; Upcoming Bills Due
            </div>
            <div className="segmented">
              <button
                type="button"
                className={billFilter === 'upcoming' ? 'active' : ''}
                onClick={() => setBillFilter('upcoming')}
              >
                Unpaid ({reminders.bills.filter((b) => !b.isPaid).length})
              </button>
              <button
                type="button"
                className={billFilter === 'urgent' ? 'active' : ''}
                onClick={() => setBillFilter('urgent')}
              >
                Due ≤ 7d ({reminders.dueWithin7DaysCount})
              </button>
              <button
                type="button"
                className={billFilter === 'paid' ? 'active' : ''}
                onClick={() => setBillFilter('paid')}
              >
                Paid ({reminders.paidThisMonthCount})
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: 10,
              marginBottom: 14,
            }}
          >
            <div
              className="clickable-block"
              onClick={() => setDetailPopup({ kind: 'kpi', metric: 'due7' })}
              style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
            >
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Due Next 7 Days / Overdue</div>
              <div
                className="mono"
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  marginTop: 2,
                  color: reminders.overdueCount > 0 ? '#fda4af' : '#fbbf24',
                }}
              >
                {fmtMoney(reminders.dueWithin7DaysTotal)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {reminders.dueWithin7DaysCount} bill(s)
                {reminders.overdueCount > 0 && ` · ${reminders.overdueCount} overdue`} · Click for list
              </div>
            </div>

            <div
              className="clickable-block"
              onClick={() => setDetailPopup({ kind: 'kpi', metric: 'due30' })}
              style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
            >
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Due Next 30 Days</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2, color: '#38bdf8' }}>
                {fmtMoney(reminders.dueWithin30DaysTotal)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {reminders.dueWithin30DaysCount} upcoming bill(s) · Click for list
              </div>
            </div>

            <div
              className="clickable-block"
              onClick={() => setDetailPopup({ kind: 'kpi', metric: 'paid' })}
              style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid transparent' }}
            >
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Marked Paid This Period</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2, color: '#34d399' }}>
                {fmtMoney(reminders.paidThisMonthTotal)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {reminders.paidThisMonthCount} bill(s) paid · Click for list
              </div>
            </div>
          </div>

          <div className="table-wrap" style={{ maxHeight: 310, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 42 }}>Paid</th>
                  <th>Bill / Payment</th>
                  <th>Due Date</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th style={{ width: 42 }}></th>
                </tr>
              </thead>
              <tbody>
                {reminders.bills
                  .filter((b) => {
                    if (billFilter === 'paid') return b.isPaid;
                    if (billFilter === 'urgent') return !b.isPaid && b.daysUntilDue <= 7;
                    return !b.isPaid;
                  })
                  .map((b) => {
                    const dueLabel =
                      b.daysUntilDue < 0
                        ? `${Math.abs(b.daysUntilDue)}d overdue`
                        : b.daysUntilDue === 0
                          ? 'Due Today'
                          : `In ${b.daysUntilDue}d`;
                    return (
                      <tr
                        key={b.billKey}
                        className="clickable-row"
                        style={{ opacity: b.isPaid ? 0.65 : 1 }}
                        onClick={() => setDetailPopup({ kind: 'bill', bill: b })}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleToggleBillPaid(b)}
                            title={b.isPaid ? 'Mark unpaid' : 'Mark paid for this period'}
                            style={{ color: b.isPaid ? '#34d399' : 'var(--text-muted)', padding: 4 }}
                          >
                            {b.isPaid ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                            <span className="account-dot" style={{ background: b.accountColor }} />
                            <strong style={{ textDecoration: b.isPaid ? 'line-through' : undefined }}>
                              {b.name}
                            </strong>
                            <span className="pill" style={{ fontSize: 10.5 }}>
                              {b.source === 'card_due'
                                ? 'Card Due Date'
                                : b.source === 'recurring'
                                  ? 'Recurring'
                                  : 'Custom Reminder'}
                            </span>
                            {b.autopay && (
                              <span className="pill pill-credit" style={{ fontSize: 10.5 }}>
                                Auto-Pay
                              </span>
                            )}
                          </div>
                          {b.notes && (
                            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 2 }}>
                              {b.notes}
                            </div>
                          )}
                        </td>
                        <td className="mono" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                          {b.dueDate}
                        </td>
                        <td>
                          <span
                            className={`pill ${
                              b.urgency === 'paid'
                                ? 'pill-credit'
                                : b.urgency === 'overdue' || b.urgency === 'due_today'
                                  ? 'pill-debit'
                                  : b.urgency === 'due_soon'
                                    ? 'pill-amazon'
                                    : 'pill-fuzzy'
                            }`}
                          >
                            {b.isPaid ? 'Paid' : dueLabel}
                          </span>
                        </td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                          {fmtMoney(b.amount)}
                        </td>
                        <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                          {b.source === 'custom' && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              title="Delete custom bill reminder"
                              onClick={() => handleDeleteBill(b.id, b.name)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                {reminders.bills.filter((b) =>
                  billFilter === 'paid'
                    ? b.isPaid
                    : billFilter === 'urgent'
                      ? !b.isPaid && b.daysUntilDue <= 7
                      : !b.isPaid
                ).length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                      {billFilter === 'urgent'
                        ? 'No unpaid bills due in the next 7 days — you are all caught up!'
                        : billFilter === 'paid'
                          ? 'No bills marked paid yet for this period.'
                          : 'No upcoming bills found. Click "+ Add Bill Reminder" to schedule rent, utilities, or tax due dates.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Bill Reminder Modal */}
      {showAddBill && (
        <div className="modal-backdrop" onClick={() => setShowAddBill(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Add Bill Payment Reminder</h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 14 }}>
              Track rent, mortgage, electric, car insurance, phone, or quarterly IRS tax due dates.
            </p>
            <form onSubmit={handleAddBill} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div className="field">
                <label>Bill Name</label>
                <input
                  className="input"
                  placeholder="e.g., Rent, Electric Bill, Car Insurance, Q1 IRS Tax"
                  value={billForm.name}
                  onChange={(e) => setBillForm({ ...billForm, name: e.target.value })}
                  required
                />
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Amount Due ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="input mono"
                    value={billForm.amount}
                    onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Schedule</label>
                  <select
                    className="select"
                    value={billForm.cadence}
                    onChange={(e) => setBillForm({ ...billForm, cadence: e.target.value as 'monthly' | 'once' })}
                  >
                    <option value="monthly">Monthly on Due Day</option>
                    <option value="once">One-Time / Specific Date</option>
                  </select>
                </div>
              </div>

              <div className="form-grid">
                {billForm.cadence === 'monthly' ? (
                  <div className="field">
                    <label>Due Day of Month (1–31)</label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      className="input mono"
                      value={billForm.due_day}
                      onChange={(e) => setBillForm({ ...billForm, due_day: e.target.value })}
                      required
                    />
                  </div>
                ) : (
                  <div className="field">
                    <label>Due Date</label>
                    <input
                      type="date"
                      className="input"
                      value={billForm.due_date}
                      onChange={(e) => setBillForm({ ...billForm, due_date: e.target.value })}
                      required
                    />
                  </div>
                )}
                <div className="field">
                  <label>Remind Days Before Due</label>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    className="input mono"
                    value={billForm.remind_days_before}
                    onChange={(e) => setBillForm({ ...billForm, remind_days_before: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Category</label>
                  <input
                    className="input"
                    value={billForm.category}
                    onChange={(e) => setBillForm({ ...billForm, category: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Pay From Account (optional)</label>
                  <select
                    className="select"
                    value={billForm.account_id}
                    onChange={(e) => setBillForm({ ...billForm, account_id: e.target.value })}
                  >
                    <option value="">Any / Unassigned</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} {a.mask ? `••${a.mask}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Notes (optional)</label>
                <input
                  className="input"
                  placeholder="e.g., Pay via portal or check"
                  value={billForm.notes}
                  onChange={(e) => setBillForm({ ...billForm, notes: e.target.value })}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={billForm.autopay}
                  onChange={(e) => setBillForm({ ...billForm, autopay: e.target.checked })}
                />
                <span>Enrolled in Auto-Pay</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowAddBill(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Reminder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* KPI Strip — Click Any Block for Detailed Breakdown */}
      <div className="kpi-grid">
        <div className="kpi-card clickable-block" onClick={() => setDetailPopup({ kind: 'kpi', metric: 'monthly' })}>
          <div className="kpi-label">
            <span>Monthly Recurring Total</span>
            <Repeat size={15} color="#6366f1" />
          </div>
          <div className="kpi-value mono">{fmtMoney(data.totalMonthly)}/mo</div>
          <div className="kpi-sub">{data.subscriptions.length} active charge(s) · Click for details</div>
        </div>

        <div className="kpi-card clickable-block" onClick={() => setDetailPopup({ kind: 'kpi', metric: 'annual' })}>
          <div className="kpi-label">
            <span>Annual Subscription Burn</span>
            <TrendingUp size={15} color="#f59e0b" />
          </div>
          <div className="kpi-value mono" style={{ color: '#fbbf24' }}>
            {fmtMoney(data.totalAnnual)}/yr
          </div>
          <div className="kpi-sub">Total annualized commitment · Click for details</div>
        </div>

        <div className="kpi-card clickable-block" onClick={() => setDetailPopup({ kind: 'kpi', metric: 'upcoming14' })}>
          <div className="kpi-label">
            <span>Upcoming (Next 14 Days)</span>
            <Calendar size={15} color="#06b6d4" />
          </div>
          <div className="kpi-value mono" style={{ color: '#67e8f9' }}>
            {fmtMoney(data.upcomingNext14Days.total)}
          </div>
          <div className="kpi-sub">
            {data.upcomingNext14Days.count} charge(s) due soon · Click for details
          </div>
        </div>

        <div className="kpi-card clickable-block" onClick={() => setDetailPopup({ kind: 'kpi', metric: 'creep' })}>
          <div className="kpi-label">
            <span>Price-Creep Increases</span>
            <AlertTriangle size={15} color="#f43f5e" />
          </div>
          <div
            className="kpi-value mono"
            style={{ color: data.priceCreepCount > 0 ? '#fda4af' : '#34d399' }}
          >
            {data.priceCreepCount > 0 ? `+${fmtMoney(data.priceCreepAnnualTotal)}/yr` : '$0.00'}
          </div>
          <div className="kpi-sub">
            {data.priceCreepCount > 0
              ? `${data.priceCreepCount} raised prices · Click for details`
              : 'No recent price increases · Click for details'}
          </div>
        </div>
      </div>

      {/* Interactive "What If I Cancel?" Savings Simulator */}
      {cancelSavings.count > 0 && (
        <div className="alert-banner alert-success" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} />
            <span>
              <strong>Cancel Simulator:</strong> Cutting these {cancelSavings.count} checked
              subscription(s) frees up{' '}
              <strong className="mono">{fmtMoney(cancelSavings.monthly)}/month</strong> (
              <strong className="mono">{fmtMoney(cancelSavings.annual)}/year</strong>)!
            </span>
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setCheckedCancel(new Set())}
          >
            Clear
          </button>
        </div>
      )}

      {/* Main Subscriptions Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 34 }} title="Check to simulate cancelling">Cut?</th>
                <th>Subscription / Bill</th>
                <th>Billed To Card</th>
                <th>Cadence & Next Est.</th>
                <th style={{ textAlign: 'right' }}>Monthly</th>
                <th style={{ textAlign: 'right' }}>Annualized</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.subscriptions.map((s) => {
                const isExp = Boolean(expanded[s.storeName]);
                const isChecked = checkedCancel.has(s.storeName);
                return (
                  <React.Fragment key={s.storeName}>
                    <tr
                      className="clickable-row"
                      style={isChecked ? { background: 'rgba(16, 185, 129, 0.08)' } : undefined}
                      onClick={() => openSubDetail(s)}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleCancelSim(s.storeName)}
                          title="Check to see savings if cancelled"
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#10b981' }}
                        />
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          {s.history.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpanded((p) => ({ ...p, [s.storeName]: !p[s.storeName] }));
                              }}
                            >
                              {isExp ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                          )}
                          <strong>{s.storeName}</strong>
                          <span className="pill" style={{ background: 'rgba(99,102,241,0.12)', color: '#c7d2fe' }}>
                            {s.category}
                          </span>
                          {s.source === 'manual' && (
                            <span className="pill pill-fuzzy">Manual</span>
                          )}
                          {s.priceChange && (
                            <span className="pill" style={{ background: 'var(--rose-soft)', color: '#fda4af', border: '1px solid rgba(244,63,94,0.35)' }}>
                              ↑ +{fmtMoney(s.priceChange.delta)} (+{s.priceChange.pctIncrease}%)
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 2 }}>
                          {s.detectionReason ||
                            (s.occurrences > 0
                              ? `${s.occurrences} charges detected · last billed ${s.lastDate}`
                              : 'Tracked manually')}
                          {s.notes && ` · ${s.notes}`}
                        </div>
                      </td>
                      <td>
                        <span className="account-tag">
                          <span className="account-dot" style={{ background: s.accountColor }} />
                          {s.accountName}
                          {s.accountMask ? ` ••${s.accountMask}` : ''}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="pill pill-debit" style={{ textTransform: 'capitalize' }}>
                            {s.cadence}
                          </span>
                          <span
                            className={`pill ${s.daysUntilNext <= 7 ? 'pill-amazon' : 'pill-fuzzy'}`}
                          >
                            {s.nextEstimatedDate} ({s.daysUntilNext === 0 ? 'today' : `in ${s.daysUntilNext}d`})
                          </span>
                        </div>
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtMoney(s.monthlyCost)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', color: '#fbbf24', fontWeight: 600 }}>
                        {fmtMoney(s.annualCost)}/yr
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        {s.source === 'manual' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="Delete manual subscription"
                            onClick={() => handleDeleteManual(s.storeName)}
                          >
                            <Trash2 size={14} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="Dismiss (not a subscription)"
                            onClick={() => handleDismiss(s.storeName)}
                          >
                            <EyeOff size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                    {isExp && s.history.length > 0 && (
                      <tr>
                        <td colSpan={7} style={{ background: 'rgba(11, 15, 23, 0.55)', padding: '10px 24px' }}>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                            Billing History for <strong>{s.storeName}</strong>
                            {s.priceChange && (
                              <span style={{ color: '#fda4af', marginLeft: 8 }}>
                                (Increased from {fmtMoney(s.priceChange.previousAmount)} →{' '}
                                {fmtMoney(s.latestAmount)})
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {s.history.map((h, i) => (
                              <span key={i} className="account-tag mono" style={{ fontSize: 12 }}>
                                {h.date}: <strong>{fmtMoney(h.amount)}</strong>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {data.subscriptions.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 26, color: 'var(--text-muted)' }}>
                    No recurring charges detected yet. Sync 2+ months of transactions or add a
                    subscription manually above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dismissed Items Toggle */}
      {data.dismissed.length > 0 && (
        <div className="card">
          <div className="card-header" style={{ marginBottom: showDismissed ? 12 : 0 }}>
            <div className="card-title" style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
              Dismissed Recurring Items ({data.dismissed.length})
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowDismissed(!showDismissed)}
            >
              {showDismissed ? 'Hide' : 'Show'}
            </button>
          </div>
          {showDismissed && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {data.dismissed.map((d) => (
                <span key={d.storeName} className="account-tag" style={{ gap: 8 }}>
                  <strong>{d.storeName}</strong> ({fmtMoney(d.latestAmount)})
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 2 }}
                    onClick={() => handleRestore(d.storeName)}
                  >
                    <RotateCcw size={12} /> Restore
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clickable Block Detail Popup Modal */}
      {detailPopup && (
        <div className="modal-backdrop" onClick={() => setDetailPopup(null)}>
          <div className="modal-card" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>
                {detailPopup.kind === 'sub'
                  ? `${detailPopup.item.storeName} — Subscription Details`
                  : detailPopup.kind === 'bill'
                    ? `${detailPopup.bill.name} — Bill Details`
                    : detailPopup.metric === 'monthly'
                      ? 'Monthly Recurring Charges Breakdown'
                      : detailPopup.metric === 'annual'
                        ? 'Annual Recurring Commitment Breakdown'
                        : detailPopup.metric === 'upcoming14'
                          ? 'Recurring Charges Due in Next 14 Days'
                          : detailPopup.metric === 'creep'
                            ? 'Detected Price-Creep Increases'
                            : detailPopup.metric === 'due7'
                              ? 'Bills Due Within 7 Days / Overdue'
                              : detailPopup.metric === 'due30'
                                ? 'Bills Due Within 30 Days'
                                : 'Bills Marked Paid This Period'}
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDetailPopup(null)}>
                <X size={16} />
              </button>
            </div>

            {detailPopup.kind === 'sub' && (() => {
              const s = detailPopup.item;
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Per Charge</div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 700 }}>{fmtMoney(s.latestAmount)}</div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Monthly Equivalent</div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: '#38bdf8' }}>{fmtMoney(s.monthlyCost)}/mo</div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Annual Total</div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: '#fbbf24' }}>{fmtMoney(s.annualCost)}/yr</div>
                    </div>
                  </div>

                  <div style={{ padding: 11, borderRadius: 9, background: 'var(--bg-subtle)', fontSize: 12.5, lineHeight: 1.55 }}>
                    <div><strong>Why Detected:</strong> {s.detectionReason || 'Recurring billing pattern'}</div>
                    <div><strong>Card / Account:</strong> {s.accountName}{s.accountMask ? ` ••${s.accountMask}` : ''}</div>
                    <div><strong>Next Estimated Charge:</strong> {s.nextEstimatedDate} ({s.daysUntilNext === 0 ? 'today' : `in ${s.daysUntilNext} days`})</div>
                    {s.priceChange && (
                      <div style={{ color: '#fda4af', marginTop: 4 }}>
                        <strong>Price Increase Detected:</strong> {fmtMoney(s.priceChange.previousAmount)} → {fmtMoney(s.latestAmount)} (+{s.priceChange.pctIncrease}% / +{fmtMoney(s.priceChange.annualImpact)}/yr)
                      </div>
                    )}
                  </div>

                  {/* Quick Edit Amount / Cadence */}
                  <div style={{ padding: 11, borderRadius: 9, background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.28)' }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>Adjust Amount or Cadence</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="number"
                        step="0.01"
                        className="input mono"
                        style={{ width: 120 }}
                        value={editSubAmt}
                        onChange={(e) => setEditSubAmt(e.target.value)}
                      />
                      <select
                        className="select"
                        value={editSubCadence}
                        onChange={(e) => setEditSubCadence(e.target.value as 'weekly' | 'biweekly' | 'monthly' | 'annual')}
                      >
                        <option value="monthly">Monthly</option>
                        <option value="annual">Annual</option>
                        <option value="biweekly">Bi-Weekly</option>
                        <option value="weekly">Weekly</option>
                      </select>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => handleSaveSubOverride(s)}>
                        Save Changes
                      </button>
                    </div>
                  </div>

                  {s.history.length > 0 && (
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>
                        Matched Historical Charges ({s.history.length})
                      </div>
                      <div className="table-wrap" style={{ maxHeight: 190, overflowY: 'auto' }}>
                        <table>
                          <thead>
                            <tr>
                              <th>Date</th>
                              <th>Statement Description</th>
                              <th style={{ textAlign: 'right' }}>Amount</th>
                            </tr>
                          </thead>
                          <tbody>
                            {s.history.map((h, idx) => (
                              <tr key={idx}>
                                <td className="mono" style={{ fontSize: 12 }}>{h.date}</td>
                                <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{h.rawName || s.storeName}</td>
                                <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{fmtMoney(h.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                    {s.source === 'manual' ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          await handleDeleteManual(s.storeName);
                          setDetailPopup(null);
                        }}
                      >
                        <Trash2 size={13} /> Delete Subscription
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          await handleDismiss(s.storeName);
                          setDetailPopup(null);
                        }}
                      >
                        <EyeOff size={13} /> Not a Subscription (Hide)
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => setDetailPopup(null)}>
                      Close
                    </button>
                  </div>
                </div>
              );
            })()}

            {detailPopup.kind === 'bill' && (() => {
              const b = detailPopup.bill;
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Amount Due</div>
                      <div className="mono" style={{ fontSize: 20, fontWeight: 700 }}>{fmtMoney(b.amount)}</div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 9, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Due Date</div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 700 }}>{b.dueDate}</div>
                    </div>
                  </div>
                  <div style={{ padding: 11, borderRadius: 9, background: 'var(--bg-subtle)', fontSize: 12.5, lineHeight: 1.55 }}>
                    <div><strong>Category:</strong> {b.category}</div>
                    <div><strong>Source:</strong> {b.source === 'card_due' ? 'Credit Card Due Date' : b.source === 'recurring' ? 'Recurring Subscription' : 'Custom Reminder'}</div>
                    {b.accountName && <div><strong>Account:</strong> {b.accountName}</div>}
                    <div><strong>Auto-Pay:</strong> {b.autopay ? 'Yes' : 'No (Manual payment)'}</div>
                    {b.notes && <div><strong>Notes:</strong> {b.notes}</div>}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-emerald btn-sm"
                      onClick={async () => {
                        await handleToggleBillPaid(b);
                        setDetailPopup(null);
                      }}
                    >
                      <CheckCircle2 size={14} /> {b.isPaid ? 'Mark Unpaid' : 'Mark as Paid'}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setDetailPopup(null)}>
                      Close
                    </button>
                  </div>
                </div>
              );
            })()}

            {detailPopup.kind === 'kpi' && (() => {
              const m = detailPopup.metric;
              if (m === 'due7' || m === 'due30' || m === 'paid') {
                const list = (reminders?.bills || []).filter((b) =>
                  m === 'paid' ? b.isPaid : m === 'due7' ? !b.isPaid && b.daysUntilDue <= 7 : !b.isPaid && b.daysUntilDue <= 30
                );
                return list.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No bills in this group right now.</p>
                ) : (
                  <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
                    <table>
                      <thead>
                        <tr><th>Bill</th><th>Due Date</th><th style={{ textAlign: 'right' }}>Amount</th></tr>
                      </thead>
                      <tbody>
                        {list.map((b) => (
                          <tr key={b.billKey}>
                            <td><strong>{b.name}</strong></td>
                            <td className="mono" style={{ fontSize: 12 }}>{b.dueDate}</td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{fmtMoney(b.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }
              const list =
                m === 'upcoming14'
                  ? data.subscriptions.filter((s) => s.daysUntilNext <= 14)
                  : m === 'creep'
                    ? data.subscriptions.filter((s) => s.priceChange !== null)
                    : data.subscriptions;
              return list.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No recurring charges in this category.</p>
              ) : (
                <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>Cadence</th>
                        <th style={{ textAlign: 'right' }}>{m === 'annual' ? 'Annual' : 'Monthly'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((s) => (
                        <tr key={s.storeName} className="clickable-row" onClick={() => openSubDetail(s)}>
                          <td>
                            <strong>{s.storeName}</strong>
                            {m === 'creep' && s.priceChange && (
                              <div style={{ fontSize: 11.5, color: '#fda4af' }}>
                                {fmtMoney(s.priceChange.previousAmount)} → {fmtMoney(s.latestAmount)} (+{s.priceChange.pctIncrease}%)
                              </div>
                            )}
                          </td>
                          <td style={{ textTransform: 'capitalize', color: 'var(--text-muted)' }}>{s.cadence}</td>
                          <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                            {m === 'annual' ? `${fmtMoney(s.annualCost)}/yr` : `${fmtMoney(s.monthlyCost)}/mo`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Add Manual Subscription / Annual Bill Modal */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 14 }}>
              Add Recurring Subscription or Annual Bill
            </h3>
            <form onSubmit={handleAddManual} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Service / Merchant Name</label>
                  <input
                    className="input"
                    placeholder="e.g., Amazon Prime, Costco, Car Insurance"
                    value={form.storeName}
                    onChange={(e) => setForm({ ...form, storeName: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Amount per Cycle ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="input mono"
                    placeholder="139.00"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Billing Cadence</label>
                  <select
                    className="select"
                    value={form.cadence}
                    onChange={(e) => setForm({ ...form, cadence: e.target.value })}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="annual">Annual (Yearly)</option>
                    <option value="biweekly">Bi-Weekly</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </div>
                <div className="field">
                  <label>Day of Month Billed (1–28)</label>
                  <input
                    type="number"
                    min="1"
                    max="28"
                    className="input mono"
                    value={form.billingDay}
                    onChange={(e) => setForm({ ...form, billingDay: e.target.value })}
                  />
                </div>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Billed To Card / Account</label>
                  <select
                    className="select"
                    value={form.accountId}
                    onChange={(e) => setForm({ ...form, accountId: e.target.value })}
                  >
                    <option value="">Unlinked / Manual</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} {a.mask ? `(••${a.mask})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Category</label>
                  <input
                    className="input"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Notes (optional)</label>
                <input
                  className="input"
                  placeholder="e.g., Auto-renews every March"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowAdd(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Subscription
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

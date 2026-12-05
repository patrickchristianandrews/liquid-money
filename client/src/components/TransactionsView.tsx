import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Search,
  Sparkles,
  Package,
  CalendarClock,
  Plus,
  ChevronDown,
  ChevronRight,
  Layers,
  Trash2,
  ArrowDownLeft,
  ArrowUpRight,
  GitMerge,
  X,
  Unlink,
  RotateCcw,
  Banknote,
  ArrowLeftRight,
  Pencil,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type Account, type Transaction } from '../types';

interface Props {
  accounts: Account[];
  onDataChanged: () => void;
}

interface TxSummary {
  count: number;
  totalDebits: number;
  totalCredits: number;
  netAmount: number;
  isolatedTotal: number;
  ungroupedCount?: number;
}

export const TransactionsView: React.FC<Props> = ({ accounts, onDataChanged }) => {
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [summary, setSummary] = useState<TxSummary>({
    count: 0,
    totalDebits: 0,
    totalCredits: 0,
    netAmount: 0,
    isolatedTotal: 0,
  });
  const [query, setQuery] = useState('');
  const [fuzzyEnabled, setFuzzyEnabled] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [direction, setDirection] = useState('');
  const [taxFilter, setTaxFilter] = useState('');
  const [planIntentFilter, setPlanIntentFilter] = useState('');
  const [isolatedFilter, setIsolatedFilter] = useState<'all' | 'exclude' | 'only'>('all');
  const [ungroupedFilter, setUngroupedFilter] = useState<'all' | 'only'>('all');
  const [groupByStore, setGroupByStore] = useState(false);
  const [expandedTx, setExpandedTx] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Check / uncheck selection for custom grouping & batch actions
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [batchStoreName, setBatchStoreName] = useState('');
  const [batchSaveAlias, setBatchSaveAlias] = useState(true);
  const [batchTaxTag, setBatchTaxTag] = useState('');
  const [batchIntent, setBatchIntent] = useState('');

  // Full single-row Edit Transaction modal (all fields editable)
  const [isolateModalTx, setIsolateModalTx] = useState<Transaction | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAccountId, setEditAccountId] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDirection, setEditDirection] = useState<'debit' | 'credit'>('debit');
  const [editStoreName, setEditStoreName] = useState('');
  const [editRawName, setEditRawName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPending, setEditPending] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  const [editIsIsolated, setEditIsIsolated] = useState(false);
  const [planLabel, setPlanLabel] = useState('');
  const [planTotal, setPlanTotal] = useState('');
  const [planCurrent, setPlanCurrent] = useState('');
  const [planApr, setPlanApr] = useState('0');
  const [planPromoEnd, setPlanPromoEnd] = useState('');
  const [editTaxTag, setEditTaxTag] = useState('');
  const [editPlanIntent, setEditPlanIntent] = useState('');

  // Add manual modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTx, setNewTx] = useState({
    account_id: accounts[0]?.id || '__cash__',
    custom_source_name: '',
    custom_source_type: 'other_asset',
    update_source_balance: true,
    date: new Date().toISOString().slice(0, 10),
    raw_name: '',
    amount: '',
    direction: 'debit' as 'debit' | 'credit',
    category: 'Shopping',
    is_isolated: false,
    plan_label: '',
    plan_total_months: '',
    plan_current_month: '1',
    plan_apr: '0',
    plan_promo_end: '',
    tax_tag: '',
    plan_intent: '',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('q', query.trim());
      if (accountId) qs.set('accountId', accountId);
      if (direction) qs.set('direction', direction);
      if (taxFilter) qs.set('taxTag', taxFilter);
      if (planIntentFilter) qs.set('planIntent', planIntentFilter);
      qs.set('isolated', isolatedFilter);
      qs.set('ungrouped', ungroupedFilter);
      qs.set('fuzzy', String(fuzzyEnabled));
      const res = await api<{ transactions: Transaction[]; summary: TxSummary }>(
        `/transactions?${qs.toString()}`
      );
      setTxs(res.transactions);
      setSummary(res.summary);
    } finally {
      setLoading(false);
    }
  }, [query, accountId, direction, taxFilter, planIntentFilter, isolatedFilter, ungroupedFilter, fuzzyEnabled]);

  useEffect(() => {
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load]);

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleChecked = txs.length > 0 && txs.every((t) => checkedIds.has(t.id));

  const toggleAllVisible = () => {
    if (allVisibleChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(txs.map((t) => t.id)));
    }
  };

  const toggleGroupChecked = (items: Transaction[]) => {
    const allInGroup = items.every((t) => checkedIds.has(t.id));
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const it of items) {
        if (allInGroup) next.delete(it.id);
        else next.add(it.id);
      }
      return next;
    });
  };

  const checkedSummary = useMemo(() => {
    let debits = 0;
    let credits = 0;
    const selected = txs.filter((t) => checkedIds.has(t.id));
    for (const t of selected) {
      if (t.direction === 'credit') credits += t.amount;
      else debits += t.amount;
    }
    return {
      count: selected.length,
      debits: Number(debits.toFixed(2)),
      credits: Number(credits.toFixed(2)),
      net: Number((debits - credits).toFixed(2)),
      firstStore: selected[0]?.store_name || '',
    };
  }, [txs, checkedIds]);

  const runBatchAction = async (
    action: 'group_store' | 'ungroup' | 'restore_group' | 'isolate' | 'unisolate' | 'tax_tag' | 'plan_intent',
    extra: Record<string, unknown> = {},
    explicitIds?: string[]
  ) => {
    const ids = explicitIds || Array.from(checkedIds);
    if (ids.length === 0) return;
    const res = await api<{ updated: number }>('/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ ids, action, ...extra }),
    });
    if (action === 'group_store') {
      setNotice(`Grouped ${res.updated} transaction(s) into "${String(extra.storeName)}".`);
      setBatchStoreName('');
    } else if (action === 'ungroup') {
      setNotice(`Moved ${res.updated} transaction(s) to the Ungrouped section.`);
    } else if (action === 'restore_group') {
      setNotice(`Restored ${res.updated} transaction(s) back to their previous store group.`);
    } else if (action === 'isolate') {
      setNotice(`Flagged ${res.updated} checked transaction(s) as Isolated / Planned.`);
    } else if (action === 'unisolate') {
      setNotice(`Removed isolation flag from ${res.updated} checked transaction(s).`);
    } else if (action === 'tax_tag') {
      setNotice(`Updated tax tag on ${res.updated} checked transaction(s).`);
    } else if (action === 'plan_intent') {
      setNotice(
        extra.planIntent
          ? `Flagged ${res.updated} transaction(s) for ${extra.planIntent === 'balance_transfer' ? 'Balance Transfer' : 'Payment Plan'} — review best options in Credit & Wealth → BT & Plan Advisor.`
          : `Cleared Balance Transfer / Payment Plan flag on ${res.updated} transaction(s).`
      );
    }
    if (!explicitIds) setCheckedIds(new Set());
    await load();
    onDataChanged();
  };

  const openIsolateModal = (tx: Transaction) => {
    setIsolateModalTx(tx);
    setEditDate(tx.date);
    setEditAccountId(tx.account_id);
    setEditAmount(String(tx.amount));
    setEditDirection(tx.direction);
    setEditStoreName(tx.store_name);
    setEditRawName(tx.raw_name);
    setEditCategory(tx.category);
    setEditPending(tx.pending === 1);
    setEditNotes(tx.notes || '');
    setEditIsIsolated(tx.is_isolated === 1);
    setPlanLabel(tx.plan_label || '');
    setPlanTotal(tx.plan_total_months ? String(tx.plan_total_months) : '');
    setPlanCurrent(tx.plan_current_month ? String(tx.plan_current_month) : '1');
    setPlanApr(tx.plan_apr != null ? String(tx.plan_apr) : '0');
    setPlanPromoEnd(tx.plan_promo_end || '');
    setEditTaxTag(tx.tax_tag || '');
    setEditPlanIntent(tx.plan_intent || '');
  };

  const saveEditTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isolateModalTx) return;
    await api(`/transactions/${isolateModalTx.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        date: editDate,
        account_id: editAccountId,
        amount: Number(editAmount),
        direction: editDirection,
        store_name: editStoreName.trim() || isolateModalTx.store_name,
        raw_name: editRawName.trim() || editStoreName.trim() || isolateModalTx.raw_name,
        category: editCategory.trim() || 'Uncategorized',
        pending: editPending,
        notes: editNotes.trim() || null,
        is_isolated: editIsIsolated,
        plan_label: editIsIsolated ? planLabel || 'Planned Purchase' : null,
        plan_total_months: editIsIsolated && planTotal ? Number(planTotal) : null,
        plan_current_month: editIsIsolated && planTotal ? Number(planCurrent || 1) : null,
        plan_apr: editIsIsolated && planTotal ? Number(planApr || 0) : null,
        plan_promo_end: editIsIsolated && planPromoEnd ? planPromoEnd : null,
        tax_tag: editTaxTag || null,
        plan_intent: editPlanIntent || null,
      }),
    });
    setNotice(`Updated transaction "${editStoreName.trim() || isolateModalTx.store_name}".`);
    setIsolateModalTx(null);
    await load();
    onDataChanged();
  };

  const openQuickTipsModal = () => {
    setNewTx({
      account_id: '__cash__',
      custom_source_name: '',
      custom_source_type: 'other_asset',
      update_source_balance: true,
      date: new Date().toISOString().slice(0, 10),
      raw_name: 'Cash Tips — Shift',
      amount: '',
      direction: 'credit',
      category: 'Income',
      is_isolated: false,
      plan_label: '',
      plan_total_months: '',
      plan_current_month: '1',
      plan_apr: '0',
      plan_promo_end: '',
      tax_tag: 'Cash Tips (Taxable)',
      plan_intent: '',
      notes: '',
    });
    setShowAddModal(true);
  };

  const openQuickCashModal = () => {
    setNewTx({
      account_id: '__cash__',
      custom_source_name: '',
      custom_source_type: 'other_asset',
      update_source_balance: true,
      date: new Date().toISOString().slice(0, 10),
      raw_name: '',
      amount: '',
      direction: 'debit',
      category: 'Misc / Cash',
      is_isolated: false,
      plan_label: '',
      plan_total_months: '',
      plan_current_month: '1',
      plan_apr: '0',
      plan_promo_end: '',
      tax_tag: '',
      plan_intent: '',
      notes: '',
    });
    setShowAddModal(true);
  };

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        ...newTx,
        account_id: newTx.account_id || '__cash__',
        amount: Number(newTx.amount),
        plan_total_months:
          newTx.is_isolated && newTx.plan_total_months ? Number(newTx.plan_total_months) : null,
        plan_current_month:
          newTx.is_isolated && newTx.plan_total_months ? Number(newTx.plan_current_month || 1) : null,
        plan_apr: newTx.is_isolated && newTx.plan_total_months ? Number(newTx.plan_apr || 0) : null,
        plan_promo_end: newTx.is_isolated && newTx.plan_promo_end ? newTx.plan_promo_end : null,
        tax_tag: newTx.tax_tag || null,
        plan_intent: newTx.plan_intent || null,
      }),
    });
    setShowAddModal(false);
    const isOffBank = [
      '__cash__',
      '__paypal__',
      '__venmo__',
      '__cashapp__',
      '__applecash__',
      '__affirm__',
      '__klarna__',
      '__giftcard__',
      '__custom__',
    ].includes(newTx.account_id);
    setNotice(
      isOffBank
        ? `Logged "${newTx.raw_name}" and synced to your off-bank / finance service.`
        : `Added transaction "${newTx.raw_name}".`
    );
    setNewTx({
      account_id: accounts[0]?.id || '__cash__',
      custom_source_name: '',
      custom_source_type: 'other_asset',
      update_source_balance: true,
      date: new Date().toISOString().slice(0, 10),
      raw_name: '',
      amount: '',
      direction: 'debit',
      category: 'Shopping',
      is_isolated: false,
      plan_label: '',
      plan_total_months: '',
      plan_current_month: '1',
      plan_apr: '0',
      plan_promo_end: '',
      tax_tag: '',
      plan_intent: '',
      notes: '',
    });
    await load();
    onDataChanged();
  };

  const deleteTx = async (id: string) => {
    await api(`/transactions/${id}`, { method: 'DELETE' });
    await load();
    onDataChanged();
  };

  const grouped = useMemo(() => {
    if (!groupByStore) return [];
    const map = new Map<
      string,
      { storeName: string; isUngroupedBucket?: boolean; debits: number; credits: number; net: number; items: Transaction[] }
    >();
    for (const tx of txs) {
      const key = tx.is_ungrouped === 1 ? '__UNGROUPED__' : tx.store_name;
      const g = map.get(key) || {
        storeName: tx.is_ungrouped === 1 ? 'Ungrouped Section' : tx.store_name,
        isUngroupedBucket: tx.is_ungrouped === 1,
        debits: 0,
        credits: 0,
        net: 0,
        items: [],
      };
      if (tx.direction === 'credit') {
        g.credits += tx.amount;
        g.net -= tx.amount;
      } else {
        g.debits += tx.amount;
        g.net += tx.amount;
      }
      g.items.push(tx);
      map.set(key, g);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.isUngroupedBucket) return -1;
      if (b.isUngroupedBucket) return 1;
      return b.net - a.net;
    });
  }, [txs, groupByStore]);

  const renderTxRow = (tx: Transaction) => {
    const hasAmazonItems = tx.amazon_items && tx.amazon_items.length > 0;
    const isExp = Boolean(expandedTx[tx.id]);
    const isCredit = tx.direction === 'credit';
    const isChecked = checkedIds.has(tx.id);

    return (
      <React.Fragment key={tx.id}>
        <tr style={isChecked ? { background: 'rgba(99, 102, 241, 0.08)' } : undefined}>
          <td style={{ width: 34, paddingRight: 4 }}>
            <input
              type="checkbox"
              checked={isChecked}
              onChange={() => toggleCheck(tx.id)}
              aria-label={`Select ${tx.store_name}`}
              style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6366f1' }}
            />
          </td>
          <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {tx.date}
          </td>
          <td>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              {hasAmazonItems && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: 2 }}
                  onClick={() => setExpandedTx((p) => ({ ...p, [tx.id]: !p[tx.id] }))}
                  title="Expand exact receipt items"
                >
                  {isExp ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
              )}
              <strong>{tx.is_ungrouped === 1 ? 'Ungrouped' : tx.store_name}</strong>
              {tx.is_ungrouped === 1 && (
                <span className="pill pill-amazon">
                  Ungrouped{tx.previous_store_name ? ` (was ${tx.previous_store_name})` : ''}
                </span>
              )}
              {tx.pending === 1 && (
                <span className="pill" style={{ background: 'rgba(148,163,184,0.16)', color: '#cbd5e1' }}>
                  Pending
                </span>
              )}
              {tx.is_isolated === 1 && (
                <span className="pill pill-isolated" title={tx.plan_label || 'Isolated Planned Purchase'}>
                  <CalendarClock size={11} />
                  {tx.plan_total_months
                    ? `Isolated Plan (${tx.plan_current_month || 1}/${tx.plan_total_months} mo)`
                    : 'Isolated Planned'}
                </span>
              )}
              {tx.tax_tag && <span className="pill pill-credit">{tx.tax_tag}</span>}
              {tx.plan_intent && (
                <span
                  className={`pill ${tx.plan_intent === 'balance_transfer' ? 'pill-fuzzy' : 'pill-isolated'}`}
                >
                  <ArrowLeftRight size={10} />
                  {tx.plan_intent === 'balance_transfer' ? 'Balance Transfer' : 'For Payment Plan'}
                </span>
              )}
              {hasAmazonItems && (
                <button
                  type="button"
                  className="pill pill-amazon"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setExpandedTx((p) => ({ ...p, [tx.id]: !p[tx.id] }))}
                >
                  <Package size={11} /> {tx.amazon_items.length} item
                  {tx.amazon_items.length > 1 ? 's' : ''}
                  {tx.match_type === 'split_shipment' ? ' · Split' : ''}
                </button>
              )}
              {tx.fuzzyScore !== undefined && query.trim() && (
                <span className="pill pill-fuzzy">
                  {Math.round(tx.fuzzyScore * 100)}% {tx.matchedField}
                </span>
              )}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 2 }}>
              {tx.raw_name}
              {tx.plan_label && (
                <span style={{ color: '#c084fc', marginLeft: 8 }}>· {tx.plan_label}</span>
              )}
              {tx.notes && <span style={{ color: '#94a3b8', marginLeft: 8 }}>· {tx.notes}</span>}
            </div>
          </td>
          <td>
            <span className="account-tag">
              <span className="account-dot" style={{ background: tx.account_color }} />
              {tx.account_name}
              {tx.account_mask ? ` ••${tx.account_mask}` : ''}
            </span>
          </td>
          <td>
            <span className="pill" style={{ background: 'rgba(99,102,241,0.12)', color: '#c7d2fe' }}>
              {tx.category}
            </span>
          </td>
          <td>
            {isCredit ? (
              <span className="pill pill-credit">
                <ArrowDownLeft size={12} /> CREDIT
              </span>
            ) : (
              <span className="pill pill-debit">
                <ArrowUpRight size={12} /> DEBIT
              </span>
            )}
          </td>
          <td
            className={`mono ${isCredit ? 'amount-credit' : 'amount-debit'}`}
            style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
          >
            {isCredit ? `+${fmtMoney(tx.amount)}` : `-${fmtMoney(tx.amount)}`}
          </td>
          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            {tx.is_ungrouped === 1 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ color: '#34d399' }}
                title={
                  tx.previous_store_name
                    ? `Restore back to "${tx.previous_store_name}"`
                    : 'Restore to group'
                }
                onClick={() => runBatchAction('restore_group', {}, [tx.id])}
              >
                <RotateCcw size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                title="Ungroup transaction (moves to Ungrouped section)"
                onClick={() => runBatchAction('ungroup', {}, [tx.id])}
              >
                <Unlink size={14} />
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Edit all details of this transaction"
              onClick={() => openIsolateModal(tx)}
              style={{ color: tx.is_isolated ? '#d8b4fe' : '#a5b4fc' }}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Delete transaction"
              onClick={() => deleteTx(tx.id)}
            >
              <Trash2 size={14} />
            </button>
          </td>
        </tr>
        {hasAmazonItems && isExp && (
          <tr>
            <td colSpan={8} style={{ background: 'rgba(245, 158, 11, 0.05)', padding: '12px 20px' }}>
              <div style={{ marginBottom: 8, fontSize: 12.5, color: '#fcd34d', fontWeight: 600 }}>
                Matched Order #{tx.matched_order_id} (
                {Math.round((tx.match_confidence || 1) * 100)}% match · {tx.match_type})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {tx.amazon_items.map((it) => (
                  <div
                    key={it.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border)',
                      fontSize: 12.5,
                    }}
                  >
                    <div>
                      <strong>{it.title}</strong>
                      <span
                        className="pill"
                        style={{
                          marginLeft: 8,
                          background: 'rgba(16,185,129,0.12)',
                          color: '#6ee7b7',
                        }}
                      >
                        {it.category}
                      </span>
                      <span style={{ color: 'var(--text-dim)', marginLeft: 8 }}>Qty {it.quantity}</span>
                    </div>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {fmtMoney(it.item_total)}
                    </span>
                  </div>
                ))}
              </div>
            </td>
          </tr>
        )}
      </React.Fragment>
    );
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Transactions Ledger</h2>
          <p className="page-subtitle">
            Check or uncheck transactions to create custom store groups, compute custom subtotals,
            isolate planned purchases, or apply tax tags.
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className={`btn btn-sm ${groupByStore ? 'btn-primary' : ''}`}
            onClick={() => setGroupByStore(!groupByStore)}
          >
            <Layers size={14} /> {groupByStore ? 'Grouped by Store' : 'Group by Store'}
          </button>
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            onClick={openQuickTipsModal}
          >
            <Banknote size={14} /> + Log Cash Tips
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={openQuickCashModal}
          >
            <Banknote size={14} /> + Cash / Misc Entry
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAddModal(true)}>
            <Plus size={14} /> Add Transaction
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      {/* Check/Uncheck Custom Grouping & Batch Bar */}
      {checkedSummary.count > 0 && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            borderColor: 'rgba(99, 102, 241, 0.5)',
            background: 'rgba(99, 102, 241, 0.1)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
              <span className="pill pill-fuzzy">
                <strong>{checkedSummary.count} checked</strong>
              </span>
              <span className="mono">
                Debits <strong>-{fmtMoney(checkedSummary.debits)}</strong>
              </span>
              {checkedSummary.credits > 0 && (
                <span className="mono" style={{ color: '#34d399' }}>
                  Credits <strong>+{fmtMoney(checkedSummary.credits)}</strong>
                </span>
              )}
              <span className="mono">
                Checked Net: <strong>{fmtMoney(checkedSummary.net)}</strong>
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setCheckedIds(new Set())}
            >
              <X size={13} /> Clear Selection
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              className="input"
              style={{ flex: '1 1 190px', padding: '6px 10px', fontSize: 13 }}
              placeholder={`Group checked under store name (e.g. ${checkedSummary.firstStore || 'Coffee Shops'})...`}
              value={batchStoreName}
              onChange={(e) => setBatchStoreName(e.target.value)}
            />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={batchSaveAlias}
                onChange={(e) => setBatchSaveAlias(e.target.checked)}
              />
              Save alias
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!batchStoreName.trim()}
              onClick={() =>
                runBatchAction('group_store', {
                  storeName: batchStoreName.trim(),
                  saveAlias: batchSaveAlias,
                })
              }
            >
              <GitMerge size={13} /> Group Checked
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => runBatchAction('ungroup')}
            >
              <Unlink size={13} /> Ungroup Checked
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => runBatchAction('restore_group')}
            >
              <RotateCcw size={13} /> Restore Checked
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => runBatchAction('isolate', { planLabel: 'Isolated Group' })}
            >
              <CalendarClock size={13} /> Isolate Checked
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => runBatchAction('unisolate')}
            >
              Un-Isolate
            </button>

            <select
              className="select"
              style={{ padding: '5px 8px', fontSize: 12 }}
              value={batchTaxTag}
              onChange={(e) => {
                const v = e.target.value;
                setBatchTaxTag(v);
                if (v) {
                  runBatchAction('tax_tag', { taxTag: v === '__clear' ? null : v });
                  setBatchTaxTag('');
                }
              }}
            >
              <option value="">Tag Checked...</option>
              <option value="Cash Tips (Taxable)">Cash Tips (Taxable)</option>
              <option value="1099 / Side Income">1099 / Side Income</option>
              <option value="Estimated Tax Payment">Estimated Tax Payment</option>
              <option value="Tax Deductible">Tax Deductible</option>
              <option value="Work Reimbursable">Work Reimbursable</option>
              <option value="HSA / Medical">HSA / Medical</option>
              <option value="Split w/ Partner">Split w/ Partner</option>
              <option value="__clear">Clear Tag</option>
            </select>

            <select
              className="select"
              style={{ padding: '5px 8px', fontSize: 12 }}
              value={batchIntent}
              onChange={(e) => {
                const v = e.target.value;
                setBatchIntent(v);
                if (v) {
                  runBatchAction('plan_intent', { planIntent: v === '__clear' ? null : v });
                  setBatchIntent('');
                }
              }}
            >
              <option value="">Flag for BT / Plan...</option>
              <option value="balance_transfer">Flag for Balance Transfer</option>
              <option value="payment_plan">Flag for Payment Plan</option>
              <option value="__clear">Clear BT / Plan Flag</option>
            </select>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 250px' }}>
            <Search
              size={15}
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 34 }}
              placeholder='Fuzzy search stores, cards, or items (try "strbks" or "sony")...'
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <button
            type="button"
            className={`btn btn-sm ${fuzzyEnabled ? 'btn-primary' : ''}`}
            onClick={() => setFuzzyEnabled(!fuzzyEnabled)}
          >
            <Sparkles size={13} /> Fuzzy: {fuzzyEnabled ? 'ON' : 'OFF'}
          </button>

          <select
            className="select"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="Filter by Account"
          >
            <option value="">All Accounts / Cards</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} {a.mask ? `(••${a.mask})` : ''}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            aria-label="Filter by Direction"
          >
            <option value="">Debits & Credits</option>
            <option value="debit">Debits Only</option>
            <option value="credit">Credits Only</option>
          </select>

          <select
            className="select"
            value={taxFilter}
            onChange={(e) => setTaxFilter(e.target.value)}
            aria-label="Filter by Tax Tag"
          >
            <option value="">All Tax / Tip Tags</option>
            <option value="Cash Tips (Taxable)">Cash Tips (Taxable)</option>
            <option value="1099 / Side Income">1099 / Side Income</option>
            <option value="Estimated Tax Payment">Estimated Tax Payment</option>
            <option value="Tax Deductible">Tax Deductible</option>
            <option value="Work Reimbursable">Work Reimbursable</option>
            <option value="HSA / Medical">HSA / Medical</option>
            <option value="Split w/ Partner">Split w/ Partner</option>
          </select>

          <select
            className="select"
            value={planIntentFilter}
            onChange={(e) => setPlanIntentFilter(e.target.value)}
            aria-label="Filter by Balance Transfer or Payment Plan Flag"
          >
            <option value="">All BT / Plan Flags</option>
            <option value="any">Any BT / Plan Flagged</option>
            <option value="balance_transfer">Balance Transfer Only</option>
            <option value="payment_plan">Payment Plan Only</option>
          </select>

          <button
            type="button"
            className={`btn btn-sm ${ungroupedFilter === 'only' ? 'btn-primary' : ''}`}
            onClick={() => setUngroupedFilter(ungroupedFilter === 'only' ? 'all' : 'only')}
          >
            <Unlink size={13} /> Ungrouped{summary.ungroupedCount ? ` (${summary.ungroupedCount})` : ''}
          </button>

          <div className="segmented">
            <button
              type="button"
              className={isolatedFilter === 'all' ? 'active' : ''}
              onClick={() => setIsolatedFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={isolatedFilter === 'exclude' ? 'active' : ''}
              onClick={() => setIsolatedFilter('exclude')}
            >
              Everyday
            </button>
            <button
              type="button"
              className={isolatedFilter === 'only' ? 'active' : ''}
              onClick={() => setIsolatedFilter('only')}
            >
              Isolated
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 22,
            marginTop: 14,
            paddingTop: 12,
            borderTop: '1px solid var(--border)',
            fontSize: 13,
          }}
        >
          <span>
            <span style={{ color: 'var(--text-dim)' }}>Showing:</span>{' '}
            <strong>{summary.count} transactions</strong>
          </span>
          <span>
            <span style={{ color: 'var(--text-dim)' }}>Total Debits:</span>{' '}
            <strong className="mono">-{fmtMoney(summary.totalDebits)}</strong>
          </span>
          <span>
            <span style={{ color: 'var(--text-dim)' }}>Total Credits:</span>{' '}
            <strong className="mono" style={{ color: '#34d399' }}>
              +{fmtMoney(summary.totalCredits)}
            </strong>
          </span>
          <span>
            <span style={{ color: 'var(--text-dim)' }}>Net Outflow:</span>{' '}
            <strong className="mono">{fmtMoney(summary.netAmount)}</strong>
          </span>
        </div>
      </div>

      {/* Ledger Table or Grouped-by-Store Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 28, color: 'var(--text-muted)' }}>Loading transactions...</div>
        ) : groupByStore ? (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {grouped.map((g) => {
              const open = expandedGroups[g.storeName] ?? true;
              const allGroupChecked = g.items.every((t) => checkedIds.has(t.id));
              return (
                <div key={g.storeName} style={{ borderBottom: '1px solid var(--border)' }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '11px 16px',
                      background: 'rgba(30, 41, 59, 0.45)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <input
                        type="checkbox"
                        checked={allGroupChecked}
                        onChange={() => toggleGroupChecked(g.items)}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6366f1' }}
                        title={`Check/uncheck all transactions in ${g.storeName}`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((p) => ({ ...p, [g.storeName]: !open }))
                        }
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          fontWeight: 600,
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text)',
                          cursor: 'pointer',
                        }}
                      >
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        {g.storeName}
                        <span className="pill pill-debit">{g.items.length} tx</span>
                      </button>
                    </div>
                    <span className="mono" style={{ fontSize: 13.5, fontWeight: 600 }}>
                      Net {fmtMoney(g.net)}
                      {g.credits > 0 && (
                        <span style={{ color: '#34d399', marginLeft: 10, fontSize: 12 }}>
                          (+{fmtMoney(g.credits)} cr)
                        </span>
                      )}
                    </span>
                  </div>
                  {open && (
                    <div className="table-wrap">
                      <table>
                        <tbody>{g.items.map(renderTxRow)}</tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 34, paddingRight: 4 }}>
                    <input
                      type="checkbox"
                      checked={allVisibleChecked}
                      onChange={toggleAllVisible}
                      aria-label="Select all visible transactions"
                      style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6366f1' }}
                    />
                  </th>
                  <th>Date</th>
                  <th>Store / Details</th>
                  <th>Account / Card</th>
                  <th>Category</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {txs.map(renderTxRow)}
                {txs.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                      No matching transactions found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Full Edit Transaction Modal (Edit ALL fields) */}
      {isolateModalTx && (
        <div className="modal-backdrop" onClick={() => setIsolateModalTx(null)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>
              Edit Transaction
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 14 }}>
              Edit any field below — date, account, amount, debit/credit type, store name, raw
              descriptor, category, pending status, tax/tip tags, notes, or isolation plan details.
            </p>

            <form onSubmit={saveEditTransaction} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Date</label>
                  <input
                    type="date"
                    className="input"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Account / Card / Cash Source</label>
                  <select
                    className="select"
                    value={editAccountId}
                    onChange={(e) => setEditAccountId(e.target.value)}
                    required
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} {a.mask ? `••${a.mask}` : ''} ({a.institution})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Amount ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="input mono"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Type (Debit vs. Credit / Income)</label>
                  <select
                    className="select"
                    value={editDirection}
                    onChange={(e) => setEditDirection(e.target.value as 'debit' | 'credit')}
                  >
                    <option value="debit">Debit (Purchase / Outflow)</option>
                    <option value="credit">Credit (Income / Cash Tips / Refund)</option>
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Store / Display Name</label>
                  <input
                    className="input"
                    value={editStoreName}
                    onChange={(e) => setEditStoreName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Category</label>
                  <input
                    className="input"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Original / Raw Description</label>
                  <input
                    className="input"
                    value={editRawName}
                    onChange={(e) => setEditRawName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Posting Status</label>
                  <select
                    className="select"
                    value={editPending ? 'pending' : 'posted'}
                    onChange={(e) => setEditPending(e.target.value === 'pending')}
                  >
                    <option value="posted">Posted (Cleared)</option>
                    <option value="pending">Pending</option>
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Tax / Cash Tips Tag</label>
                  <select
                    className="select"
                    value={editTaxTag}
                    onChange={(e) => setEditTaxTag(e.target.value)}
                  >
                    <option value="">None</option>
                    <option value="Cash Tips (Taxable)">Cash Tips (Taxable)</option>
                    <option value="1099 / Side Income">1099 / Side Income</option>
                    <option value="Estimated Tax Payment">Estimated Tax Payment</option>
                    <option value="Tax Deductible">Tax Deductible</option>
                    <option value="Work Reimbursable">Work Reimbursable</option>
                    <option value="HSA / Medical">HSA / Medical</option>
                    <option value="Split w/ Partner">Split w/ Partner</option>
                  </select>
                </div>
                <div className="field">
                  <label>Balance Transfer / Payment Plan Flag</label>
                  <select
                    className="select"
                    value={editPlanIntent}
                    onChange={(e) => setEditPlanIntent(e.target.value)}
                  >
                    <option value="">None</option>
                    <option value="balance_transfer">Flag for Balance Transfer</option>
                    <option value="payment_plan">Flag for Payment Plan</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Notes / Shift Details / Receipt Memo</label>
                <input
                  className="input"
                  placeholder="Optional notes..."
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '9px 12px',
                  borderRadius: 9,
                  background: 'var(--violet-soft)',
                  border: '1px solid rgba(168,85,247,0.35)',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <input
                  type="checkbox"
                  checked={editIsIsolated}
                  onChange={(e) => setEditIsIsolated(e.target.checked)}
                />
                <span>Isolate as Planned Purchase / Payment Plan (ring-fenced from everyday spend)</span>
              </label>

              {editIsIsolated && (
                <>
                  <div className="field">
                    <label>Plan / Purchase Label</label>
                    <input
                      className="input"
                      placeholder="e.g., 0% APR 12-Mo Payment Plan — MacBook Pro"
                      value={planLabel}
                      onChange={(e) => setPlanLabel(e.target.value)}
                    />
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Payment Plan Months</label>
                      <input
                        type="number"
                        min="1"
                        max="120"
                        className="input"
                        placeholder="e.g., 12"
                        value={planTotal}
                        onChange={(e) => setPlanTotal(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Current Month #</label>
                      <input
                        type="number"
                        min="1"
                        className="input"
                        placeholder="e.g., 1"
                        value={planCurrent}
                        onChange={(e) => setPlanCurrent(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Promotional APR (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        className="input"
                        value={planApr}
                        onChange={(e) => setPlanApr(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>0% Promo Expiration Date</label>
                      <input
                        type="date"
                        className="input"
                        value={planPromoEnd}
                        onChange={(e) => setPlanPromoEnd(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setIsolateModalTx(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save All Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Manual Transaction Modal */}
      {showAddModal && (
        <div className="modal-backdrop" onClick={() => setShowAddModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 14 }}>Add Transaction</h3>
            <form onSubmit={handleAddTx} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Payment Method / External Source</label>
                  <select
                    className="select"
                    value={newTx.account_id || '__cash__'}
                    onChange={(e) => setNewTx({ ...newTx, account_id: e.target.value })}
                    required
                  >
                    <optgroup label="Cash, P2P &amp; BNPL Services (Auto-Tracked in Net Worth / Debt)">
                      <option value="__cash__">💵 Cash / Wallet (Liquid Asset)</option>
                      <option value="__paypal__">🅿️ PayPal Balance (Liquid Asset)</option>
                      <option value="__venmo__">📲 Venmo Balance (Liquid Asset)</option>
                      <option value="__cashapp__">💲 Cash App Balance (Liquid Asset)</option>
                      <option value="__applecash__"> Apple Cash (Liquid Asset)</option>
                      <option value="__affirm__">📅 Affirm Installments (BNPL Debt)</option>
                      <option value="__klarna__">🛍️ Klarna / Afterpay (BNPL Debt)</option>
                      <option value="__giftcard__">🎁 Gift Cards &amp; Store Credit (Asset)</option>
                      <option value="__custom__">✨ Any Custom Finance / Cash / Asset Service...</option>
                    </optgroup>
                    <optgroup label="Your Accounts &amp; Cards">
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} {a.mask ? `(••${a.mask})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <div className="field">
                  <label>Date</label>
                  <input
                    type="date"
                    className="input"
                    value={newTx.date}
                    onChange={(e) => setNewTx({ ...newTx, date: e.target.value })}
                    required
                  />
                </div>
              </div>

              {newTx.account_id === '__custom__' && (
                <div className="form-grid">
                  <div className="field">
                    <label>Custom Source / Asset Name</label>
                    <input
                      className="input"
                      placeholder="e.g., Safe Cash, Airline Credit, Sold Watch, Petty Cash"
                      value={newTx.custom_source_name}
                      onChange={(e) => setNewTx({ ...newTx, custom_source_name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Net Worth Class (Asset vs Debt)</label>
                    <select
                      className="select"
                      value={newTx.custom_source_type}
                      onChange={(e) => setNewTx({ ...newTx, custom_source_type: e.target.value })}
                    >
                      <option value="cash">Liquid Cash / P2P Wallet (Asset)</option>
                      <option value="other_asset">Other / Misc Asset (Gift Card, Collectible, IOU)</option>
                      <option value="crypto">Crypto / Metals (Asset)</option>
                      <option value="property">Property / Equipment (Asset)</option>
                      <option value="loan">BNPL / Installment Service (Debt Liability)</option>
                      <option value="credit">Store / Credit Line (Debt Liability)</option>
                    </select>
                  </div>
                </div>
              )}

              {[
                '__cash__',
                '__paypal__',
                '__venmo__',
                '__cashapp__',
                '__applecash__',
                '__affirm__',
                '__klarna__',
                '__giftcard__',
                '__custom__',
              ].includes(newTx.account_id) && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--text-muted)' }}>
                  <input
                    type="checkbox"
                    checked={newTx.update_source_balance}
                    onChange={(e) => setNewTx({ ...newTx, update_source_balance: e.target.checked })}
                  />
                  Automatically adjust this source&apos;s balance in Net Worth
                </label>
              )}

              <div className="form-grid">
                <div className="field">
                  <label>Store / Person / Receipt Description</label>
                  <input
                    className="input"
                    placeholder={
                      newTx.account_id === '__cash__'
                        ? 'e.g., Farmers Market, Barber, or Cash Sold Desk'
                        : 'e.g., Best Buy or AMZN MKTP US'
                    }
                    value={newTx.raw_name}
                    onChange={(e) => setNewTx({ ...newTx, raw_name: e.target.value })}
                    required
                  />
                </div>
                <div className="field">
                  <label>Amount ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="input"
                    placeholder="0.00"
                    value={newTx.amount}
                    onChange={(e) => setNewTx({ ...newTx, amount: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Type (Outflow vs Cash Receipt / Credit)</label>
                  <select
                    className="select"
                    value={newTx.direction}
                    onChange={(e) => {
                      const dir = e.target.value as 'debit' | 'credit';
                      setNewTx({
                        ...newTx,
                        direction: dir,
                        category:
                          newTx.account_id === '__cash__'
                            ? dir === 'credit'
                              ? 'Income'
                              : 'Cash Purchase'
                            : newTx.category,
                      });
                    }}
                  >
                    <option value="debit">Debit (Purchase / Cash Spent)</option>
                    <option value="credit">Credit (Cash Receipt / Refund / Income)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Category</label>
                  <input
                    className="input"
                    value={newTx.category}
                    onChange={(e) => setNewTx({ ...newTx, category: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Tax / Cash Tips Tag (optional)</label>
                  <select
                    className="select"
                    value={newTx.tax_tag}
                    onChange={(e) => setNewTx({ ...newTx, tax_tag: e.target.value })}
                  >
                    <option value="">None</option>
                    <option value="Cash Tips (Taxable)">Cash Tips (Taxable)</option>
                    <option value="1099 / Side Income">1099 / Side Income</option>
                    <option value="Estimated Tax Payment">Estimated Tax Payment</option>
                    <option value="Tax Deductible">Tax Deductible</option>
                    <option value="Work Reimbursable">Work Reimbursable</option>
                    <option value="HSA / Medical">HSA / Medical</option>
                    <option value="Split w/ Partner">Split w/ Partner</option>
                  </select>
                </div>
                <div className="field">
                  <label>Balance Transfer / Payment Plan Flag</label>
                  <select
                    className="select"
                    value={newTx.plan_intent}
                    onChange={(e) => setNewTx({ ...newTx, plan_intent: e.target.value })}
                  >
                    <option value="">None</option>
                    <option value="balance_transfer">Flag for Balance Transfer</option>
                    <option value="payment_plan">Flag for Payment Plan</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Receipt Notes / Details (optional)</label>
                <input
                  className="input"
                  placeholder="e.g., Paid cash, kept paper receipt, or split with friend"
                  value={newTx.notes}
                  onChange={(e) => setNewTx({ ...newTx, notes: e.target.value })}
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '9px 12px',
                  borderRadius: 9,
                  background: 'var(--violet-soft)',
                  border: '1px solid rgba(168,85,247,0.35)',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <input
                  type="checkbox"
                  checked={newTx.is_isolated}
                  onChange={(e) => setNewTx({ ...newTx, is_isolated: e.target.checked })}
                />
                <span>Flag as Isolated Planned Purchase / Payment Plan</span>
              </label>

              {newTx.is_isolated && (
                <div className="form-grid">
                  <div className="field">
                    <label>Plan Label</label>
                    <input
                      className="input"
                      placeholder="e.g., 12-Mo 0% Plan"
                      value={newTx.plan_label}
                      onChange={(e) => setNewTx({ ...newTx, plan_label: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>0% Promo End Date</label>
                    <input
                      type="date"
                      className="input"
                      value={newTx.plan_promo_end}
                      onChange={(e) => setNewTx({ ...newTx, plan_promo_end: e.target.value })}
                    />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowAddModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Transaction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

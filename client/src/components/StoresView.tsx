import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Store,
  ChevronDown,
  ChevronRight,
  Package,
  CalendarClock,
  Search,
  Edit3,
  Check,
  GitMerge,
  X,
  Unlink,
  RotateCcw,
  FolderPlus,
  Inbox,
} from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type StoreGroup, type Transaction } from '../types';

interface Props {
  onDataChanged: () => void;
}

export const StoresView: React.FC<Props> = ({ onDataChanged }) => {
  const [stores, setStores] = useState<StoreGroup[]>([]);
  const [ungrouped, setUngrouped] = useState<Transaction[]>([]);
  const [includeIsolated, setIncludeIsolated] = useState(false);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [checkedStores, setCheckedStores] = useState<Set<string>>(new Set());
  const [mergeName, setMergeName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  // Ungrouped section fast-regroup state
  const [checkedUngrouped, setCheckedUngrouped] = useState<Set<string>>(new Set());
  const [batchRegroupTarget, setBatchRegroupTarget] = useState('');
  const [rowTargets, setRowTargets] = useState<Record<string, string>>({});
  const [saveAliasOnRegroup, setSaveAliasOnRegroup] = useState(false);

  const load = useCallback(async () => {
    const res = await api<{ stores: StoreGroup[]; ungrouped: Transaction[] }>(
      `/stores?includeIsolated=${includeIsolated}`
    );
    setStores(res.stores);
    setUngrouped(res.ungrouped || []);
  }, [includeIsolated]);

  useEffect(() => {
    load();
  }, [load]);

  const allStoreNames = useMemo(() => stores.map((s) => s.storeName), [stores]);

  const visible = stores.filter((s) =>
    s.storeName.toLowerCase().includes(filter.trim().toLowerCase())
  );

  const toggleStoreCheck = (name: string) => {
    setCheckedStores((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleUngroupedCheck = (id: string) => {
    setCheckedUngrouped((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const checkedList = useMemo(
    () => stores.filter((s) => checkedStores.has(s.storeName)),
    [stores, checkedStores]
  );

  const checkedTotals = useMemo(() => {
    const txCount = checkedList.reduce((s, x) => s + x.transactionCount, 0);
    const debits = checkedList.reduce((s, x) => s + x.totalDebits, 0);
    const credits = checkedList.reduce((s, x) => s + x.totalCredits, 0);
    const net = checkedList.reduce((s, x) => s + x.netSpend, 0);
    return {
      storesCount: checkedList.length,
      txCount,
      debits: Number(debits.toFixed(2)),
      credits: Number(credits.toFixed(2)),
      net: Number(net.toFixed(2)),
    };
  }, [checkedList]);

  const handleUngroupTx = async (txId: string, storeName: string) => {
    await api('/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ ids: [txId], action: 'ungroup' }),
    });
    setNotice(`Moved transaction out of "${storeName}" into the Ungrouped section.`);
    await load();
    onDataChanged();
  };

  const handleRegroupIds = async (ids: string[], targetStore: string) => {
    const target = targetStore.trim();
    if (!ids.length || !target) return;
    await api('/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({
        ids,
        action: 'group_store',
        storeName: target,
        saveAlias: saveAliasOnRegroup,
      }),
    });
    const isNew = !allStoreNames.some((n) => n.toLowerCase() === target.toLowerCase());
    setNotice(
      isNew
        ? `Created new section "${target}" and moved ${ids.length} transaction(s) into it.`
        : `Regrouped ${ids.length} transaction(s) into "${target}".`
    );
    setCheckedUngrouped(new Set());
    setBatchRegroupTarget('');
    await load();
    onDataChanged();
  };

  const handleRestoreIds = async (ids: string[]) => {
    if (!ids.length) return;
    await api('/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ ids, action: 'restore_group' }),
    });
    setNotice(`Restored ${ids.length} transaction(s) back to their previous store group.`);
    setCheckedUngrouped(new Set());
    await load();
    onDataChanged();
  };

  const handleMergeChecked = async () => {
    const target = (mergeName.trim() || checkedList[0]?.storeName || '').trim();
    if (!target || checkedList.length < 2) return;
    const sources = checkedList.map((s) => s.storeName);
    const res = await api<{ updatedRows: number }>('/stores/merge', {
      method: 'POST',
      body: JSON.stringify({ targetStore: target, sourceStores: sources, saveAlias: true }),
    });
    setNotice(
      `Grouped ${sources.length} checked stores into "${target}" (${res.updatedRows} transactions updated + alias rules saved).`
    );
    setCheckedStores(new Set());
    setMergeName('');
    await load();
    onDataChanged();
  };

  const commitRename = async (oldName: string) => {
    const next = renameVal.trim();
    if (!next || next === oldName) {
      setRenaming(null);
      return;
    }
    await api('/stores/merge', {
      method: 'POST',
      body: JSON.stringify({ targetStore: next, sourceStores: [oldName], saveAlias: true }),
    });
    setRenaming(null);
    await load();
    onDataChanged();
  };

  return (
    <div>
      <datalist id="existing-store-groups">
        {allStoreNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Grouped by Store Name</h2>
          <p className="page-subtitle">
            Check stores for custom subtotals or merges, or ungroup any transaction to move it into
            another store or a brand-new section.
          </p>
        </div>
        <div className="toolbar">
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-dim)',
              }}
            />
            <input
              className="input"
              style={{ paddingLeft: 32, width: 200 }}
              placeholder="Filter stores..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              setCheckedStores(
                checkedStores.size === visible.length
                  ? new Set()
                  : new Set(visible.map((s) => s.storeName))
              )
            }
          >
            {checkedStores.size === visible.length && visible.length > 0 ? 'Uncheck All' : 'Check All'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${includeIsolated ? 'btn-primary' : ''}`}
            onClick={() => setIncludeIsolated(!includeIsolated)}
          >
            <CalendarClock size={14} />
            {includeIsolated ? 'Isolated: Included' : 'Isolated: Excluded'}
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      {/* UNGROUPED SECTION — Fast 1-click Restore, Fuzzy Suggestions, or Move to Existing / Brand-New Section */}
      {ungrouped.length > 0 && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            borderColor: 'rgba(245, 158, 11, 0.45)',
            background: 'rgba(245, 158, 11, 0.06)',
          }}
        >
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div className="card-title">
              <Inbox size={16} color="#f59e0b" /> Ungrouped Section ({ungrouped.length})
              <span className="pill pill-amazon">Fast Regroup Inbox</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-muted)' }}>
                <input
                  type="checkbox"
                  checked={saveAliasOnRegroup}
                  onChange={(e) => setSaveAliasOnRegroup(e.target.checked)}
                />
                Remember as alias rule
              </label>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setCheckedUngrouped(
                    checkedUngrouped.size === ungrouped.length
                      ? new Set()
                      : new Set(ungrouped.map((u) => u.id))
                  )
                }
              >
                {checkedUngrouped.size === ungrouped.length ? 'Uncheck All' : 'Check All'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleRestoreIds(ungrouped.map((u) => u.id))}
              >
                <RotateCcw size={13} /> Restore All Back
              </button>
            </div>
          </div>

          {/* Batch Regroup Toolbar when 1+ ungrouped items checked */}
          {checkedUngrouped.size > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                border: '1px solid rgba(99, 102, 241, 0.35)',
                marginBottom: 12,
              }}
            >
              <span className="pill pill-fuzzy">{checkedUngrouped.size} selected</span>
              <input
                className="input"
                list="existing-store-groups"
                style={{ flex: '1 1 220px', padding: '6px 10px', fontSize: 13 }}
                placeholder="Pick existing store OR type a brand-new section name..."
                value={batchRegroupTarget}
                onChange={(e) => setBatchRegroupTarget(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!batchRegroupTarget.trim()}
                onClick={() => handleRegroupIds(Array.from(checkedUngrouped), batchRegroupTarget)}
              >
                <FolderPlus size={13} /> Move Checked to Section
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleRestoreIds(Array.from(checkedUngrouped))}
              >
                <RotateCcw size={13} /> Restore Checked
              </button>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ungrouped.map((tx) => {
              const targetVal = rowTargets[tx.id] ?? '';
              return (
                <div
                  key={tx.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        checked={checkedUngrouped.has(tx.id)}
                        onChange={() => toggleUngroupedCheck(tx.id)}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#f59e0b' }}
                      />
                      <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {tx.date}
                      </span>
                      <strong>{tx.raw_name}</strong>
                      <span className="account-tag" style={{ fontSize: 11 }}>
                        <span className="account-dot" style={{ background: tx.account_color }} />
                        {tx.account_name}
                        {tx.account_mask ? ` ••${tx.account_mask}` : ''}
                      </span>
                    </div>
                    <strong
                      className={`mono ${tx.direction === 'credit' ? 'amount-credit' : 'amount-debit'}`}
                    >
                      {tx.direction === 'credit'
                        ? `+${fmtMoney(tx.amount)}`
                        : `-${fmtMoney(tx.amount)}`}
                    </strong>
                  </div>

                  {/* Fastest Regroup Controls: 1-Click Restore, Fuzzy Suggestions, or Existing/New Section Input */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {tx.previous_store_name && (
                      <button
                        type="button"
                        className="btn btn-emerald btn-sm"
                        onClick={() => handleRestoreIds([tx.id])}
                        title="Send straight back to previous store group"
                      >
                        <RotateCcw size={12} /> Back to "{tx.previous_store_name}"
                      </button>
                    )}

                    {(tx.suggestedStores || [])
                      .filter((s) => s.storeName !== tx.previous_store_name)
                      .map((s) => (
                        <button
                          key={s.storeName}
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleRegroupIds([tx.id], s.storeName)}
                          title={`Fuzzy match ${Math.round(s.score * 100)}%`}
                        >
                          → {s.storeName} ({Math.round(s.score * 100)}%)
                        </button>
                      ))}

                    <div style={{ display: 'inline-flex', gap: 6, flex: '1 1 220px', marginLeft: 'auto' }}>
                      <input
                        className="input"
                        list="existing-store-groups"
                        style={{ flex: 1, padding: '5px 9px', fontSize: 12.5 }}
                        placeholder="Move to existing store or type NEW section..."
                        value={targetVal}
                        onChange={(e) => setRowTargets((p) => ({ ...p, [tx.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && targetVal.trim()) {
                            handleRegroupIds([tx.id], targetVal);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!targetVal.trim()}
                        onClick={() => handleRegroupIds([tx.id], targetVal)}
                      >
                        <FolderPlus size={12} /> Assign
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Checked Stores Custom Grouping & Subtotal Bar */}
      {checkedTotals.storesCount > 0 && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            borderColor: 'rgba(16, 185, 129, 0.45)',
            background: 'rgba(16, 185, 129, 0.08)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              marginBottom: checkedTotals.storesCount >= 2 ? 10 : 0,
            }}
          >
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
              <span className="pill pill-credit">
                <strong>{checkedTotals.storesCount} store(s) checked</strong>
              </span>
              <span>{checkedTotals.txCount} transactions</span>
              <span className="mono">
                Debits <strong>-{fmtMoney(checkedTotals.debits)}</strong>
              </span>
              {checkedTotals.credits > 0 && (
                <span className="mono" style={{ color: '#34d399' }}>
                  Credits <strong>+{fmtMoney(checkedTotals.credits)}</strong>
                </span>
              )}
              <span className="mono">
                Combined Net: <strong>{fmtMoney(checkedTotals.net)}</strong>
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setCheckedStores(new Set())}
            >
              <X size={13} /> Clear
            </button>
          </div>

          {checkedTotals.storesCount >= 2 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <input
                className="input"
                style={{ flex: '1 1 220px', padding: '6px 10px', fontSize: 13 }}
                placeholder={`New combined store name (default: "${checkedList[0]?.storeName}")`}
                value={mergeName}
                onChange={(e) => setMergeName(e.target.value)}
              />
              <button type="button" className="btn btn-emerald btn-sm" onClick={handleMergeChecked}>
                <GitMerge size={13} /> Merge {checkedTotals.storesCount} Checked Stores
              </button>
            </div>
          )}
        </div>
      )}

      {/* Store Group Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {visible.map((s) => {
          const isOpen = Boolean(expanded[s.storeName]);
          const isChecked = checkedStores.has(s.storeName);
          return (
            <div
              key={s.storeName}
              className="card"
              style={{
                padding: 0,
                overflow: 'hidden',
                borderColor: isChecked ? 'rgba(16, 185, 129, 0.5)' : undefined,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '13px 16px',
                  cursor: 'pointer',
                }}
                onClick={() => setExpanded((p) => ({ ...p, [s.storeName]: !p[s.storeName] }))}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleStoreCheck(s.storeName)}
                    aria-label={`Check ${s.storeName} for grouping`}
                    style={{ cursor: 'pointer', width: 16, height: 16, accentColor: '#10b981' }}
                  />
                  {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <Store size={16} color="#6366f1" />
                  {renaming === s.storeName ? (
                    <div
                      style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        className="input"
                        style={{ padding: '4px 8px', fontSize: 13 }}
                        value={renameVal}
                        onChange={(e) => setRenameVal(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && commitRename(s.storeName)}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => commitRename(s.storeName)}
                      >
                        <Check size={13} /> Save
                      </button>
                    </div>
                  ) : (
                    <>
                      <strong style={{ fontSize: 15 }}>{s.storeName}</strong>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 3 }}
                        title="Rename store group & save alias"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenaming(s.storeName);
                          setRenameVal(s.storeName);
                        }}
                      >
                        <Edit3 size={13} />
                      </button>
                    </>
                  )}
                  <span className="pill" style={{ background: 'rgba(99,102,241,0.12)', color: '#c7d2fe' }}>
                    {s.primaryCategory}
                  </span>
                  <span className="pill pill-debit">{s.transactionCount} tx</span>
                  {s.amazonItemsCount > 0 && (
                    <span className="pill pill-amazon">
                      <Package size={11} /> {s.amazonItemsCount} exact items
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {s.accounts.map((a) => (
                      <span key={a.id} className="account-tag" style={{ fontSize: 11 }}>
                        <span className="account-dot" style={{ background: a.color }} />
                        {a.name}
                        {a.mask ? ` ••${a.mask}` : ''} ({a.count})
                      </span>
                    ))}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                      {fmtMoney(s.netSpend)}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                      avg {fmtMoney(s.avgTicket)}
                      {s.totalCredits > 0 && (
                        <span style={{ color: '#34d399', marginLeft: 6 }}>
                          (+{fmtMoney(s.totalCredits)} cr)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {isOpen && (
                <div style={{ borderTop: '1px solid var(--border)', background: 'rgba(11, 15, 23, 0.5)' }}>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Raw Descriptor & Items</th>
                          <th>Card / Account</th>
                          <th>Type</th>
                          <th style={{ textAlign: 'right' }}>Amount</th>
                          <th style={{ textAlign: 'right' }}>Group</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                              {tx.date}
                            </td>
                            <td>
                              <div style={{ fontSize: 13 }}>{tx.raw_name}</div>
                              {tx.amazon_items && tx.amazon_items.length > 0 && (
                                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  {tx.amazon_items.map((it) => (
                                    <div
                                      key={it.id}
                                      style={{
                                        fontSize: 12,
                                        color: '#fcd34d',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        gap: 12,
                                      }}
                                    >
                                      <span>
                                        • {it.title} ({it.category}) ×{it.quantity}
                                      </span>
                                      <span className="mono">{fmtMoney(it.item_total)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td>
                              <span className="account-tag">
                                <span className="account-dot" style={{ background: tx.account_color }} />
                                {tx.account_name}
                                {tx.account_mask ? ` ••${tx.account_mask}` : ''}
                              </span>
                            </td>
                            <td>
                              <span className={`pill ${tx.direction === 'credit' ? 'pill-credit' : 'pill-debit'}`}>
                                {tx.direction.toUpperCase()}
                              </span>
                            </td>
                            <td
                              className={`mono ${tx.direction === 'credit' ? 'amount-credit' : 'amount-debit'}`}
                              style={{ textAlign: 'right' }}
                            >
                              {tx.direction === 'credit'
                                ? `+${fmtMoney(tx.amount)}`
                                : `-${fmtMoney(tx.amount)}`}
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                title="Ungroup this transaction into the Ungrouped section"
                                onClick={() => handleUngroupTx(tx.id, s.storeName)}
                              >
                                <Unlink size={13} /> Ungroup
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

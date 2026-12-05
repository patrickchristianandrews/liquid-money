import React, { useEffect, useState, useCallback } from 'react';
import { Package, Upload, RefreshCw, Link2, Unlink, CheckCircle2, AlertCircle, ExternalLink } from 'lucide-react';
import { api } from '../api';
import { fmtMoney, type AmazonItem } from '../types';

interface Props {
  onDataChanged: () => void;
}

interface AmazonOrderRow {
  order_id: string;
  retailer?: string;
  order_date: string;
  ship_date: string | null;
  total_amount: number;
  subtotal: number;
  tax: number;
  shipping: number;
  payment_last4: string | null;
  status: string;
  items: AmazonItem[];
  matchedTransactions: Array<{
    transaction_id: string;
    confidence: number;
    match_type: string;
    tx_date: string;
    tx_amount: number;
    tx_raw_name: string;
    account_name: string;
    account_mask: string | null;
    account_color: string;
  }>;
}

interface AmazonPayload {
  orders: AmazonOrderRow[];
  unmatchedTransactions: Array<{
    id: string;
    date: string;
    amount: number;
    raw_name: string;
    account_name: string;
    account_mask: string | null;
    account_color: string;
  }>;
  categoryBreakdown: Array<{ category: string; count: number; total: number }>;
  stats: {
    totalOrders: number;
    totalItems: number;
    matchedTransactions: number;
    unmatchedAmazonCharges: number;
  };
}

export const AmazonView: React.FC<Props> = ({ onDataChanged }) => {
  const [data, setData] = useState<AmazonPayload | null>(null);
  const [importText, setImportText] = useState('');
  const [retailer, setRetailer] = useState('Amazon');
  const [showImport, setShowImport] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualSelection, setManualSelection] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const res = await api<AmazonPayload>('/amazon/orders');
    setData(res);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportText(String(reader.result || ''));
    reader.readAsText(file);
  };

  const handleImport = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await api<{
        saved: { ordersUpserted: number; itemsUpserted: number };
        reconciled: { matchedCount: number; splitMatches: number };
      }>('/amazon/import', {
        method: 'POST',
        body: JSON.stringify({ content: importText, retailer }),
      });
      setNotice(
        `Imported ${res.saved.ordersUpserted} Amazon orders (${res.saved.itemsUpserted} items). Auto-matched ${res.reconciled.matchedCount} credit card charges (${res.reconciled.splitMatches} split shipments).`
      );
      setImportText('');
      setShowImport(false);
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleReconcile = async () => {
    const res = await api<{ matchedCount: number; splitMatches: number }>('/amazon/reconcile', {
      method: 'POST',
    });
    setNotice(
      `Reconciliation complete: ${res.matchedCount} Amazon charges matched (${res.splitMatches} split shipments).`
    );
    await load();
    onDataChanged();
  };

  const handleManualLink = async (txId: string) => {
    const orderId = manualSelection[txId];
    if (!orderId) return;
    await api('/amazon/match', {
      method: 'POST',
      body: JSON.stringify({ transactionId: txId, orderId }),
    });
    setNotice('Manually linked credit card transaction to Amazon order.');
    await load();
    onDataChanged();
  };

  const handleUnlink = async (txId: string) => {
    await api(`/amazon/match/${txId}`, { method: 'DELETE' });
    await load();
    onDataChanged();
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Loading Amazon reconciliation...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Amazon & Multi-Retailer Receipts</h1>
          <p className="page-subtitle">
            See exact items bought at Amazon, Target, Costco, Walmart, and Home Depot — with
            automatic fuzzy matching for shipping-date offsets, card last-4, and split shipments.
          </p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-sm" onClick={handleReconcile}>
            <RefreshCw size={14} /> Run Auto-Match
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowImport(!showImport)}
          >
            <Upload size={14} /> Import Receipt / Orders
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* KPI Summary */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Amazon Orders Loaded</div>
          <div className="kpi-value mono">{data.stats.totalOrders}</div>
          <div className="kpi-sub">{data.stats.totalItems} exact line items indexed</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Matched Card Charges</div>
          <div className="kpi-value mono" style={{ color: '#34d399' }}>
            {data.stats.matchedTransactions}
          </div>
          <div className="kpi-sub">Linked to real products & categories</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Unmatched Amazon Charges</div>
          <div className="kpi-value mono" style={{ color: data.stats.unmatchedAmazonCharges > 0 ? '#fbbf24' : '#34d399' }}>
            {data.stats.unmatchedAmazonCharges}
          </div>
          <div className="kpi-sub">Awaiting order CSV or manual link</div>
        </div>
      </div>

      {/* Secure Import Drawer */}
      {showImport && (
        <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(245, 158, 11, 0.35)' }}>
          <div className="card-header">
            <div className="card-title">
              <Upload size={16} color="#f59e0b" /> Secure Local Amazon Order History Import
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            For maximum account security (zero password sharing), export your orders directly from
            your shopping account using these links and upload the CSV/JSON file below:
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <a
              href="https://www.amazon.com/hz/privacy-central/data-requests/preview.html"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Amazon Request Your Data (CSV)
            </a>
            <a
              href="https://www.amazon.com/gp/css/order-history"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Amazon Orders
            </a>
            <a
              href="https://www.target.com/orders"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Target
            </a>
            <a
              href="https://www.costco.com/OrderStatusCmd"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Costco
            </a>
            <a
              href="https://www.walmart.com/orders"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Walmart
            </a>
            <a
              href="https://www.homedepot.com/myaccount/order-history"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Home Depot
            </a>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <select
                className="select"
                value={retailer}
                onChange={(e) => setRetailer(e.target.value)}
              >
                <option value="Amazon">Amazon</option>
                <option value="Target">Target</option>
                <option value="Costco">Costco</option>
                <option value="Walmart">Walmart</option>
                <option value="Home Depot">Home Depot</option>
              </select>
              <input type="file" accept=".csv,.json,.txt" onChange={handleFileUpload} />
            </div>
            <textarea
              className="textarea"
              placeholder="Or paste Amazon Retail.OrderHistory CSV or JSON here..."
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setShowImport(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!importText.trim()}
                onClick={handleImport}
              >
                Import & Auto-Match
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unmatched Amazon Credit Card Charges */}
      {data.unmatchedTransactions.length > 0 && (
        <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(245, 158, 11, 0.28)' }}>
          <div className="card-header">
            <div className="card-title">
              <AlertCircle size={16} color="#f59e0b" /> Unmatched Amazon Credit Card Charges (
              {data.unmatchedTransactions.length})
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Raw Charge</th>
                  <th>Card</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Manual Link</th>
                </tr>
              </thead>
              <tbody>
                {data.unmatchedTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="mono" style={{ fontSize: 12.5 }}>{tx.date}</td>
                    <td>{tx.raw_name}</td>
                    <td>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: tx.account_color }} />
                        {tx.account_name} {tx.account_mask ? `••${tx.account_mask}` : ''}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {fmtMoney(tx.amount)}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <select
                          className="select"
                          style={{ padding: '4px 8px', fontSize: 12 }}
                          value={manualSelection[tx.id] || ''}
                          onChange={(e) =>
                            setManualSelection((p) => ({ ...p, [tx.id]: e.target.value }))
                          }
                        >
                          <option value="">Select Amazon order...</option>
                          {data.orders.map((o) => (
                            <option key={o.order_id} value={o.order_id}>
                              {o.order_date} · #{o.order_id.slice(-7)} · {fmtMoney(o.total_amount)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!manualSelection[tx.id]}
                          onClick={() => handleManualLink(tx.id)}
                        >
                          <Link2 size={12} /> Link
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Item Category Breakdown */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <Package size={16} color="#10b981" /> What You Actually Buy on Amazon (Item Categories)
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          {data.categoryBreakdown.map((c) => (
            <div
              key={c.category}
              style={{
                padding: '10px 13px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{c.category}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{c.count} item(s)</div>
              </div>
              <strong className="mono">{fmtMoney(c.total)}</strong>
            </div>
          ))}
        </div>
      </div>

      {/* Orders & Line Items List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {data.orders.map((o) => (
          <div key={o.order_id} className="card">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="pill pill-amazon">{o.retailer || 'Amazon'}</span>
                <strong className="mono" style={{ fontSize: 13.5 }}>
                  Order #{o.order_id}
                </strong>
                <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Ordered {o.order_date}
                  {o.ship_date ? ` · Shipped ${o.ship_date}` : ''}
                </span>
                <span className="pill pill-debit">{o.status}</span>
                {o.payment_last4 && (
                  <span className="pill" style={{ background: 'rgba(99,102,241,0.14)', color: '#c7d2fe' }}>
                    Card ••{o.payment_last4}
                  </span>
                )}
              </div>
              <div className="mono" style={{ fontWeight: 700, fontSize: 15 }}>
                {fmtMoney(o.total_amount)}
                <span style={{ fontSize: 11.5, color: 'var(--text-dim)', marginLeft: 8, fontWeight: 400 }}>
                  (Tax {fmtMoney(o.tax)})
                </span>
              </div>
            </div>

            {/* Exact Items Purchased */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
              {o.items.map((it) => (
                <div
                  key={it.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    padding: '8px 12px',
                    borderRadius: 9,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    fontSize: 13,
                  }}
                >
                  <div>
                    <strong>{it.title}</strong>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      <span className="pill pill-credit" style={{ marginRight: 8 }}>
                        {it.category}
                      </span>
                      Qty {it.quantity} × {fmtMoney(it.unit_price)}
                      {it.asin && <span className="mono" style={{ marginLeft: 8 }}>ASIN {it.asin}</span>}
                    </div>
                  </div>
                  <strong className="mono">{fmtMoney(it.item_total)}</strong>
                </div>
              ))}
            </div>

            {/* Matched Credit Card Transactions */}
            <div
              style={{
                paddingTop: 10,
                borderTop: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {o.matchedTransactions.length > 0 ? (
                o.matchedTransactions.map((m) => (
                  <div
                    key={m.transaction_id}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <CheckCircle2 size={14} color="#10b981" />
                      <span>Matched card charge:</span>
                      <span className="account-tag">
                        <span className="account-dot" style={{ background: m.account_color }} />
                        {m.account_name} {m.account_mask ? `••${m.account_mask}` : ''}
                      </span>
                      <span className="mono" style={{ color: 'var(--text-muted)' }}>
                        {m.tx_date} · {fmtMoney(m.tx_amount)}
                      </span>
                      <span className="pill pill-fuzzy">
                        {Math.round(m.confidence * 100)}% ({m.match_type})
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleUnlink(m.transaction_id)}
                    >
                      <Unlink size={12} /> Unlink
                    </button>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
                  Not yet matched to a synced credit card charge.
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

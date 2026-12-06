import React, { useEffect, useState, useCallback } from 'react';
import {
  Link2,
  RefreshCw,
  Upload,
  Shield,
  Sparkles,
  CheckCircle2,
  ExternalLink,
  Plus,
  ShoppingBag,
  Trash2,
  ChevronDown,
  ChevronRight,
  Smartphone,
  FileSpreadsheet,
  Wallet,
} from 'lucide-react';
import { api } from '../api';
import { parseBankStatementPdf } from '../local/pdfStatementParser';
import type { Account } from '../types';

declare global {
  interface Window {
    Plaid?: {
      create: (opts: {
        token: string;
        onSuccess: (publicToken: string, metadata: { institution?: { name?: string } }) => void;
        onExit?: (err: { display_message?: string; error_message?: string } | null) => void;
      }) => { open: () => void };
    };
  }
}

interface Props {
  accounts: Account[];
  onDataChanged: () => void;
  onNavigate?: (tab: string) => void;
}

interface ConnectorStatus {
  staticPwaMode?: boolean;
  relayUrl?: string;
  plaid: {
    configured: boolean;
    env: string;
    clientIdPreview: string | null;
    connections: Array<{ id: string; label: string; updated_at: string }>;
  };
  simplefin: {
    connections: Array<{ id: string; label: string; updated_at: string }>;
  };
}

export const ConnectView: React.FC<Props> = ({ accounts, onDataChanged, onNavigate }) => {
  const [status, setStatus] = useState<ConnectorStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Simple 3-way tab for everyday users: phone auto-log / paste alert, bank file import, or add account/cash
  const [activeMode, setActiveMode] = useState<'phone' | 'upload' | 'manual'>('phone');
  const [phoneTab, setPhoneTab] = useState<'paste' | 'iphone' | 'android'>(() =>
    /android/i.test(navigator.userAgent)
      ? 'android'
      : /iphone|ipad|ipod/i.test(navigator.userAgent)
        ? 'iphone'
        : 'iphone'
  );

  // Smart paste & CSV/OFX import
  const [stmtAccountId, setStmtAccountId] = useState(accounts[0]?.id || '');
  const [stmtContent, setStmtContent] = useState('');
  const [invertSign, setInvertSign] = useState(true);
  const [smartText, setSmartText] = useState('');
  const [selectedDownloadBank, setSelectedDownloadBank] = useState<string>('Chase');

  // Add account / card / cash form
  const [manualAcct, setManualAcct] = useState({
    name: '',
    institution: '',
    type: 'credit',
    subtype: 'credit card',
    mask: '',
    balance: '',
    credit_limit: '',
    apr: '',
    statement_day: '',
    due_day: '',
    color: '#6366f1',
  });

  // Advanced / Optional live-sync state (hidden by default)
  const [sfinToken, setSfinToken] = useState('');
  const [sfinLabel, setSfinLabel] = useState('My Personal Banks');
  const [relayUrl, setRelayUrl] = useState('');
  const [plaidEnv, setPlaidEnv] = useState<'sandbox' | 'production'>('production');
  const [plaidClientId, setPlaidClientId] = useState('');
  const [plaidSecret, setPlaidSecret] = useState('');

  const POPULAR_BANKS = [
    {
      name: 'Chase',
      portalUrl: 'https://secure.chase.com/',
      buttonLabel: 'Open Chase Account Activity',
      steps: 'Sign in → click your checking or credit card → click the Download icon (↓) above your transactions → choose "Spreadsheet (Excel, CSV)" → pick date range → Download.',
      color: '#2563eb',
      invertSign: true,
    },
    {
      name: 'Apple Wallet / Card',
      portalUrl: 'https://card.apple.com/',
      buttonLabel: 'Open Apple Card Web Portal',
      steps: 'Apple Wallet has no single "Export All Cards" button: for Chase, Citi, BofA, Amex, or debit cards stored in Apple Wallet, tap that bank tile right here to download its full CSV (includes Apple Pay + physical swipes + online orders). If you also have an Apple Card or Apple Cash: open iPhone Wallet → Apple Card/Cash → Card Balance → pick a month → Export Transactions → CSV (or download at card.apple.com).',
      color: '#94a3b8',
      invertSign: false,
    },
    {
      name: 'Citi',
      portalUrl: 'https://online.citi.com/',
      buttonLabel: 'Open Citi Transactions',
      steps: 'Sign in → click your card → View Transactions / Activity → click Download (or View & Download) → choose CSV → Download.',
      color: '#0284c7',
      invertSign: false,
    },
    {
      name: 'Bank of America',
      portalUrl: 'https://secure.bankofamerica.com/login/sign-in/signOnV2Screen.go',
      buttonLabel: 'Open Bank of America Activity',
      steps: 'Sign in → click your checking or card → click Download above the transaction list → choose "Microsoft Excel Format (CSV)" and date range → Download.',
      color: '#dc2626',
      invertSign: true,
    },
    {
      name: 'Capital One',
      portalUrl: 'https://myaccounts.capitalone.com/',
      buttonLabel: 'Open Capital One Transactions',
      steps: 'Sign in → click your card or bank account → click "Download Transactions" → select CSV and date range → Export.',
      color: '#0f766e',
      invertSign: false,
    },
    {
      name: 'American Express',
      portalUrl: 'https://global.americanexpress.com/activity',
      buttonLabel: 'Open Amex Statements & Activity',
      steps: 'Sign in → opens Statements & Activity → pick date range → click the Download icon → choose CSV (include all details) → Download.',
      color: '#0ea5e9',
      invertSign: false,
    },
    {
      name: 'Wells Fargo',
      portalUrl: 'https://connect.secure.wellsfargo.com/auth/login/present',
      buttonLabel: 'Open Wells Fargo Account Activity',
      steps: 'Sign in → Accounts → Download Account Activity → pick your account & dates → choose "Comma Delimited (CSV)" → Download.',
      color: '#d97706',
      invertSign: true,
    },
    {
      name: 'Discover',
      portalUrl: 'https://portal.discover.com/customersvcs/universalLogin/ac_main',
      buttonLabel: 'Open Discover Activity & Statements',
      steps: 'Sign in → Activity & Statements → choose Current or Past Statement → click Download → CSV.',
      color: '#ea580c',
      invertSign: false,
    },
    {
      name: 'Fidelity',
      portalUrl: 'https://digital.fidelity.com/ftgw/digital/portfolio/activity',
      buttonLabel: 'Open Fidelity Activity & Orders',
      steps: 'Sign in → opens Activity & Orders → choose time period → click the Download (↓) icon at top right → CSV.',
      color: '#16a34a',
      invertSign: true,
    },
    {
      name: 'PayPal',
      portalUrl: 'https://www.paypal.com/reports/dlog',
      buttonLabel: 'Open PayPal Activity Download (CSV)',
      steps: 'Sign in → opens Activity Download directly → choose Date Range → Format: CSV → Create Report → Download.',
      color: '#3b82f6',
      invertSign: true,
    },
    {
      name: 'Venmo',
      portalUrl: 'https://account.venmo.com/statement',
      buttonLabel: 'Open Venmo CSV Statements',
      steps: 'Sign in via browser → opens Statements directly → pick any month → click "Download CSV".',
      color: '#06b6d4',
      invertSign: true,
    },
    {
      name: 'Cash App',
      portalUrl: 'https://cash.app/account/activity',
      buttonLabel: 'Open Cash App Activity & Statements',
      steps: 'Sign in → opens Activity/Statements directly → tap Statements (or Export CSV) → pick date range → Download CSV.',
      color: '#22c55e',
      invertSign: true,
    },
    {
      name: 'Google Pay / Takeout',
      portalUrl: 'https://pay.google.com/gp/w/u/0/home/activity',
      buttonLabel: 'Open Google Wallet / Pay Activity',
      steps: 'View past Google Wallet taps at pay.google.com, or export your full Google Pay CSV history via takeout.google.com (select "Google Pay"). For full bank statements, pick your card bank above!',
      color: '#4285f4',
      invertSign: true,
    },
    {
      name: 'Affirm',
      portalUrl: 'https://www.affirm.com/dashboard',
      buttonLabel: 'Open Affirm Loans Dashboard',
      steps: 'Sign in → view active payment plans & balances → copy lines into Tab 1 (Paste Alert) or add your balance in Tab 3.',
      color: '#6366f1',
      invertSign: false,
    },
  ];

  const SHOPPING_LINKS = [
    { name: 'Amazon Data Export (CSV)', url: 'https://www.amazon.com/hz/privacy-central/data-requests/preview.html' },
    { name: 'Amazon Orders', url: 'https://www.amazon.com/gp/css/order-history' },
    { name: 'Target Orders', url: 'https://www.target.com/orders' },
    { name: 'Costco Orders', url: 'https://www.costco.com/OrderStatusCmd' },
    { name: 'Walmart Orders', url: 'https://www.walmart.com/orders' },
    { name: 'Home Depot Orders', url: 'https://www.homedepot.com/myaccount/order-history' },
  ];

  const SERVICE_PRESETS = [
    { label: 'Checking', name: 'Checking Account', inst: 'My Bank', type: 'depository', subtype: 'checking', color: '#10b981' },
    { label: 'Savings', name: 'Savings Account', inst: 'My Bank', type: 'depository', subtype: 'savings', color: '#14b8a6' },
    { label: 'Credit Card', name: 'Credit Card', inst: 'My Card', type: 'credit', subtype: 'credit card', color: '#6366f1' },
    { label: 'Cash / Tips', name: 'Cash on Hand', inst: 'Physical Cash', type: 'cash', subtype: 'cash', color: '#22c55e' },
    { label: 'PayPal', name: 'PayPal Balance', inst: 'PayPal', type: 'depository', subtype: 'p2p', color: '#3b82f6' },
    { label: 'Venmo', name: 'Venmo Balance', inst: 'Venmo', type: 'depository', subtype: 'p2p', color: '#06b6d4' },
    { label: 'Cash App', name: 'Cash App Balance', inst: 'Cash App', type: 'depository', subtype: 'p2p', color: '#22c55e' },
    { label: 'Apple Cash', name: 'Apple Cash', inst: 'Apple', type: 'depository', subtype: 'p2p', color: '#94a3b8' },
    { label: 'Affirm / Klarna', name: 'Buy Now Pay Later', inst: 'Affirm', type: 'loan', subtype: 'bnpl', color: '#8b5cf6' },
    { label: 'Mortgage / Loan', name: 'Home Mortgage', inst: 'Lender', type: 'loan', subtype: 'mortgage', color: '#f59e0b' },
  ];

  const load = useCallback(async () => {
    const res = await api<ConnectorStatus>('/connectors/status');
    setStatus(res);
    if (res.relayUrl !== undefined) setRelayUrl(res.relayUrl);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!stmtAccountId && accounts[0]?.id) setStmtAccountId(accounts[0].id);
  }, [accounts, stmtAccountId]);

  const runAction = async (fn: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await fn();
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualAccount = (e: React.FormEvent) => {
    e.preventDefault();
    runAction(async () => {
      const res = await api<{ id: string }>('/accounts', {
        method: 'POST',
        body: JSON.stringify({
          ...manualAcct,
          balance: Number(manualAcct.balance || 0),
          credit_limit: manualAcct.credit_limit ? Number(manualAcct.credit_limit) : null,
          apr: manualAcct.apr ? Number(manualAcct.apr) : null,
          statement_day: manualAcct.statement_day ? Number(manualAcct.statement_day) : null,
          due_day: manualAcct.due_day ? Number(manualAcct.due_day) : null,
        }),
      });
      setStmtAccountId(res.id);
      setNotice(`Added "${manualAcct.name}"! You can now import statements into it or log purchases right away.`);
      setManualAcct({
        name: '',
        institution: '',
        type: 'credit',
        subtype: 'credit card',
        mask: '',
        balance: '',
        credit_limit: '',
        apr: '',
        statement_day: '',
        due_day: '',
        color: '#6366f1',
      });
    });
  };

  const handleSmartPasteImport = () =>
    runAction(async () => {
      const res = await api<{
        imported: number;
        skippedDuplicates: number;
        items: Array<{ storeName: string; amount: number; accountName: string }>;
      }>('/connectors/smart-paste', {
        method: 'POST',
        body: JSON.stringify({
          text: smartText,
          fallbackAccountId: stmtAccountId || undefined,
        }),
      });
      setSmartText('');
      const preview = res.items
        .slice(0, 3)
        .map((i) => `${i.storeName} ($${i.amount.toFixed(2)} → ${i.accountName})`)
        .join(', ');
      setNotice(
        `Added ${res.imported} transaction(s) (${res.skippedDuplicates} duplicates skipped)${preview ? `: ${preview}` : ''}.`
      );
    });

  const copyTriggerUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice(`Copied your ${label} link!`);
    } catch {
      setNotice(`Copy this link: ${url}`);
    }
  };

  const [pdfReading, setPdfReading] = useState(false);

  const handleStatementFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setError(null);
    setNotice(null);
    setPdfReading(true);

    try {
      const chunks: string[] = [];
      let pdfTxTotal = 0;
      let pdfCount = 0;
      let textCount = 0;

      for (const f of files) {
        const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (isPdf) {
          pdfCount++;
          const parsed = await parseBankStatementPdf(f);
          if (parsed.transactions.length === 0) {
            throw new Error(
              `Could not find transaction rows in "${f.name}" (it may be a scanned image PDF). Try downloading a text PDF or CSV from your bank.`
            );
          }
          pdfTxTotal += parsed.transactions.length;
          // Keep header only on first CSV chunk
          const lines = parsed.csv.split('\n');
          chunks.push(chunks.length === 0 ? parsed.csv : lines.slice(1).join('\n'));
        } else {
          textCount++;
          const txt = await f.text();
          if (txt.trim()) chunks.push(txt.trim());
        }
      }

      setStmtContent(chunks.join('\n'));
      if (pdfCount > 0) {
        // Our PDF parser always outputs negative=purchase, positive=credit/payment
        setInvertSign(true);
        setNotice(
          `Read ${pdfCount} PDF statement(s) privately on your device and extracted ${pdfTxTotal} transaction(s)! Review below and tap "Import Transactions".`
        );
      } else if (textCount > 0) {
        setNotice(`Loaded ${textCount} bank statement file(s). Tap "Import Transactions" below!`);
      }
    } catch (err) {
      setError((err as Error).message || 'Failed to read bank statement file.');
    } finally {
      setPdfReading(false);
      // Reset input so re-selecting the same file works cleanly
      e.target.value = '';
    }
  };

  const handleStatementImport = () =>
    runAction(async () => {
      const res = await api<{ imported: number; skippedDuplicates: number }>(
        '/connectors/statement/import',
        {
          method: 'POST',
          body: JSON.stringify({
            accountId: stmtAccountId,
            content: stmtContent,
            format: 'auto',
            invertSign,
          }),
        }
      );
      setStmtContent('');
      setNotice(
        `Imported ${res.imported} transaction(s) (${res.skippedDuplicates} duplicates skipped).`
      );
    });

  const handleDemoReset = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number; amazonOrders: number }>(
        '/connectors/demo/reset',
        { method: 'POST' }
      );
      setNotice(
        `Loaded sample data: ${res.accounts} accounts, ${res.transactions} transactions, ${res.amazonOrders} receipts.`
      );
    });

  const handleClearData = (mode: 'demo_only' | 'all') =>
    runAction(async () => {
      await api('/connectors/demo/clear', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      setShowClearModal(false);
      setNotice(
        mode === 'all'
          ? 'All financial data cleared! Your passphrase & settings are safe — add your first account below.'
          : 'Sample data cleared while keeping your own accounts intact.'
      );
    });

  // Advanced / Optional Live Sync actions
  const saveRelayUrl = () =>
    runAction(async () => {
      await api('/connectors/relay', {
        method: 'PUT',
        body: JSON.stringify({ relayUrl: relayUrl.trim() }),
      });
      setNotice(relayUrl.trim() ? 'Saved Relay URL.' : 'Cleared Relay URL.');
    });

  const handleSimpleFinClaim = () =>
    runAction(async () => {
      const res = await api<{ synced: { accounts: number; transactions: number } }>(
        '/connectors/simplefin/claim',
        {
          method: 'POST',
          body: JSON.stringify({ setupToken: sfinToken, label: sfinLabel }),
        }
      );
      setSfinToken('');
      setNotice(
        `Connected SimpleFIN! Synced ${res.synced.accounts} account(s) & ${res.synced.transactions} transaction(s) — refreshes automatically on reopen.`
      );
    });

  const handleSimpleFinSync = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number }>(
        '/connectors/simplefin/sync',
        { method: 'POST' }
      );
      setNotice(`Synced ${res.accounts} account(s), ${res.transactions} new transaction(s).`);
    });

  const savePlaid = () =>
    runAction(async () => {
      if (!plaidClientId.trim() || !plaidSecret.trim()) {
        throw new Error('Paste both your Plaid client_id and secret in the two boxes above first.');
      }
      await api('/connectors/plaid/config', {
        method: 'POST',
        body: JSON.stringify({
          env: plaidEnv,
          clientId: plaidClientId.trim(),
          secret: plaidSecret.trim(),
        }),
      });
      setPlaidClientId('');
      setPlaidSecret('');
      setNotice(
        `Saved Plaid (${plaidEnv}) keys! Now tap "3. Open Bank Login (Plaid Link)" right below.`
      );
    });

  const launchPlaidLink = () =>
    runAction(async () => {
      // Auto-save keys if the user typed them into the boxes and clicked Open Bank Login directly!
      if (plaidClientId.trim() && plaidSecret.trim()) {
        await api('/connectors/plaid/config', {
          method: 'POST',
          body: JSON.stringify({
            env: plaidEnv,
            clientId: plaidClientId.trim(),
            secret: plaidSecret.trim(),
          }),
        });
        setPlaidClientId('');
        setPlaidSecret('');
      } else if (!status?.plaid.configured) {
        throw new Error('Paste both your Plaid client_id and secret above first, then tap Open Bank Login.');
      }
      const { link_token } = await api<{ link_token: string }>('/connectors/plaid/link-token', {
        method: 'POST',
      });
      if (!window.Plaid) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
          s.onload = () => resolve();
          s.onerror = () => reject(new Error('Failed to load Plaid Link (check internet access).'));
          document.head.appendChild(s);
        });
      }
      const handler = window.Plaid!.create({
        token: link_token,
        onSuccess: async (publicToken, metadata) => {
          await runAction(async () => {
            const res = await api<{ synced: { accounts: number; transactions: number } }>(
              '/connectors/plaid/exchange',
              {
                method: 'POST',
                body: JSON.stringify({
                  publicToken,
                  institutionName: metadata?.institution?.name || 'Connected Bank',
                }),
              }
            );
            setNotice(
              `Connected ${metadata?.institution?.name || 'bank'}: synced ${res.synced.accounts} account(s) & ${res.synced.transactions} transaction(s).`
            );
          });
        },
        onExit: (err) => {
          if (err) {
            setError(`Bank login exited: ${err.display_message || err.error_message || 'Cancelled.'}`);
          }
        },
      });
      handler.open();
    });

  const handlePlaidSync = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number }>('/connectors/plaid/sync', {
        method: 'POST',
      });
      setNotice(`Synced ${res.accounts} account(s), ${res.transactions} new transaction(s).`);
    });

  const handleAutoSyncAll = () =>
    runAction(async () => {
      const res = await api<{
        connectedCount: number;
        accounts: number;
        transactions: number;
        errors?: string[];
      }>('/connectors/auto-sync', { method: 'POST' });
      if (res.connectedCount === 0) {
        setNotice('No live bank feeds linked yet.');
        return;
      }
      if (res.errors && res.errors.length > 0) setError(res.errors.join(' | '));
      setNotice(
        `Refreshed ${res.connectedCount} bank feed(s): ${res.accounts} account(s), ${res.transactions} new transaction(s).`
      );
    });

  const totalLiveConnections =
    (status?.simplefin.connections.length || 0) + (status?.plaid.connections.length || 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Add Your Accounts &amp; Spending</h2>
          <p className="page-subtitle">
            100% free, private, and works right on your phone — pick whichever way feels easiest to you.
          </p>
        </div>
        <div className="toolbar">
          {totalLiveConnections > 0 && (
            <button
              type="button"
              className="btn btn-emerald btn-sm"
              disabled={busy}
              onClick={handleAutoSyncAll}
            >
              <RefreshCw size={14} /> Refresh Connected Banks ({totalLiveConnections})
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => setShowClearModal(true)}
          >
            <Trash2 size={14} /> Clear Sample Data
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={handleDemoReset}>
            <Sparkles size={14} /> Sample Data
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* Simple 3-Way Chooser for Everyday Users */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <button
          type="button"
          onClick={() => setActiveMode('phone')}
          className="card"
          style={{
            textAlign: 'left',
            cursor: 'pointer',
            marginBottom: 0,
            borderColor: activeMode === 'phone' ? '#38bdf8' : undefined,
            background: activeMode === 'phone' ? 'rgba(56, 189, 248, 0.1)' : undefined,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Smartphone size={18} color="#38bdf8" />
            <span className="pill pill-credit">$0 Free</span>
          </div>
          <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>
            1. Apple Wallet &amp; Google Wallet
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.45 }}>
            Auto-sync every Apple Pay or Google Wallet tap for $0, or paste any bank text/email alert.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveMode('upload')}
          className="card"
          style={{
            textAlign: 'left',
            cursor: 'pointer',
            marginBottom: 0,
            borderColor: activeMode === 'upload' ? '#10b981' : undefined,
            background: activeMode === 'upload' ? 'rgba(16, 185, 129, 0.1)' : undefined,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <FileSpreadsheet size={18} color="#10b981" />
            <span className="pill pill-credit">$0 · Any Bank</span>
          </div>
          <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>
            2. Import Past Transactions (PDF / CSV)
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.45 }}>
            Upload monthly PDF statements or CSV/OFX files from Chase, Citi, BofA, Amex, Apple Card, Venmo, or any bank.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveMode('manual')}
          className="card"
          style={{
            textAlign: 'left',
            cursor: 'pointer',
            marginBottom: 0,
            borderColor: activeMode === 'manual' ? '#818cf8' : undefined,
            background: activeMode === 'manual' ? 'rgba(99, 102, 241, 0.12)' : undefined,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Wallet size={18} color="#818cf8" />
            <span className="pill pill-credit">$0 · 10 Seconds</span>
          </div>
          <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>
            3. Add Account, Card or Cash
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.45 }}>
            Add checking, credit cards, Cash on Hand, Cash Tips, Venmo, PayPal, or a mortgage.
          </p>
        </button>
      </div>

      {/* PANEL 1: Phone Auto-Log & Smart Paste */}
      {activeMode === 'phone' && (
        <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(56, 189, 248, 0.35)' }}>
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="card-title">
                <Smartphone size={16} color="#38bdf8" /> Apple Wallet, Google Wallet &amp; Bank Alert Auto-Sync ($0 Forever)
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
                Automatically logs every tap from Apple Wallet (iPhone) or Google Wallet (Android) — zero bank passwords or fees.
              </p>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={phoneTab === 'iphone' ? 'active' : ''}
                onClick={() => setPhoneTab('iphone')}
              >
                Apple Wallet (iPhone)
              </button>
              <button
                type="button"
                className={phoneTab === 'android' ? 'active' : ''}
                onClick={() => setPhoneTab('android')}
              >
                Google Wallet (Android)
              </button>
              <button
                type="button"
                className={phoneTab === 'paste' ? 'active' : ''}
                onClick={() => setPhoneTab('paste')}
              >
                Paste Bank Alert
              </button>
            </div>
          </div>

          {phoneTab === 'paste' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Copy any purchase text or email from your bank (e.g.,{' '}
                <code>You spent $42.18 at Trader Joe&apos;s on Chase ending in 4821</code>) and paste
                it here. Liquid Money fills in the store, amount, date, and card automatically.
              </p>
              <textarea
                className="textarea"
                rows={3}
                placeholder={'Paste a bank text/email alert or copied bank lines here...\nExample: You spent $18.45 at Starbucks on your Chase card ending in 4821'}
                value={smartText}
                onChange={(e) => setSmartText(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  className="select"
                  style={{ maxWidth: 260 }}
                  value={stmtAccountId}
                  onChange={(e) => setStmtAccountId(e.target.value)}
                >
                  <option value="">Auto-match card (or choose fallback)</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} {a.mask ? `••${a.mask}` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !smartText.trim()}
                  onClick={handleSmartPasteImport}
                >
                  <Sparkles size={14} /> Add Transaction
                </button>
              </div>
            </div>
          )}

          {phoneTab === 'iphone' && (() => {
            const base = `${window.location.origin}${window.location.pathname}`;
            const iosTemplate = `${base}?quick_tx=1&amount=[Amount]&merchant=[Merchant]&card=[Card or Pass]`;
            return (
              <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    marginBottom: 12,
                    fontSize: 12.5,
                  }}
                >
                  <strong>Important — New Purchases Only:</strong> Connecting <strong>Apple Wallet</strong>{' '}
                  automatically logs <strong>new purchases going forward</strong> (Apple does not let
                  web apps pull past Wallet history automatically).{' '}
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginLeft: 6, padding: '2px 8px', fontSize: 11.5 }}
                    onClick={() => setActiveMode('upload')}
                  >
                    Import Past Transactions →
                  </button>
                </div>
                <p style={{ color: 'var(--text-muted)', marginBottom: 10 }}>
                  Automatically logs every new Apple Pay purchase across <strong>ALL cards in your Apple Wallet</strong>{' '}
                  (Chase, Citi, Amex, BofA, Capital One, Apple Card &amp; debit cards):
                </p>
                <ol style={{ paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                  <li>Open Apple&apos;s built-in <strong>Shortcuts</strong> app → tap <strong>Automation</strong> → <strong>+</strong>.</li>
                  <li>Tap <strong>Transaction</strong> (Apple Pay) → select <strong>every card in your Apple Wallet</strong> → choose <strong>Run Immediately</strong>.</li>
                  <li>Add <strong>Open URLs</strong> and paste the link below (replace the bracketed words with Shortcuts&apos; <em>Amount</em>, <em>Merchant</em>, and <em>Card</em> buttons):</li>
                </ol>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
                  <code style={{ flex: '1 1 260px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                    {iosTemplate}
                  </code>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => copyTriggerUrl(iosTemplate, 'iPhone Apple Pay')}
                  >
                    Copy iPhone Link
                  </button>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                    <strong style={{ fontSize: 13 }}>How to Import Past Transactions for ALL Cards in Your Apple Wallet</strong>
                    <button type="button" className="btn btn-emerald btn-sm" onClick={() => setActiveMode('upload')}>
                      Go to Import Past Transactions →
                    </button>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 0, marginBottom: 6 }}>
                    Apple Wallet itself has <strong>no single &ldquo;Export All Cards&rdquo; button</strong> — for non-Apple cards,
                    Apple only previews recent taps while your bank holds the full history (Apple Pay taps + physical swipes + online orders).
                  </p>
                  <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', margin: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <li><strong>For every bank, credit &amp; debit card in your Apple Wallet (Chase, Citi, BofA, Capital One, Amex, Wells Fargo, Discover, etc.):</strong> Tap <strong>Go to Import Past Transactions</strong>, pick each card&apos;s bank for the direct download link, and export its CSV/OFX file.</li>
                    <li><strong>If you also have an Apple Card or Apple Cash in Wallet:</strong> Open iPhone <strong>Wallet</strong> → tap the card → <strong>Card Balance</strong> → pick a past month → <strong>Export Transactions → CSV</strong>.</li>
                    <li>In <strong>Tab 2 (Import Past Transactions)</strong>, select the matching account for each card, choose its downloaded file, and tap <strong>Import Transactions</strong> — store names are cleaned, categorized, and duplicates skipped automatically!</li>
                  </ol>
                </div>
              </div>
            );
          })()}

          {phoneTab === 'android' && (() => {
            const base = `${window.location.origin}${window.location.pathname}`;
            const androidTemplate = `${base}?quick_alert=[NotificationText]`;
            return (
              <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    marginBottom: 12,
                    fontSize: 12.5,
                  }}
                >
                  <strong>Important — New Purchases Only:</strong> Connecting <strong>Google Wallet / Android alerts</strong>{' '}
                  only logs <strong>new purchases going forward</strong> (Google does not provide an API
                  to pull past Wallet transactions automatically).{' '}
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginLeft: 6, padding: '2px 8px', fontSize: 11.5 }}
                    onClick={() => setActiveMode('upload')}
                  >
                    Import Past Transactions →
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10, marginBottom: 12 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 700, color: '#34d399', marginBottom: 4 }}>
                      Easiest: Share to Liquid Money
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0 }}>
                      Highlight any bank text or email → tap <strong>Share → Liquid Money</strong>.
                      Done — no extra apps needed!
                    </p>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 4 }}>
                      Automatic: Samsung Routines / MacroDroid
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0 }}>
                      When a Google Wallet or bank purchase notification arrives, have it open the
                      link below automatically:
                    </p>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
                  <code style={{ flex: '1 1 260px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                    {androidTemplate}
                  </code>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => copyTriggerUrl(androidTemplate, 'Android Auto-Log')}
                  >
                    Copy Android Link
                  </button>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                    <strong style={{ fontSize: 13 }}>Want Your Past Transactions Too? (4 Quick Steps)</strong>
                    <button type="button" className="btn btn-emerald btn-sm" onClick={() => setActiveMode('upload')}>
                      Go to Import Past Transactions →
                    </button>
                  </div>
                  <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', margin: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <li>Sign into your bank (Chase, Citi, BofA, Capital One, Amex, Wells Fargo, Venmo, or PayPal) using the quick links in <strong>Tab 2</strong>.</li>
                    <li>Open your checking or credit card → tap <strong>Download / Export Activity</strong> and choose <strong>CSV</strong> (or <strong>OFX/QFX</strong>) for the past months or year you want.</li>
                    <li>Come back to <strong>Tab 2 (Import Past Transactions)</strong> and select which account it belongs to.</li>
                    <li>Choose the downloaded file and tap <strong>Import Transactions</strong> — Liquid Money cleans merchant names, categorizes everything, and skips duplicates automatically!</li>
                  </ol>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* PANEL 2: Upload Bank Statement (CSV / OFX) */}
      {activeMode === 'upload' && (
        <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(16, 185, 129, 0.35)' }}>
          <div className="card-header">
            <div className="card-title">
              <Upload size={16} color="#10b981" /> Import Past Transactions (PDF Statements, CSV, OFX &amp; QFX)
              <span className="pill pill-credit">PDF Supported · Multi-File</span>
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            <strong>Works with monthly PDF statements straight from your bank app!</strong> Tap your bank,
            card, or wallet below for the direct link and clicks, or upload one or multiple <strong>.pdf / .csv / .ofx</strong>{' '}
            statements right below (100% private on your device):
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(138px, 1fr))',
              gap: 8,
              marginBottom: 12,
            }}
          >
            {POPULAR_BANKS.map((bank) => {
              const isSel = selectedDownloadBank === bank.name;
              return (
                <button
                  key={bank.name}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setSelectedDownloadBank(bank.name);
                    setInvertSign(bank.invertSign);
                  }}
                  style={{
                    justifyContent: 'flex-start',
                    padding: '8px 10px',
                    borderColor: isSel ? bank.color : undefined,
                    background: isSel ? 'rgba(99, 102, 241, 0.16)' : undefined,
                  }}
                >
                  <span className="account-dot" style={{ background: bank.color, flexShrink: 0 }} />
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>{bank.name}</span>
                </button>
              );
            })}
          </div>

          {(() => {
            const activeBank = POPULAR_BANKS.find((b) => b.name === selectedDownloadBank) || POPULAR_BANKS[0];
            return (
              <div
                style={{
                  padding: 13,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: `1px solid ${activeBank.color}`,
                  marginBottom: 16,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="account-dot" style={{ background: activeBank.color }} />
                    <strong style={{ fontSize: 14 }}>How to Download Your {activeBank.name} File</strong>
                  </div>
                  <a
                    href={activeBank.portalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-emerald btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    {activeBank.buttonLabel} <ExternalLink size={12} />
                  </a>
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.5 }}>
                  {activeBank.steps}
                </p>
              </div>
            );
          })()}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
            <div className="field" style={{ minWidth: 240 }}>
              <label>Which Account Is This For?</label>
              <select
                className="select"
                value={stmtAccountId}
                onChange={(e) => setStmtAccountId(e.target.value)}
              >
                {accounts.length === 0 && <option value="">Add an account first (Tab 3)</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.mask ? `(••${a.mask})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>Choose Bank Files (.pdf / .csv / .ofx / .qfx — multiple allowed!)</label>
              <input
                type="file"
                accept=".pdf,.csv,.ofx,.qfx,.txt,application/pdf"
                multiple
                disabled={pdfReading}
                onChange={handleStatementFile}
              />
              {pdfReading && (
                <div style={{ fontSize: 12, color: '#38bdf8', marginTop: 4 }}>
                  Reading PDF statement(s) privately on your device...
                </div>
              )}
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, marginTop: 18 }}>
              <input
                type="checkbox"
                checked={invertSign}
                onChange={(e) => setInvertSign(e.target.checked)}
              />
              Negative amounts are purchases (standard for most banks)
            </label>
          </div>

          <textarea
            className="textarea"
            rows={4}
            placeholder="Upload PDF/CSV/OFX files above (extracted rows appear here to preview), or paste CSV rows directly..."
            value={stmtContent}
            onChange={(e) => setStmtContent(e.target.value)}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={busy || pdfReading || !stmtContent.trim() || !stmtAccountId}
              onClick={handleStatementImport}
            >
              <Upload size={14} /> {busy ? 'Importing...' : 'Import Transactions'}
            </button>
          </div>
        </div>
      )}

      {/* PANEL 3: Add Any Account, Credit Card, or Cash */}
      {activeMode === 'manual' && (
        <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(99, 102, 241, 0.35)' }}>
          <div className="card-header">
            <div className="card-title">
              <Plus size={16} color="#818cf8" /> Add Any Account, Card, Cash, or Loan
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            Tap a quick preset below or type your own — takes 10 seconds.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {SERVICE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-sm"
                style={{
                  fontSize: 12,
                  borderColor: manualAcct.name === p.name ? p.color : undefined,
                }}
                onClick={() =>
                  setManualAcct((prev) => ({
                    ...prev,
                    name: p.name,
                    institution: p.inst,
                    type: p.type,
                    subtype: p.subtype,
                    color: p.color,
                  }))
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleAddManualAccount} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="form-grid">
              <div className="field">
                <label>Account Name</label>
                <input
                  className="input"
                  placeholder="e.g., Chase Checking or Sapphire Card"
                  value={manualAcct.name}
                  onChange={(e) => setManualAcct({ ...manualAcct, name: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>Bank / Service</label>
                <input
                  className="input"
                  placeholder="e.g., Chase, Venmo, Physical Cash"
                  value={manualAcct.institution}
                  onChange={(e) => setManualAcct({ ...manualAcct, institution: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Account Type</label>
                <select
                  className="select"
                  value={manualAcct.type}
                  onChange={(e) => setManualAcct({ ...manualAcct, type: e.target.value })}
                >
                  <option value="depository">Checking / Savings / Venmo / PayPal</option>
                  <option value="credit">Credit Card</option>
                  <option value="cash">Cash on Hand / Wallet / Tips</option>
                  <option value="loan">Mortgage / Auto / BNPL Loan</option>
                  <option value="investment">Brokerage / Stocks</option>
                  <option value="retirement">401(k) / IRA / HSA</option>
                  <option value="crypto">Crypto / Metals</option>
                  <option value="property">Home / Vehicle</option>
                  <option value="other_asset">Gift Card / Other Asset</option>
                </select>
              </div>
              <div className="field">
                <label>Current Balance ($)</label>
                <input
                  type="number"
                  step="0.01"
                  className="input mono"
                  placeholder="0.00"
                  value={manualAcct.balance}
                  onChange={(e) => setManualAcct({ ...manualAcct, balance: e.target.value })}
                  required
                />
              </div>
            </div>

            {(manualAcct.type === 'credit' || manualAcct.type === 'loan') && (
              <div className="form-grid">
                <div className="field">
                  <label>Credit Limit (optional)</label>
                  <input
                    type="number"
                    className="input mono"
                    placeholder="e.g., 10000"
                    value={manualAcct.credit_limit}
                    onChange={(e) => setManualAcct({ ...manualAcct, credit_limit: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>APR % &amp; Last 4 Digits (optional)</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="number"
                      step="0.01"
                      className="input mono"
                      style={{ flex: 1 }}
                      placeholder="APR %"
                      value={manualAcct.apr}
                      onChange={(e) => setManualAcct({ ...manualAcct, apr: e.target.value })}
                    />
                    <input
                      className="input mono"
                      style={{ width: 82 }}
                      maxLength={4}
                      placeholder="Last 4"
                      value={manualAcct.mask}
                      onChange={(e) => setManualAcct({ ...manualAcct, mask: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Plus size={14} /> Add Account
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Shopping Receipts Shortcut */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
          <div className="card-title">
            <ShoppingBag size={16} color="#f59e0b" /> Amazon, Target, Costco, Walmart &amp; Home Depot Receipts
          </div>
          {onNavigate && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('receipts')}>
              Upload Receipts →
            </button>
          )}
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10 }}>
          Go straight to your order history below to download/export itemized purchases, then upload them in <strong>Receipts</strong>:
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {SHOPPING_LINKS.map((s) => (
            <a
              key={s.name}
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              {s.name} <ExternalLink size={11} />
            </a>
          ))}
        </div>
      </div>

      {/* Collapsible Advanced / Optional Live Bank Sync Drawer (Hidden by Default!) */}
      <div className="card" style={{ opacity: showAdvanced ? 1 : 0.88 }}>
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'none',
            border: 'none',
            color: 'inherit',
            cursor: 'pointer',
            padding: 0,
            textAlign: 'left',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {showAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              Advanced: Optional Automatic Bank Feed (SimpleFIN / Developer Plaid)
            </span>
          </div>
          <span className="pill pill-fuzzy">
            {totalLiveConnections > 0 ? `${totalLiveConnections} Connected` : 'Optional'}
          </span>
        </button>

        {showAdvanced && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {notice && <div className="alert-banner alert-success" style={{ marginBottom: 0 }}>{notice}</div>}
            {error && <div className="alert-banner alert-error" style={{ marginBottom: 0 }}>{error}</div>}
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.5 }}>
              Want automatic bank feeds that stay connected and refresh every time you reopen the
              app? Follow the simple numbered steps below.
            </p>

            {/* Step 0 (Phone/Serverless PWA Only): Free 1-Minute Relay */}
            {status?.staticPwaMode && (
              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: `1px solid ${status.relayUrl ? 'rgba(16, 185, 129, 0.5)' : 'rgba(99, 102, 241, 0.45)'}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <strong style={{ fontSize: 13.5 }}>
                    Step 0 (Required on Phones Only): Free 1-Minute Relay ($0/mo)
                  </strong>
                  <span className={`pill ${status.relayUrl ? 'pill-credit' : 'pill-fuzzy'}`}>
                    {status.relayUrl ? 'Relay Saved ✓' : 'Needed Before SimpleFIN / Plaid'}
                  </span>
                </div>
                <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10, lineHeight: 1.45 }}>
                  <li>
                    Create a free Cloudflare account at{' '}
                    <a href="https://dash.cloudflare.com/" target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8' }}>
                      dash.cloudflare.com
                    </a>{' '}
                    → click <strong>Workers &amp; Pages → Create Worker</strong>.
                  </li>
                  <li>
                    Copy-paste the short relay script from{' '}
                    <a
                      href="https://github.com/patrickchristianandrews/liquid-money/blob/main/cloudflare-worker/bank-relay.js"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#38bdf8' }}
                    >
                      bank-relay.js on GitHub
                    </a>{' '}
                    → click <strong>Deploy</strong> → copy your <code>https://...workers.dev</code> URL.
                  </li>
                  <li>Paste that URL below and tap <strong>Save Relay URL</strong> (it stores zero data and is $0/mo).</li>
                </ol>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="https://liquid-money-relay.<your-name>.workers.dev"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                  />
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveRelayUrl}>
                    Save Relay URL
                  </button>
                </div>
              </div>
            )}

            {/* Option A: SimpleFIN (Consumer-friendly 1-code bridge) */}
            <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Link2 size={15} color="#10b981" /> Option A: SimpleFIN Bridge ($1.50/mo · Easiest 1-Code Setup)
                </strong>
                {status && status.simplefin.connections.length > 0 && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={handleSimpleFinSync}>
                    <RefreshCw size={13} /> Sync Now
                  </button>
                )}
              </div>
              <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10, lineHeight: 1.45 }}>
                <li>Tap <strong>1. Add Banks on SimpleFIN</strong> and sign into your banks directly on SimpleFIN&apos;s site.</li>
                <li>Tap <strong>2. Copy Setup Token</strong> to generate your one-time link code.</li>
                <li>Paste that code below and tap <strong>Connect SimpleFIN</strong> — your banks stay synced automatically!</li>
              </ol>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <a
                  href="https://beta-bridge.simplefin.org/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  1. Add Banks on SimpleFIN <ExternalLink size={12} />
                </a>
                <a
                  href="https://beta-bridge.simplefin.org/simplefin/create"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  2. Copy Setup Token <ExternalLink size={12} />
                </a>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <input
                  className="input mono"
                  style={{ flex: '1 1 240px' }}
                  placeholder="3. Paste SimpleFIN Setup Token here..."
                  value={sfinToken}
                  onChange={(e) => setSfinToken(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-emerald btn-sm"
                  disabled={busy || !sfinToken.trim()}
                  onClick={handleSimpleFinClaim}
                >
                  <Shield size={13} /> Connect SimpleFIN
                </button>
              </div>
              {status && status.simplefin.connections.length > 0 && (
                <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {status.simplefin.connections.map((c) => (
                    <span key={c.id} className="pill pill-credit">
                      <CheckCircle2 size={11} /> {c.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Option B: Plaid Link ($0 Free Trial up to 10 Live Banks) */}
            <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Link2 size={15} color="#818cf8" /> Option B: Plaid Link ($0 Free Trial · Up to 10 Live Banks)
                  {status?.plaid.configured && (
                    <span className="pill pill-credit">
                      <CheckCircle2 size={11} /> Keys Saved ({status.plaid.env} · {status.plaid.clientIdPreview})
                    </span>
                  )}
                </strong>
                {status && status.plaid.connections.length > 0 && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={handlePlaidSync}>
                    <RefreshCw size={13} /> Sync Plaid
                  </button>
                )}
              </div>
              <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10, lineHeight: 1.45 }}>
                <li>
                  Sign up at{' '}
                  <a href="https://dashboard.plaid.com/signup" target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8' }}>
                    dashboard.plaid.com/signup
                  </a>{' '}
                  and choose the <strong>Free Trial ($0/mo)</strong>. <em>(You do NOT add banks on Plaid&apos;s website — only copy your 2 keys there!)</em>
                </li>
                <li>
                  Open <strong>Plaid Keys Portal</strong> below → copy your <code>client_id</code> and{' '}
                  <code>Production</code> secret (or <code>Sandbox</code> secret to test) → paste both below and tap <strong>Save Keys</strong>.
                </li>
                <li>
                  Tap the green <strong>Open Bank Login (Plaid Link)</strong> button <strong>right here</strong> — that opens Chase, Citi, BofA, Capital One, Amex, Wells Fargo, etc. to sign in and add your accounts!
                </li>
              </ol>
              <div className="form-grid" style={{ marginBottom: 8 }}>
                <select
                  className="select"
                  value={plaidEnv}
                  onChange={(e) => setPlaidEnv(e.target.value as 'sandbox' | 'production')}
                >
                  <option value="production">Production ($0 Free Trial — Up to 10 Live Banks)</option>
                  <option value="sandbox">Sandbox ($0 Free — Test Banks)</option>
                </select>
                <input
                  className="input mono"
                  placeholder={status?.plaid.clientIdPreview || 'Paste Plaid client_id'}
                  value={plaidClientId}
                  onChange={(e) => setPlaidClientId(e.target.value)}
                />
                <input
                  type="password"
                  className="input mono"
                  placeholder="Paste Plaid secret"
                  value={plaidSecret}
                  onChange={(e) => setPlaidSecret(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <a
                  href="https://dashboard.plaid.com/developers/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  1. Open Plaid Keys Portal <ExternalLink size={12} />
                </a>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={savePlaid}
                >
                  {busy ? 'Saving...' : '2. Save Keys'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-emerald"
                  disabled={busy}
                  onClick={launchPlaidLink}
                >
                  {busy ? 'Opening Bank Login...' : '3. Open Bank Login (Plaid Link)'}
                </button>
              </div>
              {error && (
                <div className="alert-banner alert-error" style={{ marginTop: 10, marginBottom: 0 }}>
                  {error}
                </div>
              )}
              {notice && (
                <div className="alert-banner alert-success" style={{ marginTop: 10, marginBottom: 0 }}>
                  {notice}
                </div>
              )}
              {status && status.plaid.connections.length > 0 && (
                <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {status.plaid.connections.map((c) => (
                    <span key={c.id} className="pill pill-credit">
                      <CheckCircle2 size={11} /> {c.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Clear Sample / Start Fresh Confirmation Modal */}
      {showClearModal && (
        <div className="modal-backdrop" onClick={() => setShowClearModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
              Clear Sample Data &amp; Start Fresh
            </h3>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
              Your passphrase, passkeys, and settings stay intact.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ justifyContent: 'space-between', padding: '12px 14px' }}
                disabled={busy}
                onClick={() => handleClearData('demo_only')}
              >
                <span style={{ textAlign: 'left' }}>
                  <strong>Clear Sample Data Only</strong>
                  <span style={{ display: 'block', fontSize: 11.5, opacity: 0.85 }}>
                    Removes example accounts &amp; transactions; keeps anything you added.
                  </span>
                </span>
                <Trash2 size={16} />
              </button>

              <button
                type="button"
                className="btn btn-danger"
                style={{ justifyContent: 'space-between', padding: '12px 14px' }}
                disabled={busy}
                onClick={() => handleClearData('all')}
              >
                <span style={{ textAlign: 'left' }}>
                  <strong>Wipe All Records (100% Blank Slate)</strong>
                  <span style={{ display: 'block', fontSize: 11.5, opacity: 0.85 }}>
                    Removes every account, transaction, receipt &amp; budget so you can start completely fresh.
                  </span>
                </span>
                <Trash2 size={16} />
              </button>

              <button
                type="button"
                className="btn"
                style={{ justifyContent: 'center', marginTop: 4 }}
                onClick={() => setShowClearModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

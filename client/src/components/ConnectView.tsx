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
} from 'lucide-react';
import { api } from '../api';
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
    TellerConnect?: {
      setup: (opts: {
        applicationId: string;
        environment?: 'sandbox' | 'development' | 'production';
        products?: string[];
        onSuccess: (auth: {
          accessToken: string;
          enrollment?: { id?: string; institution?: { name?: string } };
        }) => void;
        onExit?: () => void;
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
  teller?: {
    configured: boolean;
    applicationId: string | null;
    env: 'sandbox' | 'development' | 'production';
    hasCert: boolean;
    connections: Array<{ id: string; label: string; updated_at: string }>;
  };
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

  // Teller ($0 Free — 100 Live U.S. Bank Connections) form
  const [tellerAppId, setTellerAppId] = useState('');
  const [tellerEnv, setTellerEnv] = useState<'development' | 'sandbox' | 'production'>('development');
  const [tellerCertPem, setTellerCertPem] = useState('');
  const [tellerKeyPem, setTellerKeyPem] = useState('');

  // Plaid form
  const [plaidEnv, setPlaidEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [plaidClientId, setPlaidClientId] = useState('');
  const [plaidSecret, setPlaidSecret] = useState('');

  // SimpleFIN form
  const [sfinToken, setSfinToken] = useState('');
  const [sfinLabel, setSfinLabel] = useState('My Personal Banks');
  const [relayUrl, setRelayUrl] = useState('');
  const [selectedBank, setSelectedBank] = useState<{
    name: string;
    portalUrl: string;
    color: string;
    supportsAutoSync: boolean;
  } | null>(null);

  const POPULAR_BANKS = [
    { name: 'Chase', portalUrl: 'https://secure.chase.com/', color: '#2563eb', supportsAutoSync: true },
    { name: 'Citi', portalUrl: 'https://online.citi.com/', color: '#0284c7', supportsAutoSync: true },
    { name: 'Bank of America', portalUrl: 'https://www.bankofamerica.com/', color: '#dc2626', supportsAutoSync: true },
    { name: 'Capital One', portalUrl: 'https://myaccounts.capitalone.com/', color: '#0f766e', supportsAutoSync: true },
    { name: 'American Express', portalUrl: 'https://www.americanexpress.com/en-us/account/login', color: '#0ea5e9', supportsAutoSync: true },
    { name: 'Wells Fargo', portalUrl: 'https://connect.secure.wellsfargo.com/', color: '#d97706', supportsAutoSync: true },
    { name: 'Discover', portalUrl: 'https://portal.discover.com/', color: '#ea580c', supportsAutoSync: true },
    { name: 'Fidelity', portalUrl: 'https://www.fidelity.com/', color: '#16a34a', supportsAutoSync: true },
    { name: 'PayPal', portalUrl: 'https://www.paypal.com/myaccount/statements/', color: '#3b82f6', supportsAutoSync: true },
    { name: 'Venmo', portalUrl: 'https://account.venmo.com/statement', color: '#06b6d4', supportsAutoSync: true },
    { name: 'Cash App', portalUrl: 'https://cash.app/account/activity', color: '#22c55e', supportsAutoSync: false },
    { name: 'Affirm', portalUrl: 'https://www.affirm.com/dashboard', color: '#6366f1', supportsAutoSync: false },
  ];

  // Non-Plaid / Manual Account form right inside Connect Accounts!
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

  const SERVICE_PRESETS = [
    { label: 'PayPal', name: 'PayPal Balance', inst: 'PayPal', type: 'depository', subtype: 'p2p', color: '#3b82f6' },
    { label: 'Venmo', name: 'Venmo Balance', inst: 'Venmo', type: 'depository', subtype: 'p2p', color: '#06b6d4' },
    { label: 'Cash App', name: 'Cash App Balance', inst: 'Cash App', type: 'depository', subtype: 'p2p', color: '#22c55e' },
    { label: 'Apple Cash', name: 'Apple Cash', inst: 'Apple', type: 'depository', subtype: 'p2p', color: '#94a3b8' },
    { label: 'Affirm (BNPL)', name: 'Affirm Installments', inst: 'Affirm', type: 'loan', subtype: 'bnpl', color: '#6366f1' },
    { label: 'Klarna', name: 'Klarna Pay-Over-Time', inst: 'Klarna', type: 'loan', subtype: 'bnpl', color: '#ec4899' },
    { label: 'Afterpay', name: 'Afterpay Installments', inst: 'Afterpay', type: 'loan', subtype: 'bnpl', color: '#14b8a6' },
    { label: 'PayPal Credit', name: 'PayPal Credit', inst: 'PayPal', type: 'credit', subtype: 'credit card', color: '#2563eb' },
    { label: 'Cash / Wallet', name: 'Cash on Hand', inst: 'Physical Cash', type: 'cash', subtype: 'cash', color: '#10b981' },
    { label: 'Misc Asset', name: '', inst: 'External Asset', type: 'other_asset', subtype: 'misc', color: '#f59e0b' },
  ];

  // Statement import & Free Smart Paste / Phone Auto-Capture
  const [stmtAccountId, setStmtAccountId] = useState(accounts[0]?.id || '');
  const [stmtContent, setStmtContent] = useState('');
  const [invertSign, setInvertSign] = useState(true);
  const [smartText, setSmartText] = useState('');
  const [autoCaptureTab, setAutoCaptureTab] = useState<'paste' | 'iphone' | 'android'>('paste');

  const load = useCallback(async () => {
    const res = await api<ConnectorStatus>('/connectors/status');
    setStatus(res);
    if (res.relayUrl !== undefined) setRelayUrl(res.relayUrl);
    if (res.teller?.applicationId) setTellerAppId(res.teller.applicationId);
    if (res.teller?.env) setTellerEnv(res.teller.env);
  }, []);

  const saveTeller = () =>
    runAction(async () => {
      await api('/connectors/teller/config', {
        method: 'POST',
        body: JSON.stringify({
          applicationId: tellerAppId.trim(),
          environment: tellerEnv,
          certPem: tellerCertPem.trim() || undefined,
          keyPem: tellerKeyPem.trim() || undefined,
        }),
      });
      setTellerCertPem('');
      setTellerKeyPem('');
      setNotice(
        `Saved Teller (${tellerEnv}) configuration! Click "Connect Bank via Teller" to sign in for $0/mo.`
      );
    });

  const launchTellerConnect = () =>
    runAction(async () => {
      const appId = status?.teller?.applicationId || tellerAppId.trim();
      if (!appId) {
        throw new Error('Enter and save your free Teller Application ID (from teller.io) below first.');
      }
      if (!window.TellerConnect) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.teller.io/connect/connect.js';
          s.onload = () => resolve();
          s.onerror = () => reject(new Error('Failed to load Teller Connect SDK (check internet access).'));
          document.head.appendChild(s);
        });
      }
      const envToUse = status?.teller?.env || tellerEnv;
      const tc = window.TellerConnect!.setup({
        applicationId: appId,
        environment: envToUse,
        products: ['balance', 'transactions'],
        onSuccess: async (auth) => {
          await runAction(async () => {
            const instName = auth.enrollment?.institution?.name || 'Teller Bank';
            const res = await api<{ synced: { accounts: number; transactions: number } }>(
              '/connectors/teller/enroll',
              {
                method: 'POST',
                body: JSON.stringify({
                  accessToken: auth.accessToken,
                  enrollmentId: auth.enrollment?.id,
                  institutionName: instName,
                }),
              }
            );
            setNotice(
              `Connected ${instName} via Teller ($0 free)! Synced ${res.synced.accounts} account(s) & ${res.synced.transactions} transaction(s) — stays connected and auto-refreshes on reopen.`
            );
          });
        },
        onExit: () => {
          // user closed Teller modal
        },
      });
      tc.open();
    });

  const handleTellerSync = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number }>('/connectors/teller/sync', {
        method: 'POST',
      });
      setNotice(`Teller sync complete: ${res.accounts} account(s), ${res.transactions} new transaction(s).`);
    });

  const saveRelayUrl = () =>
    runAction(async () => {
      await api('/connectors/relay', {
        method: 'PUT',
        body: JSON.stringify({ relayUrl: relayUrl.trim() }),
      });
      setNotice(
        relayUrl.trim()
          ? 'Saved Bank-Sync Relay URL — SimpleFIN & Plaid live bank logins are now enabled from your phone!'
          : 'Cleared Bank-Sync Relay URL.'
      );
    });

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
      setNotice(
        `Added non-Plaid account "${manualAcct.name}". You can now import CSV/OFX statements into it below or add transactions manually!`
      );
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

  const savePlaid = () =>
    runAction(async () => {
      await api('/connectors/plaid/config', {
        method: 'POST',
        body: JSON.stringify({ env: plaidEnv, clientId: plaidClientId, secret: plaidSecret }),
      });
      setPlaidClientId('');
      setPlaidSecret('');
      setNotice(`Encrypted Plaid (${plaidEnv}) credentials saved in your local vault.`);
    });

  const launchPlaidLink = () =>
    runAction(async () => {
      const { link_token } = await api<{ link_token: string }>('/connectors/plaid/link-token', {
        method: 'POST',
      });
      if (!window.Plaid) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
          s.onload = () => resolve();
          s.onerror = () => reject(new Error('Failed to load Plaid Link script (check internet access).'));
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
              `Connected ${metadata?.institution?.name || 'institution'}: synced ${res.synced.accounts} accounts & ${res.synced.transactions} transactions.`
            );
          });
        },
        onExit: (err) => {
          if (err) {
            setError(`Plaid Link exited: ${err.display_message || err.error_message || 'Connection cancelled.'}`);
          }
        },
      });
      handler.open();
    });

  const handlePlaidSandboxQuickLink = () =>
    runAction(async () => {
      const res = await api<{ synced: { accounts: number; transactions: number } }>(
        '/connectors/plaid/sandbox-quick-link',
        { method: 'POST' }
      );
      setNotice(
        `Linked Plaid Sandbox bank: synced ${res.synced.accounts} accounts & ${res.synced.transactions} transactions.`
      );
    });

  const handlePlaidSync = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number }>('/connectors/plaid/sync', {
        method: 'POST',
      });
      setNotice(`Plaid sync complete: ${res.accounts} accounts, ${res.transactions} transactions.`);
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
        `SimpleFIN Bridge connected! Synced ${res.synced.accounts} accounts & ${res.synced.transactions} transactions.`
      );
    });

  const handleSimpleFinSync = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number }>(
        '/connectors/simplefin/sync',
        { method: 'POST' }
      );
      setNotice(`SimpleFIN sync complete: ${res.accounts} accounts, ${res.transactions} transactions.`);
    });

  const handleStatementFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => setStmtContent(String(reader.result || ''));
    reader.readAsText(f);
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
        `Auto-imported ${res.imported} transaction(s) (${res.skippedDuplicates} duplicates skipped)${preview ? `: ${preview}` : ''}.`
      );
    });

  const copyTriggerUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice(`Copied ${label} URL to clipboard!`);
    } catch {
      setNotice(`Copy this URL: ${url}`);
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
        `Imported ${res.imported} statement transactions (${res.skippedDuplicates} duplicates skipped).`
      );
    });

  const handleDemoReset = () =>
    runAction(async () => {
      const res = await api<{ accounts: number; transactions: number; amazonOrders: number }>(
        '/connectors/demo/reset',
        { method: 'POST' }
      );
      setNotice(
        `Loaded fresh demo dataset: ${res.accounts} accounts, ${res.transactions} transactions, ${res.amazonOrders} receipts.`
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
          ? 'All financial data cleared! Your vault passphrase & encrypted API keys are preserved — add your first account below.'
          : 'Sample demo data cleared while keeping your own accounts intact.'
      );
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
        setNotice('No live bank connections yet — tap any bank below to auto-connect!');
        return;
      }
      if (res.errors && res.errors.length > 0) {
        setError(res.errors.join(' | '));
      }
      setNotice(
        `Refreshed ${res.connectedCount} persistent bank connection(s): ${res.accounts} account(s), ${res.transactions} new transaction(s).`
      );
    });

  const handleBankTileClick = (bank: {
    name: string;
    portalUrl: string;
    color: string;
    supportsAutoSync: boolean;
  }) => {
    setSelectedBank(bank);
    setSfinLabel(`${bank.name} & Linked Banks`);
    setError(null);
    setNotice(null);
  };

  const jumpToSection = (sectionId: string, captureTab?: 'paste' | 'iphone' | 'android') => {
    if (captureTab) setAutoCaptureTab(captureTab);
    window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Connect Accounts &amp; Auto-Sync</h2>
          <p className="page-subtitle">
            Every way to connect your banks, cards, cash &amp; shopping — choose $0 free live bank
            login (Teller), automatic phone tap/alert capture, smart paste, CSV/OFX, SimpleFIN, or Plaid.
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => setShowClearModal(true)}
          >
            <Trash2 size={14} /> Clear Sample / Start Fresh
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={handleDemoReset}>
            <Sparkles size={14} /> Load Sample Data
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* All Ways to Connect — Simple Visual Picker for Every User */}
      <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(99, 102, 241, 0.35)' }}>
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <div className="card-title">
              <Sparkles size={16} color="#818cf8" /> All 7 Ways to Connect Your Accounts — Pick What&apos;s Easiest for You
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
              Tap any option below to jump straight to it. You can mix and match as many methods as you like.
            </p>
          </div>
          <span className="pill pill-credit">5 Options Are $0/mo Free</span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(235px, 1fr))',
            gap: 10,
          }}
        >
          {[
            {
              title: '1. Teller Connect (Live Bank Login)',
              cost: '$0/mo Free',
              costClass: 'pill-credit',
              badge: 'Stays Connected · Auto-Refreshes',
              desc: 'Sign into Chase, Citi, BofA, Capital One, Amex & Wells Fargo once (up to 100 live U.S. banks free). Auto-refreshes on reopen.',
              cta: 'Set Up Teller ($0) →',
              onClick: () => jumpToSection('sec-teller'),
            },
            {
              title: '2. iPhone Apple Pay Auto-Log',
              cost: '$0/mo Forever',
              costClass: 'pill-credit',
              badge: 'Auto Every Tap · Zero Server',
              desc: 'Built-in iPhone Shortcuts logs every Apple Pay tap automatically across all your cards with zero monthly fee.',
              cta: 'Set Up iPhone Auto-Log →',
              onClick: () => jumpToSection('sec-free-capture', 'iphone'),
            },
            {
              title: '3. Android Share & Alert Auto-Log',
              cost: '$0/mo Forever',
              costClass: 'pill-credit',
              badge: 'Auto on Bank Alerts / Share',
              desc: 'Share any bank SMS/email directly to Liquid Money, or auto-capture Google Wallet & bank push alerts via Samsung Routines / MacroDroid.',
              cta: 'Set Up Android Auto-Log →',
              onClick: () => jumpToSection('sec-free-capture', 'android'),
            },
            {
              title: '4. Smart Paste Bank Alerts',
              cost: '$0/mo Forever',
              costClass: 'pill-credit',
              badge: 'Instant · Zero Setup',
              desc: 'Copy-paste any bank text alert, email receipt, or activity lines — auto-detects merchant, amount, date & card.',
              cta: 'Open Smart Paste →',
              onClick: () => jumpToSection('sec-free-capture', 'paste'),
            },
            {
              title: '5. Bank Statements (CSV / OFX)',
              cost: '$0/mo Forever',
              costClass: 'pill-credit',
              badge: '100% of Banks & PayPal/Venmo',
              desc: 'Works offline with every U.S. bank, credit union, Apple Card, PayPal, Venmo, Cash App, Affirm & Amazon/Target receipts.',
              cta: 'Import CSV / OFX →',
              onClick: () => jumpToSection('sec-csv'),
            },
            {
              title: '6. SimpleFIN Bridge (16,000+ Banks)',
              cost: '$1.50/mo Optional',
              costClass: 'pill-fuzzy',
              badge: '1-Token Setup · Auto-Refreshes',
              desc: 'Simplest setup for 16,000+ U.S./Canadian banks & brokerages via MX — paste one token and it stays synced forever.',
              cta: 'Connect SimpleFIN →',
              onClick: () => jumpToSection('sec-simplefin'),
            },
            {
              title: '7. Plaid Link & Manual / Cash Tips',
              cost: 'Plaid / $0 Cash',
              costClass: 'pill-fuzzy',
              badge: 'Official OAuth + Cash/Assets',
              desc: 'Use official Plaid Link (with real APRs & credit limits) or add Cash on Hand, Cash Tips, mortgages, crypto & BNPL directly.',
              cta: 'Plaid or Add Account →',
              onClick: () => jumpToSection('sec-manual'),
            },
          ].map((opt) => (
            <button
              key={opt.title}
              type="button"
              onClick={opt.onClick}
              style={{
                textAlign: 'left',
                padding: 12,
                borderRadius: 11,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                color: 'inherit',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                  <strong style={{ fontSize: 13 }}>{opt.title}</strong>
                  <span className={`pill ${opt.costClass}`} style={{ fontSize: 10.5 }}>
                    {opt.cost}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#38bdf8', fontWeight: 600, marginBottom: 5 }}>
                  {opt.badge}
                </div>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.45, margin: 0 }}>
                  {opt.desc}
                </p>
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#818cf8', marginTop: 4 }}>
                {opt.cta}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Tap-to-Auto-Connect Popular Banks & Services (Persistent Login + Auto-Refresh on Reopen) */}
      <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(16, 185, 129, 0.35)' }}>
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="card-title">
              <Link2 size={16} color="#10b981" /> Auto-Connect Your Bank (Log In Once · Auto-Refreshes on Reopen)
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
              Tap any bank below to connect it automatically. Once linked, your encrypted connection
              stays saved and automatically refreshes balances &amp; new transactions every time you reopen Liquid Money.
            </p>
          </div>
          {status &&
            (status.teller?.connections.length || 0) +
              status.plaid.connections.length +
              status.simplefin.connections.length >
              0 && (
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                disabled={busy}
                onClick={handleAutoSyncAll}
              >
                <RefreshCw size={13} /> Refresh All Connected Banks (
                {(status.teller?.connections.length || 0) +
                  status.plaid.connections.length +
                  status.simplefin.connections.length}
                )
              </button>
            )}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))',
            gap: 8,
            marginBottom: selectedBank ? 14 : 4,
          }}
        >
          {POPULAR_BANKS.map((bank) => {
            const isSel = selectedBank?.name === bank.name;
            return (
              <button
                key={bank.name}
                type="button"
                className="btn btn-sm"
                onClick={() => handleBankTileClick(bank)}
                style={{
                  justifyContent: 'flex-start',
                  padding: '9px 11px',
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

        {selectedBank && (
          <div
            style={{
              padding: 14,
              borderRadius: 11,
              background: 'var(--bg-subtle)',
              border: `1px solid ${selectedBank.color}`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="account-dot" style={{ background: selectedBank.color }} />
                <strong style={{ fontSize: 14 }}>Auto-Connect {selectedBank.name}</strong>
                <span className="pill pill-credit">Stays Connected · Auto-Refreshes</span>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedBank(null)}>
                Close
              </button>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
              Sign in once through an authorized open-banking link so your encrypted read-only
              connection stays active and refreshes automatically every time you reopen Liquid Money:
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {status?.teller?.configured ? (
                <button
                  type="button"
                  className="btn btn-emerald btn-sm"
                  disabled={busy}
                  onClick={launchTellerConnect}
                >
                  <Link2 size={13} /> Sign in to {selectedBank.name} Free via Teller ($0/mo)
                </button>
              ) : (
                <a
                  href="https://teller.io/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-emerald btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <Link2 size={13} /> Connect {selectedBank.name} Free via Teller ($0/mo · 100 Live Banks) <ExternalLink size={12} />
                </a>
              )}
              {status?.plaid.configured && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={launchPlaidLink}
                >
                  <Link2 size={13} /> Sign in to {selectedBank.name} via Plaid Link
                </button>
              )}
              <a
                href="https://beta-bridge.simplefin.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                SimpleFIN Bridge <ExternalLink size={12} />
              </a>
              <a
                href={selectedBank.portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                Or Open {selectedBank.name} for CSV/OFX <ExternalLink size={12} />
              </a>
            </div>
            {!status?.teller?.configured && !status?.plaid.configured && (
              <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 8 }}>
                Tip: Enter your free Teller Application ID in the <strong>Teller Connect ($0 Free)</strong>{' '}
                card below to sign into {selectedBank.name} right inside Liquid Money for $0/mo — it stays
                connected permanently and refreshes automatically every time you reopen the app!
              </div>
            )}
          </div>
        )}
      </div>

      {/* 100% Free Forever ($0/mo) Phone Auto-Capture (iPhone + Android) & Smart Bank Alert Paste */}
      <div id="sec-free-capture" className="card" style={{ marginBottom: 16, borderColor: 'rgba(56, 189, 248, 0.35)' }}>
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="card-title">
              <Sparkles size={16} color="#38bdf8" /> 100% Free Forever ($0/mo) Auto-Capture — iPhone, Android &amp; Bank Alerts
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
              Never want to pay Plaid or SimpleFIN a monthly fee? Capture transactions automatically
              from Apple Pay, Android Google Wallet / bank notifications, or pasted bank alerts for $0 forever.
            </p>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={autoCaptureTab === 'paste' ? 'active' : ''}
              onClick={() => setAutoCaptureTab('paste')}
            >
              Smart Paste ($0)
            </button>
            <button
              type="button"
              className={autoCaptureTab === 'iphone' ? 'active' : ''}
              onClick={() => setAutoCaptureTab('iphone')}
            >
              iPhone Auto-Log
            </button>
            <button
              type="button"
              className={autoCaptureTab === 'android' ? 'active' : ''}
              onClick={() => setAutoCaptureTab('android')}
            >
              Android Auto-Log
            </button>
          </div>
        </div>

        {autoCaptureTab === 'paste' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Paste <strong>any bank SMS/email alert</strong> (e.g.,{' '}
              <code>You made a $42.18 transaction with TRADER JOE&apos;S on your Chase card ending in 4821</code>)
              or <strong>copy-paste multiple lines</strong> straight from your Chase, Citi, Amex, Venmo,
              or PayPal app. Liquid Money auto-matches the card, categorizes it, and skips duplicates!
            </p>
            <textarea
              className="textarea"
              rows={3}
              placeholder={'Paste a bank alert SMS/email or multiple copied bank lines here...\nExample: You spent $18.45 at Starbucks on your Chase Sapphire ending in 4821'}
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
                <option value="">Fallback account (auto-matched if card # found)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.mask ? `••${a.mask}` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !smartText.trim()}
                onClick={handleSmartPasteImport}
              >
                <Sparkles size={13} /> Auto-Parse &amp; Log ($0 Free)
              </button>
            </div>
          </div>
        )}

        {autoCaptureTab === 'iphone' && (() => {
          const base = `${window.location.origin}${window.location.pathname}`;
          const iosTemplate = `${base}?quick_tx=1&amount=[Amount]&merchant=[Merchant]&card=[Card or Pass]`;
          return (
            <div style={{ fontSize: 13, lineHeight: 1.55 }}>
              <p style={{ color: 'var(--text-muted)', marginBottom: 10 }}>
                Every iPhone includes Apple&apos;s free <strong>Shortcuts</strong> app with a built-in{' '}
                <strong>Apple Pay Transaction</strong> trigger — works automatically for EVERY Chase,
                Citi, Amex, BofA, Capital One, or debit card in your Apple Wallet for <strong>$0/mo forever</strong>:
              </p>
              <ol style={{ paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                <li>Open the built-in <strong>Shortcuts</strong> app on your iPhone → tap <strong>Automation</strong> → <strong>+</strong>.</li>
                <li>Choose <strong>Transaction</strong> (Apple Pay) → select your cards → tap <strong>Run Immediately</strong>.</li>
                <li>Add action <strong>Open URLs</strong> and paste the URL below (replacing the bracketed words with Shortcuts&apos; tap-to-insert <em>Amount</em>, <em>Merchant</em>, and <em>Card or Pass</em> variables):</li>
              </ol>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <code style={{ flex: '1 1 260px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                  {iosTemplate}
                </code>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => copyTriggerUrl(iosTemplate, 'iPhone Apple Pay Shortcut')}
                >
                  Copy iPhone URL
                </button>
              </div>
            </div>
          );
        })()}

        {autoCaptureTab === 'android' && (() => {
          const base = `${window.location.origin}${window.location.pathname}`;
          const androidTemplate = `${base}?quick_alert=[NotificationText]`;
          return (
            <div style={{ fontSize: 13, lineHeight: 1.55 }}>
              <p style={{ color: 'var(--text-muted)', marginBottom: 10 }}>
                Android gives you <strong>two $0/mo free ways</strong> to auto-capture every bank
                purchase from Chase, Citi, BofA, Amex, Capital One, Google Wallet, Venmo, or PayPal:
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10, marginBottom: 12 }}>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                  <div style={{ fontWeight: 700, color: '#34d399', marginBottom: 5 }}>
                    1. Built-In Share to Liquid Money (Zero Extra Apps)
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Once installed on Android, highlight any bank SMS or purchase email → tap{' '}
                    <strong>Share → Liquid Money</strong>. It automatically extracts the merchant,
                    amount, and card!
                  </p>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                  <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 5 }}>
                    2. Fully Automatic (Samsung Routines / MacroDroid)
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Turn on free purchase push alerts in your bank app. In free{' '}
                    <strong>MacroDroid</strong> (or Samsung <strong>Modes &amp; Routines</strong>),
                    set trigger <em>Notification Received (Google Wallet / Chase / Citi / Amex)</em>{' '}
                    → Action <em>Open Website</em> with the URL below:
                  </p>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <code style={{ flex: '1 1 260px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                  {androidTemplate}
                </code>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => copyTriggerUrl(androidTemplate, 'Android Notification Trigger')}
                >
                  Copy Android URL
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Optional Free Stateless Bank-Sync Relay (only shown in 100% Serverless Static PWA mode) */}
      {status?.staticPwaMode && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            borderColor: status.relayUrl ? 'rgba(16, 185, 129, 0.4)' : 'rgba(99, 102, 241, 0.4)',
          }}
        >
          <div className="card-header" style={{ marginBottom: 8 }}>
            <div className="card-title">
              <Shield size={16} color="#10b981" /> Live Bank Login Setup (Phone / Serverless PWA)
            </div>
            <span className={`pill ${status.relayUrl ? 'pill-credit' : 'pill-fuzzy'}`}>
              {status.relayUrl ? 'Live Relay Connected' : 'Direct Offline + Optional Relay'}
            </span>
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
            Because Liquid Money runs 100% privately on your phone with no company server,{' '}
            <strong>CSV/OFX Bank Statement Imports</strong>, <strong>iPhone/Android Auto-Capture</strong>, &amp;{' '}
            <strong>Manual/Cash Entries</strong> work right away offline. To enable{' '}
            <strong>1-click Live Bank Logins (Teller $0 Free, SimpleFIN &amp; Plaid)</strong>{' '}
            directly from your phone, paste your free stateless Cloudflare Worker Relay URL below
            (takes 1 minute, $0/mo, stores zero data — see <code>cloudflare-worker/README.md</code>):
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: '1 1 260px' }}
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

      <div className="dashboard-grid">
        {/* 0. Teller Connect ($0/mo FREE — Up to 100 LIVE U.S. Bank Connections!) */}
        <div id="sec-teller" className="card card-expanded-span" style={{ borderColor: 'rgba(16, 185, 129, 0.45)' }}>
          <div className="card-header">
            <div className="card-title">
              <Link2 size={16} color="#10b981" /> Teller Connect — Free Live U.S. Bank Logins
              <span className="pill pill-credit">$0/mo · Up to 100 Live Banks</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {status?.teller?.configured && (
                <button
                  type="button"
                  className="btn btn-emerald btn-sm"
                  disabled={busy}
                  onClick={launchTellerConnect}
                >
                  <Link2 size={13} /> Connect Bank via Teller
                </button>
              )}
              {status?.teller && status.teller.connections.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={handleTellerSync}
                >
                  <RefreshCw size={13} /> Sync Teller ({status.teller.connections.length})
                </button>
              )}
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
            <strong>Best $0/month option for permanent live bank feeds:</strong> Teller&apos;s free
            Developer tier supports up to <strong>100 real live U.S. bank connections</strong>{' '}
            (Chase, Bank of America, Citi, Capital One, Amex, Wells Fargo, etc.) with no monthly
            fee. Sign in once through Teller Connect and Liquid Money automatically refreshes on every reopen.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <a
              href="https://teller.io/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              Get Free Teller App ID ($0) <ExternalLink size={12} />
            </a>
            {status?.teller?.configured && (
              <span className="pill pill-credit">
                <CheckCircle2 size={11} /> Configured ({status.teller.env})
              </span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, alignItems: 'end' }}>
            <div className="field">
              <label>Teller Application ID</label>
              <input
                className="input mono"
                placeholder="app_xxxxxxxxxxxxxx"
                value={tellerAppId}
                onChange={(e) => setTellerAppId(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Environment</label>
              <select
                className="select"
                value={tellerEnv}
                onChange={(e) => setTellerEnv(e.target.value as 'development' | 'sandbox' | 'production')}
              >
                <option value="development">Development ($0 Free — 100 Live Real Banks)</option>
                <option value="sandbox">Sandbox ($0 Free — Instant Test Banks)</option>
                <option value="production">Production</option>
              </select>
            </div>
            {!status?.staticPwaMode && tellerEnv !== 'sandbox' && (
              <>
                <div className="field">
                  <label>Client Cert (certificate.pem)</label>
                  <input
                    className="input mono"
                    placeholder="Paste -----BEGIN CERTIFICATE-----..."
                    value={tellerCertPem}
                    onChange={(e) => setTellerCertPem(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Private Key (private_key.pem)</label>
                  <input
                    type="password"
                    className="input mono"
                    placeholder="Paste -----BEGIN PRIVATE KEY-----..."
                    value={tellerKeyPem}
                    onChange={(e) => setTellerKeyPem(e.target.value)}
                  />
                </div>
              </>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !tellerAppId.trim()}
              onClick={saveTeller}
            >
              Save Teller Setup
            </button>
          </div>

          {status?.teller && status.teller.connections.length > 0 && (
            <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {status.teller.connections.map((c) => (
                <span key={c.id} className="pill pill-credit">
                  <CheckCircle2 size={11} /> {c.label} · Auto-Sync ON
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 1. SimpleFIN Bridge (Non-Plaid live bank sync!) */}
        <div id="sec-simplefin" className="card">
          <div className="card-header">
            <div className="card-title">
              <Link2 size={16} color="#10b981" /> SimpleFIN Bridge (No Plaid Needed)
              <span className="pill pill-credit">Easiest Live Sync</span>
            </div>
            {status && status.simplefin.connections.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={handleSimpleFinSync}
              >
                <RefreshCw size={13} /> Sync Now
              </button>
            )}
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            Syncs thousands of US & Canadian credit cards and banks via MX ($1.50/mo) with instant
            personal setup — no commercial approval wait.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <a
              href="https://beta-bridge.simplefin.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} /> 1. Open SimpleFIN Bridge
            </a>
            <a
              href="https://beta-bridge.simplefin.org/simplefin/create"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} /> 2. Get Setup Token
            </a>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label>Connection Label</label>
              <input
                className="input"
                value={sfinLabel}
                onChange={(e) => setSfinLabel(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Paste Base64 SimpleFIN Setup Token</label>
              <input
                className="input mono"
                placeholder="aHR0cHM6Ly9iZXRhLWJyaWRnZS5zaW1wbGVmaW4ub3JnL..."
                value={sfinToken}
                onChange={(e) => setSfinToken(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={busy || !sfinToken.trim()}
              onClick={handleSimpleFinClaim}
            >
              <Shield size={14} /> Claim Token & Encrypt in Vault
            </button>

            {status && status.simplefin.connections.length > 0 && (
              <div style={{ marginTop: 6, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                {status.simplefin.connections.map((c) => (
                  <div key={c.id} style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={14} color="#10b981" /> {c.label} (encrypted)
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 2. Plaid (12,000+ Institutions) with direct links to obtain Client ID & Secret */}
        <div id="sec-plaid" className="card">
          <div className="card-header">
            <div className="card-title">
              <Link2 size={16} color="#6366f1" /> Plaid (12,000+ Institutions)
              {status?.plaid.configured && (
                <span className="pill pill-fuzzy">{status.plaid.env} ready</span>
              )}
            </div>
            {status && status.plaid.connections.length > 0 && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={handlePlaidSync}>
                <RefreshCw size={13} /> Sync Plaid
              </button>
            )}
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            Covers Chase, Amex, Capital One, Citi, Discover, BofA, Wells Fargo & brokerages — plus
            real credit limits & APRs. Free Sandbox & Limited Production keys available:
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <a
              href="https://dashboard.plaid.com/signup"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} /> 1. Free Plaid Account
            </a>
            <a
              href="https://dashboard.plaid.com/developers/keys"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} /> 2. Copy Client ID & Secret
            </a>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="form-grid">
              <div className="field">
                <label>Environment</label>
                <select
                  className="select"
                  value={plaidEnv}
                  onChange={(e) => setPlaidEnv(e.target.value as 'sandbox' | 'production')}
                >
                  <option value="sandbox">Sandbox (Free Testing)</option>
                  <option value="production">Limited Production / Live</option>
                </select>
              </div>
              <div className="field">
                <label>Plaid Client ID</label>
                <input
                  className="input mono"
                  placeholder={status?.plaid.clientIdPreview || 'Paste client_id'}
                  value={plaidClientId}
                  onChange={(e) => setPlaidClientId(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label>Plaid Secret</label>
              <input
                type="password"
                className="input mono"
                placeholder="Encrypted with AES-256-GCM on save"
                value={plaidSecret}
                onChange={(e) => setPlaidSecret(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !plaidClientId.trim() || !plaidSecret.trim()}
                onClick={savePlaid}
              >
                Save Encrypted Keys
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !status?.plaid.configured}
                onClick={launchPlaidLink}
              >
                Open Plaid Link
              </button>
              {status?.plaid.configured && status.plaid.env === 'sandbox' && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={handlePlaidSandboxQuickLink}
                >
                  1-Click Sandbox Test Bank
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 3. Add ANY Manual / Non-Plaid Financial, P2P Cash, or BNPL Service */}
        <div id="sec-manual" className="card">
          <div className="card-header">
            <div className="card-title">
              <Plus size={16} color="#06b6d4" /> Add Any Finance, Cash, or BNPL Service
              <span className="pill pill-fuzzy">No Plaid Required</span>
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            Add <strong>PayPal, Venmo, Cash App, Apple Cash, Affirm, Klarna, Afterpay</strong>,
            Apple Card, credit unions, cash, or any other finance/asset service in 1 click — then
            import its CSV statement below or log transactions directly.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {SERVICE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-sm"
                style={{
                  fontSize: 11.5,
                  borderColor: manualAcct.institution === p.inst && manualAcct.name === p.name ? p.color : undefined,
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
                <label>Account / Card Name</label>
                <input
                  className="input"
                  placeholder="e.g., Apple Card or Local Credit Union"
                  value={manualAcct.name}
                  onChange={(e) => setManualAcct({ ...manualAcct, name: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>Institution</label>
                <input
                  className="input"
                  placeholder="e.g., Goldman Sachs / Navy Federal"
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
                  <option value="credit">Credit Card (Debt)</option>
                  <option value="loan">Loan / Mortgage / Auto (Debt)</option>
                  <option value="cash">Cash on Hand / Safe / Wallet (Liquid Asset)</option>
                  <option value="depository">Checking / Savings / Venmo / PayPal (Liquid Asset)</option>
                  <option value="investment">Brokerage / Stocks (Investment Asset)</option>
                  <option value="retirement">401(k) / IRA / HSA (Retirement Asset)</option>
                  <option value="crypto">Crypto / Precious Metals (Asset)</option>
                  <option value="property">Home / Real Estate / Vehicle (Property Asset)</option>
                  <option value="other_asset">Gift Card / Collectible / IOU / Misc Thing of Value</option>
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
                  <label>Credit Limit ($)</label>
                  <input
                    type="number"
                    className="input mono"
                    placeholder="e.g., 10000"
                    value={manualAcct.credit_limit}
                    onChange={(e) => setManualAcct({ ...manualAcct, credit_limit: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>APR (%) & Last 4</label>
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
                      style={{ width: 78 }}
                      maxLength={4}
                      placeholder="Last 4"
                      value={manualAcct.mask}
                      onChange={(e) => setManualAcct({ ...manualAcct, mask: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Plus size={14} /> Add Non-Plaid Account
            </button>
          </form>
        </div>

        {/* 4. Shopping Accounts (Amazon, Target, Costco, Walmart, Home Depot) */}
        <div className="card" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
          <div className="card-header">
            <div className="card-title">
              <ShoppingBag size={16} color="#f59e0b" /> Shopping Accounts (Amazon & Big-Box)
              <span className="pill pill-amazon">Exact Item Unpacking</span>
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
            For maximum security (you never hand over your Amazon or Target password), export your
            order history using the official links below and drop it into{' '}
            <strong>Receipts</strong> — Liquid Money automatically fuzzy-matches every charge
            (including split shipments) to exact products bought:
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, marginBottom: 14 }}>
            <a
              href="https://www.amazon.com/hz/privacy-central/data-requests/preview.html"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Amazon Data Export</span> <ExternalLink size={12} />
            </a>
            <a
              href="https://www.amazon.com/gp/css/order-history"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Amazon Orders</span> <ExternalLink size={12} />
            </a>
            <a
              href="https://www.target.com/orders"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Target Orders</span> <ExternalLink size={12} />
            </a>
            <a
              href="https://www.costco.com/OrderStatusCmd"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Costco Orders</span> <ExternalLink size={12} />
            </a>
            <a
              href="https://www.walmart.com/orders"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Walmart Orders</span> <ExternalLink size={12} />
            </a>
            <a
              href="https://www.homedepot.com/myaccount/order-history"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none', justifyContent: 'space-between' }}
            >
              <span>Home Depot Orders</span> <ExternalLink size={12} />
            </a>
          </div>

          {onNavigate && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate('receipts')}
            >
              <ShoppingBag size={14} /> Open Receipts & Amazon Importer →
            </button>
          )}
        </div>

        {/* 5. Universal CSV / OFX / QFX Statement Importer */}
        <div id="sec-csv" className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <Upload size={16} color="#f59e0b" /> Universal CSV / OFX / QFX Statement Importer
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>
            Download a CSV or OFX/QFX statement from any bank, card, or finance service (Chase,
            Amex, Apple Card, PayPal, Venmo, Cash App, Affirm, credit unions) and import it directly
            into any manual or synced account above.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {[
              { name: 'Chase Login', url: 'https://secure.chase.com/' },
              { name: 'Bank of America', url: 'https://www.bankofamerica.com/' },
              { name: 'Capital One', url: 'https://myaccounts.capitalone.com/' },
              { name: 'American Express', url: 'https://www.americanexpress.com/en-us/account/login' },
              { name: 'Citi Cards', url: 'https://online.citi.com/' },
              { name: 'Wells Fargo', url: 'https://connect.secure.wellsfargo.com/' },
              { name: 'Discover', url: 'https://portal.discover.com/' },
            ].map((b) => (
              <a
                key={b.name}
                href={b.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                {b.name} <ExternalLink size={12} />
              </a>
            ))}
            <a
              href="https://www.paypal.com/myaccount/statements/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> PayPal CSV Statements
            </a>
            <a
              href="https://account.venmo.com/statement"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Venmo CSV Statements
            </a>
            <a
              href="https://cash.app/account/activity"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Cash App CSV Activity
            </a>
            <a
              href="https://www.affirm.com/dashboard"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} /> Affirm Loans Dashboard
            </a>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
            <div className="field" style={{ minWidth: 260 }}>
              <label>Target Account / Credit Card</label>
              <select
                className="select"
                value={stmtAccountId}
                onChange={(e) => setStmtAccountId(e.target.value)}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.mask ? `(••${a.mask})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>Upload CSV / OFX / QFX File</label>
              <input type="file" accept=".csv,.ofx,.qfx,.txt" onChange={handleStatementFile} />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, marginTop: 18 }}>
              <input
                type="checkbox"
                checked={invertSign}
                onChange={(e) => setInvertSign(e.target.checked)}
              />
              Negative numbers are purchases/debits (Chase/BofA/Checking style)
            </label>
          </div>

          <textarea
            className="textarea"
            placeholder="Paste CSV or OFX statement rows here (e.g., Date,Description,Amount)..."
            value={stmtContent}
            onChange={(e) => setStmtContent(e.target.value)}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !stmtContent.trim() || !stmtAccountId}
              onClick={handleStatementImport}
            >
              <Upload size={14} /> Import & Normalize Transactions
            </button>
          </div>
        </div>
      </div>

      {/* Clear Sample / Start Fresh Confirmation Modal */}
      {showClearModal && (
        <div className="modal-backdrop" onClick={() => setShowClearModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
              Clear Example Data &amp; Start Fresh
            </h3>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
              Choose how cleanly you want to reset your vault. In both options, your{' '}
              <strong>master passphrase, passkeys, and saved Teller/Plaid/SimpleFIN API keys remain safely intact</strong>.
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
                    Removes only pre-loaded example accounts, transactions &amp; receipts; keeps anything you added.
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
                  <strong>Wipe All Financial Records (100% Blank Slate)</strong>
                  <span style={{ display: 'block', fontSize: 11.5, opacity: 0.85 }}>
                    Removes every account, transaction, receipt, budget &amp; score so you can start completely from scratch.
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

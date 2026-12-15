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
  FileText,
  X,
} from 'lucide-react';
import { api } from '../api';
import { parseBankStatementPdf, type DetectedPdfAccount } from '../local/pdfStatementParser';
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

interface BankOption {
  name: string;
  portalUrl: string;
  buttonLabel: string;
  steps: string;
  color: string;
  defaultType: string;
  defaultSubtype: string;
  invertSign: boolean;
}

const BANK_OPTIONS: BankOption[] = [
  {
    name: 'Chase',
    portalUrl: 'https://secure.chase.com/',
    buttonLabel: 'Open Chase',
    steps: 'Sign in → open your card or checking → tap Statements (PDF) or Download (↓) → CSV.',
    color: '#2563eb',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: true,
  },
  {
    name: 'Apple Card',
    portalUrl: 'https://card.apple.com/',
    buttonLabel: 'Open Apple Card',
    steps: 'iPhone Wallet → Apple Card → Card Balance → pick a month → Export Transactions (CSV or PDF), or card.apple.com.',
    color: '#94a3b8',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: false,
  },
  {
    name: 'Bank of America',
    portalUrl: 'https://secure.bankofamerica.com/login/sign-in/signOnV2Screen.go',
    buttonLabel: 'Open BofA',
    steps: 'Sign in → pick account → Statements & Documents (PDF) or Download → CSV.',
    color: '#dc2626',
    defaultType: 'depository',
    defaultSubtype: 'checking',
    invertSign: true,
  },
  {
    name: 'Citi',
    portalUrl: 'https://online.citi.com/',
    buttonLabel: 'Open Citi',
    steps: 'Sign in → pick card → Statements (PDF) or View Transactions → Download CSV.',
    color: '#0284c7',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: false,
  },
  {
    name: 'Capital One',
    portalUrl: 'https://myaccounts.capitalone.com/',
    buttonLabel: 'Open Capital One',
    steps: 'Sign in → pick card/checking → Statements (PDF) or Download Transactions → CSV.',
    color: '#0f766e',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: false,
  },
  {
    name: 'American Express',
    portalUrl: 'https://global.americanexpress.com/activity',
    buttonLabel: 'Open Amex',
    steps: 'Sign in → Statements & Activity → Download → PDF Statement or CSV.',
    color: '#0ea5e9',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: false,
  },
  {
    name: 'Wells Fargo',
    portalUrl: 'https://connect.secure.wellsfargo.com/auth/login/present',
    buttonLabel: 'Open Wells Fargo',
    steps: 'Sign in → Statements & Documents (PDF) or Download Account Activity → CSV.',
    color: '#d97706',
    defaultType: 'depository',
    defaultSubtype: 'checking',
    invertSign: true,
  },
  {
    name: 'Discover',
    portalUrl: 'https://portal.discover.com/customersvcs/universalLogin/ac_main',
    buttonLabel: 'Open Discover',
    steps: 'Sign in → Activity & Statements → Download PDF or CSV.',
    color: '#ea580c',
    defaultType: 'credit',
    defaultSubtype: 'credit card',
    invertSign: false,
  },
  {
    name: 'Fidelity',
    portalUrl: 'https://digital.fidelity.com/ftgw/digital/portfolio/activity',
    buttonLabel: 'Open Fidelity',
    steps: 'Sign in → Activity & Orders → Download (↓) CSV or Statements PDF.',
    color: '#16a34a',
    defaultType: 'investment',
    defaultSubtype: 'brokerage',
    invertSign: true,
  },
  {
    name: 'PayPal',
    portalUrl: 'https://www.paypal.com/reports/dlog',
    buttonLabel: 'Open PayPal',
    steps: 'Sign in → Activity Download → choose dates → CSV or PDF.',
    color: '#3b82f6',
    defaultType: 'depository',
    defaultSubtype: 'p2p',
    invertSign: true,
  },
  {
    name: 'Venmo',
    portalUrl: 'https://account.venmo.com/statement',
    buttonLabel: 'Open Venmo',
    steps: 'Sign in on browser → Statements → pick month → Download CSV or PDF.',
    color: '#06b6d4',
    defaultType: 'depository',
    defaultSubtype: 'p2p',
    invertSign: true,
  },
  {
    name: 'Cash App',
    portalUrl: 'https://cash.app/account/activity',
    buttonLabel: 'Open Cash App',
    steps: 'Sign in → Statements / Activity → Export CSV or Monthly PDF.',
    color: '#22c55e',
    defaultType: 'depository',
    defaultSubtype: 'p2p',
    invertSign: true,
  },
  {
    name: 'Affirm / Klarna',
    portalUrl: 'https://www.affirm.com/dashboard',
    buttonLabel: 'Open Affirm',
    steps: 'View your installment balance & add it right below as a Loan / BNPL account.',
    color: '#8b5cf6',
    defaultType: 'loan',
    defaultSubtype: 'bnpl',
    invertSign: false,
  },
  {
    name: 'Cash on Hand / Tips',
    portalUrl: '',
    buttonLabel: '',
    steps: 'Track physical cash, wallet cash, or server cash tips right below — no file needed.',
    color: '#10b981',
    defaultType: 'cash',
    defaultSubtype: 'cash',
    invertSign: true,
  },
  {
    name: 'Other Bank / Credit Union',
    portalUrl: '',
    buttonLabel: '',
    steps: 'Download any monthly PDF, CSV, OFX, or QFX statement from your bank and drop it below.',
    color: '#6366f1',
    defaultType: 'depository',
    defaultSubtype: 'checking',
    invertSign: true,
  },
];

const ACCOUNT_TYPES = [
  { value: 'credit', label: 'Credit Card', subtype: 'credit card' },
  { value: 'depository', label: 'Checking / Savings / Venmo / PayPal', subtype: 'checking' },
  { value: 'cash', label: 'Cash on Hand / Wallet / Tips', subtype: 'cash' },
  { value: 'loan', label: 'Mortgage / Auto / BNPL Loan', subtype: 'loan' },
  { value: 'investment', label: 'Brokerage / Stocks', subtype: 'brokerage' },
  { value: 'retirement', label: '401(k) / IRA / HSA', subtype: 'retirement' },
  { value: 'crypto', label: 'Crypto / Metals', subtype: 'crypto' },
  { value: 'property', label: 'Home / Vehicle', subtype: 'property' },
  { value: 'other_asset', label: 'Gift Card / Other Asset', subtype: 'misc' },
];

const SHOPPING_STORES = [
  { name: 'Amazon Data Export (CSV)', url: 'https://www.amazon.com/hz/privacy-central/data-requests/preview.html', note: 'Request "Your Orders" → upload the CSV in Receipts.' },
  { name: 'Amazon Order History', url: 'https://www.amazon.com/gp/css/order-history', note: 'View orders directly or copy-paste receipts into Receipts.' },
  { name: 'Target Orders', url: 'https://www.target.com/orders', note: 'Open recent Target orders to match exact items in Receipts.' },
  { name: 'Costco Orders', url: 'https://www.costco.com/OrderStatusCmd', note: 'Open Costco warehouse & online receipts.' },
  { name: 'Walmart Orders', url: 'https://www.walmart.com/orders', note: 'Open Walmart order history to match itemized charges.' },
  { name: 'Home Depot Orders', url: 'https://www.homedepot.com/myaccount/order-history', note: 'Open Home Depot order history & receipts.' },
];

export const ConnectView: React.FC<Props> = ({ accounts, onDataChanged, onNavigate }) => {
  const [status, setStatus] = useState<ConnectorStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);

  // Unified Account + Statement Upload state (ALL IN ONE PLACE!)
  const [entryMode, setEntryMode] = useState<'statement' | 'manual'>('statement');
  const [selectedBankName, setSelectedBankName] = useState<string>('Chase');
  const [targetAccountId, setTargetAccountId] = useState<string>(accounts[0]?.id || '__new__');
  const [acctName, setAcctName] = useState('Chase Credit Card');
  const [customInstitution, setCustomInstitution] = useState('');
  const [acctType, setAcctType] = useState('credit');
  const [acctBalance, setAcctBalance] = useState('');
  const [acctMask, setAcctMask] = useState('');
  const [acctLimit, setAcctLimit] = useState('');
  const [acctApr, setAcctApr] = useState('');
  const [showCardExtras, setShowCardExtras] = useState(false);

  // Uploaded statement files (PDF / CSV / OFX / QFX)
  const [stmtContent, setStmtContent] = useState('');
  const [invertSign, setInvertSign] = useState(true);
  const [pdfReading, setPdfReading] = useState(false);
  const [showRawPreview, setShowRawPreview] = useState(false);
  const [showAdvancedImport, setShowAdvancedImport] = useState(false);
  const [uploadSummary, setUploadSummary] = useState<{
    fileCount: number;
    txCount: number;
    pageSummary: string;
    detected?: DetectedPdfAccount;
  } | null>(null);

  // Collapsible secondary drawers (clean & clutter-free until opened)
  const [openSection, setOpenSection] = useState<'none' | 'wallets' | 'receipts' | 'live'>('none');
  const [walletMode, setWalletMode] = useState<'iphone' | 'android' | 'paste'>(() =>
    /android/i.test(navigator.userAgent) ? 'android' : 'iphone'
  );
  const [smartText, setSmartText] = useState('');
  const [selectedStoreIdx, setSelectedStoreIdx] = useState(0);
  const [liveProvider, setLiveProvider] = useState<'simplefin' | 'plaid'>('simplefin');

  // Optional live-sync fields
  const [sfinToken, setSfinToken] = useState('');
  const [relayUrl, setRelayUrl] = useState('');
  const [plaidEnv, setPlaidEnv] = useState<'sandbox' | 'production'>('production');
  const [plaidClientId, setPlaidClientId] = useState('');
  const [plaidSecret, setPlaidSecret] = useState('');

  const selectedBank = BANK_OPTIONS.find((b) => b.name === selectedBankName) || BANK_OPTIONS[0];
  const isCreatingNew = entryMode === 'manual' || targetAccountId === '__new__' || accounts.length === 0;

  const load = useCallback(async () => {
    const res = await api<ConnectorStatus>('/connectors/status');
    setStatus(res);
    if (res.relayUrl !== undefined) setRelayUrl(res.relayUrl);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep targetAccountId valid when accounts load/clear
  useEffect(() => {
    if (accounts.length === 0) {
      setTargetAccountId('__new__');
    } else if (targetAccountId !== '__new__' && !accounts.some((a) => a.id === targetAccountId)) {
      setTargetAccountId(accounts[0].id);
    }
  }, [accounts, targetAccountId]);

  const handleBankChange = (bankName: string) => {
    setSelectedBankName(bankName);
    const bank = BANK_OPTIONS.find((b) => b.name === bankName);
    if (!bank) return;
    setInvertSign(bank.invertSign);
    setAcctType(bank.defaultType);
    const typeLabel =
      bank.defaultType === 'credit'
        ? bank.name === 'Apple Card'
          ? ''
          : 'Credit Card'
        : bank.defaultType === 'cash'
          ? ''
          : bank.defaultType === 'depository'
            ? bank.defaultSubtype === 'p2p'
              ? 'Balance'
              : 'Checking'
            : '';
    setAcctName(
      bank.name === 'Other Bank / Credit Union'
        ? ''
        : [bank.name, typeLabel].filter(Boolean).join(' ')
    );
    // Auto-select matching existing account when in statement upload mode
    const match =
      entryMode === 'statement'
        ? accounts.find(
            (a) =>
              a.institution.toLowerCase().includes(bank.name.toLowerCase()) ||
              a.name.toLowerCase().includes(bank.name.toLowerCase())
          )
        : undefined;
    if (match) {
      setTargetAccountId(match.id);
    } else {
      setTargetAccountId('__new__');
    }
  };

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

  const clearUploadedFiles = () => {
    setStmtContent('');
    setUploadSummary(null);
    setShowRawPreview(false);
  };

  const handleStatementFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setError(null);
    setNotice(null);
    setPdfReading(true);

    try {
      const chunks: string[] = [];
      let totalTx = 0;
      let pdfCount = 0;
      const pageNotes: string[] = [];
      let firstDetected: DetectedPdfAccount | undefined;

      for (const f of files) {
        const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (isPdf) {
          pdfCount++;
          const parsed = await parseBankStatementPdf(f);
          if (parsed.transactions.length === 0) {
            throw new Error(
              `No text transactions found in "${f.name}" (${parsed.pages} page(s) scanned — it may be a scanned image PDF). Try downloading a standard PDF or CSV from your bank.`
            );
          }
          totalTx += parsed.transactions.length;
          if (!firstDetected && (parsed.detectedAccount.institution || parsed.detectedAccount.mask || parsed.detectedAccount.balance != null)) {
            firstDetected = parsed.detectedAccount;
          }
          const perPage = parsed.pageCounts
            .map((p) => `P${p.page}: ${p.count}`)
            .join(' · ');
          pageNotes.push(`${f.name} (${parsed.pages}p — ${perPage})`);
          const lines = parsed.csv.split('\n');
          chunks.push(chunks.length === 0 ? parsed.csv : lines.slice(1).join('\n'));
        } else {
          const txt = (await f.text()).trim();
          if (txt) {
            const estLines = txt.split(/\r?\n/).filter((l) => l.trim()).length;
            totalTx += Math.max(0, estLines - 1);
            chunks.push(txt);
          }
        }
      }

      setStmtContent(chunks.join('\n'));
      if (pdfCount > 0) setInvertSign(true);

      // Auto-match existing account OR auto-fill New Account right below!
      if (firstDetected) {
        const matchedBank = firstDetected.institution
          ? BANK_OPTIONS.find(
              (b) => b.name.toLowerCase() === firstDetected!.institution!.toLowerCase()
            )
          : undefined;

        if (matchedBank) {
          setSelectedBankName(matchedBank.name);
        } else if (firstDetected.institution) {
          setSelectedBankName('Other Bank / Credit Union');
          setCustomInstitution(firstDetected.institution);
        }

        const existingMatch = accounts.find((a) => {
          if (firstDetected?.mask && a.mask && a.mask.slice(-4) === firstDetected.mask) return true;
          if (
            firstDetected?.institution &&
            (a.institution.toLowerCase().includes(firstDetected.institution.toLowerCase()) ||
              a.name.toLowerCase().includes(firstDetected.institution.toLowerCase())) &&
            a.type === firstDetected.accountType
          ) {
            return true;
          }
          return false;
        });

        if (existingMatch) {
          setTargetAccountId(existingMatch.id);
        } else {
          setTargetAccountId('__new__');
          setAcctType(firstDetected.accountType);
          if (firstDetected.accountName) setAcctName(firstDetected.accountName);
          if (firstDetected.balance != null) setAcctBalance(String(firstDetected.balance));
          if (firstDetected.mask) {
            setAcctMask(firstDetected.mask);
            setShowCardExtras(true);
          }
          if (firstDetected.creditLimit != null) {
            setAcctLimit(String(firstDetected.creditLimit));
            setShowCardExtras(true);
          }
        }
      }

      setUploadSummary({
        fileCount: files.length,
        txCount: totalTx,
        pageSummary: pageNotes.join(' | '),
        detected: firstDetected,
      });
    } catch (err) {
      setError((err as Error).message || 'Could not read that file.');
    } finally {
      setPdfReading(false);
      e.target.value = '';
    }
  };

  // ONE UNIFIED SUBMIT: Creates new account (if selected) AND imports uploaded statement (if present)!
  const handleUnifiedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runAction(async () => {
      let destId = targetAccountId;
      let createdName = '';

      if (isCreatingNew) {
        const inst =
          selectedBankName === 'Other Bank / Credit Union'
            ? customInstitution.trim() || acctName.trim() || 'My Bank'
            : selectedBankName;
        const cleanName = acctName.trim() || `${inst} Account`;
        const typeMeta = ACCOUNT_TYPES.find((t) => t.value === acctType) || ACCOUNT_TYPES[0];
        const res = await api<{ id: string }>('/accounts', {
          method: 'POST',
          body: JSON.stringify({
            name: cleanName,
            institution: inst,
            type: acctType,
            subtype: typeMeta.subtype,
            mask: acctMask.trim() || null,
            balance: Number(acctBalance || 0),
            credit_limit: acctLimit ? Number(acctLimit) : null,
            apr: acctApr ? Number(acctApr) : null,
            color: selectedBank.color,
          }),
        });
        destId = res.id;
        createdName = cleanName;
        setTargetAccountId(res.id);
      }

      if (entryMode === 'statement' && stmtContent.trim()) {
        const imp = await api<{ imported: number; skippedDuplicates: number }>(
          '/connectors/statement/import',
          {
            method: 'POST',
            body: JSON.stringify({
              accountId: destId,
              content: stmtContent,
              format: 'auto',
              invertSign,
            }),
          }
        );
        clearUploadedFiles();
        setAcctBalance('');
        setAcctMask('');
        setAcctLimit('');
        setAcctApr('');
        setNotice(
          createdName
            ? `Done! Created "${createdName}" and imported ${imp.imported} transaction(s) (${imp.skippedDuplicates} duplicates skipped).`
            : `Done! Imported ${imp.imported} transaction(s) (${imp.skippedDuplicates} duplicates skipped).`
        );
      } else if (createdName) {
        setAcctBalance('');
        setAcctMask('');
        setAcctLimit('');
        setAcctApr('');
        setNotice(`Done! Added "${createdName}" to your vault.`);
      } else {
        throw new Error('Upload a PDF/CSV/OFX statement above, or choose "+ Create New Account" to add an account.');
      }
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
          fallbackAccountId: !isCreatingNew ? targetAccountId : undefined,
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
      setTargetAccountId('__new__');
      setNotice(
        mode === 'all'
          ? 'All financial data cleared! Your passphrase stays safe — set up your first account below.'
          : 'Sample data cleared while keeping your own accounts intact.'
      );
    });

  // Optional live-sync actions
  const saveRelayUrl = () =>
    runAction(async () => {
      await api('/connectors/relay', {
        method: 'PUT',
        body: JSON.stringify({ relayUrl: relayUrl.trim() }),
      });
      setNotice(relayUrl.trim() ? 'Saved Relay URL ✓' : 'Cleared Relay URL.');
    });

  const handleSimpleFinClaim = () =>
    runAction(async () => {
      const res = await api<{ synced: { accounts: number; transactions: number } }>(
        '/connectors/simplefin/claim',
        {
          method: 'POST',
          body: JSON.stringify({ setupToken: sfinToken, label: 'My Personal Banks' }),
        }
      );
      setSfinToken('');
      setNotice(
        `Connected SimpleFIN! Synced ${res.synced.accounts} account(s) & ${res.synced.transactions} transaction(s).`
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
        throw new Error('Paste both your Plaid client_id and secret above first.');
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
      setNotice(`Saved Plaid (${plaidEnv}) keys ✓ Now tap "Open Bank Login".`);
    });

  const launchPlaidLink = () =>
    runAction(async () => {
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
        throw new Error('Paste both your Plaid client_id and secret above first.');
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
          if (err) setError(`Bank login exited: ${err.display_message || err.error_message || 'Cancelled.'}`);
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
  const existingDest = accounts.find((a) => a.id === targetAccountId);
  const hasFile = stmtContent.trim().length > 0;
  const primaryBtnText = busy
    ? 'Working...'
    : isCreatingNew && hasFile
      ? `Create Account & Import ${uploadSummary?.txCount ? `${uploadSummary.txCount} ` : ''}Transactions`
      : hasFile
        ? `Import ${uploadSummary?.txCount ? `${uploadSummary.txCount} ` : ''}Transactions into ${existingDest?.name || 'Account'}`
        : 'Create Account';

  const selectedStore = SHOPPING_STORES[selectedStoreIdx] || SHOPPING_STORES[0];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Accounts &amp; Statement Import</h2>
          <p className="page-subtitle">
            Create an account and upload PDF or CSV bank statements in one simple step — 100% private on your device.
          </p>
        </div>
        {totalLiveConnections > 0 && (
          <div className="toolbar">
            <button
              type="button"
              className="btn btn-emerald btn-sm"
              disabled={busy}
              onClick={handleAutoSyncAll}
            >
              <RefreshCw size={14} /> Refresh Banks ({totalLiveConnections})
            </button>
          </div>
        )}
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* =====================================================================
          MAIN ALL-IN-ONE CARD: Choose Upload Statement vs Add Account Manually
         ===================================================================== */}
      <form
        onSubmit={handleUnifiedSubmit}
        className="card"
        style={{ marginBottom: 16, borderColor: 'rgba(16, 185, 129, 0.4)' }}
      >
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title">
            <Upload size={16} color="#10b981" /> Add Bank, Card, or Statement
          </div>
          <span className="pill pill-credit">$0 Free · 100% Private</span>
        </div>

        <div className="segmented" style={{ width: '100%', marginBottom: 16 }}>
          <button
            type="button"
            style={{ flex: 1 }}
            className={entryMode === 'statement' ? 'active' : ''}
            onClick={() => setEntryMode('statement')}
          >
            Upload Statement (PDF / CSV)
          </button>
          <button
            type="button"
            style={{ flex: 1 }}
            className={entryMode === 'manual' ? 'active' : ''}
            onClick={() => {
              setEntryMode('manual');
              setTargetAccountId('__new__');
            }}
          >
            Add Account Manually
          </button>
        </div>

        {/* STEP 1: Bank / Wallet Dropdown + Direct Download Link */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#34d399', marginBottom: 6 }}>
            Step 1 — Pick Your Bank, Card, or Wallet
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <select
              className="select"
              style={{ flex: '1 1 240px', maxWidth: 340 }}
              value={selectedBankName}
              onChange={(e) => handleBankChange(e.target.value)}
            >
              {BANK_OPTIONS.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
            {entryMode === 'statement' && selectedBank.portalUrl && (
              <a
                href={selectedBank.portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                {selectedBank.buttonLabel} to Download File <ExternalLink size={12} />
              </a>
            )}
          </div>
          {entryMode === 'statement' && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
              {selectedBank.steps}
            </div>
          )}
        </div>

        {/* STEP 2: Upload PDF / CSV / OFX Statements (Tap-friendly Dropzone!) */}
        {entryMode === 'statement' && (
          <div
            style={{
              padding: 14,
              borderRadius: 11,
              background: 'var(--bg-subtle)',
              border: uploadSummary
                ? '1px solid rgba(16, 185, 129, 0.5)'
                : '1px dashed var(--border-strong)',
              marginBottom: 16,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: 6 }}>
                <FileText size={14} /> Step 2 — Choose Statement Files (PDF, CSV, or OFX)
              </div>
              {hasFile && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearUploadedFiles}>
                  <X size={13} /> Clear File
                </button>
              )}
            </div>

            <label
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '18px 14px',
                minHeight: 74,
                borderRadius: 10,
                background: 'rgba(99, 102, 241, 0.08)',
                border: '1px dashed rgba(129, 140, 248, 0.5)',
                cursor: pdfReading ? 'wait' : 'pointer',
                textAlign: 'center',
              }}
            >
              <input
                type="file"
                accept=".pdf,.csv,.ofx,.qfx,.txt,application/pdf"
                multiple
                disabled={pdfReading}
                onChange={handleStatementFile}
                style={{ display: 'none' }}
              />
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, color: '#c7d2fe' }}>
                <Upload size={17} />
                {pdfReading
                  ? 'Reading all pages privately on your device...'
                  : hasFile
                    ? 'Add or Replace Statement Files'
                    : 'Tap to Choose PDF or CSV Statement'}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Reads multi-page PDFs &amp; CSVs on your phone — nothing is uploaded to any server
              </span>
            </label>

            {uploadSummary && (
              <div style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.5 }}>
                <div style={{ color: '#34d399', fontWeight: 600 }}>
                  <CheckCircle2 size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  Ready to import {uploadSummary.txCount} transaction(s) from {uploadSummary.fileCount} file(s)!
                </div>
                {uploadSummary.pageSummary && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    Pages scanned: {uploadSummary.pageSummary}
                  </div>
                )}
                {uploadSummary.detected?.accountName && (
                  <div style={{ fontSize: 11.5, color: '#818cf8', marginTop: 2 }}>
                    Auto-detected from PDF: <strong>{uploadSummary.detected.accountName}</strong>
                    {uploadSummary.detected.balance != null
                      ? ` · Balance $${uploadSummary.detected.balance.toLocaleString()}`
                      : ''}
                  </div>
                )}
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ fontSize: 11.5 }}
                onClick={() => setShowAdvancedImport((v) => !v)}
              >
                {showAdvancedImport ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                Advanced Import Options
              </button>

              {showAdvancedImport && (
                <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
                    <input
                      type="checkbox"
                      checked={invertSign}
                      onChange={(e) => setInvertSign(e.target.checked)}
                    />
                    Negative numbers are purchases (standard for most bank CSVs)
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ alignSelf: 'flex-start', fontSize: 11.5 }}
                    onClick={() => setShowRawPreview((v) => !v)}
                  >
                    {showRawPreview ? 'Hide Raw Rows' : hasFile ? 'Preview / Edit Extracted Rows' : 'Or Paste Raw CSV Text'}
                  </button>
                  {showRawPreview && (
                    <textarea
                      className="textarea"
                      rows={4}
                      placeholder="Paste CSV rows (Date,Description,Amount) or inspect rows extracted from your PDF..."
                      value={stmtContent}
                      onChange={(e) => setStmtContent(e.target.value)}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: Pick Existing Account OR Create New Account RIGHT HERE! */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#818cf8', marginBottom: 6 }}>
            {entryMode === 'manual'
              ? 'Step 2 — Account Details'
              : 'Step 3 — Save Into Which Account? (Create New or Pick Existing)'}
          </div>

          {entryMode === 'statement' && (
            <div className="field" style={{ maxWidth: 420, marginBottom: isCreatingNew ? 12 : 0 }}>
              <select
                className="select"
                value={isCreatingNew ? '__new__' : targetAccountId}
                onChange={(e) => setTargetAccountId(e.target.value)}
              >
                <option value="__new__">+ Create New Account (Right Here)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.mask ? `(••${a.mask})` : ''} — ${a.balance.toLocaleString()}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isCreatingNew && (
            <div
              style={{
                padding: 14,
                borderRadius: 11,
                background: 'var(--bg-subtle)',
                border: '1px solid rgba(99, 102, 241, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div className="form-grid">
                <div className="field">
                  <label>Account Type</label>
                  <select
                    className="select"
                    value={acctType}
                    onChange={(e) => setAcctType(e.target.value)}
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label>Account Name</label>
                  <input
                    className="input"
                    placeholder="e.g., Chase Sapphire or Checking"
                    value={acctName}
                    onChange={(e) => setAcctName(e.target.value)}
                    required={isCreatingNew}
                  />
                </div>
              </div>

              <div className="form-grid">
                {selectedBankName === 'Other Bank / Credit Union' && (
                  <div className="field">
                    <label>Bank / Service Name</label>
                    <input
                      className="input"
                      placeholder="e.g., Navy Federal, SoFi"
                      value={customInstitution}
                      onChange={(e) => setCustomInstitution(e.target.value)}
                    />
                  </div>
                )}

                <div className="field">
                  <label>Current Balance ($ — optional)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    placeholder="0.00"
                    value={acctBalance}
                    onChange={(e) => setAcctBalance(e.target.value)}
                  />
                </div>
              </div>

              {(acctType === 'credit' || acctType === 'loan') && (
                <div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 4px', fontSize: 12 }}
                    onClick={() => setShowCardExtras((v) => !v)}
                  >
                    {showCardExtras ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    Optional Card Details (Last 4, Credit Limit, APR %)
                  </button>

                  {showCardExtras && (
                    <div className="form-grid" style={{ marginTop: 8 }}>
                      <div className="field">
                        <label>Last 4 Digits</label>
                        <input
                          className="input mono"
                          maxLength={4}
                          placeholder="4821"
                          value={acctMask}
                          onChange={(e) => setAcctMask(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Credit Limit ($)</label>
                        <input
                          type="number"
                          className="input mono"
                          placeholder="10000"
                          value={acctLimit}
                          onChange={(e) => setAcctLimit(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>APR (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          className="input mono"
                          placeholder="21.99"
                          value={acctApr}
                          onChange={(e) => setAcctApr(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ONE BIG ACTION BUTTON */}
        <button
          type="submit"
          className="btn btn-emerald"
          style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14.5 }}
          disabled={busy || pdfReading || (!isCreatingNew && !hasFile)}
        >
          {hasFile ? <Upload size={16} /> : <Plus size={16} />}
          {primaryBtnText}
        </button>
      </form>

      {/* =====================================================================
          CLEAN COLLAPSIBLE SECTIONS BELOW (Zero Clutter, Full Functionality!)
         ===================================================================== */}

      {/* 1. Apple Wallet / Google Wallet / Bank Alert Auto-Log */}
      <div className="card" style={{ marginBottom: 12 }}>
        <button
          type="button"
          onClick={() => setOpenSection(openSection === 'wallets' ? 'none' : 'wallets')}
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
            {openSection === 'wallets' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <Smartphone size={16} color="#38bdf8" />
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              Auto-Log New Purchases (Apple Wallet, Google Wallet &amp; Paste Alert)
            </span>
          </div>
          <span className="pill pill-credit">$0 Forever</span>
        </button>

        {openSection === 'wallets' && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Choose Method:</label>
              <select
                className="select"
                style={{ maxWidth: 300 }}
                value={walletMode}
                onChange={(e) => setWalletMode(e.target.value as 'iphone' | 'android' | 'paste')}
              >
                <option value="iphone">Apple Wallet (iPhone Shortcuts — All Cards)</option>
                <option value="android">Google Wallet &amp; Bank Alerts (Android)</option>
                <option value="paste">Paste Any Bank Text / Email Alert</option>
              </select>
            </div>

            {walletMode !== 'paste' && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 9,
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  fontSize: 12.5,
                }}
              >
                <strong>New Purchases Only:</strong> Connecting Apple Wallet or Google Wallet
                automatically logs <strong>new purchases going forward</strong> across your cards. To
                bring in past history, upload a monthly PDF or CSV statement in the box above!
              </div>
            )}

            {walletMode === 'iphone' && (() => {
              const base = `${window.location.origin}${window.location.pathname}?quick_alert=`;
              return (
                <div style={{ fontSize: 13, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 700, color: '#38bdf8' }}>
                    iPhone Setup (iOS 18+ Shortcuts — All Cards in Apple Wallet)
                  </div>

                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>Phase 1 — Create the Wallet Trigger</div>
                    <ol style={{ paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, color: 'var(--text-muted)' }}>
                      <li>Open Apple&apos;s built-in <strong>Shortcuts</strong> app → tap the <strong>Automation</strong> tab at the bottom.</li>
                      <li>Tap <strong>+</strong> (top right) → scroll down and tap <strong>Transaction</strong> <em>(Wallet icon)</em>.</li>
                      <li>Select <strong>all cards in your Apple Wallet</strong> you want to track → choose <strong>Run Immediately</strong> → tap <strong>Next</strong>.</li>
                      <li>Tap <strong>New Blank Automation</strong> <em>(or Create New Shortcut)</em>.</li>
                    </ol>
                  </div>

                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>Phase 2 — Add 4 Simple Actions (So Store Names With Spaces Work!)</div>
                    <ol style={{ paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--text-muted)' }}>
                      <li>
                        Add action <strong>Text</strong> and type:<br />
                        <code style={{ display: 'inline-block', marginTop: 3, padding: '3px 7px', borderRadius: 6, background: 'rgba(15,23,42,0.7)', color: '#e2e8f0', fontSize: 11.5 }}>
                          Spent [Amount] at [Merchant] on [Card or Pass]
                        </code>
                        <div style={{ fontSize: 11.5, marginTop: 3, color: '#a5b4fc' }}>
                          <strong>How to insert variables on modern iOS:</strong> Tap <strong>Shortcut Input</strong> above the keyboard → then <strong>tap the blue &ldquo;Shortcut Input&rdquo; bubble</strong> → scroll down and pick <strong>Amount</strong>. Repeat the exact same way to insert <strong>Merchant</strong> and <strong>Card or Pass</strong>!
                        </div>
                      </li>
                      <li>
                        Add action <strong>URL Encode</strong> <em>(it automatically connects to the Text block above so spaces, $, and &amp; never cause an &ldquo;Invalid URL&rdquo; error)</em>.
                      </li>
                      <li>
                        Add action <strong>URL</strong> → paste the link below, then tap <strong>URL Encoded Text</strong> right after the <code>=</code> sign:
                      </li>
                      <li>
                        Add action <strong>Open URLs</strong> <em>(it automatically opens the URL block above)</em> → tap <strong>Done</strong>!
                      </li>
                    </ol>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <code style={{ flex: '1 1 240px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                      {base}
                    </code>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => copyTriggerUrl(base, 'iPhone Apple Wallet base')}
                    >
                      Copy Base URL
                    </button>
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--text-dim)', lineHeight: 1.5 }}>
                    <strong>2 Quick Tips:</strong> (1) <strong>Don&apos;t test with the Play ▶ button</strong> in Shortcuts — iOS only fills in <em>Shortcut Input</em> during a real physical Apple Pay tap at a store terminal. (2) Apple only triggers this on <strong>in-store tap-to-pay</strong> (for online purchases &amp; past months, upload your monthly PDF/CSV statement above).
                  </div>
                </div>
              );
            })()}

            {walletMode === 'android' && (() => {
              const base = `${window.location.origin}${window.location.pathname}?quick_alert=`;
              const macroUrl = `${base}{not_title} {notification}`;
              return (
                <div style={{ fontSize: 13, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid rgba(16,185,129,0.35)' }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, color: '#34d399', marginBottom: 4 }}>
                      Option A — Zero Extra Apps (Works on Every Android Phone)
                    </div>
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
                      Install Liquid Money via Chrome (<strong>⋮ → Install app</strong>). Then anytime you
                      get a Google Wallet receipt email or bank purchase text, highlight it → tap{' '}
                      <strong>Share → Liquid Money</strong> and it logs automatically!
                    </p>
                  </div>

                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, color: '#38bdf8', marginBottom: 6 }}>
                      Option B — Fully Automatic on Every Tap (Free MacroDroid App)
                    </div>
                    <p style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 0, marginBottom: 8 }}>
                      <em>Note: Built-in Samsung Modes &amp; Routines cannot pass notification text into a URL, so free MacroDroid (from Google Play) works on all Android, Samsung, and Pixel phones.</em>
                    </p>
                    <ol style={{ paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: 'var(--text-muted)' }}>
                      <li>
                        <strong>Turn on Notification Access:</strong> Open Android <strong>Settings → Notification access</strong> <em>(or Apps → Special app access → Notification access)</em> → toggle <strong>MacroDroid ON</strong>.
                      </li>
                      <li>
                        <strong>Add Trigger:</strong> Open <strong>MacroDroid → Add Macro → Triggers (+)</strong> → <strong>Device Events → Notification → Notification Received</strong> → <strong>Select Application(s)</strong> → check <strong>Google Wallet</strong> <em>(and your bank apps like Chase/Citi/Amex)</em> → optionally set Text Content to <em>Contains <code>$</code></em> → tap <strong>OK</strong>.
                      </li>
                      <li>
                        <strong>Add Action:</strong> Tap <strong>Actions (+)</strong> → <strong>Web Interactions</strong> <em>(or Connectivity)</em> → <strong>Open Website</strong> → paste the URL below (or tap the <strong><code>{'{T}'}</code> Magic Text</strong> button to insert <code>{'{not_title}'}</code> and <code>{'{notification}'}</code> after <code>=</code>) → check <strong>URL Encode Parameters</strong> if shown → tap <strong>OK</strong>.
                      </li>
                      <li>
                        Name your macro (e.g., <em>Liquid Money Wallet</em>) and tap the <strong>✓</strong> checkmark to save!
                      </li>
                    </ol>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <code style={{ flex: '1 1 240px', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 11.5, wordBreak: 'break-all' }}>
                      {macroUrl}
                    </code>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => copyTriggerUrl(macroUrl, 'Android MacroDroid')}
                    >
                      Copy MacroDroid URL
                    </button>
                  </div>
                </div>
              );
            })()}

            {walletMode === 'paste' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <textarea
                  className="textarea"
                  rows={3}
                  placeholder="Paste any bank text/email alert (e.g., You spent $18.45 at Starbucks on Chase ending in 4821)..."
                  value={smartText}
                  onChange={(e) => setSmartText(e.target.value)}
                />
                <div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy || !smartText.trim()}
                    onClick={handleSmartPasteImport}
                  >
                    <Sparkles size={13} /> Add Transaction
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Itemized Shopping Receipts */}
      <div className="card" style={{ marginBottom: 12 }}>
        <button
          type="button"
          onClick={() => setOpenSection(openSection === 'receipts' ? 'none' : 'receipts')}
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
            {openSection === 'receipts' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <ShoppingBag size={16} color="#f59e0b" />
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              Itemized Shopping Receipts (Amazon, Target, Costco, Walmart, Home Depot)
            </span>
          </div>
          <span className="pill pill-amazon">Exact Items</span>
        </button>

        {openSection === 'receipts' && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <select
                className="select"
                style={{ flex: '1 1 220px', maxWidth: 300 }}
                value={selectedStoreIdx}
                onChange={(e) => setSelectedStoreIdx(Number(e.target.value))}
              >
                {SHOPPING_STORES.map((s, idx) => (
                  <option key={s.name} value={idx}>
                    {s.name}
                  </option>
                ))}
              </select>
              <a
                href={selectedStore.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                Open {selectedStore.name} <ExternalLink size={12} />
              </a>
              {onNavigate && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onNavigate('receipts')}
                >
                  Upload in Receipts →
                </button>
              )}
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: 0 }}>
              {selectedStore.note}
            </p>
          </div>
        )}
      </div>

      {/* 3. Optional Live Automatic Bank Feed (SimpleFIN / Developer Plaid) */}
      <div className="card">
        <button
          type="button"
          onClick={() => setOpenSection(openSection === 'live' ? 'none' : 'live')}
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
            {openSection === 'live' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <Link2 size={16} color="#818cf8" />
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              Advanced: Automatic Live Bank Sync (SimpleFIN / Plaid)
            </span>
          </div>
          <span className="pill pill-fuzzy">
            {totalLiveConnections > 0 ? `${totalLiveConnections} Connected` : 'Optional'}
          </span>
        </button>

        {openSection === 'live' && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {notice && <div className="alert-banner alert-success" style={{ marginBottom: 0 }}>{notice}</div>}
            {error && <div className="alert-banner alert-error" style={{ marginBottom: 0 }}>{error}</div>}

            {status?.staticPwaMode && (
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <strong style={{ fontSize: 13 }}>Step 0 (Phones Only): Free Cloudflare Relay URL</strong>
                  <span className={`pill ${status.relayUrl ? 'pill-credit' : 'pill-fuzzy'}`}>
                    {status.relayUrl ? 'Saved ✓' : 'Required on Phones'}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
                  Deploy{' '}
                  <a
                    href="https://github.com/patrickchristianandrews/liquid-money/blob/main/cloudflare-worker/bank-relay.js"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#38bdf8' }}
                  >
                    bank-relay.js
                  </a>{' '}
                  on{' '}
                  <a href="https://dash.cloudflare.com/" target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8' }}>
                    Cloudflare Workers ($0)
                  </a>{' '}
                  and paste the URL here:
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: '1 1 220px' }}
                    placeholder="https://liquid-money-relay.<name>.workers.dev"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={saveRelayUrl}>
                    Save Relay
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Live Sync Service:</label>
              <select
                className="select"
                style={{ maxWidth: 320 }}
                value={liveProvider}
                onChange={(e) => setLiveProvider(e.target.value as 'simplefin' | 'plaid')}
              >
                <option value="simplefin">SimpleFIN Bridge ($1.50/mo · Easiest 1-Code Setup)</option>
                <option value="plaid">Plaid Link ($0 Free Trial · Up to 10 Banks · Developer Keys)</option>
              </select>
            </div>

            {liveProvider === 'simplefin' ? (
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  1. Log into your banks on SimpleFIN → 2. Copy your Setup Token → 3. Paste below:
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <a href="https://beta-bridge.simplefin.org/" target="_blank" rel="noopener noreferrer" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                    1. SimpleFIN Site <ExternalLink size={12} />
                  </a>
                  <a href="https://beta-bridge.simplefin.org/simplefin/create" target="_blank" rel="noopener noreferrer" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                    2. Get Token <ExternalLink size={12} />
                  </a>
                  {status && status.simplefin.connections.length > 0 && (
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={handleSimpleFinSync}>
                      <RefreshCw size={12} /> Sync Now
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input mono"
                    style={{ flex: '1 1 220px' }}
                    placeholder="Paste SimpleFIN Setup Token..."
                    value={sfinToken}
                    onChange={(e) => setSfinToken(e.target.value)}
                  />
                  <button type="button" className="btn btn-emerald btn-sm" disabled={busy || !sfinToken.trim()} onClick={handleSimpleFinClaim}>
                    <Shield size={13} /> Connect
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    1. Copy keys from Plaid Portal → 2. Paste below → 3. Tap <strong>Open Bank Login</strong> right here:
                  </span>
                  {status?.plaid.configured && (
                    <span className="pill pill-credit">
                      <CheckCircle2 size={11} /> Keys Saved ({status.plaid.env})
                    </span>
                  )}
                </div>
                <div className="form-grid">
                  <select className="select" value={plaidEnv} onChange={(e) => setPlaidEnv(e.target.value as 'sandbox' | 'production')}>
                    <option value="production">Production ($0 Free Trial — 10 Banks)</option>
                    <option value="sandbox">Sandbox (Test)</option>
                  </select>
                  <input className="input mono" placeholder={status?.plaid.clientIdPreview || 'Plaid client_id'} value={plaidClientId} onChange={(e) => setPlaidClientId(e.target.value)} />
                  <input type="password" className="input mono" placeholder="Plaid secret" value={plaidSecret} onChange={(e) => setPlaidSecret(e.target.value)} />
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <a href="https://dashboard.plaid.com/developers/keys" target="_blank" rel="noopener noreferrer" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                    1. Plaid Keys Portal <ExternalLink size={12} />
                  </a>
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={savePlaid}>
                    {busy ? 'Saving...' : '2. Save Keys'}
                  </button>
                  <button type="button" className="btn btn-sm btn-emerald" disabled={busy} onClick={launchPlaidLink}>
                    {busy ? 'Opening...' : '3. Open Bank Login'}
                  </button>
                  {status && status.plaid.connections.length > 0 && (
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={handlePlaidSync}>
                      <RefreshCw size={12} /> Sync Plaid
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Discreet Sample Data & Reset Footer */}
      <div
        className="card"
        style={{
          marginTop: 14,
          padding: '12px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
          Want to try sample numbers or clear your vault? (Auto-backup checkpoint is saved first.)
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={handleDemoReset}>
            <Sparkles size={13} /> Load Sample Data
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#fda4af' }}
            disabled={busy}
            onClick={() => setShowClearModal(true)}
          >
            <Trash2 size={13} /> Clear Data
          </button>
        </div>
      </div>

      {/* Clear Sample / Start Fresh Modal */}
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

import React, { useEffect, useState, useCallback } from 'react';
import {
  LayoutDashboard,
  Receipt,
  Package,
  PiggyBank,
  CreditCard,
  ShieldCheck,
  Droplets,
  Lock,
  Menu,
  X,
  Download,
  Users,
} from 'lucide-react';
import { api, setCsrfToken, setUnauthorizedHandler } from './api';
import type { AuthStatus, OverviewResponse } from './types';
import { LockScreen } from './components/LockScreen';
import { OverviewView } from './components/OverviewView';
import { TransactionsView } from './components/TransactionsView';
import { StoresView } from './components/StoresView';
import { FuzzyStudioView } from './components/FuzzyStudioView';
import { AmazonView } from './components/AmazonView';
import { DebtView } from './components/DebtView';
import { NetWorthView } from './components/NetWorthView';
import { ConnectView } from './components/ConnectView';
import { SecurityView } from './components/SecurityView';
import { BudgetsFundsView } from './components/BudgetsFundsView';
import { AffordabilityPlannerView } from './components/AffordabilityPlannerView';
import { SpendingCyclesView } from './components/SpendingCyclesView';
import { RecurringView } from './components/RecurringView';
import { CardsOptimizerView } from './components/CardsOptimizerView';
import { TransferPlanAdvisorView } from './components/TransferPlanAdvisorView';
import { CreditScoreView } from './components/CreditScoreView';
import { TaxReportsView } from './components/TaxReportsView';
import { ShareInstallView } from './components/ShareInstallView';
import { FamilyVaultsView } from './components/FamilyVaultsView';
import { RetirementView } from './components/RetirementView';
import { MortgageView } from './components/MortgageView';
import { CashflowView } from './components/CashflowView';

type Pillar = 'overview' | 'transactions' | 'receipts' | 'budgets' | 'credit' | 'vault';
type TxSubTab = 'ledger' | 'stores' | 'fuzzy' | 'tax';
type BudgetSubTab = 'cashflow' | 'afford' | 'cycles' | 'recurring' | 'budgets';
type CreditSubTab = 'debt' | 'mortgage' | 'retirement' | 'advisor' | 'optimizer' | 'scores' | 'networth';
type VaultSubTab = 'connect' | 'family' | 'security' | 'share';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

class ViewErrorBoundary extends React.Component<
  { resetKey: string; children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { resetKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card" style={{ borderColor: 'rgba(244, 63, 94, 0.4)', margin: '12px 0' }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: '#fda4af', marginBottom: 6 }}>
            This section hit an unexpected hiccup
          </h3>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
            {this.state.error.message || 'Please tap Retry below. Your encrypted vault data is completely safe.'}
          </p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => this.setState({ error: null })}
          >
            Retry Section
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [pillar, setPillar] = useState<Pillar>('overview');
  const [txSub, setTxSub] = useState<TxSubTab>('ledger');
  const [budgetSub, setBudgetSub] = useState<BudgetSubTab>('cashflow');
  const [creditSub, setCreditSub] = useState<CreditSubTab>('debt');
  const [vaultSub, setVaultSub] = useState<VaultSubTab>('connect');
  const [includeIsolated, setIncludeIsolated] = useState(false);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [bankSyncState, setBankSyncState] = useState<'idle' | 'syncing' | 'synced'>('idle');
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);
  const [captureBanner, setCaptureBanner] = useState<string | null>(null);
  const lastAutoSyncAttemptRef = React.useRef<number>(0);

  // Capture incoming iPhone Apple Pay Shortcut / Android Notification / Android Share Sheet URL params immediately
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const quickAlert = sp.get('quick_alert') || sp.get('shared_text') || sp.get('shared_title');
    const isQuickTx = sp.get('quick_tx') === '1' || sp.has('amount');
    if (quickAlert) {
      sessionStorage.setItem('lm_pending_capture', JSON.stringify({ text: quickAlert }));
      window.history.replaceState({}, '', window.location.pathname);
    } else if (isQuickTx) {
      const amount = sp.get('amount') || '';
      const merchant = sp.get('merchant') || sp.get('name') || 'Apple Pay Purchase';
      const card = sp.get('card') || '';
      if (amount) {
        const synthetic = `You spent $${amount} at ${merchant}${card ? ` on ${card}` : ''}`;
        sessionStorage.setItem('lm_pending_capture', JSON.stringify({ text: synthetic }));
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => window.removeEventListener('beforeinstallprompt', onInstall);
  }, []);

  const checkAuth = useCallback(async () => {
    const st = await api<AuthStatus>('/auth/status');
    setCsrfToken(st.csrfToken);
    setAuth(st);
  }, []);

  const loadOverview = useCallback(async () => {
    const data = await api<OverviewResponse>(
      `/overview?includeIsolated=${includeIsolated}`
    );
    setOverview(data);
  }, [includeIsolated]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setOverview(null);
      checkAuth();
    });
    checkAuth();
  }, [checkAuth]);

  const runAutoSyncOnResume = useCallback(
    async (force = false) => {
      const now = Date.now();
      // Throttle background resume syncs to every 10 minutes unless forced on initial unlock
      if (!force && now - lastAutoSyncAttemptRef.current < 10 * 60 * 1000) return;
      lastAutoSyncAttemptRef.current = now;
      try {
        setBankSyncState('syncing');
        const res = await api<{
          connectedCount: number;
          accounts: number;
          transactions: number;
        }>('/connectors/auto-sync', { method: 'POST' });
        if (res.connectedCount > 0) {
          setBankSyncState('synced');
          setLastSyncSummary(
            res.transactions > 0
              ? `Synced +${res.transactions} new tx`
              : `Auto-synced ${res.accounts} acct${res.accounts === 1 ? '' : 's'}`
          );
          await loadOverview();
        } else {
          setBankSyncState('idle');
        }
      } catch {
        setBankSyncState('idle');
      }
    },
    [loadOverview]
  );

  useEffect(() => {
    if (auth?.authenticated) {
      loadOverview();
      runAutoSyncOnResume(true);

      // Process any queued iPhone Shortcut / Android Notification / Share Sheet auto-capture
      const pendingRaw = sessionStorage.getItem('lm_pending_capture');
      if (pendingRaw) {
        sessionStorage.removeItem('lm_pending_capture');
        try {
          const parsed = JSON.parse(pendingRaw) as { text?: string };
          if (parsed.text) {
            api<{ imported: number; items?: Array<{ storeName: string; amount: number; accountName: string }> }>(
              '/connectors/smart-paste',
              { method: 'POST', body: JSON.stringify({ text: parsed.text }) }
            )
              .then((res) => {
                if (res.imported > 0 && res.items?.[0]) {
                  const first = res.items[0];
                  setCaptureBanner(
                    `Auto-logged $${first.amount.toFixed(2)} at ${first.storeName} (${first.accountName})!`
                  );
                } else {
                  setCaptureBanner('Captured alert already logged (duplicate skipped).');
                }
                loadOverview();
              })
              .catch(() => {});
          }
        } catch {
          // ignore malformed pending capture
        }
      }
    }
  }, [auth?.authenticated, loadOverview, runAutoSyncOnResume]);

  // Automatically refresh all connected banks whenever the user reopens/resumes the phone app
  useEffect(() => {
    if (!auth?.authenticated) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadOverview();
        runAutoSyncOnResume(false);
      }
    };
    const onFocus = () => {
      runAutoSyncOnResume(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [auth?.authenticated, loadOverview, runAutoSyncOnResume]);

  const handleLock = async () => {
    await api('/auth/lock', { method: 'POST' });
    setCsrfToken(null);
    setOverview(null);
    setMobileMenuOpen(false);
    await checkAuth();
  };

  // Smart deep-navigation helper from Overview shortcuts
  const navigateTo = (target: string) => {
    setMobileMenuOpen(false);
    if (target === 'overview') return setPillar('overview');
    if (target === 'transactions') {
      setPillar('transactions');
      setTxSub('ledger');
      return;
    }
    if (target === 'stores') {
      setPillar('transactions');
      setTxSub('stores');
      return;
    }
    if (target === 'fuzzy') {
      setPillar('transactions');
      setTxSub('fuzzy');
      return;
    }
    if (target === 'tax') {
      setPillar('transactions');
      setTxSub('tax');
      return;
    }
    if (target === 'amazon' || target === 'receipts') {
      setPillar('receipts');
      return;
    }
    if (target === 'budgets') {
      setPillar('budgets');
      setBudgetSub('budgets');
      return;
    }
    if (target === 'afford') {
      setPillar('budgets');
      setBudgetSub('afford');
      return;
    }
    if (target === 'cycles') {
      setPillar('budgets');
      setBudgetSub('cycles');
      return;
    }
    if (target === 'recurring') {
      setPillar('budgets');
      setBudgetSub('recurring');
      return;
    }
    if (target === 'debt') {
      setPillar('credit');
      setCreditSub('debt');
      return;
    }
    if (target === 'advisor') {
      setPillar('credit');
      setCreditSub('advisor');
      return;
    }
    if (target === 'optimizer') {
      setPillar('credit');
      setCreditSub('optimizer');
      return;
    }
    if (target === 'scores') {
      setPillar('credit');
      setCreditSub('scores');
      return;
    }
    if (target === 'networth') {
      setPillar('credit');
      setCreditSub('networth');
      return;
    }
    if (target === 'connect' || target === 'vault') {
      setPillar('vault');
      setVaultSub('connect');
      return;
    }
    if (target === 'security') {
      setPillar('vault');
      setVaultSub('security');
      return;
    }
    if (target === 'family') {
      setPillar('vault');
      setVaultSub('family');
      return;
    }
    if (target === 'cashflow' || target === 'income' || target === 'bills') {
      setPillar('budgets');
      setBudgetSub('cashflow');
      return;
    }
    if (target === 'mortgage') {
      setPillar('credit');
      setCreditSub('mortgage');
      return;
    }
    if (target === 'retirement' || target === '401k') {
      setPillar('credit');
      setCreditSub('retirement');
      return;
    }
    if (target === 'share') {
      setPillar('vault');
      setVaultSub('share');
    }
  };

  // Auto-scroll active sub-tab pill into view on mobile when deep-linking or switching tabs
  useEffect(() => {
    if (!auth?.authenticated) return;
    const activeBtn = document.querySelector('.main-area .segmented button.active');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [auth?.authenticated, pillar, txSub, budgetSub, creditSub, vaultSub]);

  if (!auth) {
    return (
      <div className="lock-screen">
        <div style={{ color: 'var(--text-muted)' }}>Connecting to local Liquid Money server...</div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <LockScreen
        status={auth}
        onAuthenticated={async () => {
          await checkAuth();
        }}
      />
    );
  }

  const pillars: Array<{ id: Pillar; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'overview', label: 'Home', icon: <LayoutDashboard size={17} /> },
    {
      id: 'transactions',
      label: 'Spending',
      icon: <Receipt size={17} />,
      badge:
        overview && overview.insights.isolatedSummary.count > 0
          ? `${overview.insights.isolatedSummary.count} plan`
          : undefined,
    },
    { id: 'receipts', label: 'Receipts', icon: <Package size={17} /> },
    { id: 'budgets', label: 'Budget & Bills', icon: <PiggyBank size={17} /> },
    { id: 'credit', label: 'Wealth & Debt', icon: <CreditCard size={17} /> },
    { id: 'vault', label: 'Banks & Vault', icon: <ShieldCheck size={17} /> },
  ];

  const triggerQuickInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  return (
    <div>
      {/* Mobile Header */}
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div className="brand-icon" style={{ width: 30, height: 30 }}>
            <Droplets size={16} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Liquid Money</div>
            {auth.currentUser && (
              <div style={{ fontSize: 11, color: '#10b981' }}>
                @{auth.currentUser.username}
                {bankSyncState === 'syncing'
                  ? ' · Syncing banks...'
                  : lastSyncSummary
                    ? ` · ${lastSyncSummary}`
                    : ''}
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${pillar === 'vault' && vaultSub === 'connect' ? 'btn-primary' : 'btn-emerald'}`}
            onClick={() => {
              setMobileMenuOpen(false);
              setPillar('vault');
              setVaultSub('connect');
            }}
          >
            Add Banks
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />} Menu
          </button>
        </div>
      </div>

      <div className="app-shell">
        {mobileMenuOpen && (
          <div
            className="mobile-drawer-backdrop"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}
        {/* Clean 6-Pillar Sidebar */}
        <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <div className="brand" style={{ justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <div className="brand-icon">
                <Droplets size={20} />
              </div>
              <div>
                <div className="brand-name">Liquid Money</div>
                <div className="brand-sub">
                  {auth.currentUser ? `@${auth.currentUser.username}` : 'Encrypted Vault'}
                </div>
              </div>
            </div>
            {mobileMenuOpen && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={16} />
              </button>
            )}
          </div>

          <nav style={{ flex: 1 }}>
            <div className="nav-section-label">Workspace</div>
            <div className="nav-list">
              {pillars.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-btn ${pillar === item.id ? 'active' : ''}`}
                  onClick={() => {
                    setPillar(item.id);
                    setMobileMenuOpen(false);
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge && <span className="nav-badge">{item.badge}</span>}
                </button>
              ))}
            </div>
          </nav>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'center', width: '100%' }}
              onClick={() => {
                setPillar('vault');
                setVaultSub('family');
                setMobileMenuOpen(false);
              }}
            >
              <Users size={14} /> Family / Partner Vaults
            </button>
            {installPrompt && (
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                style={{ justifyContent: 'center', width: '100%' }}
                onClick={triggerQuickInstall}
              >
                <Download size={14} /> Install App
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ justifyContent: 'center', width: '100%' }}
              onClick={handleLock}
            >
              <Lock size={14} /> Lock Vault
            </button>
          </div>
        </aside>

        <main className="main-area">
          {captureBanner && (
            <div
              className="alert-banner alert-success"
              style={{ marginBottom: 14, justifyContent: 'space-between' }}
            >
              <span>{captureBanner}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCaptureBanner(null)}>
                Dismiss
              </button>
            </div>
          )}
          {!overview ? (
            <div style={{ color: 'var(--text-muted)', padding: 30 }}>Loading vault data...</div>
          ) : (
            <ViewErrorBoundary resetKey={`${pillar}-${txSub}-${budgetSub}-${creditSub}-${vaultSub}`}>
              {/* PILLAR 1: OVERVIEW */}
              {pillar === 'overview' && (
                <OverviewView
                  data={overview}
                  includeIsolated={includeIsolated}
                  onToggleIsolated={setIncludeIsolated}
                  onNavigate={navigateTo}
                  onRefresh={loadOverview}
                />
              )}

              {/* PILLAR 2: TRANSACTIONS (Ledger | By Store | Fuzzy Cleanup | Tax & Reports) */}
              {pillar === 'transactions' && (
                <div>
                  <div style={{ marginBottom: 18 }}>
                    <div className="segmented">
                      <button
                        type="button"
                        className={txSub === 'ledger' ? 'active' : ''}
                        onClick={() => setTxSub('ledger')}
                      >
                        All Activity
                      </button>
                      <button
                        type="button"
                        className={txSub === 'stores' ? 'active' : ''}
                        onClick={() => setTxSub('stores')}
                      >
                        By Store
                      </button>
                      <button
                        type="button"
                        className={txSub === 'fuzzy' ? 'active' : ''}
                        onClick={() => setTxSub('fuzzy')}
                      >
                        Fix Store Names
                      </button>
                      <button
                        type="button"
                        className={txSub === 'tax' ? 'active' : ''}
                        onClick={() => setTxSub('tax')}
                      >
                        Tax &amp; Tips
                      </button>
                    </div>
                  </div>
                  {txSub === 'ledger' && (
                    <TransactionsView
                      accounts={overview.netWorth.accounts}
                      onDataChanged={loadOverview}
                    />
                  )}
                  {txSub === 'stores' && <StoresView onDataChanged={loadOverview} />}
                  {txSub === 'fuzzy' && <FuzzyStudioView onDataChanged={loadOverview} />}
                  {txSub === 'tax' && <TaxReportsView onDataChanged={loadOverview} />}
                </div>
              )}

              {/* PILLAR 3: RECEIPTS (Amazon & Multi-Retailer) */}
              {pillar === 'receipts' && <AmazonView onDataChanged={loadOverview} />}

              {/* PILLAR 4: BUDGETS & PLANS (Income & Cashflow | Can I Afford This? | Spending Cycles | Recurring | Budgets & Funds) */}
              {pillar === 'budgets' && (
                <div>
                  <div style={{ marginBottom: 18 }}>
                    <div className="segmented">
                      <button
                        type="button"
                        className={budgetSub === 'cashflow' ? 'active' : ''}
                        onClick={() => setBudgetSub('cashflow')}
                      >
                        Income, Bills &amp; Cashflow
                      </button>
                      <button
                        type="button"
                        className={budgetSub === 'afford' ? 'active' : ''}
                        onClick={() => setBudgetSub('afford')}
                      >
                        Can I Afford This?
                      </button>
                      <button
                        type="button"
                        className={budgetSub === 'cycles' ? 'active' : ''}
                        onClick={() => setBudgetSub('cycles')}
                      >
                        Spending Cycles
                      </button>
                      <button
                        type="button"
                        className={budgetSub === 'recurring' ? 'active' : ''}
                        onClick={() => setBudgetSub('recurring')}
                      >
                        Subscriptions &amp; Reminders
                      </button>
                      <button
                        type="button"
                        className={budgetSub === 'budgets' ? 'active' : ''}
                        onClick={() => setBudgetSub('budgets')}
                      >
                        Budgets &amp; Goals
                      </button>
                    </div>
                  </div>
                  {budgetSub === 'cashflow' && <CashflowView onDataChanged={loadOverview} onNavigate={navigateTo} />}
                  {budgetSub === 'afford' && (
                    <AffordabilityPlannerView
                      accounts={overview.netWorth.accounts}
                      onDataChanged={loadOverview}
                      onNavigate={navigateTo}
                    />
                  )}
                  {budgetSub === 'cycles' && <SpendingCyclesView onDataChanged={loadOverview} />}
                  {budgetSub === 'recurring' && (
                    <RecurringView
                      accounts={overview.netWorth.accounts}
                      onDataChanged={loadOverview}
                    />
                  )}
                  {budgetSub === 'budgets' && <BudgetsFundsView onDataChanged={loadOverview} />}
                </div>
              )}

              {/* PILLAR 5: CREDIT & WEALTH */}
              {pillar === 'credit' && (
                <div>
                  <div style={{ marginBottom: 18 }}>
                    <div className="segmented">
                      <button
                        type="button"
                        className={creditSub === 'debt' ? 'active' : ''}
                        onClick={() => setCreditSub('debt')}
                      >
                        Debt &amp; Payoff
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'mortgage' ? 'active' : ''}
                        onClick={() => setCreditSub('mortgage')}
                      >
                        Mortgage &amp; Payoff
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'retirement' ? 'active' : ''}
                        onClick={() => setCreditSub('retirement')}
                      >
                        401(k) &amp; Retirement
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'advisor' ? 'active' : ''}
                        onClick={() => setCreditSub('advisor')}
                      >
                        Payoff &amp; 0% Advisor
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'optimizer' ? 'active' : ''}
                        onClick={() => setCreditSub('optimizer')}
                      >
                        Rewards &amp; 0% Promos
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'scores' ? 'active' : ''}
                        onClick={() => setCreditSub('scores')}
                      >
                        Free Credit Scores
                      </button>
                      <button
                        type="button"
                        className={creditSub === 'networth' ? 'active' : ''}
                        onClick={() => setCreditSub('networth')}
                      >
                        Net Worth
                      </button>
                    </div>
                  </div>
                  {creditSub === 'debt' && <DebtView />}
                  {creditSub === 'mortgage' && <MortgageView onDataChanged={loadOverview} />}
                  {creditSub === 'retirement' && <RetirementView onDataChanged={loadOverview} />}
                  {creditSub === 'advisor' && (
                    <TransferPlanAdvisorView
                      onDataChanged={loadOverview}
                      onNavigate={navigateTo}
                    />
                  )}
                  {creditSub === 'optimizer' && (
                    <CardsOptimizerView
                      rewards={overview.rewards}
                      cycles={overview.statementCycles}
                      promoAlerts={overview.promoAlerts}
                    />
                  )}
                  {creditSub === 'scores' && <CreditScoreView />}
                  {creditSub === 'networth' && (
                    <NetWorthView netWorth={overview.netWorth} onDataChanged={loadOverview} />
                  )}
                </div>
              )}

              {/* PILLAR 6: VAULT & SHARE (Connect | Family/Partner Vaults | Security & Backups | Phone App & Share) */}
              {pillar === 'vault' && (
                <div>
                  <div style={{ marginBottom: 18 }}>
                    <div className="segmented">
                      <button
                        type="button"
                        className={vaultSub === 'connect' ? 'active' : ''}
                        onClick={() => setVaultSub('connect')}
                      >
                        Add Banks
                      </button>
                      <button
                        type="button"
                        className={vaultSub === 'family' ? 'active' : ''}
                        onClick={() => setVaultSub('family')}
                      >
                        Family &amp; Partner Vaults
                      </button>
                      <button
                        type="button"
                        className={vaultSub === 'security' ? 'active' : ''}
                        onClick={() => setVaultSub('security')}
                      >
                        Security &amp; Backups
                      </button>
                      <button
                        type="button"
                        className={vaultSub === 'share' ? 'active' : ''}
                        onClick={() => setVaultSub('share')}
                      >
                        Phone App &amp; Share
                      </button>
                    </div>
                  </div>
                  {vaultSub === 'connect' && (
                    <ConnectView
                      accounts={overview.netWorth.accounts}
                      onDataChanged={loadOverview}
                      onNavigate={navigateTo}
                    />
                  )}
                  {vaultSub === 'family' && (
                    <FamilyVaultsView
                      auth={auth}
                      onLock={handleLock}
                      onVaultCreatedAndSwitched={checkAuth}
                    />
                  )}
                  {vaultSub === 'security' && (
                    <SecurityView
                      username={auth.currentUser?.username || 'personal'}
                      onLock={handleLock}
                      onDataChanged={loadOverview}
                    />
                  )}
                  {vaultSub === 'share' && (
                    <ShareInstallView
                      externalPrompt={installPrompt}
                      onExternalInstall={triggerQuickInstall}
                    />
                  )}
                </div>
              )}
            </ViewErrorBoundary>
          )}
        </main>
      </div>

      {/* Focused 5-Tab Native-Style Mobile Bottom Bar */}
      <nav className="mobile-nav">
        <button type="button" className={pillar === 'overview' ? 'active' : ''} onClick={() => setPillar('overview')}>
          <LayoutDashboard size={19} />
          <span>Home</span>
        </button>
        <button type="button" className={pillar === 'transactions' ? 'active' : ''} onClick={() => setPillar('transactions')}>
          <Receipt size={19} />
          <span>Spending</span>
        </button>
        <button type="button" className={pillar === 'receipts' ? 'active' : ''} onClick={() => setPillar('receipts')}>
          <Package size={19} />
          <span>Receipts</span>
        </button>
        <button type="button" className={pillar === 'budgets' ? 'active' : ''} onClick={() => setPillar('budgets')}>
          <PiggyBank size={19} />
          <span>Budget</span>
        </button>
        <button type="button" className={pillar === 'credit' ? 'active' : ''} onClick={() => setPillar('credit')}>
          <CreditCard size={19} />
          <span>Wealth</span>
        </button>
      </nav>
    </div>
  );
}

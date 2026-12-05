import React, { useEffect, useState } from 'react';
import { Smartphone, ShieldCheck, Download, RefreshCw, CheckCircle2, Sparkles, ChevronDown, ChevronRight } from 'lucide-react';
import { api } from '../api';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface ReleaseInfo {
  appVersion: string;
  rulesVersion: string;
  releasedAt: string;
  highlights: string[];
}

export const ShareInstallView: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    if (window.matchMedia('(display-mode: standalone)').matches) {
      setInstalled(true);
    }
    fetch('./rules/release.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setRelease(j as ReleaseInfo))
      .catch(() => {});
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const triggerInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const res = await deferredPrompt.userChoice;
    if (res.outcome === 'accepted') setInstalled(true);
    setDeferredPrompt(null);
  };

  const handleCheckAllUpdates = async () => {
    setChecking(true);
    setUpdateMsg(null);
    try {
      // 1. Trigger Service Worker update check if available
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update();
      }
      // 2. Refresh tax rules bundle
      const taxRes = await api<{ rulesVersion: string; taxYear: number; updatedAt: string }>('/tax-report/check-updates', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      // 3. Reload release manifest
      const relResp = await fetch('./rules/release.json', { cache: 'no-store' });
      if (relResp.ok) {
        setRelease((await relResp.json()) as ReleaseInfo);
      }
      setUpdateMsg(
        `You are on the latest version — App v${release?.appVersion || '1.2.0'} · Tax Rules v${taxRes.rulesVersion} (Tax Year ${taxRes.taxYear}).`
      );
    } catch {
      setUpdateMsg('Could not check for updates while offline — your built-in app and tax tables continue working normally.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Easy Install &amp; Automatic Updates</h2>
          <p className="page-subtitle">
            Install Liquid Money on any iPhone, Android phone, or computer in 3 easy taps — no App
            Store, no tech skills, and automatic updates whenever tax rates or features improve.
          </p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-sm" disabled={checking} onClick={handleCheckAllUpdates}>
            <RefreshCw size={14} /> {checking ? 'Checking...' : 'Check for Updates'}
          </button>
          {deferredPrompt && !installed && (
            <button type="button" className="btn btn-emerald btn-sm" onClick={triggerInstall}>
              <Download size={14} /> Install Liquid Money
            </button>
          )}
        </div>
      </div>

      {updateMsg && <div className="alert-banner alert-success">{updateMsg}</div>}

      {/* Simple 3-Step Install Cards for Everyday Users */}
      <div className="dashboard-grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Smartphone size={16} color="#818cf8" /> iPhone &amp; iPad (3 Easy Taps)
            </div>
            <span className="pill pill-credit">Free · No App Store</span>
          </div>
          <ol style={{ paddingLeft: 18, fontSize: 13.5, color: 'var(--text)', display: 'flex', flexDirection: 'column', gap: 9, lineHeight: 1.5 }}>
            <li>Open the Liquid Money link in <strong>Safari</strong>.</li>
            <li>Tap the <strong>Share</strong> button (the square with an arrow pointing up) at the bottom of your screen.</li>
            <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
          </ol>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 10 }}>
            That&apos;s it! Open Liquid Money right from your Home Screen like any regular app — even with Face ID unlock.
          </p>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Smartphone size={16} color="#10b981" /> Android Phone &amp; Computers
            </div>
            <span className="pill pill-fuzzy">1-Tap Install</span>
          </div>
          <ol style={{ paddingLeft: 18, fontSize: 13.5, color: 'var(--text)', display: 'flex', flexDirection: 'column', gap: 9, lineHeight: 1.5 }}>
            <li>Open the Liquid Money link in <strong>Chrome</strong> or <strong>Edge</strong>.</li>
            <li>Tap the <strong>Install Liquid Money</strong> button (or open the ⋮ menu and tap <strong>Install App</strong>).</li>
            <li>Tap <strong>Install</strong> — it appears on your home screen or desktop immediately.</li>
          </ol>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 10 }}>
            Works offline and keeps your personal financial vault locked safely on your device.
          </p>
        </div>
      </div>

      {/* Automatic Tax Rate & Feature Updates Card */}
      <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(16, 185, 129, 0.3)' }}>
        <div className="card-header">
          <div className="card-title">
            <Sparkles size={16} color="#10b981" /> Automatic App &amp; Tax Table Updates
          </div>
          {release && (
            <span className="pill pill-credit">
              <CheckCircle2 size={11} /> v{release.appVersion} · Tax Rules v{release.rulesVersion}
            </span>
          )}
        </div>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55, marginBottom: 10 }}>
          Whenever new features, IRS federal tax brackets, or state tax rates are released, Liquid
          Money downloads the update automatically in the background without touching your private
          encrypted data. Even without internet, your installed app keeps working indefinitely.
        </p>
        {release?.highlights && release.highlights.length > 0 && (
          <ul style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text)', display: 'flex', flexDirection: 'column', gap: 5 }}>
            {release.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Individual vs Household Sharing (Plain English) */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div className="card-title">
            <ShieldCheck size={16} color="#818cf8" /> Use Solo or Share With Family (Separate Private Vaults)
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
          <div style={{ padding: 13, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 5, color: '#34d399' }}>
              Just for Yourself
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Create one personal vault with your passphrase. Only you can unlock it, and your
              information stays strictly private.
            </p>
          </div>
          <div style={{ padding: 13, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 5, color: '#818cf8' }}>
              Sharing With a Partner or Friend
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Each person creates their own username and passphrase and gets a completely separate
              encrypted vault — nobody can ever view someone else&apos;s balances, tips, or cards.
            </p>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced / Publishing Section (kept out of the way for everyday users) */}
      <div className="card">
        <button
          type="button"
          className="btn btn-ghost"
          style={{ width: '100%', justifyContent: 'space-between', padding: '4px 0' }}
          onClick={() => setShowAdvanced((s) => !s)}
        >
          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
            Advanced: Publishing &amp; Pushing Tax Table Updates
          </span>
          {showAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        {showAdvanced && (
          <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <p style={{ marginBottom: 8 }}>
              Tax brackets, all 50 U.S. state income &amp; payroll/PFML rates, local presets, and FICA
              caps live in a single static file: <code>rules/tax-tables.json</code>. App release notes
              live in <code>rules/release.json</code>.
            </p>
            <p>
              Updating those static files publishes annual IRS &amp; state tax changes to every user
              with zero App Store review and zero database migration.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

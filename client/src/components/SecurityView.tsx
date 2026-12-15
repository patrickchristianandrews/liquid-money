import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  Download,
  Upload,
  Trash2,
  Clock,
  Fingerprint,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  WifiOff,
  Database,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api';

interface Props {
  username: string;
  onLock: () => void;
  onDataChanged: () => void;
}

interface SecurityPayload {
  cipher: string;
  kdf: string;
  bindHost: string;
  autoLockMinutes: number;
  autoSyncHours: number;
  autoSnapshotMonthly: boolean;
  lastAutoSync: string | null;
  encryptedSecretsCount: number;
  hasPasscode?: boolean;
  storageHealth?: {
    persisted: boolean;
    usageBytes: number;
    quotaBytes: number;
    hasMirror: boolean;
    checkpointCount: number;
    checkpoints: Array<{ id: string; reason: string; sizeBytes: number; createdAt: string }>;
    lastBackupAt: string | null;
  };
  passkeys: Array<{ id: string; label: string; credential_id: string; created_at: string }>;
  secrets: Array<{ id: string; provider: string; label: string; updated_at: string }>;
  recentAudit: Array<{ id: number; event: string; detail: string | null; created_at: string }>;
}

export const SecurityView: React.FC<Props> = ({ username, onLock, onDataChanged }) => {
  const [sec, setSec] = useState<SecurityPayload | null>(null);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [confirmCpId, setConfirmCpId] = useState<string | null>(null);
  const [autoLock, setAutoLock] = useState(30);
  const [autoSyncHours, setAutoSyncHours] = useState(24);
  const [autoSnap, setAutoSnap] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showArchitecture, setShowArchitecture] = useState(false);
  const [pendingRestoreText, setPendingRestoreText] = useState<string | null>(null);
  const [restorePassInput, setRestorePassInput] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    const res = await api<SecurityPayload>('/security');
    setSec(res);
    setAutoLock(res.autoLockMinutes);
    setAutoSyncHours(res.autoSyncHours ?? 24);
    setAutoSnap(res.autoSnapshotMonthly ?? true);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleChangePass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api('/security/change-passphrase', {
        method: 'POST',
        body: JSON.stringify({ currentPassphrase: currentPass, newPassphrase: newPass }),
      });
      setCurrentPass('');
      setNewPass('');
      setNotice('Master password rotated and vault re-encrypted. If you used Quick Passcode or Passkeys, re-enable them below.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!/^\d{4,6}$/.test(pin1)) {
      setError('Quick Passcode must be 4 to 6 digits (numbers only).');
      return;
    }
    if (pin1 !== pin2) {
      setError('Passcodes do not match.');
      return;
    }
    try {
      await api('/security/passcode', {
        method: 'POST',
        body: JSON.stringify({ passcode: pin1 }),
      });
      setPin1('');
      setPin2('');
      setNotice('Quick Passcode saved! Next time your vault locks, you can unlock with your 4–6 digit PIN.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRemovePasscode = async () => {
    setError(null);
    setNotice(null);
    try {
      await api('/security/passcode', { method: 'DELETE' });
      setNotice('Quick Passcode removed. Unlock with your Master Passphrase.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSaveAutoLock = async () => {
    await api('/security/auto-lock', {
      method: 'POST',
      body: JSON.stringify({ minutes: autoLock }),
    });
    setNotice(`Auto-lock timeout updated to ${autoLock} minutes.`);
    await load();
  };

  const handleSaveSync = async () => {
    await api('/security/sync-settings', {
      method: 'POST',
      body: JSON.stringify({ autoSyncHours, autoSnapshotMonthly: autoSnap }),
    });
    setNotice('Background auto-sync & monthly Net Worth snapshot settings saved.');
    await load();
  };

  const handleRunSyncNow = async () => {
    const res = await api<{ plaidSynced: number; simpleFinSynced: number; snapshotCreated: boolean }>(
      '/security/run-scheduled',
      { method: 'POST' }
    );
    setNotice(
      `Scheduled check complete: Plaid (${res.plaidSynced} tx), SimpleFIN (${res.simpleFinSynced} tx), Monthly Snapshot ${res.snapshotCreated ? 'created' : 'already up to date'}.`
    );
    await load();
  };

  const handleRegisterPasskey = async () => {
    setError(null);
    setNotice(null);
    try {
      if (!window.PublicKeyCredential) {
        throw new Error('WebAuthn Passkeys are not supported in this browser.');
      }
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'Liquid Money' },
          user: { id: userId, name: username, displayName: username },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: { userVerification: 'required' },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!cred) throw new Error('Passkey registration was cancelled.');
      const res = await api<{ id: string; deviceUnlockSecret: string }>('/security/passkeys', {
        method: 'POST',
        body: JSON.stringify({
          label: navigator.userAgent.includes('Mobile')
            ? 'Phone Biometrics'
            : 'Desktop Biometrics / Windows Hello',
          credentialId: cred.id,
        }),
      });
      localStorage.setItem(
        `vl_passkey_${username.toLowerCase()}`,
        JSON.stringify({ credentialId: cred.id, deviceUnlockSecret: res.deviceUnlockSecret })
      );
      setNotice('Device Passkey enabled! Next time you lock VaultLedger on this device, you can unlock with 1-tap biometrics.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRestoreCheckpoint = async (id: string) => {
    if (confirmCpId !== id) {
      setConfirmCpId(id);
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ restoredAt: string }>(`/security/checkpoints/${encodeURIComponent(id)}/restore`, {
        method: 'POST',
      });
      setConfirmCpId(null);
      setNotice(`Recovered vault to checkpoint from ${new Date(res.restoredAt).toLocaleString()}!`);
      await load();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleExportEncrypted = async () => {
    setError(null);
    setNotice(null);
    try {
      const data = await api<Record<string, unknown>>('/security/export-encrypted');
      const filename = `liquid-money-${username}-${new Date().toISOString().slice(0, 10)}.vlvault`;
      const jsonText = JSON.stringify(data, null, 2);

      // 1. Native Android APK (Capacitor): write to cache & invoke native Android Share/Save sheet
      const cap = (window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          Plugins?: {
            Filesystem?: {
              writeFile: (opts: { path: string; data: string; directory: string; encoding: string }) => Promise<{ uri: string }>;
            };
            Share?: {
              share: (opts: { title: string; text?: string; url: string; dialogTitle?: string }) => Promise<unknown>;
            };
          };
        };
      }).Capacitor;

      if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem && cap.Plugins?.Share) {
        try {
          const written = await cap.Plugins.Filesystem.writeFile({
            path: filename,
            data: jsonText,
            directory: 'CACHE',
            encoding: 'utf8',
          });
          await cap.Plugins.Share.share({
            title: 'Liquid Money Encrypted Backup',
            text: 'Save this encrypted .vlvault backup to Google Drive or Files.',
            url: written.uri,
            dialogTitle: 'Save Encrypted Backup',
          });
          await api('/security/mark-backup', { method: 'POST' });
          setNotice('Saved/shared encrypted .vlvault backup! Keep it safe in Google Drive or Files.');
          await load();
          return;
        } catch (err) {
          const msg = (err as Error)?.message || '';
          if (/cancel|abort|dismiss/i.test(msg)) {
            setNotice('Backup share cancelled — nothing was saved yet.');
            return;
          }
          // Fall through to browser share / download if plugin threw a non-cancel error
        }
      }

      const blob = new Blob([jsonText], { type: 'application/json' });

      // 2. Mobile PWA Web Share API (iPhone Safari / Android Chrome -> iCloud Drive / Google Drive / Files)
      try {
        const file = new File([blob], filename, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'Liquid Money Encrypted Backup',
            text: 'Encrypted backup of your Liquid Money vault (requires your password or passcode to open).',
            files: [file],
          });
          await api('/security/mark-backup', { method: 'POST' });
          setNotice('Saved/shared encrypted .vlvault backup! Keep it in iCloud Drive, Google Drive, or Files.');
          await load();
          return;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          setNotice('Backup share cancelled — tap again whenever you want to save to iCloud/Drive.');
          return;
        }
        // Fall back to direct download if Web Share files unsupported
      }

      // 3. Direct File Download (Desktop & fallback browsers)
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      await api('/security/mark-backup', { method: 'POST' });
      setNotice('Downloaded AES-256-GCM encrypted .vlvault backup file.');
      await load();
    } catch (err) {
      setError((err as Error).message || 'Could not export backup.');
    }
  };

  const submitRestoreEncrypted = async (backupText: string, backupPassphrase?: string) => {
    setError(null);
    setNotice(null);
    setRestoreBusy(true);
    try {
      const res = await api<{ restored: { accounts: number; transactions: number; orders: number } }>(
        '/security/restore-encrypted',
        {
          method: 'POST',
          body: JSON.stringify({
            backup: backupText,
            backupPassphrase: backupPassphrase || undefined,
          }),
        }
      );
      setPendingRestoreText(null);
      setRestorePassInput('');
      setNotice(
        `Restored encrypted .vlvault backup: ${res.restored.accounts} accounts, ${res.restored.transactions} transactions, ${res.restored.orders} receipts.`
      );
      await load();
      onDataChanged();
    } catch (err) {
      const msg = (err as Error).message || 'Restore failed.';
      if (msg.includes('BACKUP_PASSPHRASE_REQUIRED')) {
        setPendingRestoreText(backupText);
        setRestorePassInput('');
        setError(null);
      } else {
        setError(msg);
      }
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleRestoreEncrypted = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await submitRestoreEncrypted(text);
    } finally {
      e.target.value = '';
    }
  };

  const handleExportPlain = async () => {
    const data = await api<Record<string, unknown>>('/security/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `liquid-money-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNotice('Downloaded plaintext JSON export (bank API tokens excluded).');
    await load();
  };

  const handleDeleteSecret = async (id: string) => {
    await api(`/security/secrets/${id}`, { method: 'DELETE' });
    await load();
  };

  const handleDeletePasskey = async (id: string) => {
    await api(`/security/passkeys/${id}`, { method: 'DELETE' });
    localStorage.removeItem(`vl_passkey_${username.toLowerCase()}`);
    await load();
  };

  if (!sec) return <div style={{ color: 'var(--text-muted)' }}>Loading security controls...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Vault Security, Biometrics & Backups</h2>
          <p className="page-subtitle">
            Per-user isolated SQLite vault, AES-256-GCM encryption, encrypted .vlvault
            backup/restore, 1-tap biometric unlock, and auto-sync.
          </p>
        </div>
        <div className="toolbar">
          <input
            ref={restoreInputRef}
            type="file"
            accept=".vlvault,.json"
            style={{ display: 'none' }}
            onChange={handleRestoreEncrypted}
          />
          <button type="button" className="btn btn-emerald btn-sm" onClick={handleExportEncrypted}>
            <Download size={14} /> Encrypted .vlvault Backup
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => restoreInputRef.current?.click()}
          >
            <Upload size={14} /> Restore .vlvault
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={onLock}>
            <Lock size={14} /> Lock Vault
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* Triple-Layer Zero-Data-Loss Protection & Instant Recovery */}
      <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(16, 185, 129, 0.4)' }}>
        <div className="card-header">
          <div className="card-title">
            <ShieldCheck size={17} color="#10b981" /> Data Safety &amp; Zero-Loss Protection
          </div>
          <span className="pill" style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399' }}>
            {sec.storageHealth?.persisted ? 'OS Persistent Storage Active' : 'Encrypted On-Device'}
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 10, marginBottom: 12 }}>
          <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Layer 1: Persistent Storage</div>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: sec.storageHealth?.persisted ? '#34d399' : '#f59e0b', marginTop: 2 }}>
              {sec.storageHealth?.persisted ? 'Protected from Cleanup' : 'Install App for Full OS Lock'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 2 }}>
              {sec.storageHealth?.hasMirror ? 'Encrypted mirror active for self-healing recovery.' : 'Stored encrypted on-device.'}
            </div>
          </div>
          <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Layer 2: Auto Recovery Points</div>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#67e8f9', marginTop: 2 }}>
              {sec.storageHealth ? `${sec.storageHealth.checkpointCount} Encrypted Snapshot(s)` : 'Local SQLite File'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 2 }}>
              Auto-saved before any reset or restore so accidents are reversible.
            </div>
          </div>
          <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Layer 3: Off-Phone Cloud Backup</div>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: sec.storageHealth?.lastBackupAt ? '#34d399' : '#f59e0b', marginTop: 2 }}>
              {sec.storageHealth?.lastBackupAt
                ? `Saved ${new Date(sec.storageHealth.lastBackupAt).toLocaleDateString()}`
                : 'Not Saved Yet (Recommended)'}
            </div>
            <button type="button" className="btn btn-emerald btn-sm" style={{ marginTop: 6 }} onClick={handleExportEncrypted}>
              <Download size={13} /> Save to Files / iCloud / Drive
            </button>
          </div>
        </div>

        {sec.storageHealth && sec.storageHealth.checkpoints.length > 0 && (
          <div style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
              1-Tap Undo / Recovery Checkpoints (Encrypted):
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {sec.storageHealth.checkpoints.map((cp) => (
                <div
                  key={cp.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <strong>{cp.reason}</strong>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {new Date(cp.createdAt).toLocaleString()} · {Math.round(cp.sizeBytes / 1024)} KB
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${confirmCpId === cp.id ? 'btn-danger' : 'btn-secondary'}`}
                    onClick={() => handleRestoreCheckpoint(cp.id)}
                  >
                    {confirmCpId === cp.id ? 'Tap Again to Restore' : 'Restore This Point'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Plain-English Vault Security & Zero-Transmission Architecture Explainer */}
      <div className="card" style={{ marginBottom: 18, borderColor: 'rgba(16, 185, 129, 0.3)' }}>
        <div className="card-header" style={{ marginBottom: showArchitecture ? 14 : 0 }}>
          <div className="card-title">
            <ShieldCheck size={17} color="#10b981" /> How Your Vault Works &amp; How Your Data Is Safeguarded
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowArchitecture(!showArchitecture)}
          >
            {showArchitecture ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{' '}
            {showArchitecture ? 'Collapse' : 'Read Guide'}
          </button>
        </div>

        {showArchitecture && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
                gap: 12,
              }}
            >
              <div style={{ padding: 13, borderRadius: 11, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5, marginBottom: 6, color: '#34d399' }}>
                  <WifiOff size={15} /> Zero Transmission &amp; No Cloud Server
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Liquid Money has <strong>no central cloud backend, no analytics, and no telemetry</strong>.
                  Your transactions, account balances, net worth, budgets, notes, and receipts are{' '}
                  <strong>never transmitted</strong> to any third-party app server, advertiser, or data
                  broker. If you use manual accounts and CSV/OFX imports, zero outbound financial network
                  traffic ever leaves your machine.
                </p>
              </div>

              <div style={{ padding: 13, borderRadius: 11, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5, marginBottom: 6, color: '#818cf8' }}>
                  <KeyRound size={15} /> Master Passphrase &amp; AES-256-GCM
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Your master passphrase is <strong>never stored on disk</strong>. On unlock, VaultLedger
                  derives a 256-bit key in RAM via memory-hard <code>scrypt (N=32768)</code> + a random
                  salt. All Plaid secrets, bank access tokens, SimpleFIN URLs, and <code>.vlvault</code>{' '}
                  backups are encrypted with authenticated <strong>AES-256-GCM</strong> using unique
                  random IVs. When locked, the key is immediately overwritten with zeros in memory.
                </p>
              </div>

              <div style={{ padding: 13, borderRadius: 11, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5, marginBottom: 6, color: '#67e8f9' }}>
                  <Database size={15} /> Per-User Isolated Local Vaults
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Your vault (<code>@{username}</code>) lives in its own isolated SQLite file with{' '}
                  <code>PRAGMA secure_delete=ON</code> so deleted rows are overwritten on disk. When
                  shared with family or friends, every user gets a separate database file and separate
                  encryption key — users can never see or query another person&apos;s vault.
                </p>
              </div>

              <div style={{ padding: 13, borderRadius: 11, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5, marginBottom: 6, color: '#fcd34d' }}>
                  <ShieldAlert size={15} /> Active Session &amp; Network Defenses
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  By default the server binds strictly to <code>127.0.0.1</code> (localhost-only,
                  unreachable from your Wi-Fi/LAN). Every session is guarded by <code>HttpOnly</code>{' '}
                  cookies, per-session CSRF tokens, Content-Security-Policy headers, progressive
                  brute-force lockout after 5 wrong passphrases, configurable auto-lock, and the full
                  audit log below.
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '10px 13px',
                borderRadius: 9,
                background: 'rgba(99, 102, 241, 0.08)',
                border: '1px solid rgba(99, 102, 241, 0.24)',
                fontSize: 12.5,
                color: 'var(--text-muted)',
              }}
            >
              <strong style={{ color: 'var(--text)' }}>Only outbound connections you control:</strong>{' '}
              The <em>only</em> time data crosses the internet is if you explicitly connect{' '}
              <strong>Plaid</strong> or <strong>SimpleFIN Bridge</strong> and click Sync — in which case
              this local server talks directly over HTTPS to that bank aggregator using your encrypted
              token. Your Amazon/Target/Costco passwords and SSN are <em>never</em> requested or stored.
            </div>

            {/* Why VaultLedger Is More Secure & Private Than Cloud Finance Apps */}
            <div style={{ paddingTop: 6 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                Why Liquid Money Is Safer &amp; More Private Than Cloud Finance Apps
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Security &amp; Privacy Dimension</th>
                      <th style={{ color: '#34d399' }}>Liquid Money (Local Encrypted Vault)</th>
                      <th style={{ color: '#fda4af' }}>Typical Cloud Apps (Mint / Credit Karma / Monarch / Rocket)</th>
                    </tr>
                  </thead>
                  <tbody style={{ fontSize: 12.5 }}>
                    <tr>
                      <td><strong>Where your data lives</strong></td>
                      <td style={{ color: '#a7f3d0' }}>100% on your own machine/host in an isolated per-user SQLite vault</td>
                      <td style={{ color: 'var(--text-muted)' }}>Centralized cloud database holding millions of users (high-value breach target)</td>
                    </tr>
                    <tr>
                      <td><strong>Ads, profiling &amp; data monetization</strong></td>
                      <td style={{ color: '#a7f3d0' }}>Zero ads, zero tracking, zero credit-card/loan upsells, zero data sharing</td>
                      <td style={{ color: 'var(--text-muted)' }}>Free apps profile your debt &amp; spending to sell financial offers and affiliate ads</td>
                    </tr>
                    <tr>
                      <td><strong>Bank &amp; shopping credentials</strong></td>
                      <td style={{ color: '#a7f3d0' }}>Bank tokens AES-256-GCM encrypted with your scrypt key; never asks for Amazon/Target passwords or SSN</td>
                      <td style={{ color: 'var(--text-muted)' }}>Stores aggregator tokens on company servers; often asks for SSN or shopping logins</td>
                    </tr>
                    <tr>
                      <td><strong>Employee / third-party access</strong></td>
                      <td style={{ color: '#a7f3d0' }}>Impossible — no company server ever receives your ledger or passphrase</td>
                      <td style={{ color: 'var(--text-muted)' }}>Company staff, subcontractors, or subpoenas can access cloud-stored financial histories</td>
                    </tr>
                    <tr>
                      <td><strong>Ownership &amp; shutdown risk</strong></td>
                      <td style={{ color: '#a7f3d0' }}>You own your vault &amp; encrypted <code>.vlvault</code> backups forever ($0/mo)</td>
                      <td style={{ color: 'var(--text-muted)' }}>Can raise subscription fees, lock exports, or shut down permanently</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Encryption Cipher</div>
          <div className="kpi-value mono" style={{ fontSize: 20, color: '#34d399' }}>
            {sec.cipher}
          </div>
          <div className="kpi-sub">Isolated DB for @{username}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Key Derivation</div>
          <div className="kpi-value mono" style={{ fontSize: 17 }}>
            {sec.kdf}
          </div>
          <div className="kpi-sub">Master passphrase never written to disk</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Biometric Passkeys</div>
          <div className="kpi-value mono" style={{ fontSize: 20, color: '#67e8f9' }}>
            {sec.passkeys.length}
          </div>
          <div className="kpi-sub">1-tap Windows Hello / Face ID / Android</div>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Quick Passcode (4-6 Digit PIN) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Lock size={16} color="#06b6d4" /> Quick Passcode (4–6 Digit PIN)
            </div>
            <span className="pill" style={{ background: sec.hasPasscode ? 'rgba(16,185,129,0.16)' : undefined, color: sec.hasPasscode ? '#34d399' : undefined }}>
              {sec.hasPasscode ? 'Enabled' : 'Not Set'}
            </span>
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
            Set an optional 4–6 digit numeric passcode to unlock your vault quickly on your phone. Protected by 5-attempt lockout and local AES-256-GCM key wrapping.
          </p>
          <form onSubmit={handleSavePasscode} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="form-grid">
              <div className="field">
                <label>{sec.hasPasscode ? 'New Passcode (4–6 digits)' : 'Passcode (4–6 digits)'}</label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  className="input mono"
                  placeholder="e.g. 2468"
                  value={pin1}
                  onChange={(e) => setPin1(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                />
              </div>
              <div className="field">
                <label>Confirm Passcode</label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  className="input mono"
                  placeholder="Repeat digits"
                  value={pin2}
                  onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary btn-sm">
                {sec.hasPasscode ? 'Update Passcode' : 'Enable Quick Passcode'}
              </button>
              {sec.hasPasscode && (
                <button type="button" className="btn btn-danger btn-sm" onClick={handleRemovePasscode}>
                  Remove Passcode
                </button>
              )}
            </div>
          </form>
        </div>

        {/* Rotate Passphrase */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <KeyRound size={16} color="#6366f1" /> Rotate Master Passphrase
            </div>
          </div>
          <form onSubmit={handleChangePass} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div className="field">
              <label>Current Passphrase</label>
              <input
                type="password"
                className="input"
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>New Master Passphrase (min 8 chars)</label>
              <input
                type="password"
                className="input"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
              Rotate & Re-Encrypt Vault
            </button>
          </form>
        </div>

        {/* Biometrics / Passkeys & Auto-Lock */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Fingerprint size={16} color="#10b981" /> 1-Tap Biometric Unlock & Auto-Lock
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleRegisterPasskey}>
              <Fingerprint size={13} /> Enable on This Device
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <Clock size={14} color="#f59e0b" />
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Auto-lock:</span>
            <select
              className="select"
              value={autoLock}
              onChange={(e) => setAutoLock(Number(e.target.value))}
            >
              <option value={5}>5 min</option>
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={60}>60 min</option>
              <option value={120}>2 hours</option>
            </select>
            <button type="button" className="btn btn-sm" onClick={handleSaveAutoLock}>
              Save
            </button>
          </div>

          {sec.passkeys.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
              {sec.passkeys.map((pk) => (
                <div
                  key={pk.id}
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
                  <span>
                    <Fingerprint size={13} color="#10b981" style={{ marginRight: 6 }} />
                    <strong>{pk.label}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleDeletePasskey(pk.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Scheduled Auto-Sync */}
          <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>Background Auto-Sync & Monthly Snapshot</strong>
              <button type="button" className="btn btn-sm" onClick={handleRunSyncNow}>
                <RefreshCw size={12} /> Run Now
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
              <select
                className="select"
                value={autoSyncHours}
                onChange={(e) => setAutoSyncHours(Number(e.target.value))}
              >
                <option value={0}>Manual sync only</option>
                <option value={6}>Every 6 hours</option>
                <option value={12}>Every 12 hours</option>
                <option value={24}>Daily (24 hours)</option>
              </select>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={autoSnap}
                  onChange={(e) => setAutoSnap(e.target.checked)}
                />
                Monthly Net Worth snapshot
              </label>
              <button type="button" className="btn btn-sm" onClick={handleSaveSync}>
                Save
              </button>
            </div>
          </div>
        </div>

        {/* Encrypted Secrets & Collapsed Advanced Export */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">
              <ShieldCheck size={16} color="#10b981" /> Encrypted Bank Credentials ({sec.secrets.length})
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              {showAdvanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Advanced
            </button>
          </div>
          {sec.secrets.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-dim)' }}>
              No bank API tokens stored yet. Plaid & SimpleFIN tokens are stored encrypted here.
            </p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {sec.secrets.map((s) => (
                <div key={s.id} className="account-tag" style={{ gap: 8 }}>
                  <ShieldCheck size={13} color="#10b981" />
                  <strong>{s.label}</strong>
                  <span style={{ color: 'var(--text-dim)' }}>{s.provider}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ minWidth: 34, minHeight: 34, padding: 6 }}
                    aria-label={`Remove ${s.label}`}
                    onClick={() => handleDeleteSecret(s.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showAdvanced && (
            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                Unencrypted JSON export (for spreadsheets/external tools — bank tokens are never included):
              </span>
              <button type="button" className="btn btn-sm" onClick={handleExportPlain}>
                <Download size={13} /> Download Unencrypted JSON
              </button>
            </div>
          )}
        </div>

        {/* Audit Log */}
        <div className="card card-expanded-span">
          <div className="card-header">
            <div className="card-title">Security Audit Log (Recent 25 Events)</div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Event</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {sec.recentAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                      {a.created_at.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td>
                      <span className="pill pill-debit mono">{a.event}</span>
                    </td>
                    <td style={{ fontSize: 13, color: 'var(--text-muted)' }}>{a.detail || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Cross-Device / New-Phone Portable Backup Passphrase Modal */}
      {pendingRestoreText && (
        <div className="modal-backdrop" onClick={() => !restoreBusy && setPendingRestoreText(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
              Unlock Cross-Device Backup
            </h3>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.5 }}>
              This <code>.vlvault</code> backup was created on another phone or with a different
              password/passcode. Enter the password or 4–6 digit passcode that locked this backup file:
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (pendingRestoreText && restorePassInput) {
                  submitRestoreEncrypted(pendingRestoreText, restorePassInput);
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div className="field">
                <label htmlFor="restore-pass-input">Original Backup Password or Passcode</label>
                <input
                  id="restore-pass-input"
                  type="password"
                  className="input"
                  placeholder="Enter backup password or 4–6 digit PIN"
                  value={restorePassInput}
                  onChange={(e) => setRestorePassInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={restoreBusy}
                  onClick={() => {
                    setPendingRestoreText(null);
                    setRestorePassInput('');
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-emerald btn-sm" disabled={restoreBusy}>
                  {restoreBusy ? 'Decrypting & Restoring...' : 'Unlock & Restore Backup'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

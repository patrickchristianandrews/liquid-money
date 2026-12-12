import React, { useState } from 'react';
import {
  Users,
  UserPlus,
  LogOut,
  Share2,
  Download,
  CheckCircle2,
  Shield,
  Copy,
  Home,
} from 'lucide-react';
import { api, setCsrfToken } from '../api';
import type { AuthStatus } from '../types';

interface Props {
  auth: AuthStatus;
  onLock: () => void;
  onVaultCreatedAndSwitched: () => void;
}

const VAULT_ROLES = [
  {
    value: 'partner',
    label: 'Partner / Spouse (Separate Private Vault)',
    desc: 'Completely private & encrypted with their own passphrase — neither person can see the other’s finances.',
    defaultName: 'Partner',
  },
  {
    value: 'shared',
    label: 'Shared Household / Joint Expenses',
    desc: 'Shared vault for rent, groceries, utilities & joint cards — anyone with the shared passphrase can unlock it.',
    defaultName: 'Our Household',
  },
  {
    value: 'roommate',
    label: 'Roommate (Separate Private Vault)',
    desc: 'Isolated personal vault for a roommate sharing a computer or tablet.',
    defaultName: 'Roommate',
  },
  {
    value: 'family',
    label: 'Family Member (Separate Private Vault)',
    desc: 'Private encrypted vault for a parent, teen, or family member.',
    defaultName: 'Family Member',
  },
];

function slugifyUsername(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
}

export const FamilyVaultsView: React.FC<Props> = ({
  auth,
  onLock,
  onVaultCreatedAndSwitched,
}) => {
  const [role, setRole] = useState('partner');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [startMode, setStartMode] = useState<'blank' | 'demo'>('blank');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedRole = VAULT_ROLES.find((r) => r.value === role) || VAULT_ROLES[0];
  const currentUser = auth.currentUser?.username || '';
  const allVaults = auth.vaults || [];
  const appUrl = `${window.location.origin}${window.location.pathname}`;

  const handleNameChange = (val: string) => {
    setDisplayName(val);
    if (!usernameEdited) {
      setUsername(slugifyUsername(val));
    }
  };

  const handleCreateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanUser = slugifyUsername(username || displayName);
    if (cleanUser.length < 3) {
      setError('Username must be at least 3 letters or numbers (e.g., sarah or household).');
      return;
    }
    if (allVaults.some((v) => v.username.toLowerCase() === cleanUser)) {
      setError(`A vault named "@${cleanUser}" already exists on this device — pick a different username.`);
      return;
    }
    if (passphrase.length < 8) {
      setError('Passphrase must be at least 8 characters.');
      return;
    }
    if (passphrase !== confirm) {
      setError('Passphrases do not match.');
      return;
    }

    setBusy(true);
    try {
      const roleTag =
        role === 'shared'
          ? 'Shared Household'
          : role === 'partner'
            ? 'Partner'
            : role === 'roommate'
              ? 'Roommate'
              : 'Family';
      const label = displayName.trim()
        ? `${displayName.trim()} (${roleTag})`
        : `${selectedRole.defaultName} (${roleTag})`;

      const res = await api<{ csrfToken: string }>('/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          username: cleanUser,
          displayName: label,
          passphrase,
          loadDemo: startMode === 'demo',
        }),
      });
      setCsrfToken(res.csrfToken);
      setDisplayName('');
      setUsername('');
      setUsernameEdited(false);
      setPassphrase('');
      setConfirm('');
      setNotice(`Created and switched into "${label}" (@${cleanUser})!`);
      onVaultCreatedAndSwitched();
    } catch (err) {
      setError((err as Error).message || 'Could not create vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInviteLink = async () => {
    setError(null);
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Liquid Money — Private Personal Finance',
          text: 'Install Liquid Money free on your phone (100% private, no fees):',
          url: appUrl,
        });
        setNotice('Opened share sheet!');
        return;
      }
      await navigator.clipboard.writeText(appUrl);
      setNotice('Copied Liquid Money link! Text or AirDrop it to your partner, family, or roommate.');
    } catch {
      setNotice(`Share this link: ${appUrl}`);
    }
  };

  const handleExportSharedSnapshot = async () => {
    setError(null);
    try {
      const data = await api<Record<string, unknown>>('/security/export-encrypted');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `liquid-money-${currentUser || 'shared'}-${new Date().toISOString().slice(0, 10)}.vlvault`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        'Exported encrypted .vlvault snapshot! Send it via AirDrop, text, or email — only someone with this vault’s passphrase can open it.'
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Family, Partner, Roommate &amp; Shared Vaults</h2>
          <p className="page-subtitle">
            Add separate private vaults for each person on this device, create a Shared Household
            vault for joint bills, or invite someone on their own phone.
          </p>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}
      {error && <div className="alert-banner alert-error">{error}</div>}

      {/* 1. Vaults Currently on This Device */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div className="card-title">
            <Users size={16} color="#818cf8" /> Vaults on This Device ({allVaults.length})
          </div>
          {allVaults.length > 1 && (
            <button type="button" className="btn btn-sm" onClick={onLock}>
              <LogOut size={13} /> Switch Vault
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          {allVaults.map((v) => {
            const isCurrent = v.username === currentUser;
            return (
              <div
                key={v.username}
                style={{
                  padding: 13,
                  borderRadius: 11,
                  background: isCurrent ? 'rgba(16, 185, 129, 0.1)' : 'var(--bg-subtle)',
                  border: isCurrent
                    ? '1px solid rgba(16, 185, 129, 0.45)'
                    : '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 14 }}>{v.displayName}</strong>
                  {isCurrent ? (
                    <span className="pill pill-credit">
                      <CheckCircle2 size={11} /> Active
                    </span>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={onLock}>
                      Switch →
                    </button>
                  )}
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  @{v.username}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="dashboard-grid">
        {/* 2. Create a New Family / Partner / Roommate / Shared Household Vault Right Here */}
        <div className="card" style={{ borderColor: 'rgba(99, 102, 241, 0.4)' }}>
          <div className="card-header">
            <div className="card-title">
              <UserPlus size={16} color="#10b981" /> Add a Family, Partner, Roommate, or Shared Vault
            </div>
          </div>

          <form onSubmit={handleCreateVault} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label>1. Who Is This Vault For?</label>
              <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
                {VAULT_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{selectedRole.desc}</span>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>2. Name / Label</label>
                <input
                  className="input"
                  placeholder={role === 'shared' ? 'e.g., Our Household' : 'e.g., Sarah'}
                  value={displayName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Vault Username</label>
                <input
                  className="input mono"
                  placeholder="e.g., sarah or household"
                  value={username}
                  onChange={(e) => {
                    setUsernameEdited(true);
                    setUsername(e.target.value);
                  }}
                  required
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>3. Passphrase (8+ characters)</label>
                <input
                  type="password"
                  className="input"
                  placeholder={role === 'shared' ? 'Shared household passphrase' : 'Their private passphrase'}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Confirm Passphrase</label>
                <input
                  type="password"
                  className="input"
                  placeholder="Repeat passphrase"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label>4. Starting Data</label>
              <select
                className="select"
                value={startMode}
                onChange={(e) => setStartMode(e.target.value as 'blank' | 'demo')}
              >
                <option value="blank">Start Blank (Ready for Real Accounts)</option>
                <option value="demo">Pre-Load Sample Profile to Explore</option>
              </select>
            </div>

            <button type="submit" className="btn btn-emerald" disabled={busy} style={{ justifyContent: 'center' }}>
              <UserPlus size={15} />
              {busy ? 'Creating Encrypted Vault...' : 'Create Vault & Switch Into It'}
            </button>
          </form>
        </div>

        {/* 3. Use With a Partner / Roommate on SEPARATE Phones */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Home size={16} color="#38bdf8" /> Sharing Across Two Phones
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ padding: 13, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>
                A. Give Your Partner / Family / Roommate Their Own App ($0 Free)
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
                Send them the Liquid Money link — they install it on their own iPhone or Android in
                3 taps and set up their own completely private vault.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleCopyInviteLink}>
                <Share2 size={13} /> Share / Copy Liquid Money Link
              </button>
            </div>

            <div style={{ padding: 13, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>
                B. Share a Joint / Household Vault Between Two Phones
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
                Because Liquid Money uses <strong>zero cloud servers</strong>, you sync a shared
                household vault privately with a locked backup file:
              </p>
              <ol style={{ paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <li>Create a <strong>Shared Household</strong> vault with a passphrase you both know.</li>
                <li>Switch into that shared vault, tap the export button below, and send the locked backup file via AirDrop, text, or iCloud/Google Drive.</li>
                <li>On the other phone, open <strong>Security &amp; Backups → Restore Encrypted Backup</strong> with that same passphrase!</li>
              </ol>
              {auth.currentUser && !/shared|house|joint|family|room/i.test(`${auth.currentUser.displayName} ${auth.currentUser.username}`) && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(245,158,11,0.12)',
                    border: '1px solid rgba(245,158,11,0.35)',
                    fontSize: 12,
                    color: '#fde68a',
                    marginBottom: 10,
                  }}
                >
                  Heads up: You are currently signed into <strong>{auth.currentUser.displayName}</strong>. Exporting right now will export <em>this</em> vault — switch into a Shared Household vault first if you only want to share joint bills.
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="btn btn-emerald btn-sm" onClick={handleExportSharedSnapshot}>
                  <Download size={13} /> Export &ldquo;{auth.currentUser?.displayName || 'Current Vault'}&rdquo; Backup
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(appUrl);
                      setNotice('Copied app link!');
                    } catch {
                      setNotice(appUrl);
                    }
                  }}
                >
                  <Copy size={13} /> Copy URL
                </button>
              </div>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Shield size={14} color="#10b981" />
              Every vault is locked with its own private encryption key — no one can ever view another person&apos;s personal vault.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

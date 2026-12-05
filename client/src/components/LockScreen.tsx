import React, { useState } from 'react';
import {
  ShieldCheck,
  Droplets,
  Lock,
  KeyRound,
  CheckCircle2,
  Sparkles,
  UserPlus,
  Fingerprint,
  Info,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { api, setCsrfToken } from '../api';
import type { AuthStatus } from '../types';

interface Props {
  status: AuthStatus;
  onAuthenticated: () => void;
}

interface StoredPasskey {
  credentialId: string;
  deviceUnlockSecret: string;
}

function getLocalPasskey(username: string): StoredPasskey | null {
  try {
    const raw = localStorage.getItem(`vl_passkey_${username.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPasskey;
    return parsed?.credentialId && parsed?.deviceUnlockSecret ? parsed : null;
  } catch {
    return null;
  }
}

export const LockScreen: React.FC<Props> = ({ status, onAuthenticated }) => {
  const [mode, setMode] = useState<'unlock' | 'create'>(
    status.initialized ? 'unlock' : 'create'
  );
  const [username, setUsername] = useState(status.vaults?.[0]?.username || '');
  const [displayName, setDisplayName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [loadDemo, setLoadDemo] = useState(true);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCreate = mode === 'create';
  const savedPasskey = !isCreate && username ? getLocalPasskey(username) : null;

  const strength = (() => {
    let s = 0;
    if (passphrase.length >= 8) s++;
    if (passphrase.length >= 12) s++;
    if (/[A-Z]/.test(passphrase) && /[a-z]/.test(passphrase)) s++;
    if (/\d/.test(passphrase) || /[^A-Za-z0-9]/.test(passphrase)) s++;
    return s;
  })();

  const handleBiometricUnlock = async () => {
    if (!savedPasskey || !username) return;
    setError(null);
    setLoading(true);
    try {
      if (window.PublicKeyCredential && navigator.credentials?.get) {
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        await navigator.credentials.get({
          publicKey: {
            challenge,
            userVerification: 'required',
            timeout: 60000,
          },
        });
      }
      const res = await api<{ csrfToken: string }>('/auth/passkey-unlock', {
        method: 'POST',
        body: JSON.stringify({
          username,
          credentialId: savedPasskey.credentialId,
          deviceUnlockSecret: savedPasskey.deviceUnlockSecret,
        }),
      });
      setCsrfToken(res.csrfToken);
      onAuthenticated();
    } catch (err) {
      setError((err as Error).message || 'Biometric unlock failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isCreate) {
      if (username.trim().length < 3) {
        setError('Username must be at least 3 characters (letters, numbers, _ or -).');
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
    }
    setLoading(true);
    try {
      if (isCreate) {
        const res = await api<{ csrfToken: string }>('/auth/setup', {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim(),
            displayName: displayName.trim() || username.trim(),
            passphrase,
            inviteCode: inviteCode.trim() || undefined,
            loadDemo,
          }),
        });
        setCsrfToken(res.csrfToken);
      } else {
        const res = await api<{ csrfToken: string }>('/auth/unlock', {
          method: 'POST',
          body: JSON.stringify({ username: username.trim(), passphrase }),
        });
        setCsrfToken(res.csrfToken);
      }
      onAuthenticated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <div className="brand-icon" style={{ width: 44, height: 44 }}>
            <Droplets size={24} />
          </div>
          <div>
            <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: '-0.02em' }}>
              Liquid Money
            </div>
            <div style={{ fontSize: 12.5, color: '#10b981' }}>
              Because money is constantly flowing · Individual or Multi-User
            </div>
          </div>
        </div>

        {status.initialized && (
          <div className="segmented" style={{ width: '100%', marginBottom: 16 }}>
            <button
              type="button"
              style={{ flex: 1 }}
              className={!isCreate ? 'active' : ''}
              onClick={() => {
                setMode('unlock');
                setError(null);
              }}
            >
              Unlock Vault
            </button>
            <button
              type="button"
              style={{ flex: 1 }}
              className={isCreate ? 'active' : ''}
              onClick={() => {
                setMode('create');
                setUsername('');
                setError(null);
              }}
            >
              New Private Vault
            </button>
          </div>
        )}

        <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 6 }}>
          {isCreate ? 'Create Your Private Vault' : 'Unlock Your Private Vault'}
        </h2>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 18 }}>
          {isCreate
            ? 'Works seamlessly as a solo personal app (1 vault) OR shared with family & friends — each username gets its own isolated database and AES-256-GCM encryption key.'
            : 'Use solo for yourself or switch between private user vaults — every vault is isolated with its own passphrase.'}
        </p>

        {error && <div className="alert-banner alert-error">{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          {!isCreate && status.vaults.length > 0 ? (
            <div className="field">
              <label htmlFor="vault-user">Vault Profile</label>
              <select
                id="vault-user"
                className="select"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              >
                {status.vaults.map((v) => (
                  <option key={v.username} value={v.username}>
                    {v.displayName} (@{v.username})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="form-grid">
              <div className="field">
                <label htmlFor="vault-new-user">Vault Username</label>
                <input
                  id="vault-new-user"
                  className="input"
                  placeholder="e.g., patrick"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="vault-display">Display Name</label>
                <input
                  id="vault-display"
                  className="input"
                  placeholder="e.g., Patrick"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
            </div>
          )}

          {isCreate && status.inviteRequired && (
            <div className="field">
              <label htmlFor="vault-invite">Server Invite Code</label>
              <input
                id="vault-invite"
                type="password"
                className="input"
                placeholder="Enter invite code from host"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                required
              />
            </div>
          )}

          {savedPasskey && !isCreate && (
            <button
              type="button"
              className="btn btn-emerald"
              style={{ justifyContent: 'center', padding: '11px 16px' }}
              disabled={loading}
              onClick={handleBiometricUnlock}
            >
              <Fingerprint size={17} /> Unlock with Face ID / Touch ID / Windows Hello
            </button>
          )}

          <div className="field">
            <label htmlFor="vault-pass">Master Passphrase</label>
            <input
              id="vault-pass"
              type="password"
              className="input"
              placeholder={isCreate ? 'At least 8 characters' : 'Enter master passphrase'}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              autoFocus={!isCreate && !savedPasskey}
              required
            />
            {isCreate && passphrase.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div className="bar-track" style={{ height: 5 }}>
                  <div
                    className="bar-fill"
                    style={{
                      width: `${(strength / 4) * 100}%`,
                      background:
                        strength <= 1 ? '#f43f5e' : strength === 2 ? '#f59e0b' : '#10b981',
                    }}
                  />
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 3 }}>
                  Strength: {['Weak', 'Fair', 'Good', 'Strong', 'Very Strong'][strength]}
                </div>
              </div>
            )}
          </div>

          {isCreate && (
            <>
              <div className="field">
                <label htmlFor="vault-confirm">Confirm Passphrase</label>
                <input
                  id="vault-confirm"
                  type="password"
                  className="input"
                  placeholder="Repeat passphrase"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(99, 102, 241, 0.08)',
                  border: '1px solid rgba(99, 102, 241, 0.22)',
                  cursor: 'pointer',
                  fontSize: 12.5,
                }}
              >
                <input
                  type="checkbox"
                  checked={loadDemo}
                  onChange={(e) => setLoadDemo(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Sparkles size={14} color="#818cf8" /> Pre-load sample financial profile
                  </strong>
                  <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)' }}>
                    4 credit cards, rewards rates, Amazon + Target receipts, budgets, sinking
                    funds, 0% promo plans & tax tags.
                  </span>
                </span>
              </label>
            </>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            style={{ justifyContent: 'center', padding: '11px 16px', marginTop: 4 }}
            disabled={loading}
          >
            {isCreate ? <UserPlus size={16} /> : <Lock size={16} />}
            {loading
              ? 'Deriving scrypt key...'
              : isCreate
                ? 'Create Isolated Encrypted Vault'
                : 'Unlock with Passphrase'}
          </button>
        </form>

        <div
          style={{
            marginTop: 20,
            paddingTop: 14,
            borderTop: '1px solid var(--border)',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
            fontSize: 11.5,
            color: 'var(--text-muted)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircle2 size={13} color="#10b981" /> {status.security.cipher}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircle2 size={13} color="#10b981" /> Per-User Isolated DB
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircle2 size={13} color="#10b981" /> iOS + Android PWA
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <KeyRound size={13} color="#10b981" /> Zero Cloud Telemetry
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', justifyContent: 'space-between', border: '1px solid var(--border)' }}
            onClick={() => setShowHowItWorks(!showHowItWorks)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Info size={14} color="#6366f1" /> How the Vault works &amp; why your data isn&apos;t transmitted
            </span>
            {showHowItWorks ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {showHowItWorks && (
            <div
              style={{
                marginTop: 10,
                padding: '12px 14px',
                borderRadius: 11,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                fontSize: 12.2,
                color: 'var(--text-muted)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                lineHeight: 1.55,
              }}
            >
              <div>
                <strong style={{ color: 'var(--text)' }}>1. Your data is NOT transmitted to any cloud server:</strong>{' '}
                Liquid Money runs directly on this local server. Your transactions, balances, net worth,
                receipts, budgets, and notes stay strictly in your own local vault file — zero analytics,
                zero tracking, and zero third-party app servers.
              </div>
              <div>
                <strong style={{ color: 'var(--text)' }}>2. Passphrase never saved on disk:</strong>{' '}
                When you unlock, your master passphrase runs through memory-hard <code>scrypt</code>{' '}
                key derivation with a unique random salt to create an in-memory 256-bit key. Locking or
                auto-lock immediately zeroes that key from RAM.
              </div>
              <div>
                <strong style={{ color: 'var(--text)' }}>3. Bank credentials encrypted with AES-256-GCM:</strong>{' '}
                Plaid &amp; SimpleFIN tokens are encrypted with authenticated AES-256-GCM before ever
                touching disk. Outbound connections happen <em>only</em> when you explicitly sync Plaid
                or SimpleFIN; manual accounts, cash wallet, &amp; CSV/OFX imports make zero outbound financial requests.
              </div>
              <div>
                <strong style={{ color: 'var(--text)' }}>4. Individual OR Multi-User isolation:</strong>{' '}
                Use it purely as an individual app on your own PC (just 1 vault), or share it so each
                person gets their own completely separate SQLite database, separate encryption key, and
                independent lock/session — nobody can ever view another user&apos;s vault.
              </div>
              <div>
                <strong style={{ color: '#34d399' }}>5. Stronger privacy than cloud apps (Mint / Credit Karma / Rocket / Monarch):</strong>{' '}
                Cloud apps store millions of users&apos; financial histories on remote servers (a prime
                breach target) and often profile your debt to sell credit card ads. Liquid Money has{' '}
                <strong>no central server, no ads, no data brokers, and never asks for your SSN or Amazon password</strong>.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

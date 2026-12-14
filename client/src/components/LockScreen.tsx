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
  const [createKeyType, setCreateKeyType] = useState<'passphrase' | 'passcode'>('passphrase');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [optionalPin, setOptionalPin] = useState('');
  const [unlockMethod, setUnlockMethod] = useState<'passphrase' | 'passcode'>(
    status.vaults?.[0]?.hasPasscode ? 'passcode' : 'passphrase'
  );
  const [unlockPin, setUnlockPin] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [loadDemo, setLoadDemo] = useState(false);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCreate = mode === 'create';
  const selectedVault = status.vaults?.find((v) => v.username === username) || null;
  const canUsePasscode = Boolean(!isCreate && selectedVault?.hasPasscode);
  const effectiveUnlockMethod: 'passphrase' | 'passcode' =
    selectedVault?.isPasscodeOnly ? 'passcode' : canUsePasscode ? unlockMethod : 'passphrase';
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
      if (createKeyType === 'passcode') {
        if (!/^\d{4,6}$/.test(passphrase.trim())) {
          setError('Passcode must be 4 to 6 digits (numbers only).');
          return;
        }
        if (passphrase.trim() !== confirm.trim()) {
          setError('Passcodes do not match.');
          return;
        }
      } else {
        if (passphrase.length < 8) {
          setError('Passphrase must be at least 8 characters.');
          return;
        }
        if (passphrase !== confirm) {
          setError('Passphrases do not match.');
          return;
        }
        if (optionalPin.trim() && !/^\d{4,6}$/.test(optionalPin.trim())) {
          setError('Optional Quick Passcode must be 4 to 6 digits.');
          return;
        }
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
            passphrase: createKeyType === 'passcode' ? passphrase.trim() : passphrase,
            passcode: createKeyType === 'passcode' ? passphrase.trim() : optionalPin.trim() || undefined,
            usePasscodeOnly: createKeyType === 'passcode',
            inviteCode: inviteCode.trim() || undefined,
            loadDemo,
          }),
        });
        setCsrfToken(res.csrfToken);
      } else if (effectiveUnlockMethod === 'passcode') {
        const res = await api<{ csrfToken: string }>('/auth/passcode-unlock', {
          method: 'POST',
          body: JSON.stringify({ username: username.trim(), passcode: unlockPin.trim() }),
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
          {isCreate ? 'Create Your Private Vault' : 'Welcome Back'}
        </h2>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 18 }}>
          {isCreate
            ? 'Your finances stay 100% private and encrypted on this device. Pick a name and passphrase to begin.'
            : 'Enter your passphrase (or use Face ID / Touch ID) to open your private finances.'}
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
                onChange={(e) => {
                  const next = e.target.value;
                  setUsername(next);
                  const found = status.vaults.find((v) => v.username === next);
                  setUnlockMethod(found?.hasPasscode ? 'passcode' : 'passphrase');
                  setError(null);
                }}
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

          {isCreate && (
            <div className="field">
              <label>Lock Method</label>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={createKeyType === 'passphrase' ? 'active' : ''}
                  onClick={() => {
                    setCreateKeyType('passphrase');
                    setPassphrase('');
                    setConfirm('');
                    setError(null);
                  }}
                >
                  Passphrase (8+ chars)
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={createKeyType === 'passcode' ? 'active' : ''}
                  onClick={() => {
                    setCreateKeyType('passcode');
                    setPassphrase('');
                    setConfirm('');
                    setOptionalPin('');
                    setError(null);
                  }}
                >
                  Passcode (4–6 digits)
                </button>
              </div>
            </div>
          )}

          {!isCreate && canUsePasscode && !selectedVault?.isPasscodeOnly && (
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={effectiveUnlockMethod === 'passcode' ? 'active' : ''}
                onClick={() => {
                  setUnlockMethod('passcode');
                  setError(null);
                }}
              >
                Quick Passcode
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={effectiveUnlockMethod === 'passphrase' ? 'active' : ''}
                onClick={() => {
                  setUnlockMethod('passphrase');
                  setError(null);
                }}
              >
                Master Passphrase
              </button>
            </div>
          )}

          {!isCreate && effectiveUnlockMethod === 'passcode' ? (
            <div className="field">
              <label htmlFor="vault-pin">Quick Passcode (4–6 digits)</label>
              <input
                id="vault-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                className="input mono"
                style={{ letterSpacing: '0.35em', fontSize: 18, textAlign: 'center' }}
                placeholder="••••"
                value={unlockPin}
                onChange={(e) => setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus={!savedPasskey}
                required
              />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="vault-pass">
                {isCreate && createKeyType === 'passcode' ? 'Passcode (4–6 digits)' : 'Master Passphrase'}
              </label>
              <input
                id="vault-pass"
                type="password"
                inputMode={isCreate && createKeyType === 'passcode' ? 'numeric' : undefined}
                pattern={isCreate && createKeyType === 'passcode' ? '[0-9]*' : undefined}
                maxLength={isCreate && createKeyType === 'passcode' ? 6 : undefined}
                className={`input ${isCreate && createKeyType === 'passcode' ? 'mono' : ''}`}
                style={
                  isCreate && createKeyType === 'passcode'
                    ? { letterSpacing: '0.35em', fontSize: 18, textAlign: 'center' }
                    : undefined
                }
                placeholder={
                  isCreate
                    ? createKeyType === 'passcode'
                      ? '4 to 6 digits (e.g. 2468)'
                      : 'At least 8 characters'
                    : 'Enter master passphrase'
                }
                value={passphrase}
                onChange={(e) =>
                  setPassphrase(
                    isCreate && createKeyType === 'passcode'
                      ? e.target.value.replace(/\D/g, '').slice(0, 6)
                      : e.target.value
                  )
                }
                autoFocus={!isCreate && !savedPasskey}
                required
              />
              {isCreate && createKeyType === 'passphrase' && passphrase.length > 0 && (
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
                    Strength: {['Weak', 'Fair', 'Good', 'Strong', 'Very Strong'][strength]} (min 8 chars)
                  </div>
                </div>
              )}
            </div>
          )}

          {isCreate && (
            <>
              <div className="field">
                <label htmlFor="vault-confirm">
                  {createKeyType === 'passcode' ? 'Confirm Passcode' : 'Confirm Passphrase'}
                </label>
                <input
                  id="vault-confirm"
                  type="password"
                  inputMode={createKeyType === 'passcode' ? 'numeric' : undefined}
                  pattern={createKeyType === 'passcode' ? '[0-9]*' : undefined}
                  maxLength={createKeyType === 'passcode' ? 6 : undefined}
                  className={`input ${createKeyType === 'passcode' ? 'mono' : ''}`}
                  style={
                    createKeyType === 'passcode'
                      ? { letterSpacing: '0.35em', fontSize: 18, textAlign: 'center' }
                      : undefined
                  }
                  placeholder={createKeyType === 'passcode' ? 'Repeat 4–6 digit passcode' : 'Repeat passphrase'}
                  value={confirm}
                  onChange={(e) =>
                    setConfirm(
                      createKeyType === 'passcode'
                        ? e.target.value.replace(/\D/g, '').slice(0, 6)
                        : e.target.value
                    )
                  }
                  required
                />
              </div>

              {createKeyType === 'passphrase' && (
                <div className="field">
                  <label htmlFor="vault-opt-pin">Optional Quick Passcode (4–6 digits for fast phone unlock)</label>
                  <input
                    id="vault-opt-pin"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    className="input mono"
                    placeholder="Optional — leave blank or enter 4–6 digits"
                    value={optionalPin}
                    onChange={(e) => setOptionalPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </div>
              )}

              <div className="field">
                <label>How Would You Like to Start?</label>
                <div className="segmented" style={{ width: '100%' }}>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={!loadDemo ? 'active' : ''}
                    onClick={() => setLoadDemo(false)}
                  >
                    Start Fresh (My Finances)
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={loadDemo ? 'active' : ''}
                    onClick={() => setLoadDemo(true)}
                  >
                    <Sparkles size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                    Explore Sample Data
                  </button>
                </div>
              </div>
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
              ? isCreate
                ? 'Setting up your vault...'
                : 'Unlocking...'
              : isCreate
                ? 'Create My Vault'
                : 'Unlock Vault'}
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

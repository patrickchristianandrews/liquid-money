import type { Request, Response, NextFunction } from 'express';
import {
  findVaultUser,
  getDb,
  getMeta,
  listVaultUsers,
  logAudit,
  openVaultDb,
  registerVaultUser,
  sanitizeUsername,
  setMeta,
  vaultContext,
} from '../db/database.js';
import {
  computeKeyVerifier,
  decryptString,
  deriveKey,
  encryptString,
  randomToken,
  safeEqualHex,
} from './crypto.js';

export const SESSION_COOKIE = 'vl_session';

interface SessionRecord {
  username: string;
  displayName: string;
  dbFile: string;
  masterKey: Buffer;
  csrfToken: string;
  createdAt: number;
  lastActiveAt: number;
}

const sessions = new Map<string, SessionRecord>();
const failedByUser = new Map<string, { count: number; lockoutUntil: number }>();

function getAutoLockMinutes(db?: ReturnType<typeof openVaultDb>): number {
  const raw = getMeta('auto_lock_minutes', db);
  if (raw === '0') return 0;
  const parsed = raw ? Number(raw) : 30;
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 30;
}

export function getMasterKey(): Buffer {
  const ctx = vaultContext.getStore();
  if (!ctx?.masterKey) {
    throw new Error('Vault is locked');
  }
  return ctx.masterKey;
}

export function getActiveSessionsSnapshot(): Array<{
  username: string;
  dbFile: string;
  masterKey: Buffer;
}> {
  const seen = new Set<string>();
  const out: Array<{ username: string; dbFile: string; masterKey: Buffer }> = [];
  for (const s of sessions.values()) {
    if (seen.has(s.username)) continue;
    seen.add(s.username);
    out.push({ username: s.username, dbFile: s.dbFile, masterKey: s.masterKey });
  }
  return out;
}

export function getGlobalAuthStatus(req: Request) {
  const users = listVaultUsers();
  const session = getSessionFromReq(req);
  const db = session ? openVaultDb(session.dbFile) : null;

  return {
    initialized: users.length > 0,
    unlocked: Boolean(session),
    authenticated: Boolean(session),
    csrfToken: session?.csrfToken ?? null,
    inviteRequired: Boolean(process.env.INVITE_CODE && process.env.INVITE_CODE.trim().length > 0),
    currentUser: session
      ? { username: session.username, displayName: session.displayName }
      : null,
    vaultCount: users.length,
    vaults: users.map((u) => {
      const udb = openVaultDb(u.dbFile);
      const pkCount = (udb.prepare('SELECT COUNT(*) as c FROM passkeys WHERE wrapped_key IS NOT NULL').get() as { c: number }).c;
      const pinMeta = getMeta('passcode_wrap_json', udb);
      let isPasscodeOnly = false;
      if (pinMeta) {
        try {
          isPasscodeOnly = Boolean((JSON.parse(pinMeta) as { isPasscodeOnly?: boolean }).isPasscodeOnly);
        } catch {
          // ignore
        }
      }
      return {
        username: u.username,
        displayName: u.displayName,
        hasPasskey: pkCount > 0,
        hasPasscode: Boolean(pinMeta),
        isPasscodeOnly,
      };
    }),
    security: {
      cipher: 'AES-256-GCM',
      kdf: 'scrypt (N=32768, r=8, p=1)',
      bindHost: process.env.HOST || '127.0.0.1',
      inviteProtected: Boolean(process.env.INVITE_CODE && process.env.INVITE_CODE.trim().length > 0),
      autoLockMinutes: db ? getAutoLockMinutes(db) : 30,
      encryptedSecretsCount: db
        ? (db.prepare('SELECT COUNT(*) as c FROM vault_secrets').get() as { c: number }).c
        : 0,
      lockoutRemainingSeconds: 0,
    },
  };
}

export function getVaultSecurityInfo() {
  const db = getDb();
  const secretCount = (
    db.prepare('SELECT COUNT(*) as c FROM vault_secrets').get() as { c: number }
  ).c;
  const passkeys = db
    .prepare('SELECT id, label, credential_id, created_at FROM passkeys ORDER BY created_at DESC')
    .all();
  const recentAudit = db
    .prepare('SELECT id, event, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 25')
    .all();
  return {
    initialized: true,
    unlocked: true,
    autoLockMinutes: getAutoLockMinutes(db),
    autoSyncHours: Number(getMeta('auto_sync_hours', db) || '24'),
    autoSnapshotMonthly: getMeta('auto_snapshot_monthly', db) !== 'false',
    lastAutoSync: getMeta('last_auto_sync', db),
    cipher: 'AES-256-GCM',
    kdf: 'scrypt (N=32768, r=8, p=1)',
    bindHost: process.env.HOST || '127.0.0.1',
    encryptedSecretsCount: secretCount,
    hasPasscode: Boolean(getMeta('passcode_wrap_json', db)),
    passkeys,
    recentAudit,
  };
}

function createSession(
  user: { username: string; displayName: string; dbFile: string },
  masterKey: Buffer,
  res: Response
): string {
  const sid = randomToken(32);
  const csrfToken = randomToken(24);
  const now = Date.now();
  sessions.set(sid, {
    username: user.username,
    displayName: user.displayName,
    dbFile: user.dbFile,
    masterKey,
    csrfToken,
    createdAt: now,
    lastActiveAt: now,
  });
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000,
  });
  return csrfToken;
}

export function setupVault(
  params: {
    username: string;
    displayName?: string;
    passphrase: string;
    passcode?: string;
    usePasscodeOnly?: boolean;
    inviteCode?: string;
  },
  res: Response
): { csrfToken: string; username: string; dbFile: string; masterKey: Buffer } {
  const requiredInvite = (process.env.INVITE_CODE || '').trim();
  if (requiredInvite && params.inviteCode?.trim() !== requiredInvite) {
    throw new Error('Valid invite code is required to create a new vault on this server.');
  }
  const cleanUser = sanitizeUsername(params.username || 'personal');
  const cleanPin = (params.passcode || '').trim();
  if (params.usePasscodeOnly) {
    if (!/^\d{4,6}$/.test(params.passphrase || cleanPin)) {
      throw new Error('Passcode must be 4 to 6 digits.');
    }
  } else {
    if (!params.passphrase || params.passphrase.length < 8) {
      throw new Error('Passphrase must be at least 8 characters');
    }
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      throw new Error('Quick Passcode must be 4 to 6 digits.');
    }
  }
  const user = registerVaultUser(cleanUser, params.displayName || cleanUser);
  const db = openVaultDb(user.dbFile);

  const primarySecret = params.usePasscodeOnly ? (params.passphrase || cleanPin).trim() : params.passphrase;
  const salt = randomToken(32);
  const key = deriveKey(primarySecret, salt);
  const verifier = computeKeyVerifier(key);

  setMeta('kdf_salt', salt, db);
  setMeta('key_verifier', verifier, db);
  setMeta('auto_lock_minutes', '30', db);
  setMeta('auto_sync_hours', '24', db);
  setMeta('auto_snapshot_monthly', 'true', db);
  setMeta('created_at', new Date().toISOString(), db);

  const pinToWrap = params.usePasscodeOnly ? primarySecret : cleanPin;
  if (pinToWrap && /^\d{4,6}$/.test(pinToWrap)) {
    const pinSalt = randomToken(24);
    const wrapKey = deriveKey(pinToWrap, pinSalt);
    const wrappedKey = encryptString(key.toString('hex'), wrapKey);
    wrapKey.fill(0);
    setMeta(
      'passcode_wrap_json',
      JSON.stringify({ salt: pinSalt, wrappedKey, isPasscodeOnly: Boolean(params.usePasscodeOnly), createdAt: new Date().toISOString() }),
      db
    );
  }

  logAudit(
    'VAULT_INITIALIZED',
    `Private isolated vault "${user.username}" initialized with scrypt + AES-256-GCM`,
    db
  );
  const csrfToken = createSession(user, key, res);
  return { csrfToken, username: user.username, dbFile: user.dbFile, masterKey: key };
}

export function unlockVault(
  params: { username: string; passphrase: string },
  res: Response
): { csrfToken: string; username: string } {
  const clean = sanitizeUsername(params.username || '');
  const user = findVaultUser(clean) || (listVaultUsers().length === 1 ? listVaultUsers()[0] : undefined);
  if (!user) {
    throw new Error('Vault username not found.');
  }

  const fail = failedByUser.get(user.username) || { count: 0, lockoutUntil: 0 };
  if (Date.now() < fail.lockoutUntil) {
    const secs = Math.ceil((fail.lockoutUntil - Date.now()) / 1000);
    throw new Error(`Too many failed attempts for "${user.username}". Try again in ${secs}s.`);
  }

  const db = openVaultDb(user.dbFile);
  const salt = getMeta('kdf_salt', db);
  const expectedVerifier = getMeta('key_verifier', db);
  if (!salt || !expectedVerifier) {
    throw new Error('Vault metadata is corrupted.');
  }

  const candidateKey = deriveKey(params.passphrase, salt);
  const candidateVerifier = computeKeyVerifier(candidateKey);

  if (!safeEqualHex(candidateVerifier, expectedVerifier)) {
    candidateKey.fill(0);
    fail.count += 1;
    if (fail.count >= 5) {
      const penaltySec = Math.min(300, 15 * Math.pow(2, fail.count - 5));
      fail.lockoutUntil = Date.now() + penaltySec * 1000;
    }
    failedByUser.set(user.username, fail);
    logAudit('UNLOCK_FAILED', `Failed passphrase attempt #${fail.count}`, db);
    throw new Error('Incorrect master passphrase');
  }

  failedByUser.delete(user.username);
  logAudit('VAULT_UNLOCKED', `Session opened for "${user.username}"`, db);
  const csrfToken = createSession(user, candidateKey, res);
  return { csrfToken, username: user.username };
}

export function registerBiometricPasskey(label: string, credentialId: string): {
  id: string;
  deviceUnlockSecret: string;
} {
  const db = getDb();
  const masterKey = getMasterKey();
  const deviceUnlockSecret = randomToken(32);
  const wrapKey = Buffer.from(deviceUnlockSecret, 'hex');
  const wrappedKey = encryptString(masterKey.toString('hex'), wrapKey);
  const tokenHash = computeKeyVerifier(wrapKey);
  const id = `pk-${randomToken(6)}`;

  db.prepare(
    'INSERT INTO passkeys (id, label, credential_id, device_token_hash, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, label.trim() || 'Device Biometrics', credentialId, tokenHash, wrappedKey, new Date().toISOString());

  logAudit('PASSKEY_REGISTERED', `Registered hardware biometric passkey "${label}"`, db);
  return { id, deviceUnlockSecret };
}

export function unlockVaultWithPasskey(
  params: { username: string; credentialId: string; deviceUnlockSecret: string },
  res: Response
): { csrfToken: string; username: string } {
  const user = findVaultUser(params.username);
  if (!user) throw new Error('Vault username not found.');
  const db = openVaultDb(user.dbFile);
  const row = db
    .prepare('SELECT id, label, device_token_hash, wrapped_key FROM passkeys WHERE credential_id = ?')
    .get(params.credentialId) as
    | { id: string; label: string; device_token_hash: string | null; wrapped_key: string | null }
    | undefined;
  if (!row || !row.device_token_hash || !row.wrapped_key) {
    throw new Error('Passkey is not registered for biometric unlock on this vault.');
  }
  const wrapKey = Buffer.from(params.deviceUnlockSecret, 'hex');
  if (wrapKey.length !== 32 || !safeEqualHex(computeKeyVerifier(wrapKey), row.device_token_hash)) {
    throw new Error('Biometric device token verification failed.');
  }
  const masterHex = decryptString(row.wrapped_key, wrapKey);
  const masterKey = Buffer.from(masterHex, 'hex');
  const expectedVerifier = getMeta('key_verifier', db);
  if (!expectedVerifier || !safeEqualHex(computeKeyVerifier(masterKey), expectedVerifier)) {
    masterKey.fill(0);
    throw new Error('Passkey is out of sync after passphrase rotation — unlock with passphrase and re-register.');
  }
  logAudit('VAULT_UNLOCKED_BIOMETRIC', `Biometric passkey unlock (${row.label})`, db);
  const csrfToken = createSession(user, masterKey, res);
  return { csrfToken, username: user.username };
}

export function lockVault(req: Request, res?: Response): void {
  const sid = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (sid) {
    const rec = sessions.get(sid);
    if (rec) {
      const db = openVaultDb(rec.dbFile);
      logAudit('VAULT_LOCKED', `Session locked & key zeroed for "${rec.username}"`, db);
      rec.masterKey.fill(0);
      sessions.delete(sid);
    }
  }
  if (res) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}

export function changePassphrase(
  req: Request,
  currentPassphrase: string,
  newPassphrase: string
): void {
  const session = getSessionFromReq(req);
  if (!session) throw new Error('Vault must be unlocked to change passphrase');
  if (!newPassphrase || newPassphrase.length < 8) {
    throw new Error('New passphrase must be at least 8 characters');
  }

  const db = getDb();
  const oldSalt = getMeta('kdf_salt', db)!;
  const expectedVerifier = getMeta('key_verifier', db)!;
  const checkKey = deriveKey(currentPassphrase, oldSalt);
  if (!safeEqualHex(computeKeyVerifier(checkKey), expectedVerifier)) {
    checkKey.fill(0);
    throw new Error('Current passphrase is incorrect');
  }

  const newSalt = randomToken(32);
  const newKey = deriveKey(newPassphrase, newSalt);
  const newVerifier = computeKeyVerifier(newKey);

  const secrets = db
    .prepare('SELECT id, encrypted_payload FROM vault_secrets')
    .all() as Array<{ id: string; encrypted_payload: string }>;

  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      'UPDATE vault_secrets SET encrypted_payload = ?, updated_at = ? WHERE id = ?'
    );
    const now = new Date().toISOString();
    for (const s of secrets) {
      const plain = decryptString(s.encrypted_payload, checkKey);
      const reEncrypted = encryptString(plain, newKey);
      upd.run(reEncrypted, now, s.id);
    }
    setMeta('kdf_salt', newSalt, db);
    setMeta('key_verifier', newVerifier, db);
    db.prepare("DELETE FROM vault_meta WHERE key = 'passcode_wrap_json'").run();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    checkKey.fill(0);
    newKey.fill(0);
    throw err;
  }

  checkKey.fill(0);
  session.masterKey.fill(0);
  session.masterKey = newKey;
  logAudit('PASSPHRASE_ROTATED', `Re-encrypted ${secrets.length} vault secret(s)`, db);
}

export function setVaultPasscode(passcode: string): void {
  const cleanPin = (passcode || '').trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('Quick Passcode must be 4 to 6 digits.');
  }
  const db = getDb();
  const masterKey = getMasterKey();
  const existingRaw = getMeta('passcode_wrap_json', db);
  let wasPinOnly = false;
  if (existingRaw) {
    try {
      wasPinOnly = Boolean((JSON.parse(existingRaw) as { isPasscodeOnly?: boolean }).isPasscodeOnly);
    } catch {
      // ignore
    }
  }
  const pinSalt = randomToken(24);
  const wrapKey = deriveKey(cleanPin, pinSalt);
  const wrappedKey = encryptString(masterKey.toString('hex'), wrapKey);
  wrapKey.fill(0);
  setMeta(
    'passcode_wrap_json',
    JSON.stringify({ salt: pinSalt, wrappedKey, isPasscodeOnly: wasPinOnly, createdAt: new Date().toISOString() }),
    db
  );
  logAudit('PASSCODE_SET', 'Enabled 4–6 digit Quick Passcode unlock', db);
}

export function removeVaultPasscode(): void {
  const db = getDb();
  const existingRaw = getMeta('passcode_wrap_json', db);
  if (existingRaw) {
    try {
      if ((JSON.parse(existingRaw) as { isPasscodeOnly?: boolean }).isPasscodeOnly) {
        throw new Error('Set an 8+ character Master Passphrase first before removing your only Passcode.');
      }
    } catch (err) {
      if ((err as Error).message.includes('Master Passphrase')) throw err;
    }
  }
  db.prepare("DELETE FROM vault_meta WHERE key = 'passcode_wrap_json'").run();
  logAudit('PASSCODE_REMOVED', 'Removed Quick Passcode unlock', db);
}

export function unlockVaultWithPasscode(
  params: { username: string; passcode: string },
  res: Response
): { csrfToken: string; username: string } {
  const clean = sanitizeUsername(params.username || '');
  const user = findVaultUser(clean) || (listVaultUsers().length === 1 ? listVaultUsers()[0] : undefined);
  if (!user) throw new Error('Vault username not found.');

  const fail = failedByUser.get(user.username) || { count: 0, lockoutUntil: 0 };
  if (Date.now() < fail.lockoutUntil) {
    const secs = Math.ceil((fail.lockoutUntil - Date.now()) / 1000);
    throw new Error(`Too many failed attempts for "${user.username}". Try again in ${secs}s.`);
  }

  const cleanPin = (params.passcode || '').trim();
  if (!/^\d{4,6}$/.test(cleanPin)) throw new Error('Enter your 4 to 6 digit passcode.');

  const db = openVaultDb(user.dbFile);
  const rawWrap = getMeta('passcode_wrap_json', db);
  const expectedVerifier = getMeta('key_verifier', db);
  if (!rawWrap || !expectedVerifier) {
    throw new Error('Quick Passcode is not enabled for this vault. Unlock with your passphrase.');
  }

  let parsed: { salt: string; wrappedKey: string };
  try {
    parsed = JSON.parse(rawWrap) as { salt: string; wrappedKey: string };
  } catch {
    throw new Error('Passcode metadata invalid.');
  }

  const wrapKey = deriveKey(cleanPin, parsed.salt);
  try {
    const hexMaster = decryptString(parsed.wrappedKey, wrapKey);
    const candidateKey = Buffer.from(hexMaster, 'hex');
    const candidateVerifier = computeKeyVerifier(candidateKey);
    if (!safeEqualHex(candidateVerifier, expectedVerifier)) {
      candidateKey.fill(0);
      throw new Error('Incorrect passcode');
    }
    failedByUser.delete(user.username);
    logAudit('VAULT_UNLOCKED_PASSCODE', `Session opened with Quick Passcode for "${user.username}"`, db);
    const csrfToken = createSession(user, candidateKey, res);
    return { csrfToken, username: user.username };
  } catch {
    fail.count += 1;
    if (fail.count >= 5) {
      const penaltySec = Math.min(300, 15 * Math.pow(2, fail.count - 5));
      fail.lockoutUntil = Date.now() + penaltySec * 1000;
    }
    failedByUser.set(user.username, fail);
    logAudit('UNLOCK_FAILED', `Failed passcode attempt #${fail.count}`, db);
    throw new Error('Incorrect passcode');
  } finally {
    wrapKey.fill(0);
  }
}

export function setAutoLockMinutes(minutes: number): void {
  const clamped = minutes === 0 ? 0 : Math.max(1, Math.min(240, Math.round(minutes)));
  setMeta('auto_lock_minutes', String(clamped));
  logAudit('AUTO_LOCK_UPDATED', clamped === 0 ? 'Auto-lock disabled (Never)' : `Auto-lock set to ${clamped} minutes`);
}

export function getSessionFromReq(req: Request): SessionRecord | null {
  const sid = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!sid) return null;
  const rec = sessions.get(sid);
  if (!rec) return null;
  const db = openVaultDb(rec.dbFile);
  const lockMinutes = getAutoLockMinutes(db);
  if (lockMinutes > 0 && Date.now() - rec.lastActiveAt > lockMinutes * 60 * 1000) {
    rec.masterKey.fill(0);
    sessions.delete(sid);
    return null;
  }
  rec.lastActiveAt = Date.now();
  return rec;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const session = getSessionFromReq(req);
  if (!session) {
    res.status(401).json({ error: 'Vault is locked or session expired', locked: true });
    return;
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const headerToken = req.header('x-csrf-token');
    if (!headerToken || headerToken !== session.csrfToken) {
      res.status(403).json({ error: 'Invalid CSRF token' });
      return;
    }
  }
  const db = openVaultDb(session.dbFile);
  vaultContext.run(
    { username: session.username, db, masterKey: session.masterKey },
    () => next()
  );
}

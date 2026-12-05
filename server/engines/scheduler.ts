import crypto from 'node:crypto';
import { getMeta, logAudit, openVaultDb, setMeta, vaultContext } from '../db/database.js';
import { getActiveSessionsSnapshot } from '../security/auth.js';
import { syncAllPlaidItems } from '../connectors/plaid.js';
import { syncAllSimpleFin } from '../connectors/simplefin.js';
import { computeNetWorthSummary } from './insights.js';

let intervalHandle: NodeJS.Timeout | null = null;

export async function runScheduledTasksForActiveVault(): Promise<{
  plaidSynced: number;
  simpleFinSynced: number;
  snapshotCreated: boolean;
}> {
  let plaidSynced = 0;
  let simpleFinSynced = 0;
  let snapshotCreated = false;

  try {
    const p = await syncAllPlaidItems();
    plaidSynced = p.transactions;
  } catch {
    // No Plaid connections or offline
  }

  try {
    const s = await syncAllSimpleFin();
    simpleFinSynced = s.transactions;
  } catch {
    // No SimpleFIN connections or offline
  }

  // Monthly automatic Net Worth snapshot if none recorded this month
  const autoSnap = getMeta('auto_snapshot_monthly') !== 'false';
  if (autoSnap) {
    const nw = computeNetWorthSummary();
    const thisMonth = new Date().toISOString().slice(0, 7);
    const hasThisMonth = nw.history.some((h) => h.snapshot_date.startsWith(thisMonth));
    if (!hasThisMonth && nw.accounts.length > 0) {
      const now = new Date().toISOString();
      const ctx = vaultContext.getStore()!;
      ctx.db
        .prepare(`
          INSERT INTO net_worth_snapshots (id, snapshot_date, total_assets, total_liabilities, net_worth, credit_card_debt, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          `snap-auto-${crypto.randomUUID().slice(0, 8)}`,
          now.slice(0, 10),
          nw.totalAssets,
          nw.totalLiabilities,
          nw.netWorth,
          nw.creditCardDebt,
          now
        );
      snapshotCreated = true;
      logAudit('AUTO_SNAPSHOT', `Recorded automatic monthly Net Worth snapshot (${nw.netWorth})`);
    }
  }

  setMeta('last_auto_sync', new Date().toISOString());
  return { plaidSynced, simpleFinSynced, snapshotCreated };
}

export function startBackgroundScheduler(): void {
  if (intervalHandle) return;
  // Check every 30 minutes whether any unlocked vault is due for auto-sync
  intervalHandle = setInterval(async () => {
    const active = getActiveSessionsSnapshot();
    for (const sess of active) {
      const db = openVaultDb(sess.dbFile);
      const hours = Number(getMeta('auto_sync_hours', db) || '24');
      if (!Number.isFinite(hours) || hours <= 0) continue;
      const last = getMeta('last_auto_sync', db);
      const elapsedMs = last ? Date.now() - new Date(last).getTime() : Infinity;
      if (elapsedMs >= hours * 3600 * 1000) {
        await vaultContext.run(
          { username: sess.username, db, masterKey: sess.masterKey },
          () => runScheduledTasksForActiveVault()
        );
      }
    }
  }, 30 * 60 * 1000);
  intervalHandle.unref?.();
}

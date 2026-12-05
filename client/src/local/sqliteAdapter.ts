import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';

let sqlModulePromise: Promise<SqlJsStatic> | null = null;

export function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlModulePromise) {
    sqlModulePromise = initSqlJs({
      locateFile: () => './wasm/sql-wasm.wasm',
    });
  }
  return sqlModulePromise;
}

function normalizeParams(args: unknown[]): SqlValue[] {
  return args.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'string' || v instanceof Uint8Array) return v;
    return String(v);
  });
}

export interface SyncPreparedStatement {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  run(...params: unknown[]): { changes: number; lastInsertRowid: number };
}

export class BrowserDatabaseSync {
  private db: Database;
  private dirty = false;

  constructor(db: Database) {
    this.db = db;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  markClean(): void {
    this.dirty = false;
  }

  markDirty(): void {
    this.dirty = true;
  }

  exportBytes(): Uint8Array {
    return this.db.export();
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore if already closed
    }
  }

  exec(sql: string): void {
    const trimmed = sql.trim();
    if (!trimmed) return;
    // Strip WAL pragma (not applicable in in-memory WASM SQLite)
    const cleaned = trimmed.replace(/PRAGMA\s+journal_mode\s*=\s*WAL\s*;/gi, '');
    if (!cleaned.trim()) return;
    this.db.run(cleaned);
    if (!/^(BEGIN|COMMIT|ROLLBACK|PRAGMA\s+foreign_keys)/i.test(cleaned.trim())) {
      this.dirty = true;
    }
  }

  prepare(sql: string): SyncPreparedStatement {
    const self = this;
    return {
      all(...params: unknown[]) {
        const stmt = self.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          const rows: Array<Record<string, unknown>> = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject() as Record<string, unknown>);
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      get(...params: unknown[]) {
        const stmt = self.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          if (stmt.step()) {
            return stmt.getAsObject() as Record<string, unknown>;
          }
          return undefined;
        } finally {
          stmt.free();
        }
      },
      run(...params: unknown[]) {
        const stmt = self.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          stmt.step();
          self.dirty = true;
          const changes = self.db.getRowsModified();
          return { changes, lastInsertRowid: 0 };
        } finally {
          stmt.free();
        }
      },
    };
  }
}

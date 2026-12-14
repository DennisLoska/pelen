import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type SqlValue = string | number | bigint | Uint8Array | null;

export interface SqliteRunResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

export interface SqliteStatement<Row = Record<string, unknown>> {
  run(...params: SqlValue[]): SqliteRunResult;
  get(...params: SqlValue[]): Row | undefined;
  all(...params: SqlValue[]): Row[];
  iterate(...params: SqlValue[]): IterableIterator<Row>;
}

export interface SqliteDatabase {
  readonly filename: string;
  exec(sql: string): void;
  prepare<Row = Record<string, unknown>>(sql: string): SqliteStatement<Row>;
  transaction<T>(fn: () => T): T;
  close(): void;
}

interface RawRunResult {
  changes?: number | bigint;
  lastInsertRowid?: number | bigint;
}

interface RawStatementLike {
  run(...params: unknown[]): RawRunResult | undefined;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  iterate(...params: unknown[]): IterableIterator<unknown>;
}

interface RawDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): RawStatementLike;
  close(): void;
}

interface BunSqliteModule {
  Database: new (path: string, options?: { create?: boolean; strict?: boolean }) => RawDatabaseLike;
}

interface NodeSqliteModule {
  DatabaseSync: new (path: string) => RawDatabaseLike;
}

function normalizeParams(params: readonly unknown[]): SqlValue[] {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    return value as SqlValue;
  });
}

function wrapStatement<Row>(raw: RawStatementLike): SqliteStatement<Row> {
  return {
    run(...params: SqlValue[]): SqliteRunResult {
      const normalized = normalizeParams(params);
      const res = raw.run(...normalized);
      return {
        changes: Number(res?.changes ?? 0),
        lastInsertRowid: res?.lastInsertRowid ?? 0,
      };
    },
    get(...params: SqlValue[]): Row | undefined {
      const normalized = normalizeParams(params);
      const row = raw.get(...normalized);
      return row === null || row === undefined ? undefined : (row as Row);
    },
    all(...params: SqlValue[]): Row[] {
      const normalized = normalizeParams(params);
      return raw.all(...normalized) as Row[];
    },
    iterate(...params: SqlValue[]): IterableIterator<Row> {
      const normalized = normalizeParams(params);
      return raw.iterate(...normalized) as IterableIterator<Row>;
    },
  };
}

function wrapDatabase(raw: RawDatabaseLike, filename: string): SqliteDatabase {
  let txDepth = 0;
  let savepointSeq = 0;

  return {
    filename,
    exec(sql: string): void {
      raw.exec(sql);
    },
    prepare<Row = Record<string, unknown>>(sql: string): SqliteStatement<Row> {
      return wrapStatement<Row>(raw.prepare(sql));
    },
    transaction<T>(fn: () => T): T {
      if (txDepth === 0) {
        raw.exec("BEGIN IMMEDIATE");
        txDepth = 1;
        try {
          const result = fn();
          raw.exec("COMMIT");
          return result;
        } catch (err) {
          try {
            raw.exec("ROLLBACK");
          } catch {
            // Preserve the original failure when rollback also fails.
          }
          throw err;
        } finally {
          txDepth = 0;
        }
      }

      const sp = `pelenloth_sp_${++savepointSeq}`;
      raw.exec(`SAVEPOINT ${sp}`);
      txDepth += 1;
      try {
        const result = fn();
        raw.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        try {
          raw.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          raw.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // Preserve the original failure when savepoint rollback fails.
        }
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    close(): void {
      raw.close();
    },
  };
}

export async function openSqlite(dbPath: string): Promise<SqliteDatabase> {
  if (dbPath !== ":memory:" && !dbPath.startsWith("file:")) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  let raw: RawDatabaseLike;
  if ("Bun" in globalThis && (globalThis as { Bun?: unknown }).Bun !== undefined) {
    const bunSpecifier = "bun:sqlite";
    const mod = (await import(/* @vite-ignore */ bunSpecifier)) as BunSqliteModule;
    raw = new mod.Database(dbPath, { create: true, strict: true });
  } else {
    const isDeno = "Deno" in globalThis && (globalThis as { Deno?: unknown }).Deno !== undefined;
    if (!isDeno) {
      const nodeVersion = process.versions?.node;
      const [majorStr, minorStr] = (nodeVersion ?? "").split(".");
      const major = Number(majorStr);
      const minor = Number(minorStr);
      if (!Number.isInteger(major) || !Number.isInteger(minor) || major < 22 || (major === 22 && minor < 13)) {
        throw new Error("Pelenloth demo requires Node >= 22.13 (node:sqlite) or Bun");
      }
    }
    const nodeSpecifier = "node:sqlite";
    let mod: NodeSqliteModule;
    try {
      mod = (await import(/* @vite-ignore */ nodeSpecifier)) as NodeSqliteModule;
    } catch (cause) {
      throw new Error("Pelenloth demo requires Node >= 22.13 (node:sqlite) or Bun", { cause });
    }
    if (typeof mod.DatabaseSync !== "function") {
      throw new Error("Pelenloth demo requires Node >= 22.13 (node:sqlite) or Bun");
    }
    raw = new mod.DatabaseSync(dbPath);
  }

  const db = wrapDatabase(raw, dbPath);
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

import { DatabaseSync, type StatementSync } from 'node:sqlite'

/**
 * The slice of the D1 API the worker routes actually use, implemented over
 * Node's built-in SQLite.
 *
 * The routes were written against D1 and are worth keeping exactly as they are:
 * `prepare(sql).bind(...).all() | .run() | .first()` plus `DB.batch([...])`.
 * That is the whole surface — so instead of rewriting 25 call sites for a
 * different driver, this adapter speaks D1's shape and nothing more. Anything
 * D1 offers beyond it is deliberately absent rather than faked.
 *
 * node:sqlite is synchronous, but every method here is `async` on purpose: D1's
 * failures arrive as rejections, and callers built around that would sail past a
 * synchronous throw.
 */

export interface D1Result<T = Record<string, unknown>> {
  results: T[]
  success: true
  meta: { changes: number; last_row_id: number }
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<D1Result>
  first<T = Record<string, unknown>>(): Promise<T | null>
}

export interface D1Like {
  prepare(sql: string): D1PreparedStatement
  batch(statements: readonly D1PreparedStatement[]): Promise<D1Result[]>
}

/** Values node:sqlite is willing to bind. */
type Bindable = null | number | bigint | string | Uint8Array

/**
 * node:sqlite binds a narrow set of types. Booleans and undefined reach here
 * from route code that treats them as "absent", so map them rather than throw
 * deep inside the driver.
 */
function toBindable(value: unknown): Bindable {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number' || typeof value === 'bigint') return value
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return value
  throw new TypeError(`cannot bind value of type ${typeof value} to SQLite`)
}

/** node:sqlite hands back null-prototype rows; callers expect plain objects. */
function toPlain<T>(row: unknown): T {
  return { ...(row as Record<string, unknown>) } as T
}

class SqliteStatement implements D1PreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly values: readonly Bindable[] = [],
  ) {}

  /** Immutable, like D1's: binding returns a new statement. */
  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteStatement(this.db, this.sql, values.map(toBindable))
  }

  private compile(): StatementSync {
    return this.db.prepare(this.sql)
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const rows = this.compile().all(...this.values)
    return {
      results: rows.map((r) => toPlain<T>(r)),
      success: true,
      meta: { changes: 0, last_row_id: 0 },
    }
  }

  async run(): Promise<D1Result> {
    return { results: [], success: true, meta: this.execute() }
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.compile().get(...this.values)
    return row === undefined ? null : toPlain<T>(row)
  }

  /** Synchronous write, used directly by `batch` so a whole batch is one txn. */
  execute(): { changes: number; last_row_id: number } {
    const result = this.compile().run(...this.values)
    return {
      changes: Number(result.changes),
      last_row_id: Number(result.lastInsertRowid),
    }
  }
}

class SqliteD1 implements D1Like {
  constructor(private readonly db: DatabaseSync) {}

  prepare(sql: string): D1PreparedStatement {
    return new SqliteStatement(this.db, sql)
  }

  /**
   * All statements or none. D1's batch is a single transaction, and the ingest
   * path depends on that: a partially applied chunk of listings would leave the
   * cache claiming a sync that never finished.
   */
  async batch(statements: readonly D1PreparedStatement[]): Promise<D1Result[]> {
    if (statements.length === 0) return []

    this.db.exec('BEGIN')
    try {
      const results = statements.map((s) => ({
        results: [],
        success: true as const,
        meta: (s as SqliteStatement).execute(),
      }))
      this.db.exec('COMMIT')
      return results
    } catch (error: unknown) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}

export interface OpenDatabase {
  db: D1Like
  close(): void
}

/**
 * Throw away every table in the file.
 *
 * Only ever called on a cache whose contents can be re-fetched. Reading the
 * table list from sqlite_master rather than naming tables keeps this honest when
 * the schema gains or loses one.
 */
function dropEveryTable(db: DatabaseSync): void {
  const rows = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>

  for (const { name } of rows) {
    // Table names come from sqlite_master, not from user input, but quote them
    // anyway so an unusual name cannot change the shape of the statement.
    db.exec(`DROP TABLE IF EXISTS "${name.replace(/"/g, '""')}"`)
  }
}

/**
 * Rebuild the file from scratch when it was written by a different schema.
 *
 * `CREATE TABLE IF NOT EXISTS` silently skips a table that already exists, so a
 * schema that gained a column would otherwise leave an old file one query away
 * from "no such column". Since every row here is re-fetchable, dropping is both
 * simpler and safer than altering in place.
 */
function resetIfSchemaChanged(db: DatabaseSync, expectedVersion: number): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  const found = row?.user_version ?? 0

  if (found !== expectedVersion) {
    dropEveryTable(db)
  }

  // PRAGMA does not accept a bound parameter, so the version is truncated to an
  // integer rather than interpolated as given.
  db.exec(`PRAGMA user_version = ${Math.trunc(expectedVersion)}`)
}

/**
 * Open (or create) a database file and apply a schema to it.
 *
 * Pass `expectedVersion` for a cache that should be rebuilt rather than migrated
 * when its shape changes. Omit it and the file is left alone.
 */
export function openDatabase(
  path: string,
  schemaSql: string,
  expectedVersion?: number,
): OpenDatabase {
  const db = new DatabaseSync(path)
  // WAL keeps the collector's writes from blocking the app's reads.
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  if (expectedVersion !== undefined) {
    resetIfSchemaChanged(db, expectedVersion)
  }
  db.exec(schemaSql)
  return { db: new SqliteD1(db), close: () => db.close() }
}

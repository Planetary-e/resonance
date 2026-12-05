/** The small SQL interface used by LocalStore, not a general sql.js replacement. */
export type LocalSqlValue = number | string | Uint8Array | null;
export interface LocalSqlStatement {
  bind(values: LocalSqlValue[]): void | boolean;
  step(): boolean;
  getAsObject(): Record<string, LocalSqlValue>;
  free(): void | boolean;
}
export interface LocalStoreDatabase {
  run(sql: string, values?: LocalSqlValue[]): unknown;
  exec(sql: string): Array<{ columns: string[]; values: LocalSqlValue[][] }>;
  prepare(sql: string): LocalSqlStatement;
  getRowsModified(): number;
  export(): Uint8Array;
  close(): void;
}

/** Opt-in diagnostic backend: SQLite stays in memory; LocalStore owns every disk write. */
export async function openNativeMemoryStoreDatabase(bytes?: Uint8Array): Promise<LocalStoreDatabase> {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true });
  const snapshots = db as typeof db & { serialize(): Uint8Array; deserialize(bytes: Uint8Array): void };
  try {
    if (typeof snapshots.serialize !== 'function' || typeof snapshots.deserialize !== 'function') {
      throw new Error('Native in-memory SQLite snapshot API unavailable');
    }
    if (bytes) snapshots.deserialize(bytes);
  } catch (error) { db.close(); throw error; }
  let closed = false;
  return {
    run(sql, values) {
      if (values) db.prepare(sql).run(...values);
      else db.exec(sql); // Preserve multi-statement schema migrations and explicit transactions.
    },
    exec(sql) {
      // LocalStore uses exec only for single schema inspection queries.
      const statement = db.prepare(sql);
      statement.setReturnArrays(true);
      const values = statement.all() as unknown as LocalSqlValue[][];
      return values.length ? [{ columns: statement.columns().map(column => column.name), values }] : [];
    },
    prepare(sql) {
      const statement = db.prepare(sql);
      let values: LocalSqlValue[] = [], iterator: ReturnType<typeof statement.iterate> | undefined;
      let current: Record<string, LocalSqlValue> | undefined;
      return {
        bind(bound) { iterator?.return?.(); iterator = undefined; current = undefined; values = bound; },
        step() {
          iterator ??= statement.iterate(...values);
          const next = iterator.next();
          current = next.done ? undefined : { ...next.value } as Record<string, LocalSqlValue>;
          return !next.done;
        },
        getAsObject() { if (!current) throw new Error('SQL statement has no current row'); return current; },
        free() { iterator?.return?.(); iterator = undefined; current = undefined; values = []; },
      };
    },
    getRowsModified() { return Number(db.prepare('SELECT changes() AS count').get()!.count); },
    export() { return snapshots.serialize(); },
    close() { if (!closed) { db.close(); closed = true; } },
  };
}

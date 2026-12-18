import postgres from 'postgres';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

/** Server-only. Reads DATABASE_URL at call time so tests can point at a disposable database. */
export function connect(url = process.env.DATABASE_URL): Sql {
	if (!url) throw new Error('DATABASE_URL is not set');
	return postgres(url, { max: 10, idle_timeout: 30, connect_timeout: 10, prepare: true });
}

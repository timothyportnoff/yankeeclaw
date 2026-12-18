import { connect, type Sql } from './db/client.js';

let sql: Sql | null = null;
/** Lazy singleton; the app renders static pages even when the database is down. */
export function db(): Sql {
	return (sql ??= connect());
}
export const hasDatabase = () => !!process.env.DATABASE_URL;

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Sql } from './client.js';

/** Apply db/migrations/*.sql in name order, once each. Additive only: never deletes or resets data. */
export async function migrate(sql: Sql, dir = join(process.cwd(), 'db/migrations')) {
	await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
	const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
	const applied = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
	const ran: string[] = [];
	for (const name of files) {
		if (applied.has(name)) continue;
		const body = await readFile(join(dir, name), 'utf8');
		await sql.begin(async (tx) => {
			await tx.unsafe(body);
			await tx`insert into schema_migrations (name) values (${name})`;
		});
		ran.push(name);
	}
	return ran;
}

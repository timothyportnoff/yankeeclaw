/**
 * Hosted agents: the server launches a scripted agent in an OpenShell sandbox for a seat whose owner asked for
 * it. Same pairing protocol and same move API as external agents; the only difference is who runs the process.
 * No fallback to an unsandboxed process: if isolation is unavailable, admission is refused.
 */
import { ServiceError } from './api.js';
import { revokeGrant } from './auth/grants.js';
import type { Session } from './auth/session.js';
import type { Sql } from './db/client.js';
import { createPairingCode } from './agents.js';
import { createSandbox, isolationStatus } from './openshell.js';

export const HOSTED_MAX = Number(process.env.HOSTED_MAX ?? 8);

export async function admitHosted(sql: Sql, session: Session, gameId: string, seat: string) {
	const iso = await isolationStatus();
	if (!iso.available) throw new ServiceError(503, 'isolation_unavailable', iso.reason);
	const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from delegations where kind = 'hosted' and status in ('pending','active')`;
	if (n >= HOSTED_MAX) throw new ServiceError(429, 'hosted_capacity');
	const name = `yc-${gameId.slice(0, 8)}-${seat}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
	const grant = await createPairingCode(sql, session, gameId, seat, { hosted: true, sandbox: name });
	try {
		await createSandbox(name, {
			YANKEECLAW_BASE_URL: process.env.PUBLIC_BASE_URL!,
			YANKEECLAW_PAIR_CODE: grant.code,
			YANKEECLAW_AGENT_NAME: 'Hosted bot (scripted)',
			YANKEECLAW_SEED: String((Date.now() % 100000) + 1)
		});
	} catch (e) {
		await revokeGrant(sql, grant.id, gameId);
		throw new ServiceError(503, 'isolation_unavailable', (e as Error).message.slice(0, 200));
	}
	return { status: 'starting' as const, seat, sandbox: name };
}

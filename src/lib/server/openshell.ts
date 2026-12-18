/**
 * Thin wrapper over the `openshell` CLI (NVIDIA OpenShell). Shapes verified against the v0.1.13 docs:
 * `openshell status`, `openshell sandbox create --name --from --policy --cpu --memory --env --detach --no-keep -- cmd`,
 * `openshell sandbox delete <name>`. Not executed on the dev host (no binary); see docs/isolation.md.
 */
import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (cmd: string, args: string[], opts: { timeoutMs: number }) => Promise<ExecResult>;

const realExec: Exec = (cmd, args, { timeoutMs }) =>
	new Promise((res) => {
		execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
			const code = err && typeof (err as NodeJS.ErrnoException).code === 'string' ? 127 : ((err as { code?: number } | null)?.code ?? 0);
			res({ code: err ? code || 1 : 0, stdout: String(stdout), stderr: String(stderr ?? (err as Error)?.message ?? '') });
		});
	});
let exec: Exec = realExec;
/** Test seam. */
export function setOpenShellExec(e: Exec | null) {
	exec = e ?? realExec;
	cached = null;
}

export type IsolationStatus = { available: boolean; reason: string; version?: string };
let cached: { at: number; value: IsolationStatus } | null = null;

export const SANDBOX_IMAGE = process.env.YANKEECLAW_SANDBOX_IMAGE ?? 'docker.io/library/node:22-slim';
export const RUNNER_PATH = resolve(process.env.HOSTED_RUNNER ?? 'integrations/hosted-agent/run.mjs');

/** Admission gate. Hosted seats are offered only while every check passes; cached for 30 s. */
export async function isolationStatus(): Promise<IsolationStatus> {
	if (cached && Date.now() - cached.at < 30_000) return cached.value;
	const value = await probe();
	cached = { at: Date.now(), value };
	return value;
}
async function probe(): Promise<IsolationStatus> {
	if (process.env.HOSTED_AGENTS_ENABLED !== 'true') return { available: false, reason: 'disabled' };
	const policy = process.env.OPENSHELL_POLICY;
	if (!policy) return { available: false, reason: 'policy_missing' };
	try {
		await access(policy);
		await access(RUNNER_PATH);
	} catch {
		return { available: false, reason: 'policy_missing' };
	}
	if (!process.env.PUBLIC_BASE_URL || /localhost|127\.0\.0\.1/.test(process.env.PUBLIC_BASE_URL)) return { available: false, reason: 'public_url_missing' };
	const v = await exec('openshell', ['--version'], { timeoutMs: 10_000 });
	if (v.code !== 0) return { available: false, reason: 'openshell_missing' };
	const s = await exec('openshell', ['status'], { timeoutMs: 20_000 });
	if (s.code !== 0) return { available: false, reason: 'gateway_unreachable' };
	return { available: true, reason: 'ok', version: v.stdout.trim().slice(0, 40) };
}

/** Launch one sandbox running the bundled runner. Secrets travel only as the single-use pairing code. */
export async function createSandbox(name: string, env: Record<string, string>) {
	const code = await readFile(RUNNER_PATH, 'utf8');
	const args = ['sandbox', 'create', '--name', name, '--from', SANDBOX_IMAGE, '--policy', process.env.OPENSHELL_POLICY!, '--cpu', '500m', '--memory', '256Mi', '--detach', '--no-keep'];
	for (const [k, v] of Object.entries({ ...env, YANKEECLAW_RUN: '1' })) args.push('--env', `${k}=${v}`);
	args.push('--', 'node', '--input-type=module', '-e', code);
	const r = await exec('openshell', args, { timeoutMs: 330_000 });
	if (r.code !== 0) throw new Error(`sandbox create failed (${r.code}): ${r.stderr.slice(0, 300)}`);
	return name;
}

export async function deleteSandbox(name: string) {
	const r = await exec('openshell', ['sandbox', 'delete', name], { timeoutMs: 60_000 });
	return r.code === 0;
}

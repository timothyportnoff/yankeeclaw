/**
 * SIMULATED external agent: a deterministic test double that drives a seat through the same public API an
 * OpenClaw participant uses. It is labelled "simulated" everywhere and never pretends to be a model.
 */
import type { SeatView } from '#lib/engine/projection.js';
import { chooseDraftMove, respondToOffers } from './policy.js';

export type AgentClient = {
	read(): Promise<{ view: SeatView | Record<string, unknown>; mySeats: string[] }>;
	act(command: Record<string, unknown>, idempotencyKey: string): Promise<{ ok: boolean; rejection?: { reason: string } }>;
};

export class SimAgent {
	readonly label = 'simulated';
	moves = 0;
	rejected: string[] = [];
	constructor(
		private client: AgentClient,
		private seed: number
	) {}

	/** One wake: read, decide, act at most once. Returns what it did. */
	async step(): Promise<string> {
		const g = await this.client.read();
		if (g.mySeats.length !== 1) return 'no seat';
		const view = g.view as SeatView;
		const draft = chooseDraftMove(view, this.seed);
		if (draft) return this.send({ ...draft, seat: view.me }, `d:${view.version}`);
		const resp = respondToOffers(view, this.seed);
		if (resp) return this.send({ type: resp.type, seat: view.me, offer: resp.offer }, `n:${view.version}:${resp.offer}`);
		return 'idle';
	}

	private async send(command: Record<string, unknown>, key: string) {
		const r = await this.client.act(command, key);
		if (r.ok) {
			this.moves++;
			return `${command.type} ${command.gift ?? command.offer}`;
		}
		this.rejected.push(r.rejection?.reason ?? 'unknown');
		return `rejected:${r.rejection?.reason}`;
	}
}

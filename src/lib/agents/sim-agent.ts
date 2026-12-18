/**
 * SIMULATED external agent: a deterministic test double that drives a seat through the same public API an
 * OpenClaw participant uses. It is labelled "simulated" everywhere and never pretends to be a model.
 */
import type { SeatView } from '#lib/engine/projection.js';
import { BASELINE, type Persona } from './persona.js';
import { choose, type Revealed } from './policy.js';

export type AgentClient = {
	read(): Promise<{ view: SeatView | Record<string, unknown>; mySeats: string[]; revealed?: Revealed }>;
	act(command: Record<string, unknown>, idempotencyKey: string): Promise<{ ok: boolean; rejection?: { reason: string } }>;
};

export class SimAgent {
	readonly label = 'simulated';
	moves = 0;
	rejected: string[] = [];
	summaries: string[] = [];
	constructor(
		private client: AgentClient,
		private seed: number,
		private persona: Persona = BASELINE
	) {}

	/** One wake: read, decide, act at most once. Returns what it did. */
	async step(): Promise<string> {
		const g = await this.client.read();
		if (g.mySeats.length !== 1) return 'no seat';
		const view = g.view as SeatView;
		const c = choose(view, this.seed, this.persona, g.revealed ?? {});
		if (!c) return 'idle';
		const r = await this.client.act({ ...c.command, seat: view.me }, `${c.command.type}:${view.version}`);
		if (r.ok) {
			this.moves++;
			this.summaries.push(c.summary);
			return `${c.command.type} ${'gift' in c.command ? c.command.gift : 'offer' in c.command ? c.command.offer : ''}`.trim();
		}
		this.rejected.push(r.rejection?.reason ?? 'unknown');
		return `rejected:${r.rejection?.reason}`;
	}
}

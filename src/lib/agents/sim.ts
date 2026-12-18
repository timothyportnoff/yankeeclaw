/**
 * SIMULATION harness over the pure engine, no network, no database, no model. Labelled "simulation" in every
 * output. Scripted actors: `human` (instant, baseline policy, stands in for a manual player), `agent` (a
 * persona with latency), `absent` (never acts: the engine timeout policy resolves its turns).
 * Records completion, waiting time, trades, invalid moves and cost so scenarios can be compared.
 */
import { createGame, decide } from '#lib/engine/engine.js';
import { seatView } from '#lib/engine/projection.js';
import type { Command, Event, GameState } from '#lib/engine/types.js';
import { BASELINE, type Persona } from './persona.js';
import { choose, type Revealed } from './policy.js';

export type Actor = { kind: 'human' | 'agent' | 'absent'; persona?: Persona; latencyMs?: number };
export type Scenario = { name: string; actors: Actor[]; seed: number; titles?: string[] };
export type Metrics = {
	label: 'simulation';
	scenario: string;
	seats: number;
	completed: boolean;
	phase: GameState['phase'];
	elapsedMs: number;
	/** Time humans spent waiting on others: actor latencies plus timed-out turns. */
	waitingMs: number;
	timeouts: number;
	draftMoves: number;
	steals: number;
	offersMade: number;
	counters: number;
	declines: number;
	tradesAccepted: number;
	invalidMoves: number;
	/** command type + reason for each rejected scripted move (should stay empty). */
	rejections: string[];
	summaries: string[];
	cost: 'none (scripted)';
};

const DEFAULT_TITLES = ['Board game night', 'Coffee grinder', 'Wool socks', 'Mystery novel', 'Robot kit', 'Scented candle', 'Potted plant', 'Chocolate box'];

export function runScenario(sc: Scenario): Metrics {
	const n = sc.actors.length;
	let s = createGame();
	let now = 1_000_000;
	const m: Metrics = { label: 'simulation', scenario: sc.name, seats: n, completed: false, phase: 'lobby', elapsedMs: 0, waitingMs: 0, timeouts: 0, draftMoves: 0, steals: 0, offersMade: 0, counters: 0, declines: 0, tradesAccepted: 0, invalidMoves: 0, rejections: [], summaries: [], cost: 'none (scripted)' };
	const seats = Array.from({ length: n }, (_, i) => `seat-${i + 1}`);
	const revealed: Revealed = {};
	const titles = sc.titles ?? DEFAULT_TITLES;
	const run = (cmd: Command, countInvalid = true) => {
		const d = decide(s, cmd, now);
		if (d.ok) {
			s = d.state;
			for (const e of d.events) tally(e);
		} else if (countInvalid) {
			m.invalidMoves++;
			m.rejections.push(`${cmd.type}:${d.rejection.reason}${d.rejection.detail ? ' ' + d.rejection.detail : ''}`);
		}
		return d;
	};
	const tally = (e: Event) => {
		if (e.type === 'GiftOpened') revealed[e.gift] = { title: titles[Number(e.gift.slice(1)) % titles.length], description: '' };
		if (e.type === 'TurnTimedOut') m.timeouts++;
		if (e.type === 'GiftStolen') m.steals++;
		if (e.type === 'OfferProposed') m.offersMade++;
		if (e.type === 'OfferSuperseded') m.counters++;
		if (e.type === 'OfferRejected') m.declines++;
		if (e.type === 'SwapCommitted') m.tradesAccepted++;
	};
	for (const [i, id] of seats.entries()) {
		run({ type: 'AddSeat', seat: id });
		run({ type: 'SubmitGift', seat: id, gift: `g${i}`, value: { amountMinor: 500 + ((i * 737) % 2000), currency: 'USD' } });
		run({ type: 'Ready', seat: id, ready: true });
	}
	run({ type: 'Start', seed: sc.seed });
	const personaOf = (a: Actor) => a.persona ?? BASELINE;
	const latencyOf = (a: Actor) => (a.kind === 'agent' ? (a.latencyMs ?? 2000) : 500);
	/** Draft turns are serial (latency adds up); negotiation rounds run in parallel (the round costs its slowest actor). */
	const act = (i: number, serial = true) => {
		const a = sc.actors[i];
		if (a.kind === 'absent') return null;
		const view = seatView(s, seats[i])!;
		const c = choose(view, sc.seed * 31 + i, personaOf(a), revealed);
		if (!c) return null;
		if (serial) {
			now += latencyOf(a);
			m.waitingMs += latencyOf(a);
		}
		const d = run({ ...c.command, seat: seats[i] } as Command);
		if (d.ok) m.summaries.push(`${seats[i]} ${c.summary}`);
		return d;
	};
	let guard = 0;
	while (s.phase === 'draft' && guard++ < 10_000) {
		const i = seats.indexOf(s.actor!);
		const d = act(i);
		if (d?.ok) m.draftMoves++;
		else {
			m.waitingMs += s.deadline! - now;
			now = s.deadline!;
			run({ type: 'Timeout', turn: s.turn });
		}
	}
	while (s.phase === 'negotiation' && guard++ < 10_000) {
		let slowest = 0;
		for (let i = 0; i < n; i++) if (act(i, false)?.ok) slowest = Math.max(slowest, latencyOf(sc.actors[i]));
		now += slowest;
		m.waitingMs += slowest;
		if (!slowest) {
			const open = Object.values(s.offers).filter((o) => o.status === 'open');
			now = Math.max(now, ...open.map((o) => o.expiresAt));
			for (const o of open) run({ type: 'ExpireOffer', offer: o.id });
			run({ type: 'AdvancePass' });
		}
	}
	if (s.phase === 'finale') for (let i = 0; i < n; i++) act(i);
	m.completed = s.phase === 'finale';
	m.phase = s.phase;
	m.elapsedMs = now - 1_000_000;
	return m;
}

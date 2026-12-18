/** Data the lodge renders. Derived from the public view: nothing here is private. */
export type LodgeSeat = { id: string; name: string; holding: string | null; acting: boolean; mine: boolean; agent: boolean; connected: boolean };
export type LodgeGift = { id: string; opened: boolean; locked: boolean; holder: string | null; title: string | null };
export type LodgeMode = 'active' | 'crowd' | 'mixed';
export type LodgeMetrics = {
	frames: number;
	drawCalls: number;
	triangles: number;
	medianMs: number;
	p95Ms: number;
	startupMs: number | null;
	geometries: number;
	textures: number;
	programs: number;
	activeBodies: number;
	crowdBodies: number;
	dpr: number;
	viewport: string;
	fixtures: 'synthetic';
	reducedMotion: boolean;
};

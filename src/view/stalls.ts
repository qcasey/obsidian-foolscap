// Late ink, and what was in the way.
//
// Ink is laid down in the pen's own event. If the app is busy with something else when a
// pen sample arrives, the sample waits, and a letter turns up all at once a moment after
// it was written. That is rare and comes and goes, which makes it hard to catch by eye.
// So it is caught here: every pen sample carries the time the pencil made it, and one
// that reaches the plugin long after that is written down, with whatever work of the
// plugin's own was going on in between. Work that was not the plugin's (the app, another
// plugin, the system) shows up as time unaccounted for.

/** A pen sample this late, ms, is worth writing down. A sample normally arrives within a frame or two. */
const LATE_MS = 90;
const KEPT = 16;

interface Span {
	name: string;
	from: number;
	ms: number;
}

export interface Stall {
	/** When, ms since 1970 */
	at: number;
	/** How long the latest sample waited, ms */
	ms: number;
	/** The plugin's own work during the wait, longest first */
	work: { name: string; ms: number }[];
	/** Was the pen starting a stroke, or in the middle of one? */
	start: boolean;
}

const spans: Span[] = [];
const stalls: Stall[] = [];
let lastSeen = -Infinity;
let total = 0;
let worst = 0;

/** Run something that can take a while, and remember that it ran and for how long. */
export function timed<T>(name: string, run: () => T): T {
	const from = performance.now();
	try {
		return run();
	} finally {
		const ms = performance.now() - from;
		if (ms >= 3) {
			spans.push({ name, from, ms });
			if (spans.length > 96) spans.shift();
		}
	}
}

/**
 * A pen sample made at `made` (the event's own time) has reached the plugin at `now`.
 * If it waited, note it. Samples held up by the same wait arrive in a burst and count once.
 */
export function arrived(made: number, now: number, start: boolean): void {
	const ms = now - made;
	// A clock that disagrees with the event's (it happens after the device sleeps) says nothing.
	if (!(ms >= LATE_MS) || ms > 20000) return;
	const work = new Map<string, number>();
	for (const s of spans) {
		const overlap = Math.min(now, s.from + s.ms) - Math.max(made, s.from);
		if (overlap > 1) work.set(s.name, (work.get(s.name) ?? 0) + overlap);
	}
	const list = Array.from(work, ([name, w]) => ({ name, ms: Math.round(w) })).sort((a, b) => b.ms - a.ms);
	const last = stalls[stalls.length - 1];
	if (last && now - lastSeen < 400) {
		if (ms > last.ms) {
			last.ms = Math.round(ms);
			last.work = list;
		}
	} else {
		total++;
		stalls.push({ at: Date.now(), ms: Math.round(ms), work: list, start });
		if (stalls.length > KEPT) stalls.shift();
	}
	if (ms > worst) worst = ms;
	lastSeen = now;
}

function ago(at: number): string {
	const s = Math.max(0, Math.round((Date.now() - at) / 1000));
	return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

function line(s: Stall): string {
	const own = s.work.reduce((n, w) => n + w.ms, 0);
	const parts = s.work.slice(0, 3).map((w) => `${w.name} ${w.ms}`);
	const rest = Math.max(0, s.ms - own);
	if (rest >= 20 || !parts.length) parts.push(`not Foolscap ${rest}`);
	return `${ago(s.at)}: ${s.start ? 'stroke began' : 'ink arrived'} ${s.ms} ms late (${parts.join(', ')})`;
}

/** The last few, newest first, for the diagnostics readout. */
export function stallLines(count: number): string[] {
	if (!stalls.length) return ['late ink: none since the app started'];
	return [`late ink: ${total} time${total === 1 ? '' : 's'}, worst ${Math.round(worst)} ms`, ...stalls.slice(-count).reverse().map(line)];
}

/** Everything kept, as text to paste somewhere. */
export function stallReport(): string {
	return stallLines(KEPT).join('\n');
}

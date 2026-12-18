// Experimental: drawing the line a little way off from where the pencil says its tip is.
// Two parts, both in css px of the screen and both 0 unless asked for: a fixed shift, and
// one that grows as the pencil is laid flatter and points away from the barrel.

export interface TipShift {
	/** Fixed shift, css px: right and down are positive */
	x: number;
	y: number;
	/** How far the line moves away from the barrel with the pencil lying flat, css px. Upright it moves nothing. Below 0 it moves towards the barrel. */
	lean: number;
}

export const NO_SHIFT: Readonly<TipShift> = { x: 0, y: 0, lean: 0 };
/** The furthest either part can be set, css px */
export const TIP_MAX = 4;

export function normalizeTip(raw: unknown): TipShift {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TipShift>;
	const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(TIP_MAX, Math.max(-TIP_MAX, v)) : 0);
	return { x: num(r.x), y: num(r.y), lean: num(r.lean) };
}

/**
 * How a pencil is held, from an event that says: how far up from the screen its barrel
 * stands and which way round it leans, both in radians. Null where the event does not say.
 */
export function holdOf(e: { altitudeAngle?: number; azimuthAngle?: number; tiltX?: number; tiltY?: number }): [number, number] | null {
	if (typeof e.altitudeAngle === 'number' && typeof e.azimuthAngle === 'number') {
		return Number.isFinite(e.altitudeAngle) && Number.isFinite(e.azimuthAngle) ? [e.altitudeAngle, e.azimuthAngle] : null;
	}
	// An older browser: the same thing said as two tilts.
	if (typeof e.tiltX !== 'number' || typeof e.tiltY !== 'number') return null;
	const tx = Math.tan((e.tiltX * Math.PI) / 180);
	const ty = Math.tan((e.tiltY * Math.PI) / 180);
	const flat = Math.hypot(tx, ty);
	return flat > 0 ? [Math.atan(1 / flat), Math.atan2(ty, tx)] : [Math.PI / 2, 0];
}

/**
 * The barrel's shadow on the screen, as if lit from straight above: it points the way the
 * barrel leans and is as long as the pencil is flat (0 upright, 1 lying on the glass). It
 * has no sudden turns as the pencil passes through upright, which a bearing has.
 * Steadied over about a seventh of a second, since the reading shifts from sample to sample.
 */
export class Hold {
	x = 0;
	y = 0;
	private at = -1e9;

	take(altitude: number, azimuth: number, time: number): void {
		const flat = Math.cos(Math.min(Math.PI / 2, Math.max(0, altitude)));
		const x = flat * Math.cos(azimuth);
		const y = flat * Math.sin(azimuth);
		// The first reading in a while stands as it is: there is nothing recent to steady it against.
		if (time - this.at > 2000 || time < this.at) {
			this.x = x;
			this.y = y;
		} else {
			const k = 1 - Math.exp(-(time - this.at) / 150);
			this.x += k * (x - this.x);
			this.y += k * (y - this.y);
		}
		this.at = time;
	}
}

/** Where the line goes relative to the reported tip, css px, for a pencil held as `hold` says (not known: only the fixed part). */
export function tipOffset(t: TipShift, hold: { x: number; y: number } | null): [number, number] {
	if (!t.lean || !hold) return [t.x, t.y];
	return [t.x - t.lean * hold.x, t.y - t.lean * hold.y];
}

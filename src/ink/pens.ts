// The three pens. They are points on one line, not three engines: a nib is an ellipse
// (round for a ballpoint, a broad edge for calligraphy) and each pen says how strongly
// force and speed change its width.

export type PenId = 'ballpoint' | 'fountain' | 'calligraphy';

export const PEN_IDS: readonly PenId[] = ['ballpoint', 'fountain', 'calligraphy'];

/** The four sliders behind the gear, kept per pen. */
export interface PenTuning {
	/** 1–10. Higher reaches full width with less force. */
	pressure: number;
	/** 0–1. Thinnest line, as a share of the tip size. */
	minWidth: number;
	/** 0–1. How slowly width follows force. */
	widthSmoothing: number;
	/** 0–10. How much the line is steadied; each step trails the pen a little more. */
	motionSmoothing: number;
}

export interface PenDef {
	id: PenId;
	name: string;
	/** Nib minor axis over major axis. 1 is a round tip. */
	aspect: number;
	/** Pen angle in degrees, counter-clockwise from the baseline, as calligraphers give it. */
	angle: number;
	/** 0–1. How much a fast stroke thins when the pen reports force. */
	speedThinning: number;
	/** The same for a mouse or finger, where speed is the only signal there is. */
	speedThinningNoPressure: number;
	/** Tip size in mm: the nib's long axis. */
	size: number;
	tuning: PenTuning;
}

export const PENS: Record<PenId, PenDef> = {
	ballpoint: {
		id: 'ballpoint',
		name: 'Ballpoint',
		aspect: 1,
		angle: 0,
		speedThinning: 0.04,
		speedThinningNoPressure: 0.08,
		size: 0.35,
		tuning: { pressure: 6, minWidth: 0.8, widthSmoothing: 0.4, motionSmoothing: 2 },
	},
	fountain: {
		id: 'fountain',
		name: 'Fountain pen',
		aspect: 0.72,
		angle: 40,
		speedThinning: 0.22,
		speedThinningNoPressure: 0.45,
		size: 0.45,
		tuning: { pressure: 6, minWidth: 0.5, widthSmoothing: 0.3, motionSmoothing: 2 },
	},
	calligraphy: {
		id: 'calligraphy',
		name: 'Calligraphy pen',
		aspect: 0.2,
		angle: 40,
		speedThinning: 0.06,
		speedThinningNoPressure: 0.1,
		size: 0.8,
		tuning: { pressure: 6, minWidth: 0.75, widthSmoothing: 0.3, motionSmoothing: 2 },
	},
};

/**
 * The highlighter: a chisel tip held upright, so a stroke along a line of writing is a
 * flat band with square ends. It ignores force and speed.
 */
export const HIGHLIGHTER = {
	aspect: 0.3,
	angle: 90,
	speedThinning: 0,
	speedThinningNoPressure: 0,
	size: 5,
	tuning: { pressure: 10, minWidth: 1, widthSmoothing: 0, motionSmoothing: 3 },
} as const;

export const HIGHLIGHT_SIZES: readonly number[] = [3, 5, 8];
export const HIGHLIGHT_MIN = 2;
export const HIGHLIGHT_MAX = 14;

export const SIZE_PRESETS: readonly number[] = [0.35, 0.45, 0.8, 1.9, 3.8];
export const SIZE_MIN = 0.2;
export const SIZE_MAX = 5;

/**
 * The compass bearing of a pencil's barrel, in degrees clockwise from the right-hand
 * side of the page, at which a broad nib sits at the angle its pen is drawn with: the
 * ordinary right-handed hold, barrel leaning back towards the writer's shoulder.
 */
export const USUAL_HOLD = 50;

/**
 * The angle a nib sits at when the pencil is held with its barrel leaning along
 * `azimuth` (radians clockwise from the right, as pointer events give it). A broad nib's
 * edge lies square to the barrel, so turning the hand turns the edge by as much.
 * Degrees counter-clockwise from the baseline, between −90 and 90, whole.
 */
export function nibAngleHeld(pen: Pick<PenDef, 'angle'>, azimuth: number): number {
	let a = pen.angle + USUAL_HOLD - (azimuth * 180) / Math.PI;
	a = ((a % 180) + 180) % 180;
	if (a > 90) a -= 180;
	return Math.round(a);
}

export function clampTuning(t: Partial<PenTuning> | undefined, fallback: PenTuning): PenTuning {
	const num = (v: unknown, lo: number, hi: number, d: number) =>
		typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
	return {
		pressure: num(t?.pressure, 1, 10, fallback.pressure),
		minWidth: num(t?.minWidth, 0, 1, fallback.minWidth),
		widthSmoothing: num(t?.widthSmoothing, 0, 1, fallback.widthSmoothing),
		motionSmoothing: num(t?.motionSmoothing, 0, 10, fallback.motionSmoothing),
	};
}

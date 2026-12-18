// "Try a variant": a favourite pen with a few of its settings changed, to nudge its owner
// into pens he would not have set up himself. A variant is always worked out from the
// favourite it started from, never from the variant before, so pressing again does not
// wander off to the ends of the sliders. Each one changes things that go together and has
// a name that says what to expect. They come in a shuffled order, none twice until all
// have been seen.

import { clampTuning, PEN_IDS, PENS, SIZE_MAX, SIZE_MIN, type PenId } from '../ink/pens';
import { sameFavorite, selectTool, type Favorite, type PenState, type ToolState } from './host';

export interface Variant {
	name: string;
	pen: PenId;
	state: PenState;
}

/** A variant in hand: the favourite it was made from, what it is, and the names of those already shown. */
export interface Trying extends Variant {
	from: Favorite;
	seen: string[];
}

type Change = Partial<PenState> & { pen?: PenId };

/** Each variant: its name and what it changes, given the favourite's own settings. */
const RECIPES: readonly { name: string; change: (s: PenState, pen: PenId) => Change }[] = [
	// A finer tip, with the hairlines kept from vanishing.
	{ name: 'Finer', change: (s) => ({ size: s.size * 0.75, minWidth: s.minWidth + 0.1 }) },
	// A broader one, with more room between its thinnest and its thickest.
	{ name: 'Bolder', change: (s) => ({ size: s.size * 1.4, minWidth: s.minWidth - 0.1 }) },
	{ name: 'Thin to wide', change: (s) => ({ minWidth: Math.max(0.1, s.minWidth - 0.25), pressure: s.pressure - 1 }) },
	{ name: 'One width', change: (s) => ({ minWidth: s.minWidth + 0.3, widthSmoothing: s.widthSmoothing + 0.1 }) },
	{ name: 'Light touch', change: (s) => ({ pressure: s.pressure + 2, widthSmoothing: s.widthSmoothing + 0.1 }) },
	{ name: 'Firm hand', change: (s) => ({ pressure: s.pressure - 2, minWidth: s.minWidth - 0.1 }) },
	{ name: 'Steadier', change: (s) => ({ motionSmoothing: s.motionSmoothing + 2, widthSmoothing: s.widthSmoothing + 0.1 }) },
	{ name: 'Straight from the hand', change: (s) => ({ motionSmoothing: s.motionSmoothing - 2, widthSmoothing: s.widthSmoothing - 0.15 }) },
	{ name: 'Quick to swell', change: (s) => ({ widthSmoothing: s.widthSmoothing - 0.25, pressure: s.pressure + 1 }) },
	// The same hand in another pen: its tip in proportion, and that pen's own way with width.
	...PEN_IDS.map((id) => ({
		name: `As a ${PENS[id].name.toLowerCase()}`,
		change: (s: PenState, pen: PenId): Change =>
			id === pen ? {} : { pen: id, size: (s.size * PENS[id].size) / PENS[pen].size, minWidth: PENS[id].tuning.minWidth, widthSmoothing: PENS[id].tuning.widthSmoothing },
	})),
];

/** To the steps the sliders move in, and inside their ends. */
function fit(pen: PenId, s: PenState): PenState {
	const t = clampTuning(s, PENS[pen].tuning);
	const to = (v: number, step: number) => Number((Math.round(v / step) * step).toFixed(2));
	return {
		...s,
		size: Math.min(SIZE_MAX, Math.max(SIZE_MIN, to(s.size, 0.05))),
		pressure: Math.round(t.pressure),
		minWidth: to(t.minWidth, 0.05),
		widthSmoothing: to(t.widthSmoothing, 0.05),
		motionSmoothing: Math.round(t.motionSmoothing),
	};
}

const same = (a: Variant | Favorite, b: Variant | Favorite) =>
	a.pen === b.pen && (Object.keys(a.state) as (keyof PenState)[]).every((k) => Math.abs(a.state[k] - b.state[k]) < 1e-6);

/**
 * Every variant there is of a favourite. One that would change nothing (the slider is at
 * its end already) is left out, and so is one that is a pen already kept in the same ink:
 * that one has been tried.
 */
export function variantsOf(f: Favorite, kept: readonly Favorite[] = []): Variant[] {
	const out: Variant[] = [];
	for (const r of RECIPES) {
		const { pen = f.pen, ...change } = r.change(f.state, f.pen);
		const v: Variant = { name: r.name, pen, state: fit(pen, { ...f.state, ...change }) };
		if (same(v, f) || out.some((o) => same(o, v))) continue;
		if (kept.some((k) => k.color === f.color && same(k, v))) continue;
		out.push(v);
	}
	return out;
}

/** The variant in hand, if the pen in hand is still it: a slider moved since, or another pen picked, and it is not. */
export function tryingNow(t: ToolState): Trying | null {
	const g = t.trying;
	return g && t.tool === 'pen' && sameFavorite({ pen: g.pen, color: g.from.color, state: g.state }, t) ? g : null;
}

/** The favourite a variant would be made from: the one in hand, or the one the variant in hand came from. Null when the pen in hand is neither. */
export function variantBase(t: ToolState): Favorite | null {
	const g = tryingNow(t);
	if (g) return g.from;
	return t.tool === 'pen' ? (t.favorites.find((f) => sameFavorite(f, t)) ?? null) : null;
}

/**
 * Put the next variant in hand. The favourite itself is left as it was. Returns the
 * variant, or null when the pen in hand is not a favourite or a variant of one, or there
 * is nothing left to vary.
 */
export function tryVariant(t: ToolState, rand: () => number = Math.random): Trying | null {
	const from = variantBase(t);
	if (!from) return null;
	const all = variantsOf(from, t.favorites);
	if (!all.length) return null;
	const was = tryingNow(t);
	let seen = was ? was.seen : [];
	let left = all.filter((v) => !seen.includes(v.name));
	if (!left.length) {
		// All seen: round again, but not straight back to the one in hand.
		seen = [];
		left = all.length > 1 && was ? all.filter((v) => v.name !== was.name) : all;
	}
	const v = left[Math.min(left.length - 1, Math.floor(rand() * left.length))] as Variant;
	const trying: Trying = { ...v, state: { ...v.state }, from: { ...from, state: { ...from.state } }, seen: [...seen, v.name] };
	t.pen = v.pen;
	t.color = from.color;
	t.pens[v.pen] = { ...v.state };
	selectTool(t, 'pen');
	t.trying = trying;
	return trying;
}

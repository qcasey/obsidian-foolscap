// Reading a finished stroke for what the hand meant by it: a scribble over writing
// means "rub this out", a line held still at its end means "make this straight".
// Both are judged from the stroke's own points, after the fact; nothing here touches
// how ink is laid down while the pen moves.

import type { Stroke } from '../model/notebook';
import { touches } from './erase';
import { Q } from './shaper';

/** How far the pen must come back along an axis before it counts as having turned round, mm */
const TURN_MM = 1.2;

/** Times the pen reversed along one axis (0 = x, 1 = y), ignoring wobble. */
function reversals(p: ArrayLike<number>, axis: 0 | 1): number {
	let dir = 0;
	let extreme = (p[axis] as number) / Q;
	let n = 0;
	for (let i = 3; i + 2 < p.length; i += 3) {
		const v = (p[i + axis] as number) / Q;
		if (dir === 0) {
			if (Math.abs(v - extreme) >= TURN_MM) dir = v > extreme ? 1 : -1;
			if (dir) extreme = v;
		} else if ((v - extreme) * dir > 0) {
			extreme = v;
		} else if ((extreme - v) * dir >= TURN_MM) {
			dir = -dir;
			extreme = v;
			n++;
		}
	}
	return n;
}

/**
 * Is this stroke a scribble: back and forth at least three times, covering far more
 * distance than the patch it stays in? A word like "minimum" turns round as often, which
 * is why a scribble only rubs anything out when it is over ink (see `rubbedOut`).
 */
export function isScribble(p: ArrayLike<number>): boolean {
	if (p.length < 3 * 12) return false;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let length = 0;
	for (let i = 0; i + 2 < p.length; i += 3) {
		const x = (p[i] as number) / Q;
		const y = (p[i + 1] as number) / Q;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
		if (i) length += Math.hypot(x - (p[i - 3] as number) / Q, y - (p[i - 2] as number) / Q);
	}
	const span = Math.max(maxX - minX, maxY - minY);
	if (span < 3 || length < span * 3.5) return false;
	return Math.max(reversals(p, 0), reversals(p, 1)) >= 5;
}

/**
 * The strokes a scribble rubs out: those lying mostly inside the patch it covers that
 * it actually crosses. A long line that only passes through is left alone.
 */
export function rubbedOut(scribble: Stroke, strokes: readonly Stroke[], skip?: ReadonlySet<Stroke>): Stroke[] {
	const b = scribble.box;
	const out: Stroke[] = [];
	for (const s of strokes) {
		if (s === scribble || skip?.has(s)) continue;
		const sb = s.box;
		if (sb.maxX < b.minX || sb.minX > b.maxX || sb.maxY < b.minY || sb.minY > b.maxY) continue;
		const p = s.pts;
		const n = p.length / 3;
		let inside = 0;
		let crossed = false;
		const every = Math.max(1, Math.floor(n / 40));
		for (let i = 0; i < n; i++) {
			const x = (p[i * 3] as number) / Q;
			const y = (p[i * 3 + 1] as number) / Q;
			if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
			inside++;
			if (!crossed && i % every === 0 && touches(scribble.pts, p[i * 3] as number, p[i * 3 + 1] as number, 1.2 * Q)) crossed = true;
		}
		if (crossed && inside >= n * 0.6) out.push(s);
	}
	return out;
}

/**
 * If the stroke is near enough a straight line, the line it should be: from its first
 * point to its last, at its usual width. Within a few degrees of level or upright it is
 * made exactly so. Null if the stroke bends too much or is too short to be meant as one.
 * Returned as points in the stroke's own units.
 */
export function straightened(p: ArrayLike<number>): number[] | null {
	const n = Math.floor(p.length / 3);
	if (n < 4) return null;
	const x0 = p[0] as number;
	const y0 = p[1] as number;
	const x1 = p[(n - 1) * 3] as number;
	const y1 = p[(n - 1) * 3 + 1] as number;
	const len = Math.hypot(x1 - x0, y1 - y0);
	if (len < 8 * Q) return null;
	let worst = 0;
	const widths: number[] = [];
	for (let i = 0; i < n; i++) {
		const d = Math.abs(((p[i * 3] as number) - x0) * (y1 - y0) - ((p[i * 3 + 1] as number) - y0) * (x1 - x0)) / len;
		if (d > worst) worst = d;
		widths.push(p[i * 3 + 2] as number);
	}
	// A hand-drawn line wanders by a few percent of its length; a curve or a letter by far more.
	if (worst > Math.max(0.8 * Q, len * 0.06)) return null;
	widths.sort((a, b) => a - b);
	return lineBetween(x0, y0, x1, y1, widths[Math.floor(n / 2)] as number);
}

/**
 * A straight stroke from one point to another at one width, in a stroke's units. Within
 * a few degrees of level or upright it is made exactly so.
 */
export function lineBetween(x0: number, y0: number, x1: number, y1: number, w: number): number[] {
	const slope = Math.abs(Math.atan2(y1 - y0, x1 - x0));
	const level = Math.min(slope, Math.PI - slope);
	if (level < 0.07) y1 = y0;
	else if (Math.abs(level - Math.PI / 2) < 0.07) x1 = x0;
	// A point every couple of millimetres, so an eraser can still take a piece out of the middle.
	const pieces = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (2 * Q)));
	const out: number[] = [];
	for (let i = 0; i <= pieces; i++) out.push(Math.round(x0 + ((x1 - x0) * i) / pieces), Math.round(y0 + ((y1 - y0) * i) / pieces), w);
	return out;
}

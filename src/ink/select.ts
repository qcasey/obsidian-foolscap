// Geometry for the lasso: what a loop takes hold of, and moving, scaling and copying it.

import { boxOf, type Card, type Stroke } from '../model/notebook';
import type { Box } from './painter';
import { Q } from './shaper';

/** Is (x, y) inside the closed loop `poly` (flat x, y)? */
export function inside(poly: ArrayLike<number>, x: number, y: number): boolean {
	let hit = false;
	const n = poly.length;
	for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
		const xi = poly[i] as number;
		const yi = poly[i + 1] as number;
		const xj = poly[j] as number;
		const yj = poly[j + 1] as number;
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
	}
	return hit;
}

export function polyBox(poly: ArrayLike<number>): Box {
	const b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (let i = 0; i + 1 < poly.length; i += 2) {
		const x = poly[i] as number;
		const y = poly[i + 1] as number;
		if (x < b.minX) b.minX = x;
		if (x > b.maxX) b.maxX = x;
		if (y < b.minY) b.minY = y;
		if (y > b.maxY) b.maxY = y;
	}
	return b;
}

/** A loop takes a stroke when most of the stroke is inside it, so a careless edge neither grabs a neighbour nor drops a tail. */
export function lassoed(s: Stroke, poly: ArrayLike<number>, box: Box): boolean {
	const b = s.box;
	if (b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) return false;
	const p = s.pts;
	const n = p.length / 3;
	// A long stroke is sampled: every point of it is not needed to tell.
	const every = Math.max(1, Math.floor(n / 60));
	let seen = 0;
	let hits = 0;
	for (let i = 0; i < n; i += every) {
		seen++;
		if (inside(poly, (p[i * 3] as number) / Q, (p[i * 3 + 1] as number) / Q)) hits++;
	}
	return hits * 2 > seen;
}

/** Shift a stroke in place by whole hundredths of a millimetre. Exactly undone by the opposite shift. */
export function shiftStroke(s: Stroke, dx: number, dy: number): void {
	const p = s.pts;
	for (let i = 0; i + 2 < p.length; i += 3) {
		p[i] = (p[i] as number) + dx;
		p[i + 1] = (p[i + 1] as number) + dy;
	}
	const b = s.box;
	b.minX += dx / Q;
	b.maxX += dx / Q;
	b.minY += dy / Q;
	b.maxY += dy / Q;
	s.path = undefined;
	s.json = undefined;
	s.packed = undefined;
}

export function copyStroke(s: Stroke, dx = 0, dy = 0): Stroke {
	const pts = s.pts.slice();
	for (let i = 0; i + 2 < pts.length; i += 3) {
		pts[i] = (pts[i] as number) + dx;
		pts[i + 1] = (pts[i + 1] as number) + dy;
	}
	const out: Stroke = { color: s.color, aspect: s.aspect, angle: s.angle, pts, box: boxOf(pts) };
	if (s.hl) out.hl = true;
	return out;
}

/** The stroke `k` times the size, measured from (ox, oy) mm. Line width scales with it. */
export function scaleStroke(s: Stroke, ox: number, oy: number, k: number): Stroke {
	const qx = ox * Q;
	const qy = oy * Q;
	const pts = s.pts.slice();
	for (let i = 0; i + 2 < pts.length; i += 3) {
		pts[i] = Math.round(qx + ((pts[i] as number) - qx) * k);
		pts[i + 1] = Math.round(qy + ((pts[i + 1] as number) - qy) * k);
		pts[i + 2] = Math.max(1, Math.round((pts[i + 2] as number) * k));
	}
	const out: Stroke = { color: s.color, aspect: s.aspect, angle: s.angle, pts, box: boxOf(pts) };
	if (s.hl) out.hl = true;
	return out;
}

/**
 * The stroke turned about (ox, oy) mm by `turn` radians, clockwise as the page is seen.
 * A broad nib turns with the writing, to the tenth of a degree the file keeps.
 */
export function rotateStroke(s: Stroke, ox: number, oy: number, turn: number): Stroke {
	const qx = ox * Q;
	const qy = oy * Q;
	const cos = Math.cos(turn);
	const sin = Math.sin(turn);
	const pts = s.pts.slice();
	for (let i = 0; i + 2 < pts.length; i += 3) {
		const dx = (pts[i] as number) - qx;
		const dy = (pts[i + 1] as number) - qy;
		pts[i] = Math.round(qx + dx * cos - dy * sin);
		pts[i + 1] = Math.round(qy + dx * sin + dy * cos);
	}
	// A nib's angle counts the other way round, and a nib half a turn round is the same nib.
	let angle = s.angle;
	if (s.aspect <= 0.995) {
		angle = Math.round((s.angle - (turn * 180) / Math.PI) * 10) / 10;
		angle -= Math.floor((angle + 90) / 180) * 180;
		angle = Math.round(angle * 10) / 10;
	}
	const out: Stroke = { color: s.color, aspect: s.aspect, angle, pts, box: boxOf(pts) };
	if (s.hl) out.hl = true;
	return out;
}

export function copyCard(c: Card, dx = 0, dy = 0): Card {
	return { x: c.x + dx, y: c.y + dy, w: c.w, md: c.md, h: c.h, ...(c.text ? { text: c.text } : {}) };
}

/**
 * A lasso left open like a [ or a ( is a quick way to say "these lines": tall, narrow, and
 * ending far from where it began. Says which way it opens: 1 to the right, -1 to the left,
 * 0 if the line is not a bracket and should be closed into a loop as usual. A plain
 * upright stroke counts, and opens to the right.
 */
export function bracketSide(loop: ArrayLike<number>, box: Box): -1 | 0 | 1 {
	const n = loop.length;
	if (n < 6) return 0;
	const h = box.maxY - box.minY;
	const w = box.maxX - box.minX;
	if (h < 3 || w > h || Math.abs((loop[n - 1] as number) - (loop[1] as number)) < 0.7 * h) return 0;
	// The back of the bracket is its middle stretch; the ends point the way it opens.
	const pts = n / 2;
	let back = 0;
	let count = 0;
	for (let i = Math.floor(pts / 4); i < Math.ceil((pts * 3) / 4); i++) {
		back += loop[i * 2] as number;
		count++;
	}
	const ends = ((loop[0] as number) + (loop[n - 2] as number)) / 2;
	return ends >= back / Math.max(1, count) - 0.2 ? 1 : -1;
}

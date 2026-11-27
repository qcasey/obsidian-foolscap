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
	if (s.head) out.head = true;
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
	if (s.head) out.head = true;
	return out;
}

export function copyCard(c: Card, dx = 0, dy = 0): Card {
	return { x: c.x + dx, y: c.y + dy, w: c.w, md: c.md, h: c.h };
}

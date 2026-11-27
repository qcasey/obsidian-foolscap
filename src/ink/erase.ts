// The precise eraser: cut a stroke where a disc crosses it and keep what is left.
//
// A stroke is its centre line plus a width, so "erase what is in the circle" means
// removing the stretch of centre line inside the circle and ending the pieces on either
// side at its edge. Each piece becomes a stroke of its own.

/** Pieces shorter than this (hundredths of a mm) are crumbs, not writing. */
const CRUMB = 30;

/**
 * @param pts flat x, y, w in hundredths of a millimetre
 * @returns null if the disc does not touch the stroke, else the pieces that survive (possibly none)
 */
export function cut(pts: readonly number[], cx: number, cy: number, r: number): number[][] | null {
	const n = pts.length;
	if (n < 3) return null;
	const pieces: number[][] = [];
	let cur: number[] = [];
	let changed = false;

	if (n === 3) {
		const reach = r + (pts[2] as number) / 2;
		return Math.hypot((pts[0] as number) - cx, (pts[1] as number) - cy) <= reach ? [] : null;
	}

	for (let i = 0; i + 5 < n; i += 3) {
		const ax = pts[i] as number;
		const ay = pts[i + 1] as number;
		const aw = pts[i + 2] as number;
		const bx = pts[i + 3] as number;
		const by = pts[i + 4] as number;
		const bw = pts[i + 5] as number;
		// A broad line gives way a little before its centre is reached, or its edge could never be trimmed.
		const reach = r + Math.max(aw, bw) / 4;
		const dx = bx - ax;
		const dy = by - ay;
		const fx = ax - cx;
		const fy = ay - cy;
		const a = dx * dx + dy * dy;
		const c = fx * fx + fy * fy - reach * reach;

		// Where the segment is inside the disc, as a span of t in [0, 1].
		let t0 = 1;
		let t1 = 0;
		if (a === 0) {
			if (c < 0) {
				t0 = 0;
				t1 = 1;
			}
		} else {
			const b = 2 * (fx * dx + fy * dy);
			const disc = b * b - 4 * a * c;
			if (disc > 0) {
				const s = Math.sqrt(disc);
				t0 = (-b - s) / (2 * a);
				t1 = (-b + s) / (2 * a);
			}
		}

		if (t0 < 1 && t1 > 0) {
			changed = true;
			if (t0 > 0) {
				// The line enters the disc partway along: the piece in hand ends at the edge.
				if (cur.length === 0) cur.push(ax, ay, aw);
				cur.push(Math.round(ax + dx * t0), Math.round(ay + dy * t0), Math.max(2, Math.round(aw + (bw - aw) * t0)));
			}
			if (cur.length) pieces.push(cur);
			cur = [];
			if (t1 < 1) {
				// And leaves it before the segment ends: a new piece starts at the edge.
				cur.push(Math.round(ax + dx * t1), Math.round(ay + dy * t1), Math.max(2, Math.round(aw + (bw - aw) * t1)), bx, by, bw);
			}
		} else {
			if (cur.length === 0) cur.push(ax, ay, aw);
			cur.push(bx, by, bw);
		}
	}
	if (!changed) return null;
	if (cur.length) pieces.push(cur);
	return pieces.filter((p) => length(p) >= CRUMB);
}

function length(p: readonly number[]): number {
	let len = 0;
	for (let i = 3; i + 2 < p.length; i += 3) {
		len += Math.hypot((p[i] as number) - (p[i - 3] as number), (p[i + 1] as number) - (p[i - 2] as number));
	}
	return len;
}

/** Does a disc of radius `r` at (x, y) touch the stroke at all? Same units as `cut`. */
export function touches(pts: readonly number[], x: number, y: number, r: number): boolean {
	const n = pts.length;
	let ax = pts[0] as number;
	let ay = pts[1] as number;
	let aw = pts[2] as number;
	if (n === 3) return Math.hypot(x - ax, y - ay) <= r + aw / 2;
	for (let i = 3; i + 2 < n; i += 3) {
		const bx = pts[i] as number;
		const by = pts[i + 1] as number;
		const bw = pts[i + 2] as number;
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const reach = r + Math.max(aw, bw) / 2;
		const ex = x - (ax + dx * t);
		const ey = y - (ay + dy * t);
		if (ex * ex + ey * ey <= reach * reach) return true;
		ax = bx;
		ay = by;
		aw = bw;
	}
	return false;
}

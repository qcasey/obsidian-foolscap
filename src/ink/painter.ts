// Nib points in, nib placements out; nib placements in, filled geometry out.
//
// The line runs through the midpoints of consecutive points, bending around each real
// point as a quadratic control: curved everywhere, with no filter and no look-ahead.
// A piece is final the moment the next point arrives, so the painter only ever appends
// placements. It never returns to one it has already made.
//
// Geometry is the sweep of the nib: the area the nib's ellipse covers as it moves from
// each placement to the next. It is traced as one outline: out along one side of the
// line, round the far end, back along the other. One outline and not a pile of ellipses
// and the quadrilaterals between them, because browsers disagree about a pile. Chrome
// works out the union of overlapping shapes in a path and antialiases its edge once.
// Safari, and so the iPad, adds up each shape's share of a pixel, and where many shapes
// share an edge the edge pixels fill up: the line comes out heavier and its edge hard.

const TAU = Math.PI * 2;

export interface Nib {
	/** Minor axis over major axis; 1 is round. */
	aspect: number;
	/** Pen angle in degrees, counter-clockwise from the baseline. */
	angle: number;
}

export interface Box {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export function emptyBox(): Box {
	return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function boxIsEmpty(b: Box): boolean {
	return b.minX > b.maxX;
}

export function growBox(b: Box, x: number, y: number, r: number): void {
	if (x - r < b.minX) b.minX = x - r;
	if (y - r < b.minY) b.minY = y - r;
	if (x + r > b.maxX) b.maxX = x + r;
	if (y + r > b.maxY) b.maxY = y + r;
}

export function joinBox(b: Box, o: Box): void {
	if (o.minX < b.minX) b.minX = o.minX;
	if (o.minY < b.minY) b.minY = o.minY;
	if (o.maxX > b.maxX) b.maxX = o.maxX;
	if (o.maxY > b.maxY) b.maxY = o.maxY;
}

/** Bounds of placements `from`..`to` (exclusive) in a flat x, y, r list. */
export function nibsBox(nibs: ArrayLike<number>, from: number, to: number, box: Box): void {
	for (let i = Math.max(0, from) * 3; i < to * 3; i += 3) {
		growBox(box, nibs[i] as number, nibs[i + 1] as number, nibs[i + 2] as number);
	}
}

/** A join turning less than this (radians) is drawn as a straight chord: the arc it replaces bulges by under 1% of the nib. */
const CHORD = 0.25;

/** The turn from heading `a` to heading `b`, between −π and π. */
function veer(a: number, b: number): number {
	let d = (b - a) % TAU;
	if (d > Math.PI) d -= TAU;
	else if (d <= -Math.PI) d += TAU;
	return d;
}

/** Turns nib placements into path geometry for one nib shape. */
export class Sweep {
	private readonly round: boolean;
	private readonly aspect: number;
	private readonly rot: number;
	private readonly cos: number;
	private readonly sin: number;

	/** The run being outlined, in page units: x, y, r … */
	private chain: number[] = [];
	/** Per segment of the chain: direction angle and half-spread of the tangent points, in nib space */
	private dir: number[] = [];
	private spread: number[] = [];
	/** Per segment: the length of its tangents */
	private run: number[] = [];

	constructor(nib: Nib) {
		this.aspect = Math.min(1, Math.max(0.05, nib.aspect));
		this.round = this.aspect > 0.995;
		this.rot = (-nib.angle * Math.PI) / 180;
		this.cos = Math.cos(this.rot);
		this.sin = Math.sin(this.rot);
	}

	/** Every placement in a flat x, y, r list, as one outline. */
	trace(path: Path2D, nibs: ArrayLike<number>): void {
		const n = Math.floor(nibs.length / 3);
		if (n < 1) return;
		this.begin();
		for (let i = 0; i < n; i++) this.extend(nibs[i * 3] as number, nibs[i * 3 + 1] as number, nibs[i * 3 + 2] as number);
		this.close(path, true, true);
	}

	/**
	 * Only the stretches that reach into `box`, each as its own outline, cut square where
	 * it leaves. `tail` (placements continuing from the last one, which it repeats) is
	 * drawn as part of the same outline. Returns false if nothing reached the box.
	 */
	traceIn(path: Path2D, nibs: ArrayLike<number>, box: Box, tail?: ArrayLike<number> | null): boolean {
		const n = Math.floor(nibs.length / 3);
		let any = false;
		let open = false;
		let prevIn = false;
		for (let i = 0; i < n; i++) {
			const x = nibs[i * 3] as number;
			const y = nibs[i * 3 + 1] as number;
			const r = nibs[i * 3 + 2] as number;
			const here = x + r >= box.minX && x - r <= box.maxX && y + r >= box.minY && y - r <= box.maxY;
			if (here) {
				if (!open) {
					this.begin();
					open = true;
					// One placement back, so the piece that enters the box is whole.
					if (i > 0) this.extend(nibs[i * 3 - 3] as number, nibs[i * 3 - 2] as number, nibs[i * 3 - 1] as number);
					this.first = i > 0 ? i - 1 : 0;
				}
				this.extend(x, y, r);
				any = true;
			} else if (prevIn) {
				// One placement on, then the run is over.
				this.extend(x, y, r);
				this.close(path, this.first === 0, false);
				open = false;
			}
			prevIn = here;
		}
		const more = tail && tail.length >= 6;
		if (open) {
			if (more) for (let i = 3; i + 2 < tail.length; i += 3) this.extend(tail[i] as number, tail[i + 1] as number, tail[i + 2] as number);
			this.close(path, this.first === 0, true);
		} else if (more) {
			this.trace(path, tail);
		}
		return any;
	}

	private first = 0;

	private begin(): void {
		this.chain.length = 0;
	}

	/** Add a placement to the run, unless it adds nothing (it sits inside its neighbour, or the neighbour inside it). */
	private extend(x: number, y: number, r: number): void {
		const c = this.chain;
		while (c.length) {
			const k = c.length - 3;
			const d = this.span(x - (c[k] as number), y - (c[k + 1] as number));
			const pr = c[k + 2] as number;
			if (d + r <= pr + 1e-9) return;
			if (d + pr <= r + 1e-9) c.length = k;
			else break;
		}
		c.push(x, y, r);
	}

	/** Length of an offset measured in nib space, where the nib is a circle. */
	private span(dx: number, dy: number): number {
		if (this.round) return Math.hypot(dx, dy);
		return Math.hypot(dx * this.cos + dy * this.sin, (-dx * this.sin + dy * this.cos) / this.aspect);
	}

	private close(path: Path2D, capStart: boolean, capEnd: boolean): void {
		const c = this.chain;
		const m = c.length / 3 - 1; // segments
		if (m < 0) return;
		if (m === 0) {
			this.arc(path, 0, 0, TAU, false, true);
			path.closePath();
			return;
		}
		const dir = this.dir;
		const spread = this.spread;
		const run = this.run;
		for (let i = 0; i < m; i++) {
			let dx = (c[i * 3 + 3] as number) - (c[i * 3] as number);
			let dy = (c[i * 3 + 4] as number) - (c[i * 3 + 1] as number);
			if (!this.round) {
				const u = dx * this.cos + dy * this.sin;
				dy = (-dx * this.sin + dy * this.cos) / this.aspect;
				dx = u;
			}
			const len = Math.hypot(dx, dy);
			dir[i] = Math.atan2(dy, dx);
			// Both nibs touch their shared outer tangents at the same angle either side of the direction of travel.
			const k = Math.max(-1, Math.min(1, ((c[i * 3 + 2] as number) - (c[i * 3 + 5] as number)) / len));
			spread[i] = Math.acos(k);
			// How far it is along either tangent from one nib to the next.
			run[i] = len * Math.sqrt(1 - k * k);
		}

		// Out along one side …
		let a = (dir[0] as number) - (spread[0] as number);
		this.point(path, 0, a, true);
		for (let i = 1; i < m; i++) {
			const to = (dir[i] as number) - (spread[i] as number);
			this.join(path, i, a, to, veer(dir[i - 1] as number, dir[i] as number) + (spread[i - 1] as number) - (spread[i] as number), run[i - 1] as number, run[i] as number);
			a = to;
		}
		this.point(path, m, a, false);
		// … around the far end …
		const far = (dir[m - 1] as number) + (spread[m - 1] as number);
		if (capEnd) this.arc(path, m, a, far, false, false);
		else this.point(path, m, far, false);
		// … and back along the other.
		a = far;
		for (let i = m - 1; i > 0; i--) {
			const to = (dir[i - 1] as number) + (spread[i - 1] as number);
			this.join(path, i, a, to, -veer(dir[i - 1] as number, dir[i] as number) + (spread[i - 1] as number) - (spread[i] as number), run[i] as number, run[i - 1] as number);
			a = to;
		}
		this.point(path, 0, a, false);
		if (capStart) this.arc(path, 0, a, (dir[0] as number) - (spread[0] as number) + TAU, false, false);
		path.closePath();
	}

	/**
	 * The outline passing placement `i`, arriving along one tangent at nib angle `from` and
	 * leaving along the next at `to`. `gap` is how far round the nib it is from one to the
	 * other, going the way the outline goes; `before` and `after` are the lengths of the
	 * two tangents.
	 *
	 * Every piece of the outline has to wind the same way. A browser adds up what each
	 * piece covers, so one wound backwards takes ink away: where the line beneath it is
	 * laid double that only evens it out, but where a hand dithers on the spot it is not,
	 * and a backwards piece there leaves a hole.
	 *
	 * A gap is the nib standing proud of both tangents: round it, as far as it goes (at a
	 * dead reversal, half way round or more). No gap means the tangents cross on the
	 * inside of a turn. If they cross within reach, the outline turns at the crossing,
	 * which is exactly the edge of the ink. If the pieces are too short for that it goes in
	 * to the middle of the nib and out again, which covers no ground of its own.
	 */
	private join(path: Path2D, i: number, from: number, to: number, gap: number, before: number, after: number): void {
		if (gap >= 0) {
			this.point(path, i, from, false);
			if (gap > CHORD) this.arc(path, i, from, from + gap, false, false);
			else this.point(path, i, to, false);
			return;
		}
		const c = this.chain;
		const r = c[i * 3 + 2] as number;
		const back = r * Math.tan(-gap / 2);
		if (gap > -2 && back <= 0.5 * before && back <= 0.5 * after) {
			this.spot(path, c[i * 3] as number, c[i * 3 + 1] as number, r / Math.cos(gap / 2), from + gap / 2);
			return;
		}
		this.point(path, i, from, false);
		path.lineTo(c[i * 3] as number, c[i * 3 + 1] as number);
		this.point(path, i, to, false);
	}

	/** A line to the point `r` from (x, y) at nib angle `a`, in nib space. */
	private spot(path: Path2D, x: number, y: number, r: number, a: number): void {
		let px = r * Math.cos(a);
		let py = r * Math.sin(a);
		if (!this.round) {
			py *= this.aspect;
			const qx = px * this.cos - py * this.sin;
			py = px * this.sin + py * this.cos;
			px = qx;
		}
		path.lineTo(x + px, y + py);
	}

	/** The point of placement `i`'s nib at nib angle `a`. */
	private point(path: Path2D, i: number, a: number, move: boolean): void {
		const c = this.chain;
		const r = c[i * 3 + 2] as number;
		let px = r * Math.cos(a);
		let py = r * Math.sin(a);
		if (!this.round) {
			py *= this.aspect;
			const qx = px * this.cos - py * this.sin;
			py = px * this.sin + py * this.cos;
			px = qx;
		}
		px += c[i * 3] as number;
		py += c[i * 3 + 1] as number;
		if (move) path.moveTo(px, py);
		else path.lineTo(px, py);
	}

	private arc(path: Path2D, i: number, from: number, to: number, anticlockwise: boolean, move: boolean): void {
		const c = this.chain;
		const x = c[i * 3] as number;
		const y = c[i * 3 + 1] as number;
		const r = c[i * 3 + 2] as number;
		if (move) this.point(path, i, from, true);
		if (this.round) path.arc(x, y, r, from, to, anticlockwise);
		else path.ellipse(x, y, r, r * this.aspect, this.rot, from, to, anticlockwise);
	}
}

/** Walks the line through a stroke's points and records where the nib is placed. */
export class StrokePainter {
	/** Every placement so far, flat: x, y, half-width */
	nibs: number[] = [];

	private n = 0;
	/** Previous input point */
	private px = 0;
	private py = 0;
	private pr = 0;
	/** Where the settled line ends: the last placement */
	private cx = 0;
	private cy = 0;
	private cr = 0;

	/**
	 * @param step longest gap between placements, in the same units as the points.
	 *   Around a device pixel and a half keeps curves and width changes smooth.
	 */
	constructor(private readonly step: number) {}

	/** Number of placements */
	get count(): number {
		return this.nibs.length / 3;
	}

	/**
	 * A copy that can run ahead (for a predicted tip) without disturbing this one. Its
	 * placements start from this painter's last, so tracing them continues the line.
	 */
	fork(): StrokePainter {
		const f = new StrokePainter(this.step);
		f.n = this.n;
		f.px = this.px;
		f.py = this.py;
		f.pr = this.pr;
		f.cx = this.cx;
		f.cy = this.cy;
		f.cr = this.cr;
		if (this.n > 0) f.nibs.push(this.cx, this.cy, this.cr);
		return f;
	}

	/** Feed the next point: centre and full nib width. */
	add(x: number, y: number, w: number): void {
		const r = w / 2;
		if (this.n === 0) {
			this.place(x, y, r);
		} else {
			const mx = (this.px + x) / 2;
			const my = (this.py + y) / 2;
			const mr = (this.pr + r) / 2;
			if (this.n === 1) this.line(mx, my, mr);
			else this.curve(this.px, this.py, this.pr, mx, my, mr);
		}
		this.px = x;
		this.py = y;
		this.pr = r;
		this.n++;
	}

	/** The stroke is over: run the line from the last midpoint out to the last point. */
	end(): void {
		if (this.n >= 2) this.line(this.px, this.py, this.pr);
	}

	private place(x: number, y: number, r: number): void {
		this.nibs.push(x, y, r);
		this.cx = x;
		this.cy = y;
		this.cr = r;
	}

	private line(x1: number, y1: number, r1: number): void {
		const x0 = this.cx;
		const y0 = this.cy;
		const r0 = this.cr;
		const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / this.step));
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			this.place(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r0 + (r1 - r0) * t);
		}
	}

	private curve(qx: number, qy: number, qr: number, x1: number, y1: number, r1: number): void {
		const x0 = this.cx;
		const y0 = this.cy;
		const r0 = this.cr;
		const len = Math.hypot(qx - x0, qy - y0) + Math.hypot(x1 - qx, y1 - qy);
		const steps = Math.max(1, Math.ceil(len / this.step));
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			const a = (1 - t) * (1 - t);
			const b = 2 * t * (1 - t);
			const c = t * t;
			this.place(a * x0 + b * qx + c * x1, a * y0 + b * qy + c * y1, a * r0 + b * qr + c * r1);
		}
	}
}

/** Replay a stored stroke (flat x, y, w, multiplied by `scale`) into a single path. */
export function strokePath(points: ArrayLike<number>, nib: Nib, step: number, scale: number): Path2D {
	const painter = new StrokePainter(step);
	for (let i = 0; i + 2 < points.length; i += 3) {
		painter.add((points[i] as number) * scale, (points[i + 1] as number) * scale, (points[i + 2] as number) * scale);
	}
	painter.end();
	const path = new Path2D();
	new Sweep(nib).trace(path, painter.nibs);
	return path;
}

// Nib points in, nib placements out; nib placements in, filled geometry out.
//
// The line runs through the midpoints of consecutive points, bending around each real
// point as a quadratic control: curved everywhere, with no filter and no look-ahead.
// A piece is final the moment the next point arrives, so the painter only ever appends
// placements. It never returns to one it has already made.
//
// Geometry is the sweep of the nib: at every placement the nib's ellipse, plus the convex
// hull joining it to the one before. All shapes wind the same way, so filling them as one
// path with the non-zero rule gives their exact union and a single clean antialiased edge.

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

/** Turns nib placements into path geometry for one nib shape. */
export class Sweep {
	private readonly round: boolean;
	private readonly aspect: number;
	private readonly rot: number;
	private readonly cos: number;
	private readonly sin: number;

	constructor(nib: Nib) {
		this.aspect = Math.min(1, Math.max(0.05, nib.aspect));
		this.round = this.aspect > 0.995;
		// Canvas y points down, so a counter-clockwise pen angle is a negative rotation.
		this.rot = (-nib.angle * Math.PI) / 180;
		this.cos = Math.cos(this.rot);
		this.sin = Math.sin(this.rot);
	}

	/** Every placement in a flat x, y, r list, joined in order. */
	trace(path: Path2D, nibs: ArrayLike<number>): void {
		const n = nibs.length;
		if (n < 3) return;
		this.stamp(path, nibs[0] as number, nibs[1] as number, nibs[2] as number);
		for (let i = 3; i + 2 < n; i += 3) {
			this.join(path, nibs[i - 3] as number, nibs[i - 2] as number, nibs[i - 1] as number, nibs[i] as number, nibs[i + 1] as number, nibs[i + 2] as number);
			this.stamp(path, nibs[i] as number, nibs[i + 1] as number, nibs[i + 2] as number);
		}
	}

	/** Only the placements that reach into `box`, with their joins. Returns false if there were none. */
	traceIn(path: Path2D, nibs: ArrayLike<number>, box: Box): boolean {
		const n = nibs.length;
		let any = false;
		let prevIn = false;
		for (let i = 0; i + 2 < n; i += 3) {
			const x = nibs[i] as number;
			const y = nibs[i + 1] as number;
			const r = nibs[i + 2] as number;
			const here = x + r >= box.minX && x - r <= box.maxX && y + r >= box.minY && y - r <= box.maxY;
			if (i > 0 && (here || prevIn)) {
				this.join(path, nibs[i - 3] as number, nibs[i - 2] as number, nibs[i - 1] as number, x, y, r);
			}
			if (here) {
				this.stamp(path, x, y, r);
				any = true;
			}
			prevIn = here;
		}
		return any;
	}

	/** The nib itself at (x, y) with half-width r. */
	private stamp(path: Path2D, x: number, y: number, r: number): void {
		if (this.round) {
			path.moveTo(x + r, y);
			path.arc(x, y, r, 0, TAU);
		} else {
			path.moveTo(x + r * this.cos, y + r * this.sin);
			path.ellipse(x, y, r, r * this.aspect, this.rot, 0, TAU);
		}
		path.closePath();
	}

	/** The quadrilateral between two nibs' outer tangents: with the nibs themselves, their convex hull. */
	private join(path: Path2D, ax: number, ay: number, ar: number, bx: number, by: number, br: number): void {
		// Work where the nib is a circle: rotate to its axes and stretch the short one.
		let dx = bx - ax;
		let dy = by - ay;
		if (!this.round) {
			const u = dx * this.cos + dy * this.sin;
			const v = (-dx * this.sin + dy * this.cos) / this.aspect;
			dx = u;
			dy = v;
		}
		const len = Math.hypot(dx, dy);
		// If one nib swallows the other there is nothing between them to fill.
		if (len <= Math.abs(ar - br) + 1e-9) return;
		const ux = dx / len;
		const uy = dy / len;
		// The outer tangents of two circles leave both at the same angle.
		const s = (ar - br) / len;
		const c = Math.sqrt(1 - s * s);
		let lx = s * ux + c * uy;
		let ly = s * uy - c * ux;
		let rx = s * ux - c * uy;
		let ry = s * uy + c * ux;
		if (!this.round) {
			const k = this.aspect;
			const cs = this.cos;
			const sn = this.sin;
			const l1 = lx * cs - ly * k * sn;
			ly = lx * sn + ly * k * cs;
			lx = l1;
			const r1 = rx * cs - ry * k * sn;
			ry = rx * sn + ry * k * cs;
			rx = r1;
		}
		// Wound the same way as the ellipses, so overlaps add rather than cancel.
		path.moveTo(ax + ar * lx, ay + ar * ly);
		path.lineTo(bx + br * lx, by + br * ly);
		path.lineTo(bx + br * rx, by + br * ry);
		path.lineTo(ax + ar * rx, ay + ar * ry);
		path.closePath();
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

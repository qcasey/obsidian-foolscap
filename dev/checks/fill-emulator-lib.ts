// A stand-in for Safari's canvas fill, to study antialiasing without an iPad.
//
// Measured on an iPad (diagnostics: "overlapping fills: summed +4.8%"): where shapes in
// one path overlap, Safari adds up each one's share of a pixel and only then clamps,
// where Chrome works out the union first. `accumulate` does the same sum by signed
// area, as font rasterisers do. Feed it the polygons `Rec` records from a Path2D.
/** Records a Path2D as closed polygons in device px. */
export class Rec {
	polys: number[][] = [];
	private cur: number[] = [];
	constructor(private k: number) {}
	moveTo(x: number, y: number) { this.flush(); this.cur.push(x * this.k, y * this.k); }
	lineTo(x: number, y: number) { this.cur.push(x * this.k, y * this.k); }
	closePath() { this.flush(); }
	arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); }
	ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false) {
		let d = a1 - a0;
		if (!ccw) { if (d < 0) d = (d % (2 * Math.PI)) + 2 * Math.PI; if (d > 2 * Math.PI) d = 2 * Math.PI; }
		else { if (d > 0) d = (d % (2 * Math.PI)) - 2 * Math.PI; if (d < -2 * Math.PI) d = -2 * Math.PI; }
		const n = Math.max(2, Math.ceil(Math.abs(d) / 0.12));
		const c = Math.cos(rot), s = Math.sin(rot);
		for (let i = 0; i <= n; i++) { const a = a0 + (d * i) / n; const px = rx * Math.cos(a), py = ry * Math.sin(a); this.cur.push((x + px * c - py * s) * this.k, (y + px * s + py * c) * this.k); }
	}
	flush() { if (this.cur.length >= 6) this.polys.push(this.cur); this.cur = []; }
}
/** Signed-area accumulation (the font-rs scheme): exact area coverage per polygon, summed. */
export function accumulate(polys: number[][], w: number, h: number): Float32Array {
	const acc = new Float32Array(w * h + 4);
	const line = (x0: number, y0: number, x1: number, y1: number) => {
		if (y0 === y1) return;
		const dir = y0 < y1 ? 1 : -1;
		if (dir < 0) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
		const dxdy = (x1 - x0) / (y1 - y0);
		let x = x0;
		if (y0 < 0) x -= y0 * dxdy;
		for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) {
			const lineStart = y * w;
			const dy = Math.min(y + 1, y1) - Math.max(y, y0);
			const xnext = x + dxdy * dy;
			const d = dy * dir;
			let xa = x, xb = xnext; if (xa > xb) [xa, xb] = [xb, xa];
			xa = Math.max(0, Math.min(w - 1e-6, xa)); xb = Math.max(0, Math.min(w - 1e-6, xb));
			const x0f = Math.floor(xa), x0i = x0f, x1c = Math.ceil(xb), x1i = x1c;
			if (x1i <= x0i + 1) {
				const xmf = 0.5 * (xa + xb) - x0f;
				acc[lineStart + x0i]! += d - d * xmf; acc[lineStart + x0i + 1]! += d * xmf;
			} else {
				const s = 1 / (xb - xa); const x0f2 = xa - x0f; const a0 = 0.5 * s * (1 - x0f2) * (1 - x0f2); const x1f = xb - x1c + 1; const am = 0.5 * s * x1f * x1f;
				acc[lineStart + x0i]! += d * a0;
				if (x1i === x0i + 2) acc[lineStart + x0i + 1]! += d * (1 - a0 - am);
				else { const a1 = s * (1.5 - x0f2); acc[lineStart + x0i + 1]! += d * (a1 - a0); for (let xi = x0i + 2; xi < x1i - 1; xi++) acc[lineStart + xi]! += d * s; const a2 = a1 + (x1i - x0i - 3) * s; acc[lineStart + x1i - 1]! += d * (1 - a2 - am); }
				acc[lineStart + x1i]! += d * am;
			}
			x = xnext;
		}
	};
	for (const p of polys) for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; line(p[i]!, p[i + 1]!, p[j]!, p[j + 1]!); }
	const out = new Float32Array(w * h);
	for (let y = 0; y < h; y++) { let a = 0; for (let x = 0; x < w; x++) { a += acc[y * w + x]!; out[y * w + x] = a; } }
	return out;
}

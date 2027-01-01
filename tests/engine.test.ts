// Checks on the parts of the pen that can be proven without a screen: that ink already
// laid down is never revised, that shapes wind consistently, and that a notebook
// survives a round trip through its file. Run with `npm test`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cut, touches } from '../src/ink/erase';
import { emptyBox, nibsBox, StrokePainter, Sweep } from '../src/ink/painter';
import { nibAngleHeld, PEN_IDS, PENS } from '../src/ink/pens';
import { Q, Shaper } from '../src/ink/shaper';
import { DEFAULT_PAGE, emptyNotebook, normalizePage, parse, serialize, boxOf, type Stroke } from '../src/model/notebook';
import { defaultTools, normalizeTools, selectTool } from '../src/view/host';
import { PAGE_H, PAGE_W, PageLayout } from '../src/view/layout';

interface Sample {
	x: number;
	y: number;
	p: number;
	t: number;
}

/** A looping scrawl with force that rises on the way down, sampled at 240 Hz. */
function scrawl(n = 400): Sample[] {
	const out: Sample[] = [];
	for (let i = 0; i < n; i++) {
		const a = i * 0.11;
		out.push({
			x: 30 + a * 0.9 + Math.sin(a) * 2,
			y: 40 - (1 - Math.cos(a)) * 4,
			p: Math.max(0.01, 0.2 + 0.18 * Math.sin(a) * Math.min(1, i / 6)),
			t: i * (1000 / 240),
		});
	}
	return out;
}

/** Stands in for the browser's Path2D and records the polygons drawn into it. */
/** Records a path as closed polygons, arcs flattened finely. */
class FakePath {
	polys: [number, number][][] = [];
	moveTo(x: number, y: number): void {
		this.polys.push([[x, y]]);
	}
	lineTo(x: number, y: number): void {
		this.polys[this.polys.length - 1]?.push([x, y]);
	}
	arc(x: number, y: number, r: number, from: number, to: number, anticlockwise = false): void {
		this.ellipse(x, y, r, r, 0, from, to, anticlockwise);
	}
	ellipse(x: number, y: number, rx: number, ry: number, rot: number, from: number, to: number, anticlockwise = false): void {
		const turn = Math.PI * 2;
		let d = to - from;
		if (!anticlockwise) {
			if (d < 0) d = (d % turn) + turn;
			if (d > turn) d = turn;
		} else {
			if (d > 0) d = (d % turn) - turn;
			if (d < -turn) d = -turn;
		}
		const n = Math.max(2, Math.ceil(Math.abs(d) / 0.05));
		const c = Math.cos(rot);
		const sn = Math.sin(rot);
		for (let i = 0; i <= n; i++) {
			const a = from + (d * i) / n;
			const px = rx * Math.cos(a);
			const py = ry * Math.sin(a);
			this.lineTo(x + px * c - py * sn, y + px * sn + py * c);
		}
	}
	closePath(): void {}

	/** How many times the path winds round a point, all outlines together. */
	winding(x: number, y: number): number {
		let w = 0;
		for (const poly of this.polys) {
			for (let i = 0; i < poly.length; i++) {
				const p = poly[i] as [number, number];
				const q = poly[(i + 1) % poly.length] as [number, number];
				if (p[1] <= y) {
					if (q[1] > y && (q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1]) > 0) w++;
				} else if (q[1] <= y && (q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1]) < 0) w--;
			}
		}
		return w;
	}
}

/** How far inside the swept nib a point is: under 1 means the nib passed over it. By definition, not by outline. */
function sweptOver(nibs: number[], nib: { aspect: number; angle: number }, x: number, y: number): number {
	const rot = (-nib.angle * Math.PI) / 180;
	const c = Math.cos(rot);
	const sn = Math.sin(rot);
	const k = Math.min(1, Math.max(0.05, nib.aspect));
	// In the nib's own frame it is a circle, and the sweep between two placements is the hull of two circles.
	const to = (px: number, py: number): [number, number] => [px * c + py * sn, (-px * sn + py * c) / k];
	const [qx, qy] = to(x, y);
	let best = Infinity;
	for (let i = 0; i + 2 < nibs.length; i += 3) {
		const [ax, ay] = to(nibs[i] as number, nibs[i + 1] as number);
		const ar = nibs[i + 2] as number;
		// Placements sit a fraction of a nib apart, so one this far off cannot decide anything.
		if (Math.abs(qx - ax) > 3 || Math.abs(qy - ay) > 3) continue;
		best = Math.min(best, Math.hypot(qx - ax, qy - ay) / ar);
		if (i + 5 >= nibs.length) continue;
		const [bx, by] = to(nibs[i + 3] as number, nibs[i + 4] as number);
		const br = nibs[i + 5] as number;
		// Any circle on the way from one to the other, radius changing evenly, lies in the hull.
		for (let t = 0.05; t < 1; t += 0.05) {
			best = Math.min(best, Math.hypot(qx - (ax + (bx - ax) * t), qy - (ay + (by - ay) * t)) / (ar + (br - ar) * t));
		}
	}
	return best;
}

test('the shaper never revises a point it has emitted', () => {
	const samples = scrawl();
	for (const id of PEN_IDS) {
		const whole = new Shaper(PENS[id], PENS[id].tuning, PENS[id].size, true);
		for (const s of samples) whole.push(s.x, s.y, s.p, s.t);
		for (const cut of [1, 7, 60, 250]) {
			const part = new Shaper(PENS[id], PENS[id].tuning, PENS[id].size, true);
			for (const s of samples.slice(0, cut)) part.push(s.x, s.y, s.p, s.t);
			assert.deepEqual(part.out, whole.out.slice(0, part.out.length), `${id} after ${cut} samples`);
		}
	}
});

test('the painter only appends placements', () => {
	const shaper = new Shaper(PENS.fountain, PENS.fountain.tuning, 0.45, true);
	for (const s of scrawl()) shaper.push(s.x, s.y, s.p, s.t);
	const pts = shaper.out;
	const whole = new StrokePainter(0.1);
	for (let i = 0; i < pts.length; i += 3) whole.add(pts[i]! / Q, pts[i + 1]! / Q, pts[i + 2]! / Q);
	const part = new StrokePainter(0.1);
	for (let i = 0; i < 90; i += 3) part.add(pts[i]! / Q, pts[i + 1]! / Q, pts[i + 2]! / Q);
	assert.ok(part.nibs.length > 0);
	assert.deepEqual(part.nibs, whole.nibs.slice(0, part.nibs.length));
});

test('a predicted tip does not disturb the stroke it runs ahead of', () => {
	const p = new StrokePainter(0.1);
	p.add(1, 1, 0.4);
	p.add(2, 1.5, 0.4);
	p.add(3, 1, 0.5);
	const before = p.nibs.slice();
	const ahead = p.fork();
	ahead.add(4, 0.5, 0.5);
	ahead.add(6, 0, 0.4);
	ahead.end();
	assert.deepEqual(p.nibs, before);
	assert.deepEqual(ahead.nibs.slice(0, 3), before.slice(-3), 'the tip starts where the ink ends');
	p.add(4, 0.5, 0.5);
	assert.deepEqual(p.nibs.slice(0, before.length), before);
});

/** Lines that head every way, turn back on themselves, cross themselves and change width. */
function trialLines(): StrokePainter[] {
	const spiral = new StrokePainter(0.1);
	for (let i = 0; i < 80; i++) {
		const a = i * 0.25;
		spiral.add(20 + Math.cos(a) * (1 + i * 0.04), 20 + Math.sin(a) * (1 + i * 0.04), 0.3 + 0.25 * Math.sin(i * 0.9));
	}
	spiral.end();
	// Out and straight back along the same line, then a sharp corner: the turns an outline finds hardest.
	const cusp = new StrokePainter(0.1);
	for (const [x, y, w] of [[10, 10, 0.5], [12, 10, 0.5], [14, 10.2, 0.6], [12, 10.1, 0.4], [10, 10, 0.5], [10, 12, 0.7], [10.2, 10.5, 0.3], [12, 12, 0.5]] as const) cusp.add(x, y, w);
	cusp.end();
	// Pressure that jumps, so one placement swallows the next, and a pen that stops dead.
	const blot = new StrokePainter(0.1);
	for (const [x, y, w] of [[5, 5, 0.2], [5.05, 5, 1.2], [5.1, 5, 0.2], [5.1, 5, 0.2], [6, 5.5, 0.9], [6.02, 5.5, 0.1], [7, 5, 0.4]] as const) blot.add(x, y, w);
	blot.end();
	// A hand dithering on the spot: the pencil reports half-pixel positions, so it steps back and forth
	// along the same few lines, turning right round, while the force (and so the nib) keeps changing.
	const dither = new StrokePainter(0.1);
	let seed = 7919;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const grid = 0.117;
	for (let i = 0; i < 70; i++) {
		const x = Math.round((15 + i * 0.012 + (rnd() - 0.5) * 0.25) / grid) * grid;
		const y = Math.round((15 + Math.sin(i * 0.2) * 0.3 + (rnd() - 0.5) * 0.25) / grid) * grid;
		dither.add(x, y, 0.4 + 0.1 * Math.sin(i * 0.35) + (rnd() - 0.5) * 0.06);
	}
	dither.end();
	// There and straight back with the nib a shade wider: the least that once left a hole.
	const back = new StrokePainter(0.1);
	back.nibs.push(0.07, 0.14, 0.2125, 0.13, 0.2, 0.22, 0.07, 0.14, 0.22);
	return [spiral, cusp, blot, dither, back];
}

test('the outline is the sweep of the nib: every point the nib passed over, nothing else, and no holes', () => {
	for (const nib of [
		{ aspect: 1, angle: 0 },
		{ aspect: 0.72, angle: 40 },
		{ aspect: 0.2, angle: 40 },
		{ aspect: 0.2, angle: -75 },
		{ aspect: 0.5, angle: 135 },
	]) {
		for (const painter of trialLines()) {
			const path = new FakePath();
			new Sweep(nib).trace(path as unknown as Path2D, painter.nibs);
			assert.equal(path.polys.length, 1, 'one outline for the whole line');
			const box = emptyBox();
			nibsBox(painter.nibs, 0, painter.count, box);
			let inside = 0;
			for (let y = box.minY - 0.2; y <= box.maxY + 0.2; y += 0.083) {
				for (let x = box.minX - 0.2; x <= box.maxX + 0.2; x += 0.083) {
					const depth = sweptOver(painter.nibs, nib, x, y);
					const w = path.winding(x, y);
					assert.ok(w >= 0, `a piece wound backwards (winding ${w}) at ${x.toFixed(2)}, ${y.toFixed(2)} for nib ${JSON.stringify(nib)}`);
					// Clear of the edge by a few percent of the nib, where both answers must be certain.
					if (depth < 0.9) {
						inside++;
						// Winding the same way everywhere matters as much as being covered: a browser that
						// adds up coverage would cancel a part wound backwards against its neighbours.
						assert.ok(w >= 1, `hole (winding ${w}) at ${x.toFixed(2)}, ${y.toFixed(2)} for nib ${JSON.stringify(nib)}`);
					} else if (depth > 1.1) {
						assert.equal(w, 0, `ink outside the sweep at ${x.toFixed(2)}, ${y.toFixed(2)} for nib ${JSON.stringify(nib)}`);
					}
				}
			}
			assert.ok(inside > 5, 'the line was sampled');
		}
	}
});

test('tracing a region draws only the stretch that reaches it, and draws it the same', () => {
	const nib = { aspect: 0.72, angle: 40 };
	const painter = new StrokePainter(0.1);
	for (let i = 0; i <= 100; i++) painter.add(i * 0.2, 5 + Math.sin(i * 0.3), 0.4);
	painter.end();
	const whole = new FakePath();
	new Sweep(nib).trace(whole as unknown as Path2D, painter.nibs);
	const part = new FakePath();
	const box = { minX: 9, minY: 3, maxX: 11, maxY: 7 };
	assert.ok(new Sweep(nib).traceIn(part as unknown as Path2D, painter.nibs, box));
	const points = (p: FakePath) => p.polys.reduce((n, poly) => n + poly.length, 0);
	assert.ok(points(part) < points(whole) / 3, `${points(part)} of ${points(whole)} points`);
	for (let y = box.minY; y <= box.maxY; y += 0.05) {
		for (let x = box.minX; x <= box.maxX; x += 0.05) {
			assert.equal(part.winding(x, y) !== 0, whole.winding(x, y) !== 0, `differs at ${x.toFixed(2)}, ${y.toFixed(2)}`);
		}
	}
	const none = new FakePath();
	assert.equal(new Sweep(nib).traceIn(none as unknown as Path2D, painter.nibs, { minX: 9, minY: 40, maxX: 11, maxY: 60 }), false);
	assert.equal(none.polys.length, 0);
});

test('a predicted tip joins the ink in one outline', () => {
	const nib = { aspect: 1, angle: 0 };
	const painter = new StrokePainter(0.1);
	for (let i = 0; i <= 20; i++) painter.add(i * 0.2, 5, 0.4);
	const ahead = painter.fork();
	ahead.add(4.4, 5.1, 0.4);
	ahead.add(4.8, 5.3, 0.35);
	ahead.end();
	const path = new FakePath();
	new Sweep(nib).traceIn(path as unknown as Path2D, painter.nibs, { minX: 3, minY: 4, maxX: 6, maxY: 6 }, ahead.nibs);
	assert.equal(path.polys.length, 1);
	assert.ok(path.winding(4.6, 5.2) >= 1, 'the tip is drawn');
	assert.ok(path.winding(3.5, 5) >= 1, 'and so is the ink behind it');
});

test('a tap leaves a dot', () => {
	const shaper = new Shaper(PENS.ballpoint, PENS.ballpoint.tuning, 0.35, true);
	shaper.push(10, 10, 0.02, 0);
	shaper.finish();
	assert.equal(shaper.out.length, 6);
	assert.ok(shaper.out[5]! >= 0.35 * 0.7 * Q - 1, 'wide enough to see');
});

test('a mouse still gets a line with some life in it', () => {
	const shaper = new Shaper(PENS.fountain, PENS.fountain.tuning, 0.45, false);
	// Slow, then fast.
	let x = 0;
	for (let i = 0; i < 120; i++) {
		x += i < 60 ? 0.05 : 0.6;
		shaper.push(x, 10, 0.5, i * 8);
	}
	const widths = shaper.out.filter((_, i) => i % 3 === 2);
	assert.ok(Math.max(...widths) > Math.min(...widths) * 1.2, 'speed thins the line');
});

test('a notebook survives its file', () => {
	const shaper = new Shaper(PENS.calligraphy, PENS.calligraphy.tuning, 0.8, true);
	for (const s of scrawl(120)) shaper.push(s.x, s.y, s.p, s.t);
	shaper.finish();
	const stroke: Stroke = { color: 'navy', aspect: 0.2, angle: 40, pts: shaper.out.slice(), box: boxOf(shaper.out) };
	const nb = emptyNotebook({ ...DEFAULT_PAGE, layout: 'pages', paper: 'white', spacing: 8.5 });
	nb.strokes.push(stroke, { ...stroke, color: 'red', pts: stroke.pts.map((v, i) => (i % 3 === 1 ? v + 900 : v)), json: undefined });
	const text = serialize(nb);
	const back = parse(text, DEFAULT_PAGE);
	assert.deepEqual(back.page, nb.page);
	assert.equal(back.strokes.length, 2);
	assert.deepEqual(back.strokes[0]?.pts, stroke.pts);
	assert.deepEqual(back.strokes[1]?.box, boxOf(nb.strokes[1]!.pts));
	assert.equal(serialize(back), text);
});

test('an empty file is a new notebook and a foreign file is refused', () => {
	assert.equal(parse('', DEFAULT_PAGE).strokes.length, 0);
	assert.throws(() => parse('{"type":"excalidraw"}', DEFAULT_PAGE));
	assert.throws(() => parse('not json', DEFAULT_PAGE));
	// Damaged strokes are skipped, not fatal.
	const nb = parse('{"format":"foolscap","version":1,"page":{"spacing":999},"strokes":[{"p":[1,2]},{"c":"navy","a":1,"r":0,"p":[100,100,40]}]}', DEFAULT_PAGE);
	assert.equal(nb.strokes.length, 1);
	assert.equal(nb.page.spacing, 14, 'out-of-range settings are clamped');
});

test('page geometry maps both ways in both layouts', () => {
	for (const paged of [false, true]) {
		const L = new PageLayout();
		L.configure(1000, paged);
		for (const y of [0, 12.5, 296, 297, 400, 1000.25]) {
			const back = L.toDoc(L.toCss(y));
			assert.ok(back !== null && Math.abs(back - y) < 1e-6, `${paged ? 'pages' : 'scroll'} ${y} → ${back}`);
		}
		if (paged) {
			assert.equal(L.toDoc(L.pageTop(1) - 2), null, 'the gap between sheets is not paper');
			assert.equal(L.toDoc(L.pageTop(1) - 2, 0), PAGE_H, 'a stroke is held on its own sheet');
			assert.deepEqual(L.rowsIn(0, L.pageTop(1) + 1, 99), [0, 3]);
		}
	}
});

/** A straight horizontal stroke from x = 0 to 100 mm at y = 10 mm, 0.4 mm wide, a point every millimetre. */
function ruleStroke(): number[] {
	const pts: number[] = [];
	for (let x = 0; x <= 100; x++) pts.push(x * Q, 10 * Q, 40);
	return pts;
}

test('the precise eraser removes only what is under it', () => {
	const pts = ruleStroke();
	const r = 3 * Q;
	assert.equal(cut(pts, 50 * Q, 40 * Q, r), null, 'a miss leaves the stroke alone');
	assert.equal(touches(pts, 50 * Q, 40 * Q, r), false);

	const pieces = cut(pts, 50 * Q, 10 * Q, r);
	assert.ok(pieces);
	assert.equal(pieces.length, 2, 'cut through the middle: two pieces');
	const [left, right] = pieces as [number[], number[]];
	// Each piece ends on the edge of the eraser (its radius plus a quarter of the line's width).
	const reach = r + 10;
	assert.equal(left[0], 0);
	assert.ok(Math.abs(left[left.length - 3]! - (50 * Q - reach)) <= 1);
	assert.ok(Math.abs(right[0]! - (50 * Q + reach)) <= 1);
	assert.equal(right[right.length - 3], 100 * Q);
	// Nothing survives inside the circle, and nothing outside it was lost.
	for (const p of pieces) for (let i = 0; i < p.length; i += 3) assert.ok(Math.abs(p[i]! - 50 * Q) >= reach - 1);
	assert.equal(left.length / 3 + right.length / 3, 101 - 7 + 2, 'points under the eraser gone, two new ends added');
});

test('the eraser at an end trims it, and over a dot removes it', () => {
	const pts = ruleStroke();
	const trimmed = cut(pts, 0, 10 * Q, 3 * Q);
	assert.equal(trimmed?.length, 1);
	assert.ok(trimmed![0]![0]! > 3 * Q, 'the start moved to the edge of the eraser');
	assert.deepEqual(cut([500, 500, 40, 500, 500, 40], 510, 500, 300), [], 'a tap dot under the eraser is gone');
	assert.equal(cut([500, 500, 40, 500, 500, 40], 5000, 500, 300), null);
	// A whole short stroke under the eraser leaves no crumbs.
	assert.deepEqual(cut([0, 0, 40, 100, 0, 40, 200, 0, 40], 100, 0, 600), []);
});

test('a line crossing the eraser twice is cut twice', () => {
	// Out along y = 10, back along y = 12: a hairpin.
	const pts: number[] = [];
	for (let x = 0; x <= 60; x++) pts.push(x * Q, 10 * Q, 40);
	for (let x = 60; x >= 0; x--) pts.push(x * Q, 12 * Q, 40);
	const pieces = cut(pts, 30 * Q, 11 * Q, 2 * Q);
	assert.equal(pieces?.length, 3);
});

test('smoothing without trailing is on unless it was switched off', () => {
	assert.equal(defaultTools().settle, true);
	assert.equal(normalizeTools({}).settle, true);
	assert.equal(normalizeTools({ settle: false }).settle, false);
	assert.equal(normalizeTools({ settle: true }).settle, true);
});

test('a shorter settling tail: less of the line waits, the staircase is still ironed out, and the full wait is the pen it was', () => {
	const grain = 0.5 / 5.2;
	const at = (t: number): [number, number] => [20 + 12 * t + 0.8 * Math.sin(2 * Math.PI * 3.1 * t), 20 + 1.6 * Math.sin(2 * Math.PI * 2.3 * t + 1)];
	const samples = Array.from({ length: 360 }, (_, i) => {
		const [x, y] = at(i / 240);
		return { x: Math.round(x / grain) * grain, y: Math.round(y / grain) * grain, t: 1000 + (i * 1000) / 240 };
	});
	const run = (steadying: object, exact = false) => {
		const sh = new Shaper(PENS.fountain, { ...PENS.fountain.tuning, motionSmoothing: exact ? 2 : 0 }, 0.45, true, steadying);
		let tail = 0;
		samples.forEach((s, i) => {
			const [x, y] = exact ? at(i / 240) : [s.x, s.y];
			sh.push(x, y, 0.35, s.t);
			const o = sh.out;
			const t = sh.tail;
			if (t.length) tail += Math.hypot(t[t.length - 3]! - o[o.length - 3]!, t[t.length - 2]! - o[o.length - 2]!) / Q;
		});
		sh.finish();
		const o = sh.out;
		let sum = 0;
		let n = 0;
		for (let k = 3; k + 5 < o.length; k += 3) {
			const len = Math.hypot(o[k + 3]! - o[k - 3]!, o[k + 4]! - o[k - 2]!) || 1;
			sum += (Math.abs((o[k + 3]! - o[k - 3]!) * (o[k + 1]! - o[k - 2]!) - (o[k + 4]! - o[k - 2]!) * (o[k]! - o[k - 3]!)) / len / Q) ** 2;
			n++;
		}
		return { out: o, tail: tail / samples.length, rough: Math.sqrt(sum / n) };
	};
	const long = run({ settle: true, grain });
	const medium = run({ settle: true, grain, wait: 0.7 });
	const short = run({ settle: true, grain, wait: 0.45 });
	const plain = run({});
	// Not asked for, or asked for in full, nothing changes.
	assert.deepEqual(run({ settle: true, grain, wait: 1 }).out, long.out);
	// Each step down leaves less of the line unsettled under the pen...
	assert.ok(medium.tail < long.tail * 0.9 && short.tail < medium.tail * 0.9, `${long.tail} ${medium.tail} ${short.tail}`);
	assert.ok(short.tail < long.tail * 0.7, `${short.tail} against ${long.tail}`);
	// ...and a little more of the staircase in it, but still far less than the plain pen leaves.
	assert.ok(long.rough <= medium.rough && medium.rough <= short.rough, `${long.rough} ${medium.rough} ${short.rough}`);
	assert.ok(short.rough < plain.rough * 0.7, `${short.rough} against ${plain.rough}`);
	// Exact positions have no staircase to wait for: the tail's length does not come into it.
	assert.deepEqual(run({ settle: true, wait: 0.45 }, true).out, run({ settle: true }, true).out);
});

test('samples handed over twice, as an iPad web view does, leave the line they would have left once', () => {
	const grain = 0.5 / 5.2;
	const at = (t: number): [number, number] => [20 + 12 * t + 0.8 * Math.sin(2 * Math.PI * 3.1 * t), 20 + 1.6 * Math.sin(2 * Math.PI * 2.3 * t + 1)];
	const once = Array.from({ length: 240 }, (_, i) => {
		const [x, y] = at(i / 240);
		return { x: Math.round(x / grain) * grain, y: Math.round(y / grain) * grain, t: Math.round(1000 + (i * 1000) / 240) };
	});
	// What was recorded on an iPad Pro: the first sample alone, then pairs, most pairs given a second time straight after.
	const twice = [once[0]!];
	for (let i = 1; i + 1 < once.length; i += 2) {
		twice.push(once[i]!, once[i + 1]!);
		if (i % 10 !== 9) twice.push(once[i]!, once[i + 1]!);
	}
	twice.push(once[once.length - 1]!);
	for (const steadying of [{}, { settle: true, grain }, { adaptive: true }]) {
		const run = (samples: typeof once) => {
			const sh = new Shaper(PENS.fountain, PENS.fountain.tuning, 0.45, true, steadying);
			for (const s of samples) sh.push(s.x, s.y, 0.35, s.t);
			sh.finish();
			return sh.out;
		};
		assert.deepEqual(run(twice), run(once), JSON.stringify(steadying));
	}
	// Two different places at one moment are both kept: some browsers stamp a whole batch with one time.
	const sh = new Shaper(PENS.ballpoint, { ...PENS.ballpoint.tuning, motionSmoothing: 0 }, 0.35, true);
	sh.push(10, 10, 0.5, 100);
	sh.push(11, 10, 0.5, 104);
	sh.push(12, 10, 0.5, 104);
	assert.equal(sh.out.length, 9);
});

test('a lasso left open like a bracket is told from a loop, and says which way it opens', () => {
	const side = (pts: [number, number][]) => {
		const loop = pts.flat();
		return bracketSide(loop, polyBox(loop));
	};
	const run = (from: [number, number], to: [number, number], n = 12): [number, number][] =>
		Array.from({ length: n + 1 }, (_, i) => [from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n]);
	// [ beside two lines of writing: in along the top, down the back, out along the foot.
	assert.equal(side([...run([24, 40], [20, 40], 4), ...run([20, 40], [20, 56]), ...run([20, 56], [24, 56], 4)]), 1);
	// ] at the far side opens the other way.
	assert.equal(side([...run([180, 40], [184, 40], 4), ...run([184, 40], [184, 56]), ...run([184, 56], [180, 56], 4)]), -1);
	// ( and ) by their curve.
	const arc = (cx: number, bulge: number): [number, number][] => Array.from({ length: 21 }, (_, i) => [cx - bulge * Math.sin((Math.PI * i) / 20), 40 + (8 * i) / 20]);
	assert.equal(side(arc(20, 2)), 1);
	assert.equal(side(arc(20, -2)), -1);
	// A plain upright stroke takes what is to its right.
	assert.equal(side(run([20, 40], [20.3, 48])), 1);
	// A loop that comes back to where it began is a loop, however tall and narrow.
	const ring: [number, number][] = Array.from({ length: 41 }, (_, i) => [30 + 4 * Math.cos((2 * Math.PI * i) / 40), 50 + 12 * Math.sin((2 * Math.PI * i) / 40)]);
	assert.equal(side(ring), 0);
	// So is a wide sweep across the page, and a mark too small to mean anything.
	assert.equal(side(run([20, 40], [120, 52])), 0);
	assert.equal(side(run([20, 40], [20, 42])), 0);
});

test('the pages of a document go one under another, full width, each as tall as its own shape', () => {
	const a4 = 297 / 210;
	const sideways = 8.5 / 11;
	const cards = sheetCards([
		{ md: 'a', aspect: a4 },
		{ md: 'b', aspect: sideways },
		{ md: 'c', aspect: 2 }, // a long receipt
		{ md: 'd', aspect: a4 },
	]);
	assert.ok(cards.every((c) => c.x === 0 && c.w === PAGE_W));
	assert.deepEqual(cards.map((c) => c.md), ['a', 'b', 'c', 'd']);
	// No page leaves more than the thin strip between it and the next, whatever its shape.
	for (let i = 1; i < cards.length; i++) {
		const above = cards[i - 1]!;
		assert.ok(Math.abs(cards[i]!.y - (above.y + (above.h ?? 0) + 3)) < 0.02, `page ${i + 1} starts ${cards[i]!.y}`);
	}
	assert.ok(Math.abs((cards[1]?.h ?? 0) - PAGE_W * sideways) < 0.01);
	assert.deepEqual(sheetCards([]), []);
});

test('a card keeps its height and a printed page its words in the note, and search lands on the page', () => {
	const nb = emptyNotebook(DEFAULT_PAGE);
	nb.cards = sheetCards([
		{ md: pdfPageCard('doc.pdf', 1), aspect: 1.4, text: 'Shopping\nmilk  eggs\n:: 2 ::\nflour %% and more' },
		{ md: pdfPageCard('doc.pdf', 2), aspect: 1.4 },
		{ md: pdfPageCard('doc.pdf', 3), aspect: 1.4, text: 'Sudoku number seven' },
	]);
	nb.cards.push({ x: 10, y: 900, w: 60, md: 'a note to self' });
	nb.text = { 0: { hash: 'h0', text: 'handwritten on the first sheet' } };
	const note = writeMarkdown(nb, NEW_HEAD);
	const back = readMarkdown(note, DEFAULT_PAGE).notebook;
	assert.deepEqual(back.cards.map((c) => c.h), [294, 294, 294, undefined]);
	assert.equal(back.cards[0]?.text, 'Shopping\nmilk  eggs\n :: 2 ::\nflour % % and more', 'kept, with anything that looks like a mark made harmless');
	assert.equal(back.cards[1]?.text, undefined);
	assert.equal(back.cards[2]?.text, 'Sudoku number seven');
	assert.equal(back.text[0]?.text, 'handwritten on the first sheet');
	// The words are in the note once, in plain sight of search, and not again inside the ink block.
	assert.equal(note.split('Sudoku number seven').length - 1, 1);
	assert.deepEqual(locate(note, note.indexOf('Sudoku number')), { card: 2 });
	assert.deepEqual(locate(note, note.indexOf('milk')), { card: 0 });
	assert.deepEqual(locate(note, note.indexOf('a note to self')), { card: 3 });
	assert.deepEqual(locate(note, note.indexOf('handwritten on')), { sheet: 0 });
	// Saved again from what was read, it is the same note.
	assert.equal(writeMarkdown(back, NEW_HEAD), note);
	// A page of a PDF is named the one way, and told from an ordinary embed of a PDF.
	assert.equal(pdfPageCard('doc.pdf', 3), '![[doc.pdf#page=3|pdf page]]');
	assert.deepEqual(pdfPageOf('![[Folder/My doc.pdf#page=12|pdf page]]'), { link: 'Folder/My doc.pdf', page: 12 });
	assert.deepEqual(pdfPageOf('[[doc.pdf#page=3|pdf page]]'), { link: 'doc.pdf', page: 3 }, 'as a nested notebook is handed it');
	assert.equal(pdfPageOf('![[doc.pdf#page=3]]'), null);
	assert.equal(pdfPageOf('![[doc p3.png|pdf page]]'), null);
	// The PDF is renamed: the app rewrites the links it can see, in the comment, and the pages follow.
	const renamed = note.replace(/\[\[doc\.pdf#/g, (m, at: number) => (at > note.indexOf('%%') ? '[[Archive/Report 2026.pdf#' : m));
	assert.notEqual(renamed, note);
	const moved = readMarkdown(renamed, DEFAULT_PAGE).notebook;
	assert.deepEqual(moved.cards.slice(0, 3).map((c) => c.md), [1, 2, 3].map((n) => pdfPageCard('Archive/Report 2026.pdf', n)));
	assert.equal(moved.cards[3]?.md, 'a note to self');
	assert.equal(moved.cards[2]?.text, 'Sudoku number seven');
	// If the comment does not have the same pages in the same order, the cards are left as they are.
	const odd = readMarkdown(renamed.replace('[[Archive/Report 2026.pdf#page=2|', '[[Archive/Report 2026.pdf#page=7|'), DEFAULT_PAGE).notebook;
	assert.equal(odd.cards[0]?.md, pdfPageCard('doc.pdf', 1));

	// A notebook with no printed pages is written as it always was.
	const plain = emptyNotebook(DEFAULT_PAGE);
	plain.cards = [{ x: 10, y: 20, w: 60, md: 'only a card' }];
	assert.ok(!writeMarkdown(plain, NEW_HEAD).includes('\n:::\n'));
});

test('the settling tail is long unless another was chosen', () => {
	assert.equal(defaultTools().tail, 'long');
	assert.equal(normalizeTools({ tail: 'short' }).tail, 'short');
	assert.equal(normalizeTools({ tail: 'none' }).tail, 'long');
});

test('a squeeze goes to the eraser and back to the tool that was in hand', () => {
	const t = defaultTools();
	selectTool(t, 'highlighter');
	selectTool(t, 'toggle');
	assert.equal(t.tool, 'eraser');
	selectTool(t, 'toggle');
	assert.equal(t.tool, 'highlighter');
	selectTool(t, 'pen');
	selectTool(t, 'eraser');
	selectTool(t, 'toggle');
	assert.equal(t.tool, 'pen');
	// Settings saved by 0.1 had no highlighter, eraser mode or overview; they load with defaults.
	const old = normalizeTools({ tool: 'eraser', pen: 'calligraphy', color: 'red', eraser: 2, lead: 0 });
	assert.deepEqual([old.tool, old.last, old.pen, old.eraserMode, old.overview, old.highlighter.size], ['eraser', 'pen', 'calligraphy', 'precise', false, 5]);
});

test('a highlight is still a highlight after a round trip, and old files still load', () => {
	const nb = emptyNotebook(DEFAULT_PAGE);
	const pts = ruleStroke();
	nb.strokes.push({ color: 'hl-yellow', aspect: 0.3, angle: 90, hl: true, pts, box: boxOf(pts) }, { color: 'navy', aspect: 1, angle: 0, pts, box: boxOf(pts) });
	const back = parse(serialize(nb), DEFAULT_PAGE);
	assert.deepEqual(back.strokes.map((s) => [s.color, s.hl === true]), [['hl-yellow', true], ['navy', false]]);
	const v1 = parse('{"format":"foolscap","version":1,"page":{},"strokes":[{"c":"navy","a":0.72,"r":40,"p":[100,100,40,5,5,0]}]}', DEFAULT_PAGE);
	assert.equal(v1.strokes[0]?.hl, undefined);
});

test('zooming divides the page into tiles that meet exactly', () => {
	for (const zoom of [1, 1.4, 2, 2.7, 5]) {
		for (const paged of [false, true]) {
			const L = new PageLayout();
			L.configure(1011, paged, zoom);
			assert.equal(L.div, Math.ceil(zoom));
			assert.equal(L.width, L.tileW * L.div, 'tiles span the column with no remainder');
			assert.ok(Math.abs(L.width / (paged ? 979 : 1011) - zoom) < 0.01, `column is ${zoom}x the pane`);
			assert.ok(Math.abs(L.tw * L.div - PAGE_W) < 1e-9);
			// Tile rows stack without gaps inside a page.
			assert.equal(L.rowTop(1) - L.rowTop(0), L.tileH);
			const back = L.toDoc(L.toCss(123.4));
			assert.ok(back !== null && Math.abs(back - 123.4) < 1e-6);
		}
	}
});

// ------------------------------------------------------------------ 0.3: Markdown notebooks, lasso, tools

import { bracketSide, copyStroke, inside, lassoed, polyBox, rotateStroke, scaleStroke, shiftStroke } from '../src/ink/select';
import { packLine, packPoints, packStroke, packText, unpackLine, unpackStroke, unpackText } from '../src/model/codec';
import { hasBlock, locate, NEW_HEAD, readMarkdown, writeMarkdown } from '../src/model/markdown';
import { blockOf, bookmarkCount, bookmarkData, bookmarkName, comparePages, inkHashes, nextBookmarkId, pdfPageCard, pdfPageOf, sheetCards, type Bookmark, type Card, type Notebook } from '../src/model/notebook';
import { arrived, stallLines, timed } from '../src/view/stalls';
import { favoriteName, moved, orderedInks, sameFavorite, useFavorite } from '../src/view/host';

function stroke(color: string, x: number, y: number, n = 40, hl = false): Stroke {
	const pts: number[] = [];
	for (let i = 0; i < n; i++) pts.push(Math.round((x + i * 0.37) * Q), Math.round((y + Math.sin(i / 3) * 4) * Q), 20 + ((i * 7) % 30));
	const s: Stroke = { color, aspect: 0.72, angle: 40, pts, box: boxOf(pts) };
	if (hl) s.hl = true;
	return s;
}

function sampleNotebook(): Notebook {
	const nb = emptyNotebook({ ...DEFAULT_PAGE, layout: 'pages', spacing: 8.5 });
	nb.strokes.push(stroke('navy', 20, 30), stroke('#11043c', 100, 400), stroke('hl-pink', 5, 12, 12, true), stroke('ink', 0, 0, 1));
	nb.cards.push({ x: 40, y: 120, w: 60, md: 'See [[Plans/Trip to Bend|the trip]] and ![[map.png]]' }, { x: 10, y: 500, w: 80, md: 'Second card\nwith %% and ``` in it' });
	nb.text = { 0: { hash: inkHashes(nb).get(0) ?? '', text: 'The quick brown fox\njumps over 2026' }, 1: { hash: 'old', text: 'lazy dog' } };
	return nb;
}

const strip = (nb: Notebook) => ({
	page: nb.page,
	strokes: nb.strokes.map((s) => ({ color: s.color, aspect: s.aspect, angle: s.angle, hl: !!s.hl, pts: s.pts })),
	cards: nb.cards.map((c) => ({ x: c.x, y: c.y, w: c.w, md: c.md })),
});

test('packed ink survives a round trip and is nothing but punctuation', () => {
	for (const s of sampleNotebook().strokes) {
		const packed = packStroke(s);
		assert.match(packed, /^[!&'()+,\-./:;?@{}]+$/);
		const back = unpackStroke(packed);
		assert.ok(back);
		assert.deepEqual({ ...back, box: undefined }, { ...s, box: undefined });
	}
	const text = 'héllo "wörld" — 日本語 [[link]] \n 2026';
	assert.match(packText(text), /^[!&'()+,\-./:;?@{}]+$/);
	assert.equal(unpackText(packText(text)), text);
	assert.equal(unpackStroke('|||'), null);
	assert.equal(unpackText('abc'), null);
});

test('ink packed bit by bit comes back exactly, whatever the handwriting', () => {
	// A small generator with a fixed seed, so a failure can be found again.
	let seed = 12345;
	const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
	const lines: number[][] = [];
	for (let k = 0; k < 300; k++) {
		const n = 1 + Math.floor(rnd() * (k % 7 === 0 ? 3 : 120));
		// From slow careful writing to fast scrawl, with the odd wild jump and the odd negative place.
		const pace = [2, 10, 30, 90, 400][k % 5] as number;
		let x = Math.round((rnd() - 0.2) * 21000);
		let y = Math.round((rnd() - 0.1) * 5_000_000);
		let w = 10 + Math.floor(rnd() * 200);
		let vx = 0;
		let vy = 0;
		const pts: number[] = [];
		for (let i = 0; i < n; i++) {
			pts.push(x, y, w);
			vx += Math.round((rnd() - 0.5) * pace);
			vy += Math.round((rnd() - 0.5) * pace);
			x += vx;
			y += vy;
			if (rnd() < 0.01) x += Math.round((rnd() - 0.5) * 3_000_000);
			if (rnd() < 0.3) w = Math.max(2, w + Math.round((rnd() - 0.5) * 9));
		}
		lines.push(pts);
	}
	let before: Stroke | undefined;
	for (const pts of lines) {
		const s: Stroke = { color: lines.indexOf(pts) % 9 ? 'navy' : '#11043c', aspect: 0.72, angle: 40, pts, box: boxOf(pts) };
		const line = packLine(s, before);
		assert.match(line, /^=[!&'()+,\-./:;?@{}]+$/);
		const back = unpackLine(line, before);
		assert.ok(back, 'the line reads');
		assert.deepEqual(back.pts, pts);
		assert.deepEqual([back.color, back.aspect, back.angle, !!back.hl], [s.color, s.aspect, s.angle, false]);
		before = s;
	}
	// A stroke that looks like the one before says so in one mark; one that does not, or has none before it, spells its look out.
	const a = stroke('navy', 20, 30);
	const b = stroke('navy', 60, 30);
	assert.ok(packLine(b, a).length < packLine(b, undefined).length - 5);
	assert.equal(unpackLine(packLine(b, a), undefined), null, 'no stroke before it to take after');
	const pink = stroke('hl-pink', 5, 12, 12, true);
	assert.equal(packLine(b, a)[1], '!');
	assert.notEqual(packLine(pink, a)[1], '!');
	assert.deepEqual([unpackLine(packLine(pink, a), a)?.color, unpackLine(packLine(pink, a), a)?.hl], ['hl-pink', true]);
	// A jump too long for the packed form falls back to the old one, and still reads.
	const far: Stroke = { color: 'ink', aspect: 1, angle: 0, pts: [0, 0, 30, 2 ** 31, 5, 30], box: boxOf([0, 0, 30, 2 ** 31, 5, 30]) };
	assert.equal(packPoints(far.pts), null);
	assert.equal(packLine(far, undefined)[0], '|');
	assert.deepEqual(unpackLine(packLine(far, undefined), undefined)?.pts, far.pts);
	// A line cut short, or not ink at all, is refused, not half-read.
	const whole = packLine(a, undefined);
	assert.equal(unpackLine(whole.slice(0, whole.length - 20), undefined), null);
	assert.equal(unpackLine('=abc', undefined), null);
	// Real handwriting takes under three and a half marks a point; the old form took over four and a half.
	const hand = stroke('navy', 20, 30, 400);
	assert.ok((packPoints(hand.pts) ?? '').length < packStroke(hand).length * 0.9);
});

test('notebooks written before 0.4 still open, and are packed tighter when next saved', () => {
	const nb = sampleNotebook();
	const old = ['```foolscap', `<${packText(JSON.stringify({ v: 2, page: nb.page, read: {} }))}`, ...nb.strokes.map((s) => `|${packStroke(s)}`), '```', ''].join('\n');
	const back = readMarkdown(NEW_HEAD + old, DEFAULT_PAGE);
	assert.deepEqual(strip(back.notebook).strokes, strip(nb).strokes);
	const now = writeMarkdown(back.notebook, back.head);
	assert.ok(now.length < (NEW_HEAD + old).length);
	assert.deepEqual(strip(readMarkdown(now, DEFAULT_PAGE).notebook).strokes, strip(nb).strokes);
	// The new file has no header an older version knows, so that version refuses it and writes nothing back,
	// where it would otherwise open the notebook empty and save it empty.
	assert.ok(!now.split('\n').some((l) => l.startsWith('<')));
	// And this version says so when it meets a file from a later one.
	const later = ['```foolscap', `^${packText(JSON.stringify({ v: 99, page: nb.page }))}`, '```', ''].join('\n');
	assert.throws(() => readMarkdown(NEW_HEAD + later, DEFAULT_PAGE), /newer version/);
});

test('a Markdown notebook round-trips, keeps the top of the note, and hides nothing searchable in the ink', () => {
	const nb = sampleNotebook();
	const head = '---\nfoolscap: true\ntags: [journal]\n---\n\nSome words of my own above the ink.\n\n';
	const text = writeMarkdown(nb, head);
	assert.ok(text.startsWith(head));
	assert.ok(hasBlock(text));
	const back = readMarkdown(text, DEFAULT_PAGE);
	assert.equal(back.head, head);
	assert.deepEqual(strip(back.notebook), strip(nb));
	assert.equal(back.notebook.text[0]?.text, 'The quick brown fox\njumps over 2026');
	assert.equal(back.notebook.text[0]?.hash, nb.text[0]?.hash);
	assert.equal(back.notebook.text[1]?.text, 'lazy dog');
	// Written again it is the same file, byte for byte.
	assert.equal(writeMarkdown(back.notebook, back.head), text);

	// The ink block holds no letters or digits at all; words and numbers live only in the hidden text.
	const block = text.slice(text.indexOf('```foolscap') + 11, text.indexOf('\n```\n'));
	assert.doesNotMatch(block, /[A-Za-z0-9]/);
	// Links in cards are in the note as plain Markdown, where the app indexes them.
	assert.ok(text.includes('[[Plans/Trip to Bend|the trip]]'));
	// Card text cannot break out of the comment or open a code block.
	const tail = text.slice(text.indexOf('\n```\n') + 5);
	assert.equal(tail.split('%%').length, 3);
	assert.ok(!tail.includes('```'));
});

test('an empty or blockless note opens as a new notebook and keeps its text', () => {
	assert.equal(readMarkdown('', DEFAULT_PAGE).head, NEW_HEAD);
	const r = readMarkdown('---\nfoolscap: true\n---\nmy notes', DEFAULT_PAGE);
	assert.equal(r.notebook.strokes.length, 0);
	assert.ok(writeMarkdown(r.notebook, r.head).startsWith('---\nfoolscap: true\n---\nmy notes\n\n```foolscap\n'));
	const fresh = writeMarkdown(emptyNotebook(DEFAULT_PAGE), NEW_HEAD);
	assert.ok(!fresh.includes('%%'));
	assert.equal(readMarkdown(fresh, DEFAULT_PAGE).notebook.cards.length, 0);
});

test('a search hit in the hidden text is traced to its sheet or card', () => {
	const text = writeMarkdown(sampleNotebook(), NEW_HEAD);
	assert.deepEqual(locate(text, text.indexOf('brown fox')), { sheet: 0 });
	assert.deepEqual(locate(text, text.indexOf('lazy dog')), { sheet: 1 });
	assert.deepEqual(locate(text, text.indexOf('the trip')), { card: 0 });
	assert.deepEqual(locate(text, text.indexOf('Second card')), { card: 1 });
	assert.deepEqual(locate(text, 3), {});
});

test('the old JSON form still reads, and carries cards', () => {
	const nb = sampleNotebook();
	const back = parse(serialize(nb), DEFAULT_PAGE);
	assert.deepEqual(strip(back), strip(nb));
	assert.equal(back.text[1]?.text, 'lazy dog');
	assert.equal(parse('{"format":"foolscap","version":1,"page":{},"strokes":[]}', DEFAULT_PAGE).cards.length, 0);
});

test('a sheet is read again only when its own ink changes', () => {
	const nb = sampleNotebook();
	const before = inkHashes(nb);
	assert.deepEqual([...before.keys()].sort(), [0, 1]);
	nb.strokes.push(stroke('hl-yellow', 30, 30, 20, true));
	assert.deepEqual(inkHashes(nb), before, 'a highlight is not writing');
	nb.strokes.push(stroke('ink', 30, 350));
	const after = inkHashes(nb);
	assert.equal(after.get(0), before.get(0));
	assert.notEqual(after.get(1), before.get(1));
});

test('moving ink is exactly undone; scaling and copying leave the original alone', () => {
	const s = stroke('navy', 20, 30);
	const original = s.pts.slice();
	const box = { ...s.box };
	shiftStroke(s, 1234, -567);
	assert.notDeepEqual(s.pts, original);
	shiftStroke(s, -1234, 567);
	assert.deepEqual(s.pts, original);
	assert.ok(Math.abs(s.box.minX - box.minX) < 1e-9 && Math.abs(s.box.maxY - box.maxY) < 1e-9);

	const big = scaleStroke(s, s.box.minX, s.box.minY, 2);
	assert.deepEqual(s.pts, original);
	assert.ok(Math.abs(big.box.maxX - big.box.minX - 2 * (s.box.maxX - s.box.minX)) < 0.5);
	const copy = copyStroke(s, 100, 100);
	assert.equal(copy.pts[0], (s.pts[0] as number) + 100);
	assert.deepEqual(s.pts, original);
});

test('turning ink turns its nib with it, comes back after a full turn, and leaves the original alone', () => {
	const s = stroke('navy', 20, 30);
	const original = s.pts.slice();
	const cx = (s.box.minX + s.box.maxX) / 2;
	const cy = (s.box.minY + s.box.maxY) / 2;
	const quarter = rotateStroke(s, cx, cy, Math.PI / 2);
	assert.deepEqual(s.pts, original);
	assert.equal(s.angle, 40);
	// A quarter turn clockwise: what ran across now runs down, at the same widths.
	assert.ok(Math.abs(quarter.box.maxY - quarter.box.minY - (s.box.maxX - s.box.minX)) < 0.05);
	assert.ok(Math.abs(quarter.box.maxX - quarter.box.minX - (s.box.maxY - s.box.minY)) < 0.05);
	for (let i = 2; i < original.length; i += 3) assert.equal(quarter.pts[i], original[i]);
	// Clockwise: the left-hand end, which was level with the middle, is now at the top.
	assert.ok(Math.abs((quarter.pts[1] as number) / Q - quarter.box.minY) < 0.5 && Math.abs((quarter.pts[0] as number) / Q - cx) < 1);
	// The nib goes round with the writing. Its angle counts anticlockwise, and half a turn on is the same nib.
	assert.equal(quarter.angle, -50);
	assert.equal(rotateStroke(s, cx, cy, Math.PI).angle, 40);
	assert.equal(rotateStroke(s, cx, cy, -Math.PI / 2).angle, -50);
	assert.equal(rotateStroke(s, cx, cy, Math.PI / 6).angle, 10);
	// Four quarter turns: back where it was, to the rounding of a hundredth of a millimetre each time.
	let round = s;
	for (let i = 0; i < 4; i++) round = rotateStroke(round, cx, cy, Math.PI / 2);
	assert.equal(round.angle, 40);
	for (let i = 0; i < original.length; i++) assert.ok(Math.abs((round.pts[i] as number) - (original[i] as number)) <= 2);
	// Any angle it lands on is one the file can hold: what is drawn is what is saved.
	const odd = rotateStroke(s, cx, cy, 1.2345);
	assert.equal(unpackLine(packLine(odd, undefined), undefined)?.angle, odd.angle);
	// A round nib has no angle to turn, and a highlight stays a highlight.
	const dot: Stroke = { ...stroke('hl-pink', 5, 12, 12, true), aspect: 1, angle: 0 };
	const turnedDot = rotateStroke(dot, 0, 0, 1);
	assert.equal(turnedDot.angle, 0);
	assert.equal(turnedDot.hl, true);
});

test('bookmarks are kept in the note and in the old JSON form, and a notebook without any is written as before', () => {
	const nb = sampleNotebook();
	const plain = writeMarkdown(nb, NEW_HEAD);
	const kept: Bookmark[] = [
		{ y: 12.5, id: 'mark-1', color: 'red' },
		{ y: 640, id: 'mark-2', color: 'blue' },
		{ y: 0, id: 'mark-7', color: 'purple' },
	];
	nb.bookmarks.push(...kept.map((m) => ({ ...m })));
	nb.marked = 7;
	const text = writeMarkdown(nb, NEW_HEAD);
	const back = readMarkdown(text, DEFAULT_PAGE).notebook;
	assert.deepEqual(back.bookmarks, kept);
	assert.deepEqual(strip(back), strip(nb));
	assert.equal(writeMarkdown(back, NEW_HEAD), text);
	// Still nothing in the ink block for a search to land on.
	assert.doesNotMatch(text.slice(text.indexOf('```foolscap') + 11, text.indexOf('\n```\n')), /[A-Za-z0-9]/);
	assert.deepEqual(parse(serialize(nb), DEFAULT_PAGE).bookmarks, nb.bookmarks);
	// A bookmark moved on another device is a different page; none at all is the file it always was.
	assert.equal(comparePages(back, nb), 'same');
	(back.bookmarks[0] as { y: number }).y += 1;
	assert.equal(comparePages(back, nb), 'different');
	nb.bookmarks = [];
	nb.marked = 0;
	assert.equal(writeMarkdown(nb, NEW_HEAD), plain);
	assert.deepEqual(readMarkdown(plain, DEFAULT_PAGE).notebook.bookmarks, []);
	// Rubbish where the bookmarks should be is left out, not kept.
	const old = (marks: unknown[]): Bookmark[] => parse(JSON.stringify({ format: 'foolscap', version: 1, marks }), DEFAULT_PAGE).bookmarks;
	assert.deepEqual(old([5, -1, 'x', null, 7.25]), [
		{ y: 5, id: 'mark-1', color: 'red' },
		{ y: 7.25, id: 'mark-2', color: 'red' },
	]);
});

test('the name of a bookmark that was removed is never given to another', () => {
	const nb = sampleNotebook();
	const add = (): string => {
		const id = nextBookmarkId(nb.bookmarks, nb.marked);
		nb.bookmarks.push({ y: 10, id, color: 'red' });
		nb.marked = bookmarkCount(nb.bookmarks, nb.marked);
		return id;
	};
	assert.deepEqual([add(), add(), add()], ['mark-1', 'mark-2', 'mark-3']);
	// The last one goes, then one from the middle, then all of them: the next is still a new name.
	nb.bookmarks.pop();
	assert.equal(add(), 'mark-4');
	nb.bookmarks.splice(1, 1);
	assert.equal(add(), 'mark-5');
	nb.bookmarks = [];
	// And it is so after the notebook has been to the file and back, in either form, with no bookmarks left to count.
	const back = readMarkdown(writeMarkdown(nb, NEW_HEAD), DEFAULT_PAGE).notebook;
	assert.equal(back.marked, 5);
	assert.equal(nextBookmarkId(back.bookmarks, back.marked), 'mark-6');
	assert.equal(parse(serialize(nb), DEFAULT_PAGE).marked, 5);
	// A file that says less than its bookmarks show (0.4.18 said nothing) is counted from the bookmarks.
	assert.equal(parse(JSON.stringify({ format: 'foolscap', version: 1, marks: [{ y: 1, id: 'mark-9' }], marked: 2 }), DEFAULT_PAGE).marked, 9);
	assert.equal(parse(JSON.stringify({ format: 'foolscap', version: 1, marks: [3, 4], marked: 'x' }), DEFAULT_PAGE).marked, 2);
	// A notebook that never had a bookmark says nothing about them.
	assert.ok(!writeMarkdown(sampleNotebook(), NEW_HEAD).includes('marked'));
});

test('a name typed for a bookmark is made fit for a link', () => {
	assert.equal(bookmarkName('  Chapter 2: the  plan '), 'Chapter-2-the-plan');
	assert.equal(bookmarkName('^mark-3'), 'mark-3');
	assert.equal(bookmarkName('#^to_do'), 'to-do');
	assert.equal(bookmarkName('--a--b--'), 'a-b');
	assert.equal(bookmarkName('!!!'), '');
	assert.equal(bookmarkName('x'.repeat(60)).length, 40);
	assert.equal(blockOf(`#^${bookmarkName('Über cool idea')}`), 'ber-cool-idea');
});

test('a bookmark has a name a link can use, and a colour', () => {
	const read = (marks: unknown[]): Bookmark[] => parse(JSON.stringify({ format: 'foolscap', version: 1, marks }), DEFAULT_PAGE).bookmarks;
	// 0.4.18 wrote bare numbers: they are named in order, the same on every reading, and come out red.
	const bare = read([30, 10, 20]);
	assert.deepEqual(bare.map((m) => m.id), ['mark-1', 'mark-2', 'mark-3']);
	assert.deepEqual(read([30, 10, 20]), bare);
	// A name is kept as written. One that is missing, repeated or not fit for a link is replaced, clear of the names in use.
	const mixed = read([{ y: 1, id: 'mark-4', c: 'green' }, { y: 2 }, { y: 3, id: 'mark-4' }, { y: 4, id: 'has space' }, { y: 5, id: 'Chapter-2', c: 'mauve' }]);
	assert.deepEqual(mixed.map((m) => m.id), ['mark-4', 'mark-5', 'mark-6', 'mark-7', 'Chapter-2']);
	assert.deepEqual(mixed.map((m) => m.color), ['green', 'red', 'red', 'red', 'red']);
	assert.equal(nextBookmarkId(mixed), 'mark-8');
	assert.equal(nextBookmarkId([]), 'mark-1');
	assert.equal(read([{ y: 1, id: 'Intro' }, { y: 2, id: 'intro' }])[1]?.id, 'mark-1', 'capitals do not make a second name');
	// The usual colour is not written out; another is.
	assert.deepEqual(bookmarkData(mixed.slice(0, 2)), [{ y: 1, id: 'mark-4', c: 'green' }, { y: 2, id: 'mark-5' }]);
	// What a link to a block looks like when it reaches the notebook.
	assert.equal(blockOf('#^mark-3'), 'mark-3');
	assert.equal(blockOf('^Chapter-2'), 'Chapter-2');
	assert.equal(blockOf('#Page 3'), null);
	assert.equal(blockOf('#^'), null);
	assert.equal(blockOf(undefined), null);
	// The colour for the next bookmark is remembered with the tools, and nonsense there is not.
	assert.equal(defaultTools().bookmark, 'red');
	assert.equal(normalizeTools({ bookmark: 'blue' }).bookmark, 'blue');
	assert.equal(normalizeTools({ bookmark: 'mauve' }).bookmark, 'red');
});

test('a lasso takes what is mostly inside it', () => {
	const loop = [10, 10, 60, 10, 60, 50, 10, 50];
	assert.ok(inside(loop, 30, 30));
	assert.ok(!inside(loop, 70, 30));
	const box = polyBox(loop);
	assert.ok(lassoed(stroke('ink', 20, 30), loop, box));
	assert.ok(!lassoed(stroke('ink', 55, 30), loop, box), 'two thirds of it is outside');
	assert.ok(!lassoed(stroke('ink', 100, 100), loop, box));
});

test('tool state from an older version loads, and the squeeze returns to any tool', () => {
	const old = normalizeTools({ tool: 'eraser', last: 'highlighter', pen: 'ballpoint', color: 'red', pens: { ballpoint: { size: 0.4, pressure: 3 } } });
	assert.equal(old.marker, 'highlighter');
	assert.equal(old.pens.ballpoint.dotSize, 1);
	assert.equal(old.pens.ballpoint.pressure, 3);
	assert.deepEqual(old.favorites, []);
	selectTool(old, 'select');
	selectTool(old, 'toggle');
	assert.equal(old.tool, 'eraser');
	selectTool(old, 'toggle');
	assert.equal(old.tool, 'select');
	assert.equal(old.marker, 'highlighter', 'the ink button still shows the last writing tool');

	const t = normalizeTools({ customInks: ['#11043c', 'nope', '#ABCDEF'], favorites: [{ pen: 'fountain', color: '#11043c', state: { size: 0.31 } }, { pen: 'x' }] });
	assert.deepEqual(t.customInks, ['#11043c', '#ABCDEF']);
	assert.equal(t.favorites.length, 1);
	const f = t.favorites[0];
	assert.ok(f);
	assert.ok(!sameFavorite(f, t));
	t.pen = 'fountain';
	t.color = '#11043c';
	t.pens.fountain = { ...f.state };
	assert.ok(sameFavorite(f, t));
});

import { Reader, type HttpRequest, type ReaderSettings } from '../src/ai/reader';

test('the reader asks each backend the way it expects, and reads the answer', async () => {
	(globalThis as { window?: unknown }).window ??= globalThis;
	const sent: HttpRequest[] = [];
	const base: ReaderSettings = { aiProvider: 'ollama', ollamaUrl: '', ollamaVisionModel: 'qwen3-vl', anthropicApiKey: '', anthropicModel: '', openaiUrl: '', openaiApiKey: '', openaiModel: '' };
	let reply: { status: number; json: unknown } = { status: 200, json: { response: ' hello\nworld ' } };
	const make = (s: Partial<ReaderSettings>) =>
		new Reader(
			() => ({ ...base, ...s }),
			(req) => {
				sent.push(req);
				return Promise.resolve(reply);
			},
		);
	assert.equal(make({}).enabled, false, 'no URL and no key: nothing is ever sent');
	await assert.rejects(make({}).read('AAAA'));
	assert.equal(sent.length, 0);

	assert.equal(await make({ ollamaUrl: 'http://box:11434/' }).read('AAAA'), 'hello\nworld');
	assert.equal(sent[0]?.url, 'http://box:11434/api/generate');
	assert.deepEqual((JSON.parse(sent[0]?.body ?? '{}') as { images: string[] }).images, ['AAAA']);

	reply = { status: 200, json: { content: [{ type: 'text', text: '(nothing)' }], stop_reason: 'end_turn' } };
	const claude = make({ aiProvider: 'claude', anthropicApiKey: 'k' });
	assert.equal(await claude.read('BBBB'), '', 'a page with no writing reads as empty');
	assert.equal(sent[1]?.url, 'https://api.anthropic.com/v1/messages');
	assert.equal(sent[1]?.headers['x-api-key'], 'k');
	const body = JSON.parse(sent[1]?.body ?? '{}') as { model: string; messages: { content: { type: string; source?: { data: string } }[] }[] };
	assert.equal(body.model, 'claude-opus-5-5');
	assert.equal(body.messages[0]?.content[0]?.source?.data, 'BBBB');
	reply = { status: 401, json: { error: { message: 'bad key' } } };
	await assert.rejects(claude.read('BBBB'), /API key/);

	// The OpenAI chat API: off until it has an address and a model; a key only if one is given.
	assert.equal(make({ aiProvider: 'openai', openaiUrl: 'http://gate:4000/v1' }).enabled, false);
	assert.equal(make({ aiProvider: 'openai', openaiModel: 'm' }).enabled, false);
	const before = sent.length;
	reply = { status: 200, json: { choices: [{ message: { content: '<think>ruled paper, two lines</think>\n milk\neggs ' } }] } };
	assert.equal(await make({ aiProvider: 'openai', openaiUrl: 'http://gate:4000/v1/', openaiModel: 'vision-1' }).read('CCCC'), 'milk\neggs');
	const open = sent[before];
	assert.equal(open?.url, 'http://gate:4000/v1/chat/completions');
	assert.equal(open?.headers.authorization, undefined, 'no key, no header');
	const asked = JSON.parse(open?.body ?? '{}') as { model: string; messages: { content: { type: string; image_url?: { url: string } }[] }[] };
	assert.equal(asked.model, 'vision-1');
	assert.equal(asked.messages[0]?.content.find((c) => c.type === 'image_url')?.image_url?.url, 'data:image/jpeg;base64,CCCC');
	// With a key, and with the whole address pasted in; an answer that comes in parts.
	reply = { status: 200, json: { choices: [{ message: { content: [{ type: 'text', text: 'two ' }, { type: 'text', text: 'parts' }] } }] } };
	const keyed = make({ aiProvider: 'openai', openaiUrl: 'https://api.openai.com/v1/chat/completions', openaiApiKey: ' sk-1 ', openaiModel: 'm' });
	assert.equal(await keyed.read('DDDD'), 'two parts');
	assert.equal(sent[before + 1]?.url, 'https://api.openai.com/v1/chat/completions');
	assert.equal(sent[before + 1]?.headers.authorization, 'Bearer sk-1');
	reply = { status: 401, json: { error: { message: 'no' } } };
	await assert.rejects(keyed.read('DDDD'), /API key/);
	reply = { status: 404, json: { error: { message: 'model m not found' } } };
	await assert.rejects(keyed.read('DDDD'), /model m not found/);
	reply = { status: 200, json: { choices: [{ message: { content: '' } }] } };
	await assert.rejects(keyed.read('DDDD'), /no answer/);
});

// ------------------------------------------------------------------ importing from Noteful

import { inkColor } from '../src/ink/colors';
import { importNoteful, unerased } from '../src/import/noteful';

/** Builds a file in Noteful's export format, as far as the importer reads it. */
class NotefulFile {
	static cat(...parts: (Uint8Array | number[])[]): Uint8Array {
		const all = parts.map((p) => (p instanceof Uint8Array ? p : new Uint8Array(p)));
		const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
		let at = 0;
		for (const p of all) {
			out.set(p, at);
			at += p.length;
		}
		return out;
	}
	static num(bytes: number, write: (v: DataView) => void): Uint8Array {
		const b = new Uint8Array(bytes);
		write(new DataView(b.buffer));
		return b;
	}
	static u16 = (n: number) => NotefulFile.num(2, (v) => v.setUint16(0, n));
	static u32 = (n: number) => NotefulFile.num(4, (v) => v.setUint32(0, n));
	static u64 = (n: number) => NotefulFile.num(8, (v) => v.setBigUint64(0, BigInt(n)));
	static f32 = (n: number) => NotefulFile.num(4, (v) => v.setFloat32(0, n));
	static f64 = (n: number) => NotefulFile.num(8, (v) => v.setFloat64(0, n));
	static str(s: string): Uint8Array {
		const b = new TextEncoder().encode(s);
		return NotefulFile.cat(NotefulFile.u32(b.length), b);
	}
	static field = (id: number, type: number, ...payload: (Uint8Array | number[])[]) => NotefulFile.cat(NotefulFile.u16(id), NotefulFile.u16(type), ...payload);
	static text = (id: number, s: string) => NotefulFile.field(id, 0x0005, NotefulFile.str(s));
	static group = (id: number, ...fields: Uint8Array[]) => {
		const body = NotefulFile.cat(...fields);
		return NotefulFile.field(id, 0x0007, NotefulFile.u32(body.length), body);
	};
	static texts = (id: number, list: string[]) => NotefulFile.field(id, 0x0405, NotefulFile.u32(list.length), ...list.map(NotefulFile.str));
	static ints = (id: number, list: number[]) => NotefulFile.field(id, 0x0402, NotefulFile.u32(list.length), ...list.map(NotefulFile.u64));
	static groups = (id: number, list: Uint8Array[]) => NotefulFile.field(id, 0x0407, NotefulFile.u32(list.length), ...list.map((g) => NotefulFile.cat(NotefulFile.u32(g.length), g)));

	static pen(r: number, g: number, b: number, highlighter = false): Uint8Array {
		return NotefulFile.cat([0xf1, 2], NotefulFile.f64(r), NotefulFile.f64(g), NotefulFile.f64(b), NotefulFile.f64(1), NotefulFile.u16(highlighter ? 1 : 0), new Uint8Array(8));
	}

	/** A stroke of x, y, half-width triples. `packed` writes it within its bounds, 16 bits a number, as Noteful does for all but the shortest. */
	static stroke(pts: number[], o: { pressure?: boolean; mask?: number[]; size?: number } = {}): Uint8Array {
		const pressure = o.pressure !== false;
		const n = pts.length / 3;
		const head = NotefulFile.cat([0xf1, 1], new Uint8Array(8), NotefulFile.u16((pressure ? 1 : 0) | (o.mask ? 2 : 0)), new Uint8Array(24), NotefulFile.u32(0), NotefulFile.f64(o.size ?? 1.2), NotefulFile.u64(n));
		const mask = o.mask ? NotefulFile.cat(NotefulFile.u64(o.mask.length / 2), ...o.mask.map(NotefulFile.f32)) : new Uint8Array(0);
		const col = (k: number) => pts.filter((_, i) => i % 3 === k);
		const chans = pressure ? [0, 1, 2] : [0, 1];
		if (n < 4) return NotefulFile.cat(head, mask, ...Array.from({ length: n }, (_, i) => NotefulFile.cat(...chans.map((k) => NotefulFile.f32(pts[i * 3 + k] as number)))));
		const lo = chans.map((k) => Math.min(...col(k)));
		const range = chans.map((k, j) => Math.max(...col(k)) - (lo[j] as number) || 1);
		const bounds = chans.map((_, j) => NotefulFile.cat(NotefulFile.f32(lo[j] as number), NotefulFile.f32(range[j] as number)));
		const data = Array.from({ length: n }, (_, i) => NotefulFile.cat(...chans.map((k, j) => NotefulFile.u16(Math.round((((pts[i * 3 + k] as number) - (lo[j] as number)) / (range[j] as number)) * 65535)))));
		return NotefulFile.cat(head, mask, ...bounds, ...data);
	}

	static build(title: string, pages: { key: string; ink?: Uint8Array[]; cover?: boolean; lh?: number; w?: number; h?: number; things?: number }[]): Uint8Array {
		const parts: { id: string; bytes: Uint8Array }[] = [];
		parts.push({ id: 'n:DOC', bytes: NotefulFile.cat(NotefulFile.text(1, 'DOC'), NotefulFile.field(3, 0x0805, NotefulFile.str(title), new Uint8Array(8))) });
		const inks: string[] = [];
		const structs = pages.map((p, i) => {
			const inkId = p.ink ? `INK${i}` : '';
			if (p.ink) {
				inks.push(inkId);
				const blob = NotefulFile.cat(...p.ink);
				const things = NotefulFile.group(5, NotefulFile.texts(1, []), NotefulFile.groups(0, Array.from({ length: p.things ?? 0 }, () => NotefulFile.field(1, 0x0421, [1, 2, 3]))));
				parts.push({ id: inkId, bytes: NotefulFile.cat(NotefulFile.field(1, 0x0002, NotefulFile.u64(288)), NotefulFile.field(2, 0x0006, NotefulFile.u32(blob.length), blob), NotefulFile.ints(3, []), things) });
			}
			const size = NotefulFile.field(0, 0x0011, new Uint8Array(6), NotefulFile.f64(p.w ?? 1450), NotefulFile.f64(p.h ?? 1122));
			const paper = JSON.stringify({ lh: p.lh ?? 28, lw: 0.5, name: 'Ruled', pc: 0xfefcee });
			const setup = NotefulFile.cat(size, NotefulFile.text(5, p.cover ? 'cb.cover' : 'cb.simpleline'), NotefulFile.text(6, paper));
			return NotefulFile.cat(
				NotefulFile.text(1, `PAGE${i}`),
				NotefulFile.group(2, NotefulFile.text(0, inkId)),
				NotefulFile.field(4, 0x0807, NotefulFile.u32(setup.length), setup, new Uint8Array(8)),
				NotefulFile.field(5, 0x0805, NotefulFile.str(p.key), new Uint8Array(8)),
			);
		});
		parts.push({ id: 'd:DOC', bytes: NotefulFile.cat(NotefulFile.text(1, 'DOC'), NotefulFile.group(2, NotefulFile.texts(1, pages.map((_, i) => `PAGE${i}`)), NotefulFile.groups(0, structs))) });
		let at = 4;
		const offsets = parts.map((p) => {
			const o = at;
			at += p.bytes.length;
			return o;
		});
		const dir = NotefulFile.cat(NotefulFile.texts(2, ['DOC']), NotefulFile.texts(4, inks), NotefulFile.texts(10, parts.map((p) => p.id)), NotefulFile.ints(11, offsets), NotefulFile.ints(12, parts.map((p) => p.bytes.length)));
		const magic = NotefulFile.u32(0xaabbccde);
		return NotefulFile.cat(magic, ...parts.map((p) => p.bytes), dir, magic, NotefulFile.u64(at), NotefulFile.u32(dir.length));
	}
}

test('a Noteful export imports: pages in order, ink where it was, at the width it had', () => {
	const N = NotefulFile;
	// A page 1450 units wide becomes 210 mm, so 100 units is 14.48 mm.
	const k = 210 / 1450;
	const curve = [100, 200, 0.8, 110, 205, 0.9, 125, 215, 1.0, 140, 230, 0.7, 150, 250, 0.5];
	const file = N.build('My notes', [
		{ key: '+Fb', ink: [N.pen(17 / 255, 4 / 255, 60 / 255), N.stroke([300, 50, 1, 310, 60, 1, 320, 50, 1, 330, 60, 1, 340, 50, 1])] },
		{ key: '+E0', cover: true, w: 1122, h: 1450 },
		{ key: '+Fa', ink: [N.pen(17 / 255, 4 / 255, 60 / 255), N.stroke(curve), N.stroke([500, 500, 0.6, 501, 501, 0.6]), N.stroke([10, 10, 0, 20, 20, 0, 30, 10, 0, 40, 20, 0, 50, 10, 0], { pressure: false, size: 1.2 })] },
		{ key: '+Fz' },
	]);
	const { notebook, report } = importNoteful(file, DEFAULT_PAGE);
	assert.equal(report.title, 'My notes');
	assert.equal(report.pages, 2, 'the bare cover and the empty last page are left out');
	assert.equal(report.strokes, 4);
	assert.deepEqual(report.skipped, []);

	const [a, dot, flat, second] = notebook.strokes;
	assert.ok(a && dot && flat && second);
	assert.equal(a.color, '#11043c');
	// Points land where they were, to the precision Noteful keeps (16 bits across the stroke).
	for (let i = 0; i < curve.length; i += 3) {
		assert.ok(Math.abs((a.pts[i] as number) / Q - (curve[i] as number) * k) < 0.02);
		assert.ok(Math.abs((a.pts[i + 1] as number) / Q - (curve[i + 1] as number) * k) < 0.02);
		// The third number is a half-width: the line is twice that wide.
		assert.ok(Math.abs((a.pts[i + 2] as number) / Q - (curve[i + 2] as number) * 2 * k) < 0.011);
	}
	assert.equal(dot.pts.length, 6, 'a two-point dot survives');
	// A pen without pressure draws at its size, which Noteful gives in points: 1.2 pt is 2.2 units.
	assert.ok(Math.abs((flat.pts[2] as number) / Q - 1.2 * (132 / 72) * k) < 0.011);

	// The page keyed +Fb comes second, a whole number of lines further down.
	assert.equal(notebook.page.ruling, 'ruled');
	assert.ok(Math.abs(notebook.page.spacing - 28 * (132 / 72) * k) < 0.001);
	const top = (second.pts[1] as number) / Q - 50 * k;
	assert.ok(top > 1122 * k, 'below the whole of the first page');
	assert.ok(Math.abs(top / notebook.page.spacing - Math.round(top / notebook.page.spacing)) < 0.01);
	assert.equal(notebook.page.layout, 'scroll');
	assert.equal(notebook.page.day, 'yellow');
	assert.equal(notebook.page.margin, false);
});

test('Noteful: erased parts stay erased, highlights stay highlights, and what cannot be read is reported', () => {
	const N = NotefulFile;
	// Five points, four segments. The middle of the stroke was rubbed out: from a third of the way along the second segment to two thirds along the third.
	const line = [0, 0, 1, 30, 0, 1, 60, 0, 1, 90, 0, 1, 120, 0, 1];
	const mask = [0, 0, 1, 2 / 3, 2 / 3, 1, 0, 0];
	const pieces = unerased(line, mask);
	assert.equal(pieces.length, 2);
	assert.deepEqual(pieces[0]?.filter((_, i) => i % 3 === 0).map(Math.round), [0, 30, 40]);
	assert.deepEqual(pieces[1]?.filter((_, i) => i % 3 === 0).map(Math.round), [80, 90, 120]);
	assert.deepEqual(unerased(line, [0, 0, 0, 0, 0, 0, 0, 0]).length, 1, 'nothing erased: one whole stroke');
	assert.deepEqual(unerased(line, [1, 1, 1, 1, 1, 1, 1, 1]), [], 'all erased: nothing');

	const file = N.build('Mixed', [
		{ key: 'a', cover: true, w: 1122, h: 1450, ink: [N.pen(0, 0, 0), N.stroke([5, 5, 2, 6, 6, 2, 7, 7, 2])] },
		{ key: 'b', lh: 16, things: 2, ink: [N.pen(0, 0, 0), N.stroke(line, { mask }), N.pen(1, 0.97, 0.41, true), N.stroke([0, 9, 6, 50, 9, 6, 100, 9, 6, 150, 9, 6, 200, 9, 6], { pressure: false, size: 12 })] },
		{ key: 'c', lh: 28, ink: [N.pen(0, 0, 0), N.stroke([1, 1, 1, 2, 2, 1]), new Uint8Array([0xf1, 9, 0, 0])] },
	]);
	const { notebook, report } = importNoteful(file, DEFAULT_PAGE);
	assert.equal(report.pages, 3, 'a cover with writing on it is kept');
	assert.equal(report.erased, 1);
	assert.equal(report.highlights, 1);
	assert.equal(notebook.strokes.filter((s) => s.hl)[0]?.color, 'hl-yellow');
	assert.equal(report.strokes, 5, 'cover stroke, two pieces of the erased one, the highlight, and the stroke before the unknown record');
	assert.equal(report.skipped.length, 3);
	assert.ok(report.skipped.some((s) => s.includes('2 things')));
	assert.ok(report.skipped.some((s) => s.includes('ruling')));
	assert.ok(report.skipped.some((s) => s.includes('not a pen stroke')));

	assert.throws(() => importNoteful(new TextEncoder().encode('{"not":"noteful"} and some more padding'), DEFAULT_PAGE), /not a Noteful notebook/);
	// A file cut short has lost its contents list.
	assert.throws(() => importNoteful(file.slice(0, file.length - 40), DEFAULT_PAGE));
});

test('a dark ink of your own turns light on night paper, and stays itself by day', () => {
	assert.equal(inkColor('#11043c', false), '#11043c');
	const night = inkColor('#11043c', true);
	const lum = (h: string) => [1, 3, 5].reduce((n, i) => n + parseInt(h.slice(i, i + 2), 16), 0) / 3;
	assert.ok(lum(night) > 180, `${night} should be light`);
	assert.equal(inkColor('#ffe680', true), '#ffe680', 'already light: left alone');
	assert.equal(inkColor('navy', true), '#aeb8ff');
});

test('a file that changed underneath is told apart: the same page, this page from a moment ago, or another', () => {
	const here = sampleNotebook();
	const copy = (): Notebook => readMarkdown(writeMarkdown(here, NEW_HEAD), DEFAULT_PAGE).notebook;
	assert.equal(comparePages(copy(), here), 'same');
	// Another device read the handwriting: only the text differs.
	const read = copy();
	read.text = { 0: { hash: 'abc', text: 'quick brown fox' } };
	assert.equal(comparePages(read, here), 'same');
	// The file is from before the last stroke was written here.
	const earlier = copy();
	earlier.strokes.pop();
	assert.equal(comparePages(earlier, here), 'behind');
	// Anything else is a different page: a stroke more, a stroke changed, a card moved, other paper.
	const more = copy();
	more.strokes.push(stroke('navy', 100, 100));
	assert.equal(comparePages(more, here), 'different');
	const moved = copy();
	(moved.strokes[1] as Stroke).pts[0] = ((moved.strokes[1] as Stroke).pts[0] as number) + 1;
	assert.equal(comparePages(moved, here), 'different');
	const paper = copy();
	paper.page.spacing += 1;
	assert.equal(comparePages(paper, here), 'different');
	if (here.cards.length) {
		const card = copy();
		(card.cards[0] as Card).x += 1;
		assert.equal(comparePages(card, here), 'different');
	}
});

test('late ink is written down once per wait, with the work that was in the way', () => {
	assert.deepEqual(stallLines(3), ['late ink: none since the app started']);
	const t0 = performance.now();
	timed('saving', () => {
		while (performance.now() - t0 < 12) {
			// busy
		}
	});
	const now = performance.now();
	arrived(now - 30, now, false);
	assert.equal(stallLines(3).length, 1, 'a frame or two late is nothing');
	arrived(t0 - 150, now, false);
	arrived(t0 - 100, now + 5, false);
	arrived(t0 - 50, now + 9, false);
	const lines = stallLines(3);
	assert.equal(lines.length, 2, 'the burst after one wait counts once');
	assert.match(lines[0] as string, /^late ink: 1 time, worst 1\d\d ms$/);
	assert.match(lines[1] as string, /ink arrived 1\d\d ms late \(saving 1\d, not Foolscap 1\d\d\)/);
});

// ---- steadying: easing off with speed, and smoothing without trailing ----

const five = { ...PENS.ballpoint.tuning, motionSmoothing: 5 };
/** Samples along a path at 240 Hz. `at(i)` gives the pen's place, in mm, at sample i. */
const run = (n: number, at: (i: number) => [number, number], jitter = 0) =>
	Array.from({ length: n }, (_, i) => {
		const [x, y] = at(i);
		const r = Math.sin(i * 12.9898) * 43758.5453;
		const j = (r - Math.floor(r) - 0.5) * 2 * jitter;
		return { x: x + j, y: y - j, p: 0.4, t: 1000 + (i * 1000) / 240 };
	});

test('a line smoothed without trailing reaches the pen at every sample, and lifting changes nothing', () => {
	for (const [adaptive, grain] of [[false, 0], [true, 0], [false, 0.1], [true, 0.1]] as const) {
		const sh = new Shaper(PENS.ballpoint, five, 0.35, true, { settle: true, adaptive, grain });
		const samples = run(200, (i) => [20 + i * 0.25 + Math.sin(i / 7) * 2, 30 + Math.cos(i / 5) * 3], 0.03);
		let shown: number[] = [];
		for (const s of samples) {
			const before = sh.out.slice();
			sh.push(s.x, s.y, s.p, s.t);
			// Nothing emitted is ever changed, and what is shown ends under the pen.
			assert.deepEqual(sh.out.slice(0, before.length), before);
			shown = [...sh.out, ...sh.tail];
			assert.ok(Math.abs(shown[shown.length - 3]! / Q - s.x) <= 0.006 && Math.abs(shown[shown.length - 2]! / Q - s.y) <= 0.006, 'the line ends at the pen');
		}
		sh.finish();
		assert.deepEqual(sh.out, shown, 'the pen lifting leaves the line as it last looked');
	}
});

test('a line smoothed without trailing stays on a straight path and steadies a shaky one', () => {
	const straight = new Shaper(PENS.ballpoint, five, 0.35, true, { settle: true });
	// Unevenly timed samples along a slope: an average would drift, a fit does not.
	let t = 0;
	for (let i = 0; i < 120; i++) {
		t += i % 3 === 0 ? 9 : 3.5;
		straight.push(10 + t * 0.05, 20 + t * 0.03, 0.4, t);
	}
	straight.finish();
	for (let i = 0; i < straight.out.length; i += 3) {
		const off = Math.abs((straight.out[i + 1]! / Q - 20) - ((straight.out[i]! / Q - 10) * 0.03) / 0.05);
		assert.ok(off < 0.012, `point ${i / 3} is ${off} mm off the line`);
	}
	// A shaky horizontal line: both ways of smoothing quieten it by about as much.
	const shaky = run(300, (i) => [10 + i * 0.15, 40], 0.08);
	const rough = (steadying: object) => {
		const sh = new Shaper(PENS.ballpoint, five, 0.35, true, steadying);
		for (const s of shaky) sh.push(s.x, s.y, s.p, s.t);
		sh.finish();
		let sum = 0;
		for (let i = 30; i < sh.out.length - 30; i += 3) sum += (sh.out[i + 1]! / Q - 40) ** 2;
		return Math.sqrt(sum / (sh.out.length / 3 - 20));
	};
	const raw = new Shaper(PENS.ballpoint, { ...five, motionSmoothing: 0 }, 0.35, true);
	for (const s of shaky) raw.push(s.x, s.y, s.p, s.t);
	let sum = 0;
	for (let i = 30; i < raw.out.length - 30; i += 3) sum += (raw.out[i + 1]! / Q - 40) ** 2;
	const unsmoothed = Math.sqrt(sum / (raw.out.length / 3 - 20));
	assert.ok(rough({}) < unsmoothed * 0.6);
	assert.ok(rough({ settle: true }) < unsmoothed * 0.6);
	assert.ok(rough({ settle: true }) < rough({}) * 1.35 && rough({}) < rough({ settle: true }) * 1.35, `${rough({})} vs ${rough({ settle: true })}`);
});

test('smoothing without trailing keeps a sharp turn where the plain pen cuts inside it', () => {
	// Out along x, then straight back up y: how far short of the corner does the ink stop?
	const corner = run(160, (i) => (i < 80 ? [10 + i * 0.25, 20] : [30, 20 + (i - 80) * 0.25]));
	const reach = (steadying: object) => {
		const sh = new Shaper(PENS.ballpoint, five, 0.35, true, steadying);
		for (const s of corner) sh.push(s.x, s.y, s.p, s.t);
		sh.finish();
		let best = Infinity;
		for (let i = 0; i < sh.out.length; i += 3) best = Math.min(best, Math.hypot(sh.out[i]! / Q - 30, sh.out[i + 1]! / Q - 20));
		return best;
	};
	assert.ok(reach({}) > 0.18, `plain misses the corner by ${reach({})}`);
	assert.ok(reach({ settle: true }) < reach({}) * 0.75, `${reach({ settle: true })} against ${reach({})}`);
});

test('easing off with speed trails a fast stroke less and steadies a slow one more', () => {
	const trail = (mmPerSample: number, steadying: object) => {
		const sh = new Shaper(PENS.ballpoint, five, 0.35, true, steadying);
		let last = 0;
		for (const s of run(240, (i) => [10 + i * mmPerSample, 20])) {
			sh.push(s.x, s.y, s.p, s.t);
			last = s.x;
		}
		return last - sh.out[sh.out.length - 3]! / Q;
	};
	// 120 mm/s: the plain pen is two thirds of a millimetre behind; eased, it can never be more than 0.42 mm behind at this setting.
	assert.ok(trail(0.5, {}) > 0.6, `plain ${trail(0.5, {})}`);
	assert.ok(trail(0.5, { adaptive: true }) < 0.42, `eased ${trail(0.5, { adaptive: true })}`);
	// 6 mm/s: eased steadies more than plain, so it sits a little further back.
	assert.ok(trail(0.025, { adaptive: true }) > trail(0.025, {}), `${trail(0.025, { adaptive: true })} ${trail(0.025, {})}`);
	// Off, the pen is the pen it was: the same points as before the choice existed.
	const a = new Shaper(PENS.fountain, PENS.fountain.tuning, 0.45, true);
	const b = new Shaper(PENS.fountain, PENS.fountain.tuning, 0.45, true, { adaptive: false, settle: false });
	for (const s of scrawl()) {
		a.push(s.x, s.y, s.p, s.t);
		b.push(s.x, s.y, s.p, s.t);
	}
	assert.deepEqual(a.out, b.out);
});

test('positions rounded to a pixel: settling irons out the staircase and stays in the cells the pen reported', () => {
	const grain = 0.5 / 5.2;
	const at = (t: number): [number, number] => [20 + 12 * t + 0.8 * Math.sin(2 * Math.PI * 3.1 * t), 20 + 1.6 * Math.sin(2 * Math.PI * 2.3 * t + 1)];
	const samples = Array.from({ length: 360 }, (_, i) => {
		const [x, y] = at(i / 240);
		return { x: Math.round(x / grain) * grain, y: Math.round(y / grain) * grain, t: 1000 + (i * 1000) / 240 };
	});
	/** How far, on average, each point sits off the line between its neighbours: the lumpiness of the line, mm. */
	const kinks = (ms: number, steadying: object) => {
		const sh = new Shaper(PENS.fountain, { ...PENS.fountain.tuning, motionSmoothing: ms }, 0.45, true, steadying);
		for (const s of samples) sh.push(s.x, s.y, 0.35, s.t);
		sh.finish();
		const o = sh.out;
		let sum = 0;
		let n = 0;
		for (let k = 3; k + 5 < o.length; k += 3) {
			const len = Math.hypot(o[k + 3]! - o[k - 3]!, o[k + 4]! - o[k - 2]!) || 1;
			sum += (Math.abs((o[k + 3]! - o[k - 3]!) * (o[k + 1]! - o[k - 2]!) - (o[k + 4]! - o[k - 2]!) * (o[k]! - o[k - 3]!)) / len / Q) ** 2;
			n++;
		}
		return { rough: Math.sqrt(sum / n), out: o };
	};
	const plain = kinks(2, {});
	const settled = kinks(2, { settle: true, grain });
	assert.ok(settled.rough < plain.rough * 0.62, `${settled.rough} against ${plain.rough}`);
	// As smooth as the plain pen only gets with three times the smoothing, and that pen trails.
	assert.ok(settled.rough < kinks(6, {}).rough);
	// The same at 0: the staircase is not something the slider has to be raised for.
	assert.ok(kinks(0, { settle: true, grain }).rough < plain.rough * 0.62);
	// Without being told the step, settling at 0 is the pencil's own path, staircase and all.
	assert.deepEqual(kinks(0, { settle: true }).out, kinks(0, {}).out);
	// Every point lies in a cell the pen reported, give or take a tenth of a step.
	for (let k = 0; k < settled.out.length; k += 3) {
		const x = settled.out[k]! / Q;
		const y = settled.out[k + 1]! / Q;
		assert.ok(samples.some((s) => Math.abs(s.x - x) <= grain * 0.6 + 0.006 && Math.abs(s.y - y) <= grain * 0.6 + 0.006), `point ${k / 3} strays from every reported position`);
	}
});

test('a broad nib sits square to the barrel: the usual hold gives the pen its own angle, and turning the hand turns the nib', () => {
	const rad = (deg: number) => (deg * Math.PI) / 180;
	// Barrel leaning back to the lower right, the ordinary right-handed hold.
	assert.equal(nibAngleHeld(PENS.calligraphy, rad(50)), 40);
	assert.equal(nibAngleHeld(PENS.fountain, rad(50)), 40);
	// Hand swung 20° clockwise: the edge goes with it and lies flatter.
	assert.equal(nibAngleHeld(PENS.calligraphy, rad(70)), 20);
	// A left-handed hold mirrors it.
	assert.equal(nibAngleHeld(PENS.calligraphy, rad(130)), -40);
	// An edge has no front and back: half a turn on is the same nib, and the answer stays between −90 and 90.
	assert.equal(nibAngleHeld(PENS.calligraphy, rad(50 + 180)), 40);
	for (let a = 0; a < 360; a += 7) {
		const n = nibAngleHeld(PENS.calligraphy, rad(a));
		assert.ok(n > -90.5 && n <= 90, `${a}° gave ${n}`);
	}
	// A stroke written at an angle of its own keeps it through the file.
	const nb = emptyNotebook(DEFAULT_PAGE);
	const pts = [1000, 1000, 80, 1500, 1200, 80, 2000, 1000, 80];
	nb.strokes.push({ color: 'navy', aspect: 0.2, angle: -37, pts, box: boxOf(pts) }, { color: 'navy', aspect: 0.2, angle: 11, pts, box: boxOf(pts) });
	assert.deepEqual(parse(serialize(nb), DEFAULT_PAGE).strokes.map((s) => s.angle), [-37, 11]);
	assert.deepEqual(readMarkdown(writeMarkdown(nb, ''), DEFAULT_PAGE).notebook.strokes.map((s) => s.angle), [-37, 11]);
});

test('a favourite keeps its name, and a name is tidied to one short line', () => {
	const t = normalizeTools({
		favorites: [
			{ pen: 'fountain', color: 'navy', state: { size: 0.5 }, name: '  Daily\n notes  ' },
			{ pen: 'ballpoint', color: 'red', state: { size: 0.3 }, name: 7 },
			{ pen: 'ballpoint', color: 'red', state: { size: 0.3 }, name: '   ' },
		],
	});
	assert.equal(t.favorites[0]?.name, 'Daily notes');
	assert.ok(!('name' in (t.favorites[1] as object)), 'something that is not a name is left out');
	assert.ok(!('name' in (t.favorites[2] as object)), 'so is an empty one');
	assert.equal(favoriteName('x'.repeat(40)).length, 16);
	// A name does not make it a different pen.
	const f = t.favorites[0];
	assert.ok(f);
	useFavorite(t, f);
	assert.ok(sameFavorite(f, t));
	assert.equal(t.tool, 'pen');
});

test('inks keep the order they were dragged into, and one the order does not know comes last', () => {
	const t = normalizeTools({ customInks: ['#112233', '#445566'] });
	assert.deepEqual(orderedInks(t), ['ink', 'navy', 'blue', 'red', 'green', 'purple', 'gray', '#112233', '#445566'], 'untouched, they are as they always were');
	t.inkOrder = moved(orderedInks(t), 7, 0);
	assert.deepEqual(orderedInks(t).slice(0, 3), ['#112233', 'ink', 'navy']);
	// A colour added afterwards is not in the order yet.
	t.customInks = [...t.customInks, '#778899'];
	assert.equal(orderedInks(t).at(-1), '#778899');
	// One that was removed is passed over.
	t.customInks = t.customInks.filter((c) => c !== '#112233');
	assert.deepEqual(orderedInks(t).slice(0, 2), ['ink', 'navy']);
	const again = normalizeTools(JSON.parse(JSON.stringify({ ...t, inkOrder: [...t.inkOrder, 'nope', 'navy', 3] })));
	assert.deepEqual(again.inkOrder, t.inkOrder, 'what is not an ink, or is there twice, is dropped on loading');
	assert.deepEqual(moved(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
	assert.deepEqual(moved(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
	assert.deepEqual(moved(['a', 'b', 'c'], 5, 0), ['a', 'b', 'c']);
});

test('the floating favourites are off until asked for and keep their place; the edge and the three taps that dim are each notebook\'s own', () => {
	const d = defaultTools();
	assert.equal(d.palette, false);
	assert.equal(d.paletteAt, null);
	assert.equal(normalizeTools({ palette: true }).palette, true);
	assert.deepEqual(normalizeTools({ paletteAt: { x: 0.25, y: 3 } }).paletteAt, { x: 0.25, y: 1, col: false });
	assert.deepEqual(normalizeTools({ paletteAt: { x: 1, y: 0.5, col: true } }).paletteAt, { x: 1, y: 0.5, col: true });
	assert.equal(normalizeTools({ paletteAt: { x: 'left' } }).paletteAt, null);
	assert.equal(DEFAULT_PAGE.edge, 'off');
	const nb = emptyNotebook({ ...DEFAULT_PAGE, edge: 'shadow' });
	const back = parse(serialize(nb), DEFAULT_PAGE);
	assert.equal(back.page.edge, 'shadow');
	// The taps that dim the screen were each notebook's own until 0.4.36; a notebook that still says is read and the word dropped.
	assert.equal('tapDim' in normalizePage({ tapDim: 'double' }), false);
	// A notebook written before the edge was kept takes it from the page for new notebooks.
	const old = JSON.parse(JSON.stringify(nb.page)) as Record<string, unknown>;
	delete old.edge;
	assert.equal(normalizePage(old, { ...DEFAULT_PAGE, edge: 'line' }).edge, 'line');
	assert.equal(normalizePage({ ...old, edge: 'neon' }).edge, 'off');
});

import { Hold, holdOf, normalizeTip, NO_SHIFT, TIP_MAX, tipOffset } from '../src/ink/tip';
import { tryingNow, tryVariant, variantBase, variantsOf } from '../src/view/variants';

test('the tip is not shifted unless asked, a fixed shift is the same however the pencil is held, and a shift with the lean grows as it is laid flatter', () => {
	const hold = new Hold();
	// Leaning towards the lower right, the ordinary right-handed hold, half-way down.
	hold.take(Math.PI / 4, Math.PI / 4, 1000);
	assert.deepEqual(tipOffset(NO_SHIFT, hold), [0, 0], 'nothing set: the line is where the pencil says');
	assert.deepEqual(tipOffset(normalizeTip(undefined), hold), [0, 0]);
	assert.deepEqual(tipOffset({ x: -1.5, y: -1.5, lean: 0 }, hold), [-1.5, -1.5]);
	assert.deepEqual(tipOffset({ x: -1.5, y: -1.5, lean: 0 }, null), [-1.5, -1.5]);

	// With the lean: away from the barrel, so up and to the left for that hold, and by cos 45° of the setting.
	const [x, y] = tipOffset({ x: 0, y: 0, lean: 2 }, hold);
	assert.ok(Math.abs(x + 1) < 1e-9 && Math.abs(y + 1) < 1e-9, `${x}, ${y}`);
	// Upright: nothing, whichever way it is said to lean.
	const up = new Hold();
	up.take(Math.PI / 2, 1.3, 0);
	const [ux, uy] = tipOffset({ x: 0, y: 0, lean: 4 }, up);
	assert.ok(Math.hypot(ux, uy) < 1e-9);
	// Flat along the x axis: the whole of it.
	const flat = new Hold();
	flat.take(0, 0, 0);
	assert.deepEqual(tipOffset({ x: 0.5, y: 0, lean: 3 }, flat), [-2.5, 0]);
	// Below 0 it goes towards the barrel instead.
	assert.deepEqual(tipOffset({ x: 0, y: 0, lean: -3 }, flat), [3, 0]);
});

test('the hold is steadied from one sample to the next, and taken as it is after a pause', () => {
	const h = new Hold();
	h.take(0, 0, 0);
	assert.deepEqual([h.x, h.y], [1, 0]);
	// A sample 8 ms on that says something else moves it only a little.
	h.take(0, Math.PI / 2, 8);
	assert.ok(h.x > 0.9 && h.y > 0 && h.y < 0.1, `${h.x}, ${h.y}`);
	// Long after, the new reading stands.
	h.take(0, Math.PI / 2, 5000);
	assert.ok(Math.abs(h.x) < 1e-9 && Math.abs(h.y - 1) < 1e-9);
	// Through upright there is no jump: a pencil a hair either side of straight up casts next to no shadow.
	const a = new Hold();
	a.take(Math.PI / 2 - 0.01, 0, 0);
	const b = new Hold();
	b.take(Math.PI / 2 - 0.01, Math.PI, 0);
	assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.03);
});

test('how a pencil is held is read from angles or from tilts, and a saved shift is kept within bounds', () => {
	assert.deepEqual(holdOf({ altitudeAngle: 1, azimuthAngle: 2 }), [1, 2]);
	assert.equal(holdOf({}), null);
	const tilted = holdOf({ tiltX: 45, tiltY: 0 });
	assert.ok(tilted && Math.abs(tilted[0] - Math.PI / 4) < 1e-9 && Math.abs(tilted[1]) < 1e-9);
	assert.deepEqual(holdOf({ tiltX: 0, tiltY: 0 }), [Math.PI / 2, 0]);
	assert.deepEqual(normalizeTip({ x: 99, y: 'no', lean: -99 }), { x: TIP_MAX, y: 0, lean: -TIP_MAX });
	assert.deepEqual(normalizeTools({ tip: { x: -1.5, y: -1.5, lean: 2 } }).tip, { x: -1.5, y: -1.5, lean: 2 });
	assert.deepEqual(defaultTools().tip, { x: 0, y: 0, lean: 0 });
});

test('a variant of a favourite changes a few of its settings, stays inside the sliders, and leaves the favourite alone', () => {
	const t = defaultTools();
	const fav = { pen: 'fountain' as const, color: 'navy', state: { ...t.pens.fountain, size: 0.5 }, name: 'Mine' };
	t.favorites = [fav];
	const kept = JSON.stringify(fav);
	const all = variantsOf(fav, t.favorites);
	assert.ok(all.length >= 9, String(all.length));
	assert.equal(new Set(all.map((v) => v.name)).size, all.length);
	for (const v of all) {
		const s = v.state;
		const changed = (Object.keys(s) as (keyof typeof s)[]).filter((k) => Math.abs(s[k] - fav.state[k]) > 1e-9);
		assert.ok(v.pen !== fav.pen || (changed.length >= 1 && changed.length <= 3), `${v.name}: ${changed.join()}`);
		assert.ok(s.size >= 0.2 && s.size <= 5 && s.pressure >= 1 && s.pressure <= 10 && s.minWidth >= 0 && s.minWidth <= 1, v.name);
		assert.ok(s.widthSmoothing >= 0 && s.widthSmoothing <= 1 && s.motionSmoothing >= 0 && s.motionSmoothing <= 10, v.name);
		assert.equal(s.pressure, Math.round(s.pressure));
		assert.equal(s.dotSize, fav.state.dotSize);
	}
	assert.ok(all.some((v) => v.pen === 'ballpoint') && all.some((v) => v.pen === 'calligraphy') && !all.some((v) => v.name === 'As a fountain pen'));

	// A pen at the end of a slider is not offered more of the same.
	const fine = { pen: 'ballpoint' as const, color: 'navy', state: { ...t.pens.ballpoint, size: 0.2, minWidth: 1, motionSmoothing: 0, widthSmoothing: 0 } };
	const names = variantsOf(fine).map((v) => v.name);
	assert.ok(!names.includes('Finer') && !names.includes('Straight from the hand') && names.includes('Bolder'), names.join());
	// One that is a pen already kept has been tried.
	const bolder = all.find((v) => v.name === 'Bolder');
	assert.ok(bolder);
	assert.ok(!variantsOf(fav, [fav, { pen: bolder.pen, color: 'navy', state: bolder.state }]).some((v) => v.name === 'Bolder'));

	// Only a favourite in hand can be varied.
	assert.equal(variantBase(t), null);
	assert.equal(tryVariant(t), null);
	useFavorite(t, fav);
	assert.equal(variantBase(t), fav);

	// Each press is another, none twice until all have been seen, always from the favourite and never from the variant before.
	const seen: string[] = [];
	let n = 0;
	const rand = () => ((n++ * 7) % 10) / 10;
	for (let i = 0; i < all.length; i++) {
		const v = tryVariant(t, rand);
		assert.ok(v);
		assert.ok(!seen.includes(v.name), `${v.name} twice`);
		seen.push(v.name);
		assert.deepEqual(v.state, all.find((a) => a.name === v.name)?.state);
		assert.equal(t.tool, 'pen');
		assert.equal(t.pen, v.pen);
		assert.equal(t.color, 'navy');
		assert.deepEqual(t.pens[v.pen], v.state);
		assert.equal(tryingNow(t)?.name, v.name);
	}
	const last = seen[seen.length - 1];
	assert.notEqual(tryVariant(t, rand)?.name, last, 'round again, not straight back to the same one');
	assert.equal(JSON.stringify(fav), kept);

	// A slider moved, and it is a pen of its owner's making: nothing to vary, nothing being tried.
	t.pens[t.pen].size += 0.05;
	assert.equal(tryingNow(t), null);
	assert.equal(variantBase(t), null);
	// The eraser in hand is not a favourite in hand.
	useFavorite(t, fav);
	selectTool(t, 'eraser');
	assert.equal(variantBase(t), null);
	// A variant being tried is not kept between sessions; the shape of the floating favourites is.
	useFavorite(t, fav);
	tryVariant(t, rand);
	t.paletteShape = 'ring';
	t.ringAt = { x: 0.25, y: 2 };
	const again = normalizeTools(JSON.parse(JSON.stringify(t)));
	assert.equal(again.trying, null);
	assert.equal(again.paletteShape, 'ring');
	assert.deepEqual(again.ringAt, { x: 0.25, y: 1 });
	assert.equal(normalizeTools({}).paletteShape, 'row');
});

import { edgeFor, edgePlace, fitWidth, ZOOM_MAX, zoomForWidth } from '../src/view/layout';

test('a narrower pane can keep the page its width: the zoom that does it, never under the whole page', () => {
	// A page that stood whole in a pane of 1180 px, in a pane half as wide: twice the zoom, the same width.
	const z = zoomForWidth(1180, 590, false);
	assert.equal(z, 2);
	const L = new PageLayout();
	L.configure(590, false, z);
	assert.equal(L.width, 1180);
	// Any width, any pane: the page comes out the width asked for, to within a tile's rounding.
	for (const pane of [320, 375, 507, 678, 820, 1024]) {
		const zz = zoomForWidth(1180, pane, false);
		L.configure(pane, false, zz);
		assert.ok(Math.abs(L.width - 1180) <= L.div, `${pane}: ${L.width}`);
	}
	// A pane as wide, or wider, shows the whole page; a hair over the whole page is the whole page.
	assert.equal(zoomForWidth(1180, 1180, false), 1);
	assert.equal(zoomForWidth(1180, 1400, false), 1);
	assert.equal(zoomForWidth(600, 590, false), 1);
	// And there is a most.
	assert.equal(zoomForWidth(5000, 320, false), ZOOM_MAX);
	// Sheets have a margin each side, which the fitted width leaves out.
	assert.equal(fitWidth(600, true), 568);
	assert.equal(zoomForWidth(1136, 600, true), 2);
	// At a zoom of 1 the layout is what it was before there was any of this.
	L.configure(700, false, 1);
	assert.equal(L.width, fitWidth(700, false));
});

import { addQuick, canAddQuick, quickAt, quickInHand, sameQuick, useQuick, MAX_QUICK, type Quick } from '../src/view/host';

test('pens over the page: a list of its own, empty to begin with, of pens and highlighters as they were in hand', () => {
	const t = defaultTools();
	t.favorites = [{ pen: 'fountain', color: 'navy', state: { ...t.pens.fountain, size: 0.5 }, name: 'Notes' }];
	// Favourites do not put anything over the page.
	assert.deepEqual(t.quick, []);
	assert.deepEqual(normalizeTools({ favorites: t.favorites }).quick, []);
	// The pen in hand is added as it is, once; a favourite keeps its name.
	useFavorite(t, t.favorites[0]!);
	assert.equal(addQuick(t), true);
	assert.equal(addQuick(t), false);
	assert.equal(t.quick.length, 1);
	const first = (): Quick => t.quick[0]!;
	const kept = first();
	assert.equal(kept.kind === 'pen' && kept.name, 'Notes');
	assert.equal(quickAt(t), 0);
	// What was added is a copy: changing the pen afterwards leaves it as it was, and makes the pen in hand another pen.
	t.pens.fountain.size = 0.9;
	const still = first();
	assert.equal(still.kind === 'pen' && still.state.size, 0.5);
	assert.equal(quickAt(t), -1);
	assert.equal(canAddQuick(t), true);
	// A highlighter is kept with its size and its colour, and two that differ in either are two.
	selectTool(t, 'highlighter');
	t.highlighter = { size: 6, color: 'hl-pink', erase: false };
	assert.equal(addQuick(t), true);
	t.highlighter = { size: 12, color: 'hl-pink', erase: false };
	assert.equal(addQuick(t), true);
	t.highlighter = { size: 12, color: 'hl-yellow', erase: false };
	assert.equal(addQuick(t), true);
	assert.equal(addQuick(t), false);
	assert.equal(t.quick.length, 4);
	assert.equal(sameQuick(t.quick[1]!, t.quick[2]!), false);
	assert.equal(sameQuick(t.quick[0]!, t.quick[1]!), false);
	// Taking one in hand puts the tool as it was kept.
	useQuick(t, t.quick[1]!);
	assert.deepEqual([t.tool, t.highlighter.size, t.highlighter.color], ['highlighter', 6, 'hl-pink']);
	assert.equal(quickAt(t), 1);
	useQuick(t, t.quick[0]!);
	assert.deepEqual([t.tool, t.pen, t.color, t.pens.fountain.size], ['pen', 'fountain', 'navy', 0.5]);
	// With the eraser in hand none is marked, and what would be added is what last wrote.
	selectTool(t, 'eraser');
	assert.equal(quickAt(t), -1);
	assert.equal(quickInHand(t).kind, 'pen');
	// It is kept between sessions, and what cannot be read is left out.
	const again = normalizeTools(JSON.parse(JSON.stringify({ ...t, quick: [...t.quick, { kind: 'highlighter', color: 'no-such-ink', size: 6 }, { kind: 'pen', pen: 'quill', color: 'navy' }, null, { kind: 'highlighter', color: 'hl-blue', size: 9999 }] })));
	assert.equal(again.quick.length, 5);
	assert.deepEqual(again.quick.slice(0, 4), t.quick);
	const last = again.quick[4]!;
	assert.ok(last.kind === 'highlighter' && last.size < 9999);
	// There is a most.
	const many = normalizeTools({ quick: Array.from({ length: 40 }, (_, i) => ({ kind: 'highlighter', color: 'hl-pink', size: 2 + i * 0.1 })) });
	assert.equal(many.quick.length, MAX_QUICK);
	assert.equal(canAddQuick(many), false);
});

import { ringPlaces } from '../src/view/favorites';

test('the ring spread round less than a whole circle is a fan that opens into the page and reads from the top down', () => {
	// The whole circle is as it was: from twelve, clockwise, evenly.
	assert.deepEqual(ringPlaces(4, 360, true).turns, [0, 90, 180, 270]);
	assert.deepEqual(ringPlaces(4, 360, false).turns, [0, 90, 180, 270]);
	assert.equal(ringPlaces(4, 360, true).r, 58);
	// Half a circle, the dot at the right: from twelve round the left to six.
	assert.deepEqual(ringPlaces(3, 180, true).turns, [360, 270, 180]);
	// The dot at the left: from twelve round the right to six.
	assert.deepEqual(ringPlaces(3, 180, false).turns, [0, 90, 180]);
	// A third of a circle sits about nine o'clock, or three.
	assert.deepEqual(ringPlaces(3, 120, true).turns, [330, 270, 210]);
	assert.deepEqual(ringPlaces(3, 120, false).turns, [30, 90, 150]);
	// The first is always the highest, and they go down in order.
	for (const arc of [120, 150, 180, 240, 300, 330]) {
		for (const left of [true, false]) {
			const { turns } = ringPlaces(6, arc, left);
			const ys = turns.map((d) => -Math.cos((d * Math.PI) / 180));
			if (arc <= 180) for (let i = 1; i < ys.length; i++) assert.ok(ys[i]! > ys[i - 1]!, `${arc} ${left}`);
			// and they are on the side the fan opens to, or straight up or down
			if (arc <= 180) for (const d of turns) assert.ok((left ? -1 : 1) * Math.sin((d * Math.PI) / 180) > -1e-9);
		}
	}
	// Never so close that two touch: the fewer degrees, the farther out.
	for (const arc of [120, 180, 240, 360]) {
		for (const n of [2, 5, 9, 13]) {
			const { turns, r } = ringPlaces(n, arc, true);
			const gap = (Math.abs(turns[1]! - turns[0]!) * Math.PI * r) / 180;
			assert.ok(gap >= 51.9, `${arc} ${n}: ${gap}`);
			assert.ok(r >= 58);
		}
	}
	assert.ok(ringPlaces(13, 120, true).r > ringPlaces(13, 360, true).r);
	// One thing alone has a place, and under the least the least is used.
	assert.equal(ringPlaces(1, 120, true).turns.length, 1);
	assert.deepEqual(ringPlaces(3, 10, false).turns, ringPlaces(3, 120, false).turns);
	// The setting is kept, in its steps, within its ends.
	assert.equal(normalizeTools({}).ringArc, 360);
	assert.equal(normalizeTools({ ringArc: 185 }).ringArc, 180);
	assert.equal(normalizeTools({ ringArc: 20 }).ringArc, 120);
	assert.equal(normalizeTools({ ringArc: 9999 }).ringArc, 360);
});

// ---------------------------------------------------------------- the name on a bookmark, highlights in the overview

import { bookmarkLabel } from '../src/view/bookmarks';
import { highlightBands, overviewReach, overviewWidth, vivid } from '../src/view/overview';
import { fadeTo } from '../src/view/host';

test('a bookmark shows the name it was given, and nothing for the name it came with', () => {
	assert.equal(bookmarkLabel('mark-3'), '');
	assert.equal(bookmarkLabel('Mark-12'), '');
	assert.equal(bookmarkLabel('Chapter-2-the-plan'), 'Chapter 2 the plan');
	assert.equal(bookmarkLabel('mark-up'), 'mark up');
	// What is typed, made a name and shown again, reads as it was typed.
	assert.equal(bookmarkLabel(bookmarkName('Thailand plans')), 'Thailand plans');
});

test('highlights are flagged in the overview in a strong colour, those that touch as one', () => {
	const hl = (y: number, color: string, more: Partial<Stroke> = {}): Stroke => ({
		color,
		aspect: 1,
		angle: 0,
		hl: true,
		pts: [20 * Q, y * Q, 4 * Q, 60 * Q, y * Q, 4 * Q],
		box: { minX: 18, minY: y - 2, maxX: 62, maxY: y + 2 },
		...more,
	});
	const bands = highlightBands([hl(50, 'hl-yellow'), hl(53, 'hl-yellow'), hl(54, 'hl-blue'), hl(120, 'hl-yellow'), hl(200, 'ink', { hl: false })], false);
	// Two yellow lines that overlap are one band; the blue beside them is its own; ink is not a highlight.
	assert.deepEqual(
		bands.map((b) => [b.y0, b.y1]),
		[
			[48, 55],
			[52, 56],
			[118, 122],
		],
	);
	assert.equal(bands[0]?.color, bands[2]?.color);
	assert.notEqual(bands[0]?.color, bands[1]?.color);
	// The page's pale yellow is taken to a strong one of the same hue; a grey is left alone.
	assert.match(vivid('#fff06a', false), /^hsl\(5\d 95% 4\d%\)$/);
	assert.equal(vivid('#808080', false), '#808080');
});

test('the overview ends a little below the writing, and is wider in a wide pane', () => {
	// Six and a half sheets written, twelve of paper, a view 150 mm tall: the strip stops half a view below the writing.
	assert.equal(overviewReach(1930, 150, 12 * 297, 0), 2005);
	// So the furthest the slider takes the view leaves the last of the writing on the screen.
	assert.ok(overviewReach(1930, 150, 12 * 297, 0) - 150 < 1930);
	// A view a finger has taken further down is still inside the strip, at its foot.
	assert.equal(overviewReach(1930, 150, 12 * 297, 2600), 2750);
	// It never reaches past the paper there is, and an empty notebook is one view long.
	assert.equal(overviewReach(880, 150, 891, 0), 891);
	assert.equal(overviewReach(0, 150, 297, 0), 150);
	// An 11-inch iPad on its side, upright, and a phone.
	assert.deepEqual([1210, 834, 390].map(overviewWidth), [139, 96, 92]);
	assert.equal(overviewWidth(2000), 140);
});

test('the toolbar is put along its edge by where it is dragged, and the place is kept', () => {
	// A bar 500 long on an edge of 800, 12 kept clear at each end: 276 of room to slide in.
	assert.equal(edgePlace(12, 500, 800, 12), 0);
	assert.equal(edgePlace(-40, 500, 800, 12), 0);
	assert.equal(edgePlace(288, 500, 800, 12), 1);
	assert.equal(edgePlace(900, 500, 800, 12), 1);
	assert.ok(Math.abs(edgePlace(81, 500, 800, 12) - 0.25) < 1e-9);
	// Let go within a few pixels of the middle, it is the middle.
	assert.equal(edgePlace(150 + 6, 500, 800, 12), 0.5);
	assert.notEqual(edgePlace(150 + 14, 500, 800, 12), 0.5);
	// A bar as long as its edge has nowhere to go.
	assert.equal(edgePlace(40, 800, 800, 12), 0.5);
	// Kept per edge with the tools; nonsense is dropped and a place off the edge is brought onto it.
	assert.deepEqual(normalizeTools({ barAt: { left: 0.2, top: 7, bottom: 'x', elsewhere: 0.3 } } as never).barAt, { left: 0.2, top: 1 });
	assert.deepEqual(normalizeTools({}).barAt, {});
});

test('a toolbar that is held goes to another edge only when carried well clear of its own', () => {
	// A view 1200 by 800. Slid along the left edge, right up into the corner, it is still the left's.
	assert.equal(edgeFor(26, 400, 1200, 800, 'left'), 'left');
	assert.equal(edgeFor(26, 4, 1200, 800, 'left'), 'left');
	assert.equal(edgeFor(85, 10, 1200, 800, 'left'), 'left');
	// Carried out into the page: the nearest edge has it.
	assert.equal(edgeFor(300, 60, 1200, 800, 'left'), 'top');
	assert.equal(edgeFor(1100, 400, 1200, 800, 'left'), 'right');
	assert.equal(edgeFor(600, 700, 1200, 800, 'top'), 'bottom');
	// Out in the page but still nearest its own edge, it stays.
	assert.equal(edgeFor(150, 400, 1200, 800, 'left'), 'left');
});

test('the highlighter can be set to take highlighting off, and a colour kept over the page sets it back', () => {
	assert.equal(defaultTools().highlighter.erase, false);
	assert.equal(normalizeTools({ highlighter: { size: 6, color: 'hl-pink', erase: true } } as never).highlighter.erase, true);
	assert.equal(normalizeTools({ highlighter: { size: 6, color: 'hl-pink' } } as never).highlighter.erase, false);
	const t = defaultTools();
	selectTool(t, 'highlighter');
	t.highlighter = { size: 6, color: 'hl-pink', erase: false };
	addQuick(t);
	assert.equal(quickAt(t), 0);
	// Taking highlighting off, it is not the pink highlighter that is in hand.
	t.highlighter.erase = true;
	assert.equal(quickAt(t), -1);
	useQuick(t, t.quick[0] as Quick);
	assert.equal(t.highlighter.erase, false);
	assert.equal(quickAt(t), 0);
	// What a faint toolbar may be set to: tens from 10 to 100.
	assert.deepEqual([fadeTo(34, 30), fadeTo(5, 30), fadeTo(250, 30), fadeTo('half', 30), fadeTo(undefined, 100)], [30, 10, 100, 30, 100]);
});

// Checks on the parts of the pen that can be proven without a screen: that ink already
// laid down is never revised, that shapes wind consistently, and that a notebook
// survives a round trip through its file. Run with `npm test`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StrokePainter, Sweep } from '../src/ink/painter';
import { PEN_IDS, PENS } from '../src/ink/pens';
import { Q, Shaper } from '../src/ink/shaper';
import { DEFAULT_PAGE, emptyNotebook, parse, serialize, boxOf, type Stroke } from '../src/model/notebook';
import { PAGE_H, PageLayout } from '../src/view/layout';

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
class FakePath {
	polys: [number, number][][] = [];
	arcs = 0;
	moveTo(x: number, y: number): void {
		this.polys.push([[x, y]]);
	}
	lineTo(x: number, y: number): void {
		this.polys[this.polys.length - 1]?.push([x, y]);
	}
	arc(): void {
		this.arcs++;
	}
	ellipse(): void {
		this.arcs++;
	}
	closePath(): void {}
}

function shoelace(poly: [number, number][]): number {
	let a = 0;
	for (let i = 0; i < poly.length; i++) {
		const p = poly[i] as [number, number];
		const q = poly[(i + 1) % poly.length] as [number, number];
		a += p[0] * q[1] - q[0] * p[1];
	}
	return a / 2;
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

test('every shape winds the same way, for every nib', () => {
	for (const nib of [
		{ aspect: 1, angle: 0 },
		{ aspect: 0.72, angle: 40 },
		{ aspect: 0.2, angle: 40 },
		{ aspect: 0.2, angle: -75 },
		{ aspect: 0.5, angle: 135 },
	]) {
		const painter = new StrokePainter(0.1);
		for (let i = 0; i < 80; i++) {
			const a = i * 0.25;
			// A spiral, so the line heads in every direction while its width swells and shrinks.
			painter.add(20 + Math.cos(a) * (2 + i * 0.1), 20 + Math.sin(a) * (2 + i * 0.1), 0.3 + 0.25 * Math.sin(i * 0.9));
		}
		painter.end();
		const path = new FakePath();
		new Sweep(nib).trace(path as unknown as Path2D, painter.nibs);
		const quads = path.polys.filter((p) => p.length === 4);
		assert.ok(quads.length > 50, 'joins were drawn');
		// Canvas arcs run clockwise on screen: positive by this measure. Joins must agree, or they would cut holes.
		for (const q of quads) assert.ok(shoelace(q) > 0, `join wound backwards for nib ${JSON.stringify(nib)}`);
		assert.equal(path.arcs, painter.count);
	}
});

test('tracing a region draws exactly the placements that reach it', () => {
	const painter = new StrokePainter(0.1);
	for (let i = 0; i <= 100; i++) painter.add(i * 0.2, 5, 0.4);
	painter.end();
	const path = new FakePath();
	const any = new Sweep({ aspect: 1, angle: 0 }).traceIn(path as unknown as Path2D, painter.nibs, { minX: 9, minY: 4, maxX: 11, maxY: 6 });
	assert.ok(any);
	assert.ok(path.arcs > 10 && path.arcs < painter.count / 2, `${path.arcs} of ${painter.count}`);
	const none = new FakePath();
	assert.equal(new Sweep({ aspect: 1, angle: 0 }).traceIn(none as unknown as Path2D, painter.nibs, { minX: 9, minY: 40, maxX: 11, maxY: 60 }), false);
	assert.equal(none.arcs, 0);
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
			assert.deepEqual(L.tilesIn(0, L.pageTop(1) + 1, 99), [0, 3]);
		}
	}
});

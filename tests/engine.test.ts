// Checks on the parts of the pen that can be proven without a screen: that ink already
// laid down is never revised, that shapes wind consistently, and that a notebook
// survives a round trip through its file. Run with `npm test`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cut, touches } from '../src/ink/erase';
import { StrokePainter, Sweep } from '../src/ink/painter';
import { PEN_IDS, PENS } from '../src/ink/pens';
import { Q, Shaper } from '../src/ink/shaper';
import { DEFAULT_PAGE, emptyNotebook, parse, serialize, boxOf, type Stroke } from '../src/model/notebook';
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

import { copyStroke, inside, lassoed, polyBox, scaleStroke, shiftStroke } from '../src/ink/select';
import { packStroke, packText, unpackStroke, unpackText } from '../src/model/codec';
import { hasBlock, locate, NEW_HEAD, readMarkdown, writeMarkdown } from '../src/model/markdown';
import { inkHashes, type Notebook } from '../src/model/notebook';
import { sameFavorite } from '../src/view/host';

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
	const base: ReaderSettings = { aiProvider: 'ollama', ollamaUrl: '', ollamaVisionModel: 'qwen3-vl', anthropicApiKey: '', anthropicModel: '' };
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
});

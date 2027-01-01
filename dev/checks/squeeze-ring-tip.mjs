// The list of 18 December: the eraser, chosen while the pen is down and writing (a squeeze
// that was slow to arrive), takes the stroke over; a favourite in hand offers variants of
// itself; the favourites in a ring round a grey dot; the tip of the line shifted from where
// the pencil says it is, fixed and with the lean, and the sheet that sets it; the place in
// the notebook still known once the view is out of the page, as it is when its tab closes.
// Leaves three pictures: the ring, the pen's popover with a variant in hand, the tip sheet.
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const { browser, page } = await open();
const out = {};
const shot = async (name) => {
	const file = join(tmpdir(), name);
	writeFileSync(file, await page.screenshot());
	(out.pictures ??= []).push(file);
};

await page.evaluate(() => {
	const sc = document.querySelector('.foolscap-scroller');
	const raw = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
	let clock = 50000;
	// a pointer at a place in the window; a press goes to whatever is there, the rest to `to` (the page unless said), as a captured pointer's would
	window.penAt = (type, x, y, more = {}, to = null) => {
		const { id = 90, kind = 'pen', ...init } = more;
		const e = new PointerEvent(type === 'move' ? (to ? 'pointermove' : raw) : type, { pointerId: id, pointerType: kind, isPrimary: true, bubbles: true, cancelable: true, pressure: type === 'pointerup' ? 0 : 0.3, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, ...init });
		Object.defineProperty(e, 'timeStamp', { value: (clock += 4) });
		(to ?? (type === 'pointerdown' ? (document.elementFromPoint(x, y) ?? sc) : sc)).dispatchEvent(e);
	};
	// let time go by on the pen's own clock
	window.later = (ms) => void (clock += ms);
	window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
	window.frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	window.at = (x, y) => {
		const c = document.querySelector('.foolscap-column').getBoundingClientRect();
		const L = window.foolscap.surface.layout;
		return [c.left + x * L.sx, c.top + L.toCss(y)];
	};
	window.pixels = () => Array.from(document.querySelectorAll('.foolscap-tile')).map((c) => c.toDataURL()).join('|').length + ':' + Array.from(document.querySelectorAll('.foolscap-tile')).map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; }).join(',');
	window.centre = (node) => { const r = node.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
});

// ---- the eraser takes over a stroke that is being written
for (const mode of ['precise', 'stroke']) {
	out[`eraser takes over (${mode})`] = await page.evaluate(async (mode) => {
		const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
		const { penAt, frame, at, pixels } = window;
		while (S.canUndo) S.undo();
		F.tools.tool = 'pen'; F.tools.eraserMode = mode; F.host.toolsChanged();
		// three upright lines, to be rubbed across
		await I.play([I.pen(I.gen.line(60, 40, 60, 60)), I.pen(I.gen.line(80, 40, 80, 60)), I.pen(I.gen.line(100, 40, 100, 60))]);
		await frame();
		const before = pixels();
		const n0 = S.notebook.strokes.length; // 3
		// the pen comes down and rubs across the first two while it is still a pen
		const go = (x, y) => penAt('move', ...at(x, y));
		penAt('pointerdown', ...at(50, 50));
		for (let x = 51; x <= 88; x++) go(x, 50 + (x % 2));
		o.writingAsPen = !!S.gesture?.shaper && !S.gesture.erase; // want true
		// the squeeze arrives
		F.tools.tool = 'eraser'; F.host.toolsChanged();
		o.nowErasing = S.gesture?.erase === true; // want true
		o.samePointer = S.gesture?.pointerId === 90; // want true
		// what was rubbed while it was a pen has gone, and the rubbing itself is not on the page
		const whole = (x) => S.notebook.strokes.some((s) => s.box.minX > x - 1 && s.box.maxX < x + 1 && s.box.maxY - s.box.minY > 19);
		o.rubbedAsPen = [whole(60), whole(80), whole(100)]; // want false, false, true
		o.noScribble = !S.notebook.strokes.some((s) => s.box.maxX - s.box.minX > 20); // want true
		// and it goes on erasing without being lifted
		for (let x = 89; x <= 110; x++) go(x, 50);
		o.rubbedOn = whole(100); // want false
		penAt('pointerup', ...at(110, 50));
		o.count = S.notebook.strokes.length; // precise: 6 (three lines each in two), stroke: 0
		// once back: what was rubbed out, and the stroke that did the first of it; twice: that stroke gone
		S.undo(); await frame();
		o.undoOnce = [S.notebook.strokes.length - n0, whole(60) && whole(80) && whole(100)]; // want 1, true
		S.undo(); await frame();
		o.undoTwice = S.notebook.strokes.length - n0; // want 0
		o.pageAsBefore = pixels() === before; // want true
		S.redo(); S.redo(); await frame();
		o.redone = S.notebook.strokes.length === o.count; // want true
		// choosing the eraser with the pen up starts nothing
		F.tools.tool = 'pen'; F.host.toolsChanged(); F.tools.tool = 'eraser'; F.host.toolsChanged();
		o.idle = S.gesture === null; // want true
		F.tools.tool = 'pen'; F.host.toolsChanged();
		return o;
	}, mode);
}

// ---- the tip of the line, shifted
out.tip = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
	const { penAt, frame, at } = window;
	while (S.canUndo) S.undo();
	const L = S.layout;
	const line = () => I.pen(I.gen.line(40, 90, 70, 96));
	const write = async (type = 'pen') => { await I.play([line()], { type }); const s = S.notebook.strokes.at(-1); return Array.from(s.pts); };
	const plain = await write();
	const again = await write();
	o.repeatable = JSON.stringify(plain) === JSON.stringify(again); // want true
	F.tools.tip = { x: 3, y: -2, lean: 0 }; F.host.toolsChanged();
	const moved = await write();
	const dx = moved.filter((_, i) => i % 3 === 0).map((v, i) => v - plain[i * 3]);
	const dy = moved.filter((_, i) => i % 3 === 1).map((v, i) => v - plain[i * 3 + 1]);
	const mid = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
	// hundredths of a millimetre: 3 px right and 2 px up at this zoom
	o.fixed = [mid(dx), Math.round((3 / L.sx) * 100), mid(dy), Math.round((-2 / L.sy) * 100)];
	o.sameWidths = moved.every((v, i) => i % 3 !== 2 || v === plain[i]); // want true
	// a mouse is not a pencil: where it says is where it writes
	const byMouse0 = (F.tools.tip = { x: 0, y: 0, lean: 0 }, await write('mouse'));
	F.tools.tip = { x: 3, y: -2, lean: 0 };
	const byMouse = await write('mouse');
	o.mouseUnmoved = JSON.stringify(byMouse0) === JSON.stringify(byMouse); // want true
	// with the lean: a pencil lying half-way down towards the right moves the line left by cos 45° of the setting; upright, not at all
	F.tools.tip = { x: 0, y: 0, lean: 4 };
	const held = async (altitudeAngle, azimuthAngle) => {
		const [x0, y0] = at(40, 110); const [x1] = at(70, 110);
		penAt('pointerdown', x0, y0, { altitudeAngle, azimuthAngle });
		for (let i = 1; i <= 40; i++) penAt('move', x0 + ((x1 - x0) * i) / 40, y0, { altitudeAngle, azimuthAngle });
		penAt('pointerup', x1, y0, { altitudeAngle, azimuthAngle });
		await frame();
		const s = S.notebook.strokes.at(-1);
		return [s.pts[0] / 100, s.pts[1] / 100];
	};
	const flatish = await held(Math.PI / 4, 0);
	window.later(3000);
	const upright = await held(Math.PI / 2, 0);
	o.lean = [Number(((flatish[0] - 40) * L.sx).toFixed(2)), Number(((upright[0] - 40) * L.sx).toFixed(2))]; // want about -2.83, 0
	o.leanAcross = Number(((flatish[1] - 110) * L.sy).toFixed(2)); // want 0
	// the dot under a hovering pencil goes with it
	F.tools.tip = { x: 3, y: -2, lean: 0 };
	const [hx, hy] = at(50, 120);
	document.elementFromPoint(hx, hy).dispatchEvent(new PointerEvent('pointermove', { pointerId: 91, pointerType: 'pen', bubbles: true, clientX: hx, clientY: hy, pressure: 0, buttons: 0 }));
	const d = document.querySelector('.foolscap-hover-dot').getBoundingClientRect();
	o.dot = [Number((d.left + d.width / 2 - hx).toFixed(1)), Number((d.top + d.height / 2 - hy).toFixed(1))]; // want 3, -2
	F.tools.tip = { x: 0, y: 0, lean: 0 }; F.host.toolsChanged();
	return o;
});

// ---- the sheet that sets it
Object.assign(out.tip, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const o = {};
	const { penAt, frame, wait, centre } = window;
	S.showTip(); await frame();
	const pad = document.querySelector('.foolscap-tip-pad'); const test = document.querySelector('.foolscap-tip-test');
	o.squares = [pad.offsetWidth, pad.offsetHeight, test.offsetWidth, test.offsetHeight]; // all the same
	const [px, py] = centre(pad);
	penAt('pointerdown', px, py, { kind: 'touch', id: 95 });
	penAt('move', px - 23, py - 23, { kind: 'touch', id: 95 }, pad);
	penAt('pointerup', px - 23, py - 23, { kind: 'touch', id: 95 }, pad);
	o.dragged = [F.tools.tip.x, F.tools.tip.y]; // up and to the left, in quarters of a px
	o.words = document.querySelector('.foolscap-tip-words').textContent;
	const k = document.querySelector('.foolscap-tip-knob').getBoundingClientRect();
	o.knob = [Math.round(k.left + k.width / 2 - px), Math.round(k.top + k.height / 2 - py)]; // want about -23, -23
	// write in the other square: ink, where the pencil is plus the shift, and then it fades
	const canvas = test.querySelector('canvas');
	const inked = () => { const c = canvas.getContext('2d'); const d = c.getImageData(0, 0, canvas.width, canvas.height).data; let n = 0, sx = 0, sy = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) { n++; sx += ((i - 3) / 4) % canvas.width; sy += Math.floor((i - 3) / 4 / canvas.width); } return n ? [n, sx / n / 2, sy / n / 2] : [0, 0, 0]; };
	const [tx, ty] = centre(test);
	penAt('pointerdown', tx - 30, ty, { id: 96 });
	for (let i = 1; i <= 30; i++) penAt('move', tx - 30 + i * 2, ty, { id: 96 }, test);
	penAt('pointerup', tx + 30, ty, { id: 96 }, test);
	await frame();
	const [n, cx, cy] = inked();
	// the middle of the ink against the middle of what the pencil drew, css px: the shift
	o.testInk = [n > 50, Number((cx - 75).toFixed(1)), Number((cy - 75).toFixed(1))];
	await wait(4300); await frame();
	o.faded = inked()[0]; // want 0
	return o;
}));
await shot('foolscap-tip-sheet.png');
await page.evaluate(() => { const F = window.foolscap; document.querySelector('.foolscap-sheet-done').click(); F.tools.tip = { x: 0, y: 0, lean: 0 }; F.host.toolsChanged(); });

// ---- a favourite in hand offers variants of itself
out.variants = await page.evaluate(async () => {
	const F = window.foolscap; const o = {};
	const { frame } = window;
	const t = F.tools;
	const fav = (pen, color, size, name) => ({ pen, color, state: { ...t.pens[pen], size }, ...(name ? { name } : {}) });
	t.favorites = [fav('fountain', 'navy', 0.5, 'Daily'), fav('ballpoint', 'black', 0.35), fav('calligraphy', 'red', 0.8)];
	t.tool = 'pen'; F.host.toolsChanged();
	const penBtn = document.querySelector('.foolscap-toolbar .foolscap-tool');
	penBtn.click(); await frame();
	const roll = () => document.querySelector('.foolscap-try-roll');
	const row = () => document.querySelector('.foolscap-try');
	o.notForAPenOfYourOwn = roll().hidden && row().hidden; // want true: the pen in hand is not a favourite
	document.querySelector('.foolscap-fav-pen').click(); await frame();
	o.offered = !roll().hidden && row().hidden && roll().getAttribute("aria-label"); // Try a variant of this favorite, and no row under the favourites yet
	const kept = JSON.stringify(t.favorites);
	const names = [];
	for (let i = 0; i < 4; i++) {
		roll().click(); await frame();
		names.push(document.querySelector('.foolscap-try-name').textContent);
	}
	o.names = names;
	o.distinct = new Set(names).size; // want 4
	o.inHand = [t.pen, t.pens[t.pen].size, t.color];
	o.favouritesUntouched = JSON.stringify(t.favorites) === kept; // want true
	o.star = !!document.querySelector('.foolscap-fav-star'); // want true: a variant can be kept
	return o;
});
await shot('foolscap-variant.png');
Object.assign(out.variants, await page.evaluate(async () => {
	const F = window.foolscap; const o = {}; const t = F.tools; const { frame } = window;
	document.querySelector('.foolscap-try-back').click(); await frame();
	o.back = [t.pen, t.pens[t.pen].size, document.querySelector(".foolscap-try-roll").getAttribute("aria-label")]; // fountain, 0.5, Try a variant of this favorite
	// moving a slider ends it: the pen is its owner's own again
	document.querySelector('.foolscap-try-roll').click(); await frame();
	t.pens[t.pen].minWidth = 0.33; F.host.toolsChanged(); await frame();
	o.afterASlider = document.querySelector('.foolscap-try').hidden; // want true
	return o;
}));

// ---- the favourites in a ring round a dot
out.ring = await page.evaluate(async () => {
	const F = window.foolscap; const o = {}; const t = F.tools;
	const { penAt, frame, wait, centre } = window;
	// chosen in the pen's popover
	// The ring holds pens of its own since 0.4.30; here it is given the favourites and a highlighter, as it used to show them.
	t.quick = [...t.favorites.map((f) => ({ kind: 'pen', ...f })), { kind: 'highlighter', size: t.highlighter.size, color: t.highlighter.color }];
	const seg = Array.from(document.querySelectorAll('.foolscap-segment')).find((b) => b.textContent === 'Ring');
	seg.click(); await frame(); await wait(250);
	o.chosen = [t.palette, t.paletteShape, t.ringOpen]; // true, ring, true
	document.querySelector('.foolscap-toolbar .foolscap-tool').click(); await frame();
	const ring = document.querySelector('.foolscap-ring'); const hub = ring.querySelector('.foolscap-ring-hub');
	const items = () => Array.from(ring.querySelectorAll('.foolscap-ring-item:not(.foolscap-quick-add)'));
	o.rowHidden = getComputedStyle(document.querySelector('.foolscap-palette')).display; // none
	o.items = items().length; // three pens and the highlighter
	const root = document.querySelector('.foolscap-root').getBoundingClientRect();
	const whole = () => items().every((b) => { const r = b.getBoundingClientRect(); return r.left >= root.left && r.top >= root.top && r.right <= root.right && r.bottom <= root.bottom; });
	const clock = () => { const [hx, hy] = centre(hub); return items().map((b) => { const [x, y] = centre(b); return Math.round(((Math.atan2(x - hx, hy - y) * 180) / Math.PI + 360) % 360); }); };
	o.clock = clock(); // from twelve, clockwise, with the plus making five places: 0, 72, 144, 216
	o.radius = Math.round(Math.hypot(centre(items()[0])[0] - centre(hub)[0], centre(items()[0])[1] - centre(hub)[1]));
	o.wholeAtTheSide = whole(); // want true: it starts at the right-hand side and has moved in
	// a tap on the dot shuts it and opens it
	const tap = async (id = 97) => { const [x, y] = centre(hub); penAt('pointerdown', x, y, { id }); penAt('pointerup', x, y, { id }, hub); await frame(); await wait(250); };
	const at0 = centre(hub);
	await tap();
	o.shut = [t.ringOpen, items().every((b) => getComputedStyle(b).visibility === 'hidden')]; // false, true
	const at1 = centre(hub);
	o.dotGoesBackToTheSide = Math.round(at1[0] - at0[0]) > 40; // want true
	await tap();
	o.open = [t.ringOpen, items().every((b) => getComputedStyle(b).visibility === 'visible')]; // true, true
	// only the dot drags it
	const drag = async (node, dx, dy, id) => { const [x, y] = centre(node); penAt('pointerdown', x, y, { id }); for (let i = 1; i <= 10; i++) penAt('move', x + (dx * i) / 10, y + (dy * i) / 10, { id }, node); penAt('pointerup', x + dx, y + dy, { id }, node); await frame(); await wait(250); };
	const b0 = centre(hub);
	await drag(items()[2], -200, 60, 98);
	o.notByAPen = Math.hypot(centre(hub)[0] - b0[0], centre(hub)[1] - b0[1]) < 1 && t.ringAt === null; // want true
	await drag(hub, -500, -120, 99);
	const b1 = centre(hub);
	o.byTheDot = [Math.round(b1[0] - b0[0]), Math.round(b1[1] - b0[1]), t.ringAt && t.ringAt.x < 0.6]; // about -500, -120, true
	o.stillOpen = t.ringOpen; // want true: a drag is not a tap
	// a pen in it is taken in hand; the highlighter is the last
	items()[1].click(); await frame();
	o.pen = [t.tool, t.pen, t.color, items()[1].classList.contains('is-active')]; // pen, ballpoint, black, true
	items()[3].click(); await frame();
	o.highlighter = [t.tool, items()[3].classList.contains('is-active')]; // highlighter, true
	items()[0].click(); await frame();
	// the pen writes through the middle of it, between the dot and the pens
	const S = F.surface; const n = S.notebook.strokes.length;
	const [hx, hy] = centre(hub);
	penAt('pointerdown', hx + 28, hy, { id: 100 }); for (let i = 1; i <= 6; i++) penAt('move', hx + 28 + i * 0.5, hy + i, { id: 100 }); penAt('pointerup', hx + 31, hy + 6, { id: 100 });
	o.writesThrough = S.notebook.strokes.length - n; // want 1
	// the dot is faint until it is dragged
	o.dotFaint = getComputedStyle(hub).opacity; // want 0.25
	{ const [x, y] = centre(hub); penAt('pointerdown', x, y, { id: 102 }); penAt('move', x + 30, y, { id: 102 }, hub); await wait(250); o.dotDragged = getComputedStyle(hub).opacity; penAt('pointerup', x + 30, y, { id: 102 }, hub); await frame(); await wait(250); } // want 1
	// taken into a corner, the dot stays in sight and the pens run off the edge
	await drag(hub, 2000, 2000, 101);
	o.wholeInACorner = whole(); // want false
	{ const r = hub.getBoundingClientRect(); o.dotSeenInACorner = r.left >= root.left && r.top >= root.top && r.right <= root.right && r.bottom <= root.bottom; o.dotFromCorner = [Math.round(root.right - centre(hub)[0]), Math.round(root.bottom - centre(hub)[1])]; } // want true, [26, 26]
	o.clockInACorner = clock();
	return o;
});
await page.evaluate(async () => { const F = window.foolscap; F.tools.ringAt = { x: 0.62, y: 0.4 }; F.host.toolsChanged(); await window.wait(300); });
await shot('foolscap-ring.png');

// ---- the place in the notebook, once the view is out of the page
out.place = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const o = {};
	const { frame, wait } = window;
	S.scrollY = 700; await frame(); await wait(50);
	o.there = Math.round(S.scrollY); // 700
	const root = document.querySelector('.foolscap-root'); const home = root.parentElement;
	root.remove();
	o.outOfThePage = Math.round(S.scrollY); // want 700: it used to read 0, and that was what was remembered
	home.appendChild(root);
	return o;
});

console.log(JSON.stringify(out, null, 1));
await browser.close();

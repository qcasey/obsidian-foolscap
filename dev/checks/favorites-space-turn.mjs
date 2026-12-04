// The list of 4 December: favourites that have names, an icon and an order of their own
// (and inks that can be put in order too); the favourites along the top of the page and
// round a pen held still; a selection that turns freely and goes back upright on a double
// tap of its arm; the space tool saying what stops it; the mark round the edge of the view.
// Leaves three pictures: the pen's popover, the row along the top, the fan.
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const { browser, page } = await open('?edge=line');
const out = {};
const shot = async (name) => {
	const file = join(tmpdir(), name);
	writeFileSync(file, await page.screenshot());
	(out.pictures ??= []).push(file);
};

await page.evaluate(() => {
	const sc = document.querySelector('.foolscap-scroller');
	const raw = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
	// a pen at a place in the window; a press goes to whatever is there, the rest to the page, as a captured pointer's would
	window.penAt = (type, x, y, id = 90) => {
		const e = new PointerEvent(type === 'move' ? raw : type, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, pressure: type === 'pointerup' ? 0 : 0.3, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y });
		(type === 'pointerdown' ? (document.elementFromPoint(x, y) ?? sc) : sc).dispatchEvent(e);
		// where raw updates carry the stroke, a plain move still follows each one
		if (type === 'move' && raw !== 'pointermove') sc.dispatchEvent(new PointerEvent('pointermove', { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, pressure: 0.3, buttons: 1, clientX: x, clientY: y }));
	};
	window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
	window.frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	window.at = (x, y) => {
		const c = document.querySelector('.foolscap-column').getBoundingClientRect();
		const L = window.foolscap.surface.layout;
		return [c.left + x * L.sx, c.top + L.toCss(y)];
	};
});

// ---- turning: no settling at upright, a tap does nothing, a double tap puts it back
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
	const { penAt, wait, frame, at } = window;
	await I.play([I.pen(I.gen.arches(60, 60, 6, 5, 4)), I.pen(I.gen.line(60, 64, 95, 70))]);
	F.tools.tool = 'select'; F.host.toolsChanged();
	await I.play([I.pen(I.gen.circle(78, 62, 26))]);
	o.held = S.sel ? S.sel.strokes.length : 0; // want 2
	const was = JSON.stringify(S.sel.strokes.map((s) => s.box));
	const pts0 = S.sel.strokes.map((s) => Array.from(s.pts));
	const arm = () => { const r = document.querySelector('.foolscap-selection-turn').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
	const mid = () => { const b = S.sel.box; return at((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2); };
	const turnBy = async (deg) => {
		const [ax, ay] = arm(); const [cx, cy] = mid(); const r = Math.hypot(ax - cx, ay - cy); const a0 = Math.atan2(ay - cy, ax - cx);
		penAt('pointerdown', ax, ay);
		// out past where it is going and back, as a hand does: a pen that has not left the arm has not turned anything
		for (let i = 1; i <= 14; i++) { const a = a0 + ((deg + (i <= 10 ? 12 * i / 10 : 12 * (14 - i) / 4)) * Math.PI / 180) * Math.min(1, i / 10); penAt('move', cx + r * Math.cos(a), cy + r * Math.sin(a)); }
		const got = S.gesture.aux.turn * 180 / Math.PI;
		const a = a0 + deg * Math.PI / 180; penAt('pointerup', cx + r * Math.cos(a), cy + r * Math.sin(a));
		await frame();
		return +got.toFixed(2);
	};
	o.smallTurnDeg = await turnBy(2); // want 2: it used to settle back to 0 inside 3 degrees
	o.smallTurnMoved = JSON.stringify(S.sel.strokes.map((s) => s.box)) !== was;
	o.secondTurnDeg = await turnBy(31);
	o.turnedSoFarDeg = +(S.sel.turned * 180 / Math.PI).toFixed(1); // want 33
	// one tap on the arm: nothing
	const before = JSON.stringify(S.sel.strokes.map((s) => s.box));
	let [ax, ay] = arm(); penAt('pointerdown', ax, ay); penAt('move', ax + 1, ay + 1); penAt('pointerup', ax + 1, ay + 1); await frame();
	o.tapLeavesIt = JSON.stringify(S.sel.strokes.map((s) => s.box)) === before;
	await wait(600);
	// two taps: upright again, where it was
	for (let k = 0; k < 2; k++) { [ax, ay] = arm(); penAt('pointerdown', ax, ay); penAt('pointerup', ax, ay); await wait(80); }
	await frame();
	o.uprightAgain = S.sel.turned === 0;
	// how far any point is from where it was written, mm
	let worst = 0;
	S.sel.strokes.forEach((s, k) => { for (let i = 0; i + 2 < s.pts.length; i += 3) worst = Math.max(worst, Math.hypot(s.pts[i] - pts0[k][i], s.pts[i + 1] - pts0[k][i + 1]) / 100); });
	o.furthestFromWrittenMm = +worst.toFixed(3); // want a few hundredths: rounding twice
	S.deselect();
	return o;
}));

// ---- the space tool says what stops it
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
	const { penAt, frame, at } = window;
	F.tools.tool = 'pen'; F.host.toolsChanged();
	// two lines 20 mm apart, below the first writing
	await I.play([I.pen(I.gen.arches(40, 100, 6, 5, 3)), I.pen(I.gen.arches(40, 120, 6, 5, 3))]);
	document.querySelector('.foolscap-scroller').scrollTop = 0; await frame();
	F.tools.tool = 'space'; F.host.toolsChanged();
	const label = () => document.querySelector('.foolscap-space-band span').textContent;
	const rings = () => [...document.querySelectorAll('.foolscap-space-stop.is-visible')].length;
	const drag = (y0, y1, end = true) => { const [x, a] = at(150, y0); const [, b] = at(150, y1); penAt('pointerdown', x, a, 80); penAt('move', x, b, 80); const got = [label(), rings()]; const aux = S.gesture?.aux; if (end) penAt('pointerup', x, b, 80); return [got, aux]; };

	// ruled paper, as it comes: a line at a time
	const spacing = S.notebook.page.spacing;
	let [got, aux] = drag(108, 108 - spacing - 1);
	o.ruledOneLine = got; // a line's worth, no rings
	S.undo(); await frame();
	[got, aux] = drag(108, 60);
	o.ruledStopped = got; // as far as whole lines go, and two rings
	o.ruledRoomMm = +aux.room.toFixed(1);
	S.undo(); await frame();

	S.setPage({ ruling: 'blank' }); await frame();
	[got] = drag(108, 105);
	o.blankWithRoom = got; // 3 mm, no rings
	S.undo(); await frame();
	[got, aux] = drag(108, 60, false);
	o.blankStopped = got;
	o.closedByMm = aux.dy; o.roomMm = +aux.room.toFixed(2); // the same, but for the sign
	// the ring round what is below sits where that writing will land
	const ringTops = [...document.querySelectorAll('.foolscap-space-stop.is-visible')].map((r) => Math.round(r.getBoundingClientRect().top));
	const [, landed] = at(150, aux.stops[1].minY + aux.dy - 1);
	o.lowerRingWhereItLands = Math.abs(ringTops[1] - landed) <= 1;
	const [x, yEnd] = at(150, 60); penAt('pointerup', x, yEnd, 80); await frame();
	o.ringsGoneAfter = rings() === 0;
	S.undo(); await frame();
	// with nothing below the pen
	[got] = drag(135, 128);
	o.nothingBelowSays = got;
	S.setPage({ ruling: 'ruled' });
	F.tools.tool = 'pen'; F.host.toolsChanged();
	return o;
}));

// ---- favourites: a name, an icon, an order; inks in an order
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {};
	const { wait, frame } = window;
	const T = F.tools;
	const fav = (pen, color, size) => ({ pen, color, state: { ...T.pens[pen], size } });
	T.favorites = [fav('fountain', 'navy', 0.5), fav('ballpoint', 'red', 0.3), fav('calligraphy', 'green', 1.2)];
	T.customInks = ['#cc6600'];
	T.pen = 'fountain'; T.color = 'navy'; T.pens.fountain.size = 0.5;
	F.host.toolsChanged();
	document.querySelector('.foolscap-tool[aria-label="Pen"]').click(); await frame();
	const favs = () => [...document.querySelectorAll('.foolscap-fav-pen')];
	o.favsShown = favs().length;
	o.eachHasItsPenIcon = favs().every((b) => !!b.querySelector('svg.foolscap-fav-icon'));
	o.iconInItsInk = getComputedStyle(favs()[1].querySelector('svg')).color; // red
	const input = document.querySelector('.foolscap-fav-name');
	o.nameBoxForPenInHand = !!input && !input.closest('[hidden]');
	input.focus(); input.value = 'Daily  notes'; input.dispatchEvent(new Event('input', { bubbles: true }));
	await frame();
	o.named = T.favorites[0].name; // Daily notes
	o.captionShown = favs()[0].querySelector('.foolscap-fav-caption')?.textContent;
	o.typingNotInterrupted = document.activeElement === document.querySelector('.foolscap-fav-name') && document.querySelector('.foolscap-fav-name') === input;
	o.label = favs()[0].getAttribute('aria-label');

	// hold the first favourite and drag it past the third
	const drag = async (from, to, hold = 420) => {
		const held = hold > 300;
		const a = from.getBoundingClientRect(); const b = to.getBoundingClientRect();
		const ev = (type, x, y, target) => target.dispatchEvent(new PointerEvent(type, { pointerId: 61, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
		const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
		ev('pointerdown', x0, y0, from);
		await wait(hold);
		for (let i = 1; i <= 8; i++) ev('pointermove', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, from.parentElement);
		ev('pointerup', x1, y1, from.parentElement);
		// a press that ends where it began is followed by a click; one that slid away unheld is not
		if (held) from.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await frame();
	};
	await drag(favs()[0], favs()[2]);
	o.favOrder = T.favorites.map((f) => f.pen).join(' '); // ballpoint calligraphy fountain
	o.dragDidNotPick = T.pen === 'fountain';
	// a quick drag, not held, moves nothing
	await drag(favs()[0], favs()[2], 30);
	o.quickDragLeavesOrder = T.favorites.map((f) => f.pen).join(' ');

	const inks = () => [...document.querySelectorAll('.foolscap-inks .foolscap-ink:not(.foolscap-ink-add)')];
	o.inksBefore = inks().map((b) => b.getAttribute('aria-label')).join(' ');
	await drag(inks()[7], inks()[0]);
	o.inksAfter = inks().map((b) => b.getAttribute('aria-label')).join(' '); // the orange first
	o.inkOrderKept = T.inkOrder[0];
	o.colourStillNavy = T.color === 'navy';
	return o;
}));
await shot('foolscap-favorites-popover.png');

// ---- along the top of the page
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {}; const T = F.tools; const { frame } = window;
	const bar = document.querySelector('.foolscap-palette');
	o.paletteHiddenUntilAsked = getComputedStyle(bar).display === 'none';
	const box = [...document.querySelectorAll('.foolscap-check')].find((l) => l.textContent.includes('Along the top')).querySelector('input');
	box.click(); await frame();
	o.paletteOn = T.palette && getComputedStyle(bar).display !== 'none';
	const big = () => [...bar.querySelectorAll('.foolscap-fav-big')];
	o.paletteButtons = big().length;
	const r = big()[0].getBoundingClientRect();
	o.tapAreaPx = [Math.round(r.width), Math.round(r.height)];
	o.activeIsPenInHand = big().findIndex((b) => b.classList.contains('is-active')) === T.favorites.findIndex((f) => f.pen === 'fountain');
	T.tool = 'eraser'; F.host.toolsChanged();
	big()[0].click(); await frame();
	o.topTapTakes = [T.tool, T.pen, T.color, T.pens.ballpoint.size].join(' '); // pen ballpoint red 0.3
	o.captions = big().map((b) => b.querySelector('.foolscap-fav-caption').textContent).join(' | ');
	return o;
}));
await shot('foolscap-favorites-top.png');

// ---- round a pen held still
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const o = {}; const T = F.tools; const { penAt, wait, frame, at } = window;
	const n0 = S.notebook.strokes.length;
	const px = () => { const c = document.querySelector('.foolscap-tile'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.reduce((a, v, i) => (a + v * (i % 7 + 1)) % 1000003, 0); };
	const [x, y] = at(150, 30);
	// off: a held pen is only a dot
	penAt('pointerdown', x, y, 91); await wait(700);
	o.offNoFan = !document.querySelector('.foolscap-fan');
	penAt('pointerup', x, y, 91); await frame();
	o.offLeavesDot = S.notebook.strokes.length - n0; // 1
	S.undo(); await frame();
	const clean = px();

	T.hold = 400; F.host.toolsChanged();
	// writing straight off: no fan
	penAt('pointerdown', x, y, 92); for (let i = 1; i <= 20; i++) penAt('move', x + i * 3, y, 92); await wait(500);
	o.writingNoFan = !document.querySelector('.foolscap-fan');
	penAt('pointerup', x + 60, y, 92); await frame();
	o.wroteALine = S.notebook.strokes.length - n0; // 1
	S.undo(); await frame();

	// held: the fan, no dot, the page as it was
	penAt('pointerdown', x, y, 93); penAt('move', x + 1, y + 1, 93); await wait(520);
	const fan = document.querySelector('.foolscap-fan');
	o.heldBringsFan = !!fan;
	o.noStroke = S.notebook.strokes.length === n0 && !S.gesture;
	await frame();
	o.dotTakenOffThePage = px() === clean;
	const spots = [...fan.querySelectorAll('.foolscap-fav-big')].map((b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
	// where each sits round the pen, degrees clockwise from straight up
	o.bearings = spots.map(([sx, sy]) => Math.round(((Math.atan2(sx - x, y - sy) * 180) / Math.PI + 360) % 360)).join(' '); // 320 20 80 for three
	o.allInView = spots.every(([sx, sy]) => sx > 30 && sy > 30 && sx < innerWidth - 30 && sy < innerHeight - 30);
	window.fanSpots = spots;
	return o;
}));
await shot('foolscap-favorites-fan.png');
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const o = {}; const T = F.tools; const { penAt, wait, frame, at } = window;
	const n0 = S.notebook.strokes.length;
	const [sx, sy] = window.fanSpots[2];
	penAt('move', sx - 5, sy + 4, 93);
	o.litUnderPen = [...document.querySelectorAll('.foolscap-fan .foolscap-fav-big')].findIndex((b) => b.classList.contains('is-active')); // 2
	penAt('pointerup', sx - 5, sy + 4, 93); await frame();
	o.liftTakes = [T.pen, T.color].join(' ') + (T.favorites[2].name ? ` (${T.favorites[2].name})` : '');
	o.fanGone = !document.querySelector('.foolscap-fan');

	// lifted where it stood: the fan waits; a tap beside it puts it away and writes nothing
	const [x, y] = at(150, 30);
	penAt('pointerdown', x, y, 94); await wait(520); penAt('pointerup', x, y, 94); await frame();
	o.waitsAfterLift = !!document.querySelector('.foolscap-fan');
	penAt('pointerdown', x + 200, y + 200, 95); penAt('pointerup', x + 200, y + 200, 95); await frame();
	o.tapBesidePutsAway = !document.querySelector('.foolscap-fan');
	o.tapWroteNothing = S.notebook.strokes.length === n0;
	// and a tap on one takes it
	penAt('pointerdown', x, y, 96); await wait(520); penAt('pointerup', x, y, 96); await frame();
	document.querySelectorAll('.foolscap-fan .foolscap-fav-big')[0].click(); await frame();
	o.fanTapTakes = T.pen;

	// near the corner of the view the fan is moved in
	const r = document.querySelector('.foolscap-scroller').getBoundingClientRect();
	const [cx] = at(205, 5); const cy = r.top + 12;
	penAt('pointerdown', cx, cy, 97); await wait(520);
	const spots = [...document.querySelectorAll('.foolscap-fan .foolscap-fav-big')].map((b) => b.getBoundingClientRect());
	o.cornerFanInView = spots.length === 3 && spots.every((b) => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight);
	penAt('pointerup', cx, cy, 97); await frame();
	document.querySelector('.foolscap-fan')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 5, clientY: 400 }));

	// ---- the mark round the edge
	const root = document.querySelector('.foolscap-root');
	o.edge = root.dataset.edge;
	o.edgeDrawn = getComputedStyle(root, '::after').boxShadow.includes('inset');
	o.edgeLetsThePenThrough = getComputedStyle(root, '::after').pointerEvents === 'none';
	return o;
}));

console.log(JSON.stringify(out, null, 1));
await browser.close();

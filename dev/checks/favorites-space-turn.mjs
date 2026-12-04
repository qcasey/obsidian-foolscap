// The lists of 4 December: favourites that have an icon and an order of their own (and inks
// that can be put in order too), and a name and a way out when one is held; the favourites
// floating over the page, shown by a button in the toolbar, dragged about and hidden; a pen
// held still dimming the screen; a selection that turns freely, whose arm goes round with it,
// and goes back upright on a double tap of the arm; the space tool saying what stops it; the
// mark round the edge of the view, set from the Page popover.
// Leaves three pictures: the pen's popover with a held favourite's menu, the floating row, a turned selection.
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const { browser, page } = await open('');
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
	// the arm has gone round with the ink: where it stands from the middle of the frame, degrees clockwise from straight up
	const bearing = () => { const [x, y] = arm(); const [cx, cy] = mid(); return +(Math.atan2(x - cx, cy - y) * 180 / Math.PI).toFixed(1); };
	o.armBearingDeg = bearing(); // want 33
	o.armWhereThePenFindsIt = (() => { const a = S.armAt(S.sel); const [x, y] = at(a.x, a.y); const [kx, ky] = arm(); return Math.hypot(x - kx, y - ky) < 1.5; })();
	// one tap on the arm: nothing
	const before = JSON.stringify(S.sel.strokes.map((s) => s.box));
	let [ax, ay] = arm(); penAt('pointerdown', ax, ay); penAt('move', ax + 1, ay + 1); penAt('pointerup', ax + 1, ay + 1); await frame();
	o.tapLeavesIt = JSON.stringify(S.sel.strokes.map((s) => s.box)) === before;
	await wait(600);
	// two taps: upright again, where it was
	for (let k = 0; k < 2; k++) { [ax, ay] = arm(); penAt('pointerdown', ax, ay); penAt('pointerup', ax, ay); await wait(80); }
	await frame();
	o.uprightAgain = S.sel.turned === 0;
	o.armBackOnTop = bearing(); // 0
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

// ---- favourites: an icon, an order; held, a name and a way out; inks in an order
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {};
	const { wait, frame } = window;
	const T = F.tools;
	const fav = (pen, color, size) => ({ pen, color, state: { ...T.pens[pen], size } });
	T.favorites = [fav('fountain', 'navy', 0.5), fav('ballpoint', 'red', 0.3), fav('calligraphy', 'green', 1.2), fav('ballpoint', 'ink', 0.7)];
	T.customInks = ['#cc6600'];
	T.pen = 'fountain'; T.color = 'navy'; T.pens.fountain.size = 0.5;
	F.host.toolsChanged();
	document.querySelector('.foolscap-tool[aria-label="Pen"]').click(); await frame();
	const favs = () => [...document.querySelectorAll('.foolscap-fav-pen')];
	o.favsShown = favs().length; // 4
	o.eachHasItsPenIcon = favs().every((b) => !!b.querySelector('svg.foolscap-fav-icon'));
	o.iconInItsInk = getComputedStyle(favs()[1].querySelector('svg')).color; // red
	o.noNameBoxUntilHeld = !document.querySelector('.foolscap-fav-name');

	// a press on one thing, taken to another (or let go where it was)
	const drag = async (from, to, hold = 420) => {
		const held = hold > 300;
		const a = from.getBoundingClientRect(); const b = to.getBoundingClientRect();
		const ev = (type, x, y, target) => target.dispatchEvent(new PointerEvent(type, { pointerId: 61, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
		const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
		ev('pointerdown', x0, y0, from);
		await wait(hold);
		if (from !== to) for (let i = 1; i <= 8; i++) ev('pointermove', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, from.parentElement);
		ev('pointerup', x1, y1, from.parentElement);
		// a press that ends where it began is followed by a click; one that slid away unheld is not
		if (held || from === to) from.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await frame();
	};
	// held and let go: its menu, and the pen in hand is not changed
	await drag(favs()[3], favs()[3]);
	const menu = () => document.querySelector('.foolscap-fav-menu');
	o.heldOpensMenu = !!menu();
	o.heldDidNotPick = T.pen === 'fountain';
	const pop = document.querySelector('.foolscap-popover').getBoundingClientRect(); const mr = menu().getBoundingClientRect(); const fr = favs()[3].getBoundingClientRect();
	o.menuUnderItInsidePopover = mr.top >= fr.bottom && mr.left >= pop.left && mr.right <= pop.right;
	menu().querySelector('.foolscap-fav-remove').click(); await frame();
	o.removed = T.favorites.length === 3 && favs().length === 3 && !menu();
	// held again: a name
	await drag(favs()[0], favs()[0]);
	const input = document.querySelector('.foolscap-fav-menu .foolscap-fav-name');
	input.focus(); input.value = 'Daily  notes'; input.dispatchEvent(new Event('input', { bubbles: true }));
	await frame();
	o.named = T.favorites[0].name; // Daily notes
	o.captionShown = favs()[0].querySelector('.foolscap-fav-caption')?.textContent;
	o.typingNotInterrupted = document.activeElement === input && input.isConnected;
	o.label = favs()[0].getAttribute('aria-label');
	return o;
}));
await shot('foolscap-favorites-popover.png');
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {};
	const { wait, frame } = window;
	const T = F.tools;
	const favs = () => [...document.querySelectorAll('.foolscap-fav-pen')];
	const drag = async (from, to, hold = 420) => {
		const held = hold > 300;
		const a = from.getBoundingClientRect(); const b = to.getBoundingClientRect();
		const ev = (type, x, y, target) => target.dispatchEvent(new PointerEvent(type, { pointerId: 61, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
		const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
		ev('pointerdown', x0, y0, from);
		await wait(hold);
		for (let i = 1; i <= 8; i++) ev('pointermove', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, from.parentElement);
		ev('pointerup', x1, y1, from.parentElement);
		if (held) from.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await frame();
	};
	// a press elsewhere puts the menu away
	document.querySelector('.foolscap-popover-title').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	o.pressElsewherePutsMenuAway = !document.querySelector('.foolscap-fav-menu');
	// a plain tap still takes the pen
	favs()[1].click(); await frame();
	o.tapTakes = T.pen; // ballpoint
	favs()[0].click(); await frame();

	// hold the first favourite and drag it past the third
	await drag(favs()[0], favs()[2]);
	o.favOrder = T.favorites.map((f) => f.pen).join(' '); // ballpoint calligraphy fountain
	o.dragDidNotPick = T.pen === 'fountain';
	o.dragOpensNoMenu = !document.querySelector('.foolscap-fav-menu');
	// a quick drag, not held, moves nothing
	await drag(favs()[0], favs()[2], 30);
	o.quickDragLeavesOrder = T.favorites.map((f) => f.pen).join(' ');

	const inks = () => [...document.querySelectorAll('.foolscap-inks .foolscap-ink:not(.foolscap-ink-add)')];
	o.inksBefore = inks().map((b) => b.getAttribute('aria-label')).join(' ');
	await drag(inks()[7], inks()[0]);
	o.inksAfter = inks().map((b) => b.getAttribute('aria-label')).join(' '); // the orange first
	o.inkOrderKept = T.inkOrder[0];
	o.colourStillNavy = T.color === 'navy';
	o.noSwitchesLeftInPenPopover = !document.querySelector('.foolscap-popover .foolscap-check');
	return o;
}));

// ---- floating over the page
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {}; const T = F.tools; const { frame, wait } = window;
	const bar = document.querySelector('.foolscap-palette');
	const labels = [...document.querySelectorAll('.foolscap-toolbar .foolscap-tool')].map((b) => b.getAttribute('aria-label'));
	o.inkButtonGone = !labels.includes('Ink') && !document.querySelector('.foolscap-ink-dot');
	const btn = document.querySelector('.foolscap-tool[aria-label="Favorite pens"]');
	o.paletteHiddenUntilAsked = getComputedStyle(bar).display === 'none' && !btn.classList.contains('is-on');
	btn.click(); await frame();
	o.paletteOn = T.palette && getComputedStyle(bar).display !== 'none' && btn.classList.contains('is-on');
	const big = () => [...bar.querySelectorAll('.foolscap-fav-big')];
	o.paletteButtons = big().length;
	const r = big()[0].getBoundingClientRect();
	o.tapAreaPx = [Math.round(r.width), Math.round(r.height)];
	o.activeIsPenInHand = big().findIndex((b) => b.classList.contains('is-active')) === T.favorites.findIndex((f) => f.pen === 'fountain');
	T.tool = 'eraser'; F.host.toolsChanged();
	big()[0].click(); await frame();
	o.topTapTakes = [T.tool, T.pen, T.color, T.pens.ballpoint.size].join(' '); // pen ballpoint red 0.3
	o.captions = big().map((b) => b.querySelector('.foolscap-fav-caption').textContent).join(' | ');
	const b0 = bar.getBoundingClientRect();
	o.startsTopMiddle = Math.abs(b0.left + b0.width / 2 - innerWidth / 2) < 2 && b0.top < 20;

	// dragged by a favourite in it: it goes with the pen, picks nothing, and keeps its place
	const ev = (type, x, y, target, id = 71) => target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
	const c = big()[2].getBoundingClientRect(); const x0 = c.left + c.width / 2, y0 = c.top + c.height / 2;
	ev('pointerdown', x0, y0, big()[2]);
	for (let i = 1; i <= 10; i++) ev('pointermove', x0 - 20 * i, y0 + 30 * i, bar);
	ev('pointerup', x0 - 200, y0 + 300, bar);
	big()[2].dispatchEvent(new MouseEvent('click', { bubbles: true })); await frame();
	const b1 = bar.getBoundingClientRect();
	o.draggedByPx = [Math.round(b1.left - b0.left), Math.round(b1.top - b0.top)]; // -200 300
	o.dragPickedNothing = T.pen === 'ballpoint';
	o.placeKept = T.paletteAt; // somewhere left of middle, part way down
	// off the corner: it stops inside the view
	ev('pointerdown', b1.left + 10, b1.top + 10, bar, 72);
	ev('pointermove', 3000, 3000, bar, 72); ev('pointerup', 3000, 3000, bar, 72); await frame();
	const b2 = bar.getBoundingClientRect(); const rt = document.querySelector('.foolscap-root').getBoundingClientRect();
	o.heldInsideView = Math.round(rt.right - b2.right) === 8 && Math.round(rt.bottom - b2.bottom) === 8 && T.paletteAt.x === 1 && T.paletteAt.y === 1;
	// and it is still there when the row is put away and brought back
	btn.click(); await frame(); btn.click(); await frame();
	const b3 = bar.getBoundingClientRect();
	o.sameplaceWhenShownAgain = Math.abs(b3.left - b2.left) < 1 && Math.abs(b3.top - b2.top) < 1;
	T.paletteAt = { x: 0.3, y: 0.2 }; F.host.toolsChanged(); await frame();
	return o;
}));
await shot('foolscap-favorites-floating.png');
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const o = {}; const T = F.tools; const { frame, wait } = window;
	const bar = document.querySelector('.foolscap-palette');
	const big = () => [...bar.querySelectorAll('.foolscap-fav-big')];
	const close = bar.querySelector('.foolscap-palette-close');
	const ev = (type, x, y, target, id = 73) => target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
	o.noCloseUntilHeld = getComputedStyle(close).display === 'none';
	// held still: the button that hides it, and the favourite under the pen is not taken
	T.pen = 'fountain'; T.color = 'navy'; F.host.toolsChanged();
	const c = big()[0].getBoundingClientRect(); const x = c.left + c.width / 2, y = c.top + c.height / 2;
	ev('pointerdown', x, y, big()[0]); ev('pointermove', x + 2, y + 1, bar); await wait(560);
	o.heldShowsClose = getComputedStyle(close).display !== 'none';
	ev('pointerup', x + 2, y + 1, bar); big()[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); await frame();
	o.holdPickedNothing = T.pen === 'fountain';
	// a press on the page puts the button away again
	document.querySelector('.foolscap-scroller').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 74 }));
	document.querySelector('.foolscap-scroller').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', pointerId: 74 }));
	o.pressElsewherePutsCloseAway = getComputedStyle(close).display === 'none';
	ev('pointerdown', x, y, big()[0], 75); await wait(560); ev('pointerup', x, y, bar, 75); big()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
	close.click(); await frame();
	o.closeHides = !T.palette && getComputedStyle(bar).display === 'none' && !document.querySelector('.foolscap-tool[aria-label="Favorite pens"]').classList.contains('is-on');
	// with no favourites it says how to get one
	const kept = T.favorites; T.favorites = []; T.palette = true; F.host.toolsChanged(); await frame();
	o.emptySays = bar.querySelector('.foolscap-palette-none')?.textContent.slice(0, 22);
	T.favorites = kept; T.palette = false; F.host.toolsChanged(); await frame();
	return o;
}));

// ---- a pen held still dims the screen; the edge; both set from the Page popover
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const o = {}; const T = F.tools; const { penAt, wait, frame, at } = window;
	const n0 = S.notebook.strokes.length;
	const px = () => { const c = document.querySelector('.foolscap-tile'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.reduce((a, v, i) => (a + v * (i % 7 + 1)) % 1000003, 0); };
	const [x, y] = at(150, 30);
	const cover = () => document.querySelector('.foolscap-dim');
	// off: a held pen is only a dot
	penAt('pointerdown', x, y, 91); await wait(700);
	o.offNoDim = !cover();
	penAt('pointerup', x, y, 91); await frame();
	o.offLeavesDot = S.notebook.strokes.length - n0; // 1
	S.undo(); await frame();
	const clean = px();

	// the Page popover has the switch, and the edge
	document.querySelector('.foolscap-tool[aria-label="Page"]').click(); await frame();
	const pop = () => document.querySelector('.foolscap-popover');
	const root = document.querySelector('.foolscap-root');
	o.edgeOffAtFirst = root.dataset.edge; // off
	[...pop().querySelectorAll('.foolscap-segmented > *')].find((b) => b.textContent === 'Thin line').click(); await frame();
	o.edge = [T.edge, root.dataset.edge].join(' '); // line line
	o.edgeDrawn = getComputedStyle(root, '::after').boxShadow.includes('inset');
	o.edgeLetsThePenThrough = getComputedStyle(root, '::after').pointerEvents === 'none';
	const box = () => [...pop().querySelectorAll('.foolscap-check')].find((l) => l.textContent.includes('dim the screen')).querySelector('input');
	o.noSliderUntilAsked = ![...pop().querySelectorAll('*')].some((n) => n.textContent === 'Held for');
	box().click(); await frame();
	o.dimHoldSet = T.dimHold; // 700
	o.sliderComes = [...pop().querySelectorAll('*')].some((n) => n.textContent === 'Held for');
	document.querySelector('.foolscap-tool[aria-label="Page"]').click(); await frame();
	T.dimHold = 400; F.host.toolsChanged();

	// writing straight off: nothing
	penAt('pointerdown', x, y, 92); for (let i = 1; i <= 20; i++) penAt('move', x + i * 3, y, 92); await wait(500);
	o.writingNoDim = !cover();
	penAt('pointerup', x + 60, y, 92); await frame();
	o.wroteALine = S.notebook.strokes.length - n0; // 1
	S.undo(); await frame();

	// held: dark, no dot, the page as it was
	penAt('pointerdown', x, y, 93); penAt('move', x + 1, y + 1, 93); await wait(520);
	o.heldDims = !!cover() && S.dimmed;
	o.noStroke = S.notebook.strokes.length === n0 && !S.gesture;
	// the pen that was down lifts, onto the cover as it would once the page has let go of it: still dark
	cover().dispatchEvent(new PointerEvent('pointerup', { pointerId: 93, pointerType: 'pen', bubbles: true, cancelable: true, clientX: x, clientY: y }));
	o.liftingThePenKeepsItDark = !!cover();
	// a tap brings the page back
	cover().dispatchEvent(new PointerEvent('pointerdown', { pointerId: 94, pointerType: 'touch', bubbles: true, cancelable: true }));
	cover().dispatchEvent(new PointerEvent('pointerup', { pointerId: 94, pointerType: 'touch', bubbles: true, cancelable: true }));
	await frame();
	o.tapBringsPageBack = !cover() && !S.dimmed;
	o.dotTakenOffThePage = px() === clean && S.notebook.strokes.length === n0;
	// not with the lasso
	T.tool = 'select'; F.host.toolsChanged();
	penAt('pointerdown', x, y, 95); await wait(520);
	o.lassoHeldNoDim = !cover();
	penAt('pointerup', x, y, 95); await frame();
	return o;
}));

// ---- a picture of the arm gone round with the ink
Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {}; const { frame } = window;
	S.deselect();
	await I.play([I.pen(I.gen.circle(78, 62, 26))]);
	S.rotateSelection((125 * Math.PI) / 180); await frame();
	const a = S.armAt(S.sel); const b = S.sel.box;
	o.armLowerRightAt125 = a.x > (b.minX + b.maxX) / 2 && a.y > (b.minY + b.maxY) / 2;
	return o;
}));
await shot('foolscap-turned-arm.png');

console.log(JSON.stringify(out, null, 1));
await browser.close();

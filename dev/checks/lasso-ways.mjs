// The lasso beyond a closed loop: a [ takes the lines beside it, a finger moves what is held (and
// scrolls anywhere else), a selection held at the edge of the view carries the page along, and the
// buttons include one to let go. Full screen too, since it lives in the same toolbar.
import { open } from './lib.mjs';
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const out = {};
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	// three lines of "writing" at y = 40, 48, 56 mm, and one far down the page
	for (const y of [40, 48, 56, 300]) await I.play([I.pen(I.gen.arches(40, y, 6, 4, 3)), I.pen(I.gen.arches(110, y, 6, 4, 3))]);
	const n0 = S.notebook.strokes.length;
	const sc = document.querySelector('.foolscap-scroller'); sc.scrollTop = 0; await frame();
	F.tools.tool = 'select'; F.host.toolsChanged();
	const held = () => (S.sel ? S.sel.strokes.length : 0);

	// [ beside the first two lines
	const bracket = [...I.gen.line(34, 35, 30, 35, 6), ...I.gen.line(30, 35, 30, 50, 20), ...I.gen.line(30, 50, 34, 50, 6)];
	await I.play([I.pen(bracket)]);
	out.bracketHolds = held(); // want 4: both strokes of lines one and two
	out.bracketLeftLine3 = S.sel ? S.sel.strokes.every((s) => s.box.maxY < 53) : null;
	out.letGoButton = !!document.querySelector('.foolscap-action[aria-label="Let go"]');
	out.strokesUnchanged = S.notebook.strokes.length === n0;

	// a finger on the selection moves it; the page does not scroll
	const L = S.layout; const col = () => document.querySelector('.foolscap-column').getBoundingClientRect();
	const before = S.sel.strokes[0].box.minX;
	const finger = async (x0, y0, x1, y1) => {
		const c = col(); const pt = (x, y) => ({ clientX: c.left + x * L.sx, clientY: c.top + L.toCss(y) });
		const fire = (type, p) => { const e = new PointerEvent(type, { pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, width: 20, height: 20, buttons: type === 'pointerup' ? 0 : 1, ...p }); (document.elementFromPoint(p.clientX, p.clientY) ?? sc).dispatchEvent(e); };
		fire('pointerdown', pt(x0, y0));
		for (let i = 1; i <= 10; i++) { const c2 = col(); const u = i / 10; sc.dispatchEvent(new PointerEvent('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', { pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, buttons: 1, width: 20, height: 20, clientX: c2.left + (x0 + (x1 - x0) * u) * L.sx, clientY: c2.top + L.toCss(y0 + (y1 - y0) * u) })); }
		const c3 = col(); sc.dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: c3.left + x1 * L.sx, clientY: c3.top + L.toCss(y1) }));
		await frame();
	};
	await wait(450); // a finger straight after the pen is taken for a resting hand
	await finger(80, 44, 95, 44);
	out.fingerMovedMm = +(S.sel.strokes[0].box.minX - before).toFixed(1); // want 15
	out.stillHeld = held();
	// a finger off the selection starts no move
	const b2 = S.sel.strokes[0].box.minX;
	await finger(80, 120, 95, 120);
	out.fingerElsewhereMovedMm = +(S.sel.strokes[0].box.minX - b2).toFixed(1); // want 0

	// held at the foot of the view with the pen, the page comes along
	const top0 = sc.scrollTop; const y0 = S.sel.strokes[0].box.minY;
	const c = col(); const view = sc.getBoundingClientRect();
	const sx = c.left + 100 * L.sx; const sy = c.top + L.toCss(44);
	const pen = (type, x, y) => (type === 'pointerdown' ? document.elementFromPoint(x, y) ?? sc : sc).dispatchEvent(new PointerEvent(type, { pointerId: 78, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, pressure: 0.3, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
	pen('pointerdown', sx, sy);
	for (let i = 1; i <= 8; i++) pen('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', sx, sy + ((view.bottom - 10 - sy) * i) / 8);
	await wait(700);
	out.pageCarriedPx = Math.round(sc.scrollTop - top0); // want well above 0
	pen('pointerup', sx, view.bottom - 10);
	await frame();
	out.carriedInkMm = +(S.sel.strokes[0].box.minY - y0).toFixed(0); // want about the screen travel plus the scroll
	const stop = sc.scrollTop; await wait(200);
	out.pageStopsOnLift = sc.scrollTop === stop;

	document.querySelector('.foolscap-action[aria-label="Let go"]').click();
	out.letGo = held() === 0;

	// full screen: the button, the corner way back
	const fullBtn = document.querySelector('.foolscap-tool[aria-label="Full screen"]');
	fullBtn.click();
	out.fullOn = document.body.classList.contains('foolscap-full') && getComputedStyle(document.querySelector('.foolscap-leave-full')).display !== 'none';
	document.querySelector('.foolscap-leave-full').click();
	out.fullOff = !document.body.classList.contains('foolscap-full') && getComputedStyle(document.querySelector('.foolscap-leave-full')).display === 'none';
	return out;
});
console.log(JSON.stringify(r, null, 1));
await browser.close();

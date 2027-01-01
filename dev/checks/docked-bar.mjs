// The toolbar at each edge of the view: joined to the edge, with a curve running it in at each
// end, and slid along the edge by a press held still. Leaves a picture of each edge to look at.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const out = {};
for (const side of ['left', 'right', 'top', 'bottom']) {
	const { browser, page } = await open(`?toolbar=${side}`);
	const o = (out[side] = {});
	const rects = () => page.evaluate(() => {
		const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) }; };
		return { root: r('.foolscap-root'), dock: r('.foolscap-dock'), tool: document.querySelector('.foolscap-root').dataset.toolbar };
	});
	let g = await rects();
	const upright = side === 'left' || side === 'right';
	// Against its edge, with no gap, and in the middle of it to begin with.
	o.atEdge = { left: g.dock.l === g.root.l, right: g.dock.r === g.root.r, top: g.dock.t === g.root.t, bottom: g.dock.b === g.root.b }[side];
	const mid = (d, r) => (upright ? (d.t + d.b) / 2 - (r.t + r.b) / 2 : (d.l + d.r) / 2 - (r.l + r.r) / 2);
	o.startsInMiddle = Math.abs(mid(g.dock, g.root)) <= 1;
	await page.screenshot({ path: join(process.env.OUT || tmpdir(), `docked-${side}.png`) });

	const cx = (g.dock.l + g.dock.r) / 2, cy = (g.dock.t + g.dock.b) / 2;
	const tool = () => page.evaluate(() => window.foolscap.tools.tool);
	const before = await tool();
	// A quick drag is not a slide: the bar stays.
	await page.mouse.move(cx, cy); await page.mouse.down();
	await page.mouse.move(cx + (upright ? 0 : -120), cy + (upright ? -120 : 0), { steps: 6 });
	await page.mouse.up();
	o.quickDragLeavesIt = JSON.stringify((await rects()).dock) === JSON.stringify(g.dock);
	// Held still, then dragged: it slides along the edge, stays against it, and no button is pressed by letting go.
	await page.mouse.move(cx, cy); await page.mouse.down();
	await page.waitForTimeout(450);
	o.liftedWhenHeld = await page.evaluate(() => document.querySelector('.foolscap-dock').classList.contains('is-held'));
	await page.mouse.move(cx + (upright ? 90 : -160), cy + (upright ? -110 : 70), { steps: 8 });
	const held = await rects();
	await page.mouse.up();
	await page.waitForTimeout(50);
	const after = await rects();
	o.slidPx = upright ? after.dock.t - g.dock.t : after.dock.l - g.dock.l; // want -110 upright, -160 lying down
	o.stayedAtEdge = upright ? after.dock.l === g.dock.l && after.dock.r === g.dock.r : after.dock.t === g.dock.t && after.dock.b === g.dock.b;
	o.staysWhereLetGo = JSON.stringify(held.dock) === JSON.stringify(after.dock);
	o.noButtonPressed = (await tool()) === before && !(await page.evaluate(() => !!document.querySelector('.foolscap-popover')));
	o.kept = await page.evaluate((s) => window.foolscap.tools.barAt[s], side);
	await page.screenshot({ path: join(process.env.OUT || tmpdir(), `docked-${side}-slid.png`) });
	// Dragged far past the end of the edge, it stops with its curve still inside the view.
	const c2x = (after.dock.l + after.dock.r) / 2, c2y = (after.dock.t + after.dock.b) / 2;
	await page.mouse.move(c2x, c2y); await page.mouse.down(); await page.waitForTimeout(450);
	await page.mouse.move(c2x + (upright ? 0 : -2000), c2y + (upright ? -2000 : 0), { steps: 5 });
	await page.mouse.up(); await page.waitForTimeout(50);
	g = await rects();
	o.stopsShortOfTheEndPx = upright ? g.dock.t - g.root.t : g.dock.l - g.root.l; // want 12
	// A button still works, and so does a tool's popover.
	await page.click('.foolscap-toolbar [aria-label="Eraser"]');
	o.buttonStillWorks = (await tool()) === 'eraser';
	await page.click('.foolscap-toolbar [aria-label="Eraser"]');
	o.popoverInView = await page.evaluate(() => {
		const p = document.querySelector('.foolscap-popover')?.getBoundingClientRect(); const r = document.querySelector('.foolscap-root').getBoundingClientRect();
		const d = document.querySelector('.foolscap-dock').getBoundingClientRect();
		if (!p) return false;
		const apart = p.right <= d.left || p.left >= d.right || p.bottom <= d.top || p.top >= d.bottom;
		return apart && p.left >= r.left && p.right <= r.right && p.top >= r.top && p.bottom <= r.bottom;
	});
	await browser.close();
}
// With the overview open, a bar at the right stands against the overview, and one along the top keeps off it.
{
	const { browser, page } = await open('?toolbar=right');
	out.withOverview = await page.evaluate(async () => {
		window.foolscap.tools.overview = true; window.foolscap.host.toolsChanged();
		await new Promise((r) => setTimeout(r, 300));
		const d = document.querySelector('.foolscap-dock').getBoundingClientRect(); const v = document.querySelector('.foolscap-overview').getBoundingClientRect();
		return { rightBarMeetsOverview: Math.abs(d.right - v.left) <= 1 };
	});
	await page.screenshot({ path: join(process.env.OUT || tmpdir(), 'docked-right-overview.png') });
	await browser.close();
}
// Held and carried to another edge, it stands there: left to top, top to right, and a drag called off goes back.
{
	const { browser, page } = await open('?toolbar=left');
	const o = (out.edgeToEdge = {});
	const state = () => page.evaluate(() => {
		const d = document.querySelector('.foolscap-dock'); const b = d.getBoundingClientRect(); const r = document.querySelector('.foolscap-root').getBoundingClientRect();
		return { side: d.dataset.side, setting: window.foolscap.host.toolbar().place, at: window.foolscap.tools.barAt[d.dataset.side], l: Math.round(b.left - r.left), t: Math.round(b.top - r.top), r: Math.round(r.right - b.right), b: Math.round(r.bottom - b.bottom), cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 };
	});
	const carry = async (x, y, letGo = true) => {
		const s = await state();
		await page.mouse.move(s.cx, s.cy); await page.mouse.down(); await page.waitForTimeout(450);
		await page.mouse.move(x, y, { steps: 10 });
		const mid = await state();
		if (letGo) await page.mouse.up();
		else await page.evaluate(() => document.querySelector('.foolscap-dock').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
		await page.waitForTimeout(80);
		if (!letGo) await page.mouse.up();
		return { mid, end: await state() };
	};
	// Along its own edge into the top corner: still the left's.
	let c = await carry(30, 5);
	o.cornerKeepsEdge = c.end.side === 'left' && c.end.setting === 'left';
	// Out to the top, a third of the way across.
	c = await carry(400, 40);
	o.leftToTop = { whileHeld: c.mid.side, side: c.end.side, setting: c.end.setting, againstTop: c.end.t === 0, underThePointer: Math.abs(c.end.cx - 400) < 2, at: +c.end.at.toFixed(3) };
	await page.screenshot({ path: join(process.env.OUT || tmpdir(), 'docked-left-to-top.png') });
	c = await carry(1150, 500);
	o.topToRight = { side: c.end.side, setting: c.end.setting, againstRight: c.end.r === 0, underThePointer: Math.abs(c.end.cy - 500) < 2 };
	// Called off on its way to the bottom: back at the right, where it was.
	const before = c.end;
	c = await carry(600, 800, false);
	o.calledOff = { whileHeld: c.mid.side, side: c.end.side, setting: c.end.setting, whereItWas: c.end.t === before.t && c.end.r === before.r };
	await page.click('.foolscap-toolbar [aria-label="Eraser"]');
	o.buttonStillWorks = (await page.evaluate(() => window.foolscap.tools.tool)) === 'eraser';
	await browser.close();
}
// Where the settings ask (`?fade=40`, percent), a bar left alone goes faint, comes back at a touch, and stays in full while a popover is open from it.
{
	const { browser, page } = await open('?toolbar=left&fade=40');
	const o = (out.fade = {});
	const seen = () => page.evaluate(() => { const d = document.querySelector('.foolscap-dock'); return { idle: d.classList.contains('is-idle'), opacity: +(+getComputedStyle(d).opacity).toFixed(2) }; });
	o.fullToBeginWith = (await seen()).idle === false;
	await page.mouse.move(600, 400);
	await page.waitForTimeout(5200);
	o.leftAlone = await seen(); // want idle, opacity 0.4
	await page.screenshot({ path: join(process.env.OUT || tmpdir(), 'docked-faint.png') });
	// A press on a faint button does what the button does, and the bar is back.
	await page.click('.foolscap-toolbar [aria-label="Eraser"]');
	await page.waitForTimeout(400);
	o.pressedWhileFaint = { worked: (await page.evaluate(() => window.foolscap.tools.tool)) === 'eraser', ...(await seen()) };
	// With its popover open it stays.
	await page.click('.foolscap-toolbar [aria-label="Eraser"]');
	await page.mouse.move(600, 400);
	await page.waitForTimeout(4600);
	o.staysWithPopoverOpen = (await seen()).idle === false && (await page.evaluate(() => !!document.querySelector('.foolscap-popover')));
	await browser.close();
	// At 100 it never goes faint.
	const plain = await open('?toolbar=left&fade=100');
	await plain.page.mouse.move(600, 400);
	await plain.page.waitForTimeout(4600);
	o.neverWithoutTheSetting = await plain.page.evaluate(() => !document.querySelector('.foolscap-dock').classList.contains('is-idle'));
	await plain.browser.close();
}
console.log(JSON.stringify(out, null, 1));

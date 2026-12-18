// The pens over the page, 18 December: the row and the ring hold a list of their own, empty
// to begin with, whatever favourites there are. A faint plus adds the pen or highlighter in
// hand as it is (a pen with its ink and settings, a highlighter with its size and colour),
// not twice. A tap takes one in hand. Held, each shows a cross, and a tap then takes it away.
// Leaves two pictures.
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
	window.frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
	window.press = (type, node, id, dx = 0) => {
		const r = node.getBoundingClientRect();
		node.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2 }));
	};
	// held still for longer than it takes, then let go, with the click a browser would send after
	window.holdOn = async (node, id) => {
		window.press('pointerdown', node, id);
		await window.wait(560);
		window.press('pointerup', node, id);
		node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await window.frame();
	};
});

for (const shape of ['row', 'ring']) {
	out[shape] = await page.evaluate(async (shape) => {
		const F = window.foolscap; const t = F.tools; const o = {}; const { frame, holdOn } = window;
		const set = async (fn) => { fn(); F.host.toolsChanged(); await frame(); };
		// favourites there may be; over the page there is nothing yet
		await set(() => {
			t.favorites = [{ pen: 'fountain', color: 'navy', state: { ...t.pens.fountain, size: 0.5 } }];
			t.quick = []; t.palette = true; t.paletteShape = shape; t.ringOpen = true;
			t.tool = 'pen'; t.pen = 'fountain'; t.color = 'navy'; t.pens.fountain.size = 0.5;
		});
		const box = document.querySelector(shape === 'row' ? '.foolscap-palette' : '.foolscap-ring');
		const item = shape === 'row' ? '.foolscap-fav-big' : '.foolscap-ring-item';
		const items = () => Array.from(box.querySelectorAll(`${item}:not(.foolscap-quick-add)`));
		const add = () => box.querySelector('.foolscap-quick-add');
		o.startsBlank = [items().length, !!add(), add().getAttribute('aria-label')]; // 0, true, Add the pen in hand
		o.plusIsFaint = Number(getComputedStyle(add()).opacity) < 0.7;
		// the plus keeps the pen in hand, once
		add().click(); await frame();
		add().click(); await frame();
		o.addedOnce = [t.quick.length, t.quick[0].kind, t.quick[0].pen, t.quick[0].color, t.quick[0].state.size, add().classList.contains('is-off')]; // 1 pen fountain navy 0.5 true
		// the same pen at another size is another pen
		await set(() => { t.pens.fountain.size = 0.9; });
		o.plusBackOn = !add().classList.contains('is-off');
		add().click(); await frame();
		// a highlighter, with its size and its colour
		await set(() => { t.tool = 'highlighter'; t.marker = 'highlighter'; t.highlighter = { size: 6, color: 'hl-pink' }; });
		o.plusSays = add().getAttribute('aria-label'); // Add the highlighter in hand
		add().click(); await frame();
		await set(() => { t.highlighter = { size: 12, color: 'hl-yellow' }; });
		add().click(); await frame();
		o.list = t.quick.map((q) => (q.kind === 'pen' ? `pen ${q.pen} ${q.color} ${q.state.size}` : `highlighter ${q.color} ${q.size}`));
		o.shown = items().length; // 4
		o.labels = items().map((b) => b.getAttribute('aria-label'));
		o.inHand = items().findIndex((b) => b.classList.contains('is-active')); // 3: the yellow highlighter
		// a tap takes one in hand as it was kept
		items()[2].click(); await frame();
		o.tookHighlighter = [t.tool, t.highlighter.color, t.highlighter.size, items()[2].classList.contains('is-active')]; // highlighter hl-pink 6 true
		items()[0].click(); await frame();
		o.tookPen = [t.tool, t.pen, t.color, t.pens.fountain.size, items()[0].classList.contains('is-active')]; // pen fountain navy 0.5 true
		// with the eraser in hand none is marked, and the plus would add the pen that last wrote
		await set(() => { t.tool = 'eraser'; });
		o.eraser = [items().findIndex((b) => b.classList.contains('is-active')), add().classList.contains('is-off')]; // -1 true
		await set(() => { t.tool = 'pen'; });
		return o;
	}, shape);
	await shot(`foolscap-quick-${shape}.png`);
	Object.assign(out[shape], await page.evaluate(async (shape) => {
		const F = window.foolscap; const t = F.tools; const o = {}; const { frame, holdOn } = window;
		const box = document.querySelector(shape === 'row' ? '.foolscap-palette' : '.foolscap-ring');
		const item = shape === 'row' ? '.foolscap-fav-big' : '.foolscap-ring-item';
		const items = () => Array.from(box.querySelectorAll(`${item}:not(.foolscap-quick-add)`));
		const cross = (b) => getComputedStyle(b, '::after').content !== 'none';
		o.noCrossUntilHeld = !cross(items()[1]);
		// held: crosses, and the one held is neither taken in hand nor taken away
		await holdOn(items()[1], 31);
		o.heldShowsCrosses = [items().every(cross), t.quick.length, t.pens.fountain.size]; // true 4 0.5
		// a tap on one takes it away, and the crosses stay for the next
		items()[1].click(); await frame();
		o.tapTakesAway = [t.quick.length, t.quick.map((q) => (q.kind === 'pen' ? q.state.size : q.color)).join(' '), items().every(cross)]; // 3, "0.5 hl-pink hl-yellow", true
		// a press on the page puts the crosses away; a tap is a tap again
		document.querySelector('.foolscap-scroller').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 32 }));
		await frame();
		o.pressElsewhereEnds = !cross(items()[0]);
		items()[1].click(); await frame();
		o.thenATapPicks = [t.quick.length, t.tool, t.highlighter.color]; // 3 highlighter hl-pink
		// what was added is what would be saved
		o.saved = JSON.parse(JSON.stringify(t.quick)).length;
		return o;
	}, shape));
}

// ---- the ring spread round less than a whole circle: a fan that opens into the page
out.spread = {};
for (const [arc, x] of [[360, 1], [240, 1], [180, 1], [120, 1], [180, 0], [120, 0.5]]) {
	out.spread[`${arc} at ${x}`] = await page.evaluate(async ([arc, x]) => {
		const F = window.foolscap; const t = F.tools; const { frame, wait } = window;
		t.palette = true; t.paletteShape = 'ring'; t.ringOpen = true; t.ringArc = arc; t.ringAt = { x, y: 0.5 };
		t.quick = [
			{ kind: 'pen', pen: 'fountain', color: 'navy', state: { ...t.pens.fountain, size: 0.4 } },
			{ kind: 'pen', pen: 'fountain', color: 'navy', state: { ...t.pens.fountain, size: 1.1 } },
			{ kind: 'highlighter', size: 6, color: 'hl-pink' },
			{ kind: 'highlighter', size: 12, color: 'hl-yellow' },
		];
		F.host.toolsChanged(); await frame(); await wait(300);
		const ring = document.querySelector('.foolscap-ring'); const hub = ring.querySelector('.foolscap-ring-hub');
		const mid = (n) => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
		const [hx, hy] = mid(hub);
		const items = Array.from(ring.querySelectorAll('.foolscap-ring-item'));
		const root = document.querySelector('.foolscap-root').getBoundingClientRect();
		return {
			// o'clock of each, the plus last
			clock: items.map((b) => { const [bx, by] = mid(b); return Math.round(((Math.atan2(bx - hx, hy - by) * 180) / Math.PI + 360) % 360); }),
			radius: Math.round(Math.hypot(mid(items[0])[0] - hx, mid(items[0])[1] - hy)),
			whole: items.every((b) => { const r = b.getBoundingClientRect(); return r.left >= root.left && r.top >= root.top && r.right <= root.right && r.bottom <= root.bottom; }),
			// how far the dot stands from the side it is against: a fan needs no room behind it
			dotFromSide: Math.round(x >= 0.5 ? root.right - hx : hx - root.left),
			band: getComputedStyle(ring.querySelector('.foolscap-ring-disc')).maskImage.slice(0, 14),
		};
	}, [arc, x]);
	if (x === 1 && arc !== 360) await shot(`foolscap-ring-${arc}.png`);
}
// the slider in the pen's settings sets it
out.spreadSlider = await page.evaluate(async () => {
	const F = window.foolscap; const t = F.tools; const { frame } = window;
	t.tool = 'pen'; F.host.toolsChanged(); await frame();
	document.querySelector('.foolscap-toolbar .foolscap-tool').click(); await frame();
	const head = Array.from(document.querySelectorAll('.foolscap-popover *')).find((n) => n.childElementCount === 0 && n.textContent === 'Ring spread');
	const input = Array.from(document.querySelectorAll('.foolscap-popover input[type=range]')).find((i) => i.max === '360');
	if (!input) return { found: false, head: !!head };
	input.value = '150'; input.dispatchEvent(new Event('input', { bubbles: true })); await frame();
	return { found: true, head: !!head, min: input.min, step: input.step, set: t.ringArc };
});

console.log(JSON.stringify(out, null, 1));
await browser.close();

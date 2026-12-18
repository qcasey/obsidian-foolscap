// Zoom, 18 December. Two settings, each on in the app and off in the harness unless asked for:
// a pane made narrower keeps the writing its size (the page is cropped, not shrunk), and two
// fingers always zoom, sliding the page until they spread or close in earnest. With both off
// the page must do what it did before.
import { open } from './lib.mjs';

const WIDE = { width: 1194, height: 834 };
const NARROW = { width: 600, height: 834 };
const out = {};

const helpers = () => {
	window.frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	window.state = () => {
		const s = window.foolscap.surface;
		const sc = document.querySelector('.foolscap-scroller');
		return { zoom: +s.zoomLevel.toFixed(3), page: s.layout.width, pane: sc.clientWidth, slides: sc.scrollWidth > sc.clientWidth, left: sc.scrollLeft, top: Math.round(sc.scrollTop) };
	};
	// two fingers on the page, their middle at (x, y) and `spread` px apart
	window.fingers = (type, x, y, spread) => {
		const sc = document.querySelector('.foolscap-scroller');
		const touch = (id, dx) => new Touch({ identifier: id, target: sc, clientX: x + dx, clientY: y, radiusX: 8, radiusY: 8 });
		const both = type === 'touchend' ? [] : [touch(1, -spread / 2), touch(2, spread / 2)];
		sc.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: both, targetTouches: both, changedTouches: type === 'touchend' ? [touch(1, -spread / 2), touch(2, spread / 2)] : both }));
	};
};
const resize = async (page, size) => {
	await page.setViewportSize(size);
	await page.waitForTimeout(150);
	return page.evaluate(() => window.state());
};

// ---- both off: the page is fitted to the pane, whatever its width, and two fingers do nothing
{
	const { browser, page } = await open();
	await page.evaluate(helpers);
	const wide = await page.evaluate(() => window.state());
	const narrow = await resize(page, NARROW);
	const back = await resize(page, WIDE);
	const pinched = await page.evaluate(async () => {
		window.fingers('touchstart', 500, 400, 100);
		window.fingers('touchmove', 500, 300, 220);
		window.fingers('touchend', 500, 300, 220);
		await window.frame();
		return { ...window.state(), label: document.querySelector('[aria-label="Pinch to zoom"]') !== null };
	});
	out.off = { wide, narrow, back, pinched };
	await browser.close();
}

// ---- keep: narrower keeps the page its width; wide enough shows it whole again
{
	const { browser, page } = await open('?keep=1');
	await page.evaluate(helpers);
	const wide = await page.evaluate(() => window.state());
	const narrow = await resize(page, NARROW);
	const narrower = await resize(page, { width: 400, height: 834 });
	const back = await resize(page, WIDE);
	// Asked for whole in the narrow pane, it is whole there, and grows with the pane; narrowed again from wide it is kept.
	await resize(page, NARROW);
	const fitted = await page.evaluate(async () => {
		window.foolscap.surface.fitWidth();
		await window.frame();
		return window.state();
	});
	const widened = await resize(page, WIDE);
	const again = await resize(page, NARROW);
	// The screen turned is not a narrower pane: the zoom is kept, not the width.
	await resize(page, WIDE);
	const turned = await page.evaluate(() => {
		Object.defineProperty(window.screen, 'orientation', { configurable: true, value: { angle: 90 } });
		return true;
	});
	const afterTurn = await resize(page, { width: 834, height: 1194 });
	out.keep = { wide, narrow, narrower, back, fitted, widened, again, turned, afterTurn, remembered: await page.evaluate(() => ({ ...window.wholeWidths })) };
	await browser.close();
}

// ---- keep: a notebook opened in a narrow pane starts at the width the page last stood whole
{
	const { browser, page } = await open('?keep=1', NARROW);
	await page.evaluate(helpers);
	const fresh = await page.evaluate(() => window.state());
	const opened = await page.evaluate(async () => {
		// as a second notebook would find things, once one has stood whole at 1194
		window.wholeWidths['0'] = 1194;
		const s = window.foolscap.surface;
		s.sized = false;
		s.zoom = 1;
		window.foolscap.load(window.foolscap.serialize());
		await window.frame();
		return window.state();
	});
	out.opened = { fresh, opened };
	await browser.close();
}

// ---- pinch always: two fingers slide the page, and zoom only once they spread in earnest
{
	const { browser, page } = await open('?pinch=1');
	await page.evaluate(helpers);
	out.always = await page.evaluate(async () => {
		const s = window.foolscap.surface;
		const tiles = () => Array.from(document.querySelectorAll('.foolscap-tile'));
		const before = tiles();
		const start = window.state();
		// slide up 120 px, the fingers wobbling 5% nearer and farther as they go
		window.fingers('touchstart', 500, 600, 100);
		for (let i = 1; i <= 12; i++) window.fingers('touchmove', 500, 600 - i * 10, 100 + (i % 2 ? 5 : -5));
		const sliding = { ...window.state(), live: getComputedStyle(document.querySelector('.foolscap-column')).getPropertyValue('--foolscap-live').trim() };
		window.fingers('touchend', 500, 480, 100);
		await window.frame();
		const slid = window.state();
		const sameTiles = tiles().length > 0 && before.every((t) => t.isConnected);
		// now spread to twice as far apart
		window.fingers('touchstart', 500, 400, 100);
		for (let i = 1; i <= 10; i++) window.fingers('touchmove', 500, 400, 100 + i * 10);
		window.fingers('touchend', 500, 400, 200);
		await window.frame();
		const zoomed = window.state();
		const btn = document.querySelector('[aria-label="Whole page width"]');
		const on = btn?.classList.contains('is-on');
		btn?.click();
		await window.frame();
		return { start, sliding, slid, sameTiles, zoomed, button: { found: !!btn, onWhileZoomed: on, after: window.state() } };
	});
	// Switched off in the settings with the page zoomed: it goes back to whole, since nothing else could bring it.
	out.switchedOff = await page.evaluate(async () => {
		window.fingers('touchstart', 500, 400, 100);
		for (let i = 1; i <= 10; i++) window.fingers('touchmove', 500, 400, 100 + i * 10);
		window.fingers('touchend', 500, 400, 200);
		await window.frame();
		const zoomed = window.state().zoom;
		window.zooms.pinch = false;
		window.foolscap.surface.refreshTools();
		await window.frame();
		return { zoomed, after: window.state().zoom, label: document.querySelector('[aria-label="Pinch to zoom"]') !== null };
	});
	await browser.close();
}

console.log(JSON.stringify(out, null, 1));

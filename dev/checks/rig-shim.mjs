// dev/rig's rig.js: the page-side half of the native test rig. Told strokes land once, the web
// view's own pen events are stopped over the page and nowhere else, and "Safari's own" lets them through.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from './lib.mjs';

const shim = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../rig/FoolscapRig/rig.js'), 'utf8');
const { browser, page } = await open('?hud=1');
// The shell puts the script in before the page's own; here it goes in after, which is the same to it.
await page.evaluate(shim);

const where = await page.evaluate(() => {
	const col = document.querySelector('.foolscap-column').getBoundingClientRect();
	const bar = document.querySelector('.foolscap-toolbar')?.getBoundingClientRect();
	window.heardOffPage = 0;
	document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'pen' && !e.target.closest('.foolscap-scroller')) window.heardOffPage++; });
	return { x: col.left + 200, y: col.top + 200, bar: bar ? { x: bar.left + bar.width / 2, y: bar.top + 8 } : null };
});
const strokes = () => page.evaluate(() => window.foolscap.surface.notebook.strokes.length);

// A real pen, as the web view would hear it: trusted pointer events of type 'pen'.
const cdp = await page.context().newCDPSession(page);
const real = async (x, y) => {
	const ev = (type, dx, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x: x + dx, y: y + dx / 3, button: 'left', buttons, clickCount: 1, pointerType: 'pen', force: 0.4 });
	await ev('mousePressed', 0, 1);
	for (let i = 1; i <= 30; i++) await ev('mouseMoved', i * 2.3, 1);
	await ev('mouseReleased', 70, 0);
	await page.waitForTimeout(350);
};
// The same stroke as the shell would tell it.
const told = (x, y, rounded) => page.evaluate(async ([x, y, rounded]) => {
	let clock = 5000; const hold = { up: 1, round: 1, roll: 0, rounded };
	const at = (i) => [x + i * 2.337, y + i * 0.771, 0.4, (clock += 1000 / 240)];
	window.__rig.pen('hover', at(0), hold);
	window.__rig.pen('down', at(0), hold);
	for (let i = 1; i < 30; i += 2) window.__rig.pen('move', [...at(i), ...at(i + 1)], hold);
	window.__rig.pen('up', at(31), hold);
	await new Promise((r) => setTimeout(r, 350));
}, [x, y, rounded]);

const out = {};
let n = await strokes();
await told(where.x, where.y, false);
out.toldOverPageDraws = (await strokes()) - n;
out.exactKeepsFractions = await page.evaluate(() => window.foolscap.surface.takes.at(-1).s.slice(0, 2).some((v) => Math.abs(v * 2 - Math.round(v * 2)) > 0.01));

n = await strokes();
await real(where.x, where.y + 60);
out.realOverPageWhileToldDraws = (await strokes()) - n; // want 0

n = await strokes();
await told(where.x, where.y + 120, true);
out.toldRoundedDraws = (await strokes()) - n;

if (where.bar) {
	n = await strokes();
	await told(where.bar.x, where.bar.y, false);
	out.toldOverToolbarDraws = (await strokes()) - n; // want 0
	await real(where.bar.x, where.bar.y);
	out.toolbarStillHearsThePen = await page.evaluate(() => window.heardOffPage); // want 1
	// that tap may have opened or changed something; put the pen back
	await page.evaluate(() => { const F = window.foolscap; F.tools.tool = 'pen'; F.host.toolsChanged(); F.surface.toolbar?.closePopover?.(); });
}

await page.evaluate(() => window.__rig.tell(false));
n = await strokes();
await told(where.x, where.y + 180, false);
out.toldWhileSafarisOwnDraws = (await strokes()) - n; // want 0
n = await strokes();
await real(where.x, where.y + 240);
out.realWhileSafarisOwnDraws = (await strokes()) - n; // want 1

console.log(JSON.stringify(out, null, 1));
await browser.close();

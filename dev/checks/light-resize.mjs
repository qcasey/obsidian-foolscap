// Lighter turning (Settings, experimental): when the pane changes width, the page already drawn
// is fitted to the new width as a picture, and drawn afresh once the size has settled. This turns
// the window from landscape to portrait and back in steps, as an animated change would, with the
// switch off and on, and says how often the page was laid out afresh, how long that took, and
// whether both end at the same place. The time is the laying out alone; drawing the ink into the
// new tiles comes after, a frame at a time, and is not in it. Chrome on a desk is not an iPad: the
// counts carry over, the milliseconds do not.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const WIDE = { width: 1194, height: 834 };
const TALL = { width: 834, height: 1194 };
const STEPS = 8;

async function run(query) {
	const { browser, page } = await open(query, WIDE);
	await page.evaluate(async () => {
		const S = window.foolscap.surface; const I = window.ink;
		for (let i = 0; i < 12; i++) await I.play(I.specimen(14, 30 + i * 22, 0.9));
		S.notebook.bookmarks.push({ y: 150, id: 'mark-1', color: 'red' });
		S.afterEdit();
		S.scrollY = 120;
		await new Promise((r) => setTimeout(r, 300));
		// count and time every fresh layout from here on
		window.fresh = { count: 0, ms: 0 };
		const rebuild = S.rebuild.bind(S); const restore = S.restore.bind(S);
		S.rebuild = () => { const t = performance.now(); rebuild(); window.fresh.ms += performance.now() - t; window.fresh.count++; };
		S.restore = (mm) => { const t = performance.now(); restore(mm); window.fresh.ms += performance.now() - t; };
	});
	const out = {};
	const turn = async (from, to, shot) => {
		for (let i = 1; i <= STEPS; i++) {
			const u = i / STEPS;
			await page.setViewportSize({ width: Math.round(from.width + (to.width - from.width) * u), height: Math.round(from.height + (to.height - from.height) * u) });
			await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
			if (shot && i === STEPS) await page.screenshot({ path: shot });
		}
	};
	const mid = join(tmpdir(), `foolscap-turn${query ? '-light' : ''}.png`);
	await turn(WIDE, TALL, mid);
	out.duringTurn = await page.evaluate(() => ({ ...window.fresh, ms: +window.fresh.ms.toFixed(1), tiles: document.querySelectorAll('.foolscap-tile').length }));
	await page.waitForTimeout(500);
	out.afterTurn = await page.evaluate(() => ({ count: window.fresh.count, ms: +window.fresh.ms.toFixed(1), at: +window.foolscap.surface.scrollY.toFixed(1), pictureGone: !document.querySelector('.foolscap-column').style.getPropertyValue('--foolscap-live') }));
	await turn(TALL, WIDE);
	await page.waitForTimeout(500);
	out.backAgain = await page.evaluate(() => ({ count: window.fresh.count, ms: +window.fresh.ms.toFixed(1), at: +window.foolscap.surface.scrollY.toFixed(1) }));
	// the pen still lands where it is put
	out.writesAfter = await page.evaluate(async () => {
		const S = window.foolscap.surface; const n = S.notebook.strokes.length;
		await window.ink.play([window.ink.pen(window.ink.gen.line(100, 140, 130, 140))]);
		const s = S.notebook.strokes[S.notebook.strokes.length - 1];
		return S.notebook.strokes.length === n + 1 && Math.abs(s.box.minX - 100) < 1 && Math.abs(s.box.minY - 140) < 1;
	});
	await browser.close();
	return { out, mid };
}

const off = await run('');
const on = await run('?light=1');
console.log(JSON.stringify({
	off: off.out,
	on: on.out,
	// Off, the place drifts a hair with each fresh layout; on, there is one. Either way it should be where it began, 120 mm down.
	samePlace: Math.abs(off.out.backAgain.at - 120) < 0.6 && Math.abs(on.out.backAgain.at - 120) < 0.6,
	pictures: [off.mid, on.mid],
}, null, 1));

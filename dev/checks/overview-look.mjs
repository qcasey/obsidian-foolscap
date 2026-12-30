// The overview strip with a few sheets of made-up handwriting, highlights and bookmarks in it.
// Leaves pictures of the strip in the temp folder, light and dark, to look at: does writing
// read as lines of words, and can the highlights be found at a glance?
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

for (const dark of [false, true]) {
	const { browser, page } = await open(dark ? '?dark=1' : '');
	const out = await page.evaluate(async () => {
		const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
		// Words of a few letters along the lines of three sheets, put straight into the notebook: no pen is being tested here.
		let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		const put = (pts, width, more = {}) => {
			const flat = [];
			for (const [x, y] of pts) flat.push(Math.round(x * 100), Math.round(y * 100), Math.round(width * 100));
			const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
			const box = { minX: Math.min(...xs) - width, minY: Math.min(...ys) - width, maxX: Math.max(...xs) + width, maxY: Math.max(...ys) + width };
			S.notebook.strokes.push({ ...S.notebook.strokes[0], path: undefined, ...more, pts: flat, box });
		};
		await I.play([I.pen(I.gen.loops(30, 20, 3, 3, 5))]); // one real stroke, for the shape of a stroke
		const marks = [];
		for (let line = 0; line < 95; line++) {
			const y = 30 + line * 8.5;
			if (line % 11 === 10) continue; // a gap between paragraphs
			let x = 28 + (line % 11 === 0 ? 10 : 0);
			const end = line % 11 === 9 ? 90 + rnd() * 60 : 190;
			while (x < end) {
				const letters = 2 + Math.floor(rnd() * 6);
				const from = x;
				put(rnd() < 0.5 ? I.gen.loops(x, y, letters, 2.6, 4.5) : I.gen.arches(x, y, letters, 2.6, 3.2), 0.35);
				x += letters * 2.6 + 4;
				if (rnd() < 0.03) marks.push([from, x - 4, y]);
			}
		}
		const inks = ['hl-yellow', 'hl-blue', 'hl-pink', 'hl-green'];
		marks.forEach(([a, b, y], i) => put(I.gen.line(a - 1, y - 2, b + 1, y - 2, 12), 5, { hl: true, color: inks[i % inks.length] }));
		o.highlights = marks.length;
		S.notebook.bookmarks.push({ y: 260, id: 'mark-1', color: 'red' }, { y: 520, id: 'Chapter-2', color: 'blue' });
		F.tools.overview = true; F.host.toolsChanged();
		S.setNotebook ? S.setNotebook(S.notebook) : null;
		window.dispatchEvent(new Event('resize'));
		await new Promise((r) => setTimeout(r, 900));
		// How much of the strip's writing is ink at full strength? A strip that is mostly that reads as a blob.
		const cv = document.querySelector('.foolscap-overview canvas'); const ctx = cv.getContext('2d');
		const d = ctx.getImageData(0, 0, cv.width, Math.min(cv.height, 600)).data;
		let dark = 0, mid = 0, all = 0;
		const bg = [d[4 * 5], d[4 * 5 + 1], d[4 * 5 + 2]];
		for (let i = 0; i < d.length; i += 4) {
			const off = Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
			all++; if (off > 300) dark++; else if (off > 60) mid++;
		}
		o.fullStrength = +(dark / all).toFixed(3); o.partStrength = +(mid / all).toFixed(3);
		return o;
	});
	// The slider dragged to the foot of the strip and well past it: the view stops with the last of the writing still on the screen.
	const box = await page.locator('.foolscap-overview').boundingBox();
	const where = () => page.evaluate(() => {
		const S = window.foolscap.surface; const sc = document.querySelector('.foolscap-scroller');
		const end = Math.max(...S.notebook.strokes.map((s) => s.box.maxY));
		return { top: Math.round(S.scrollY), tall: Math.round(sc.clientHeight / S.layout.sy), end: Math.round(end), paper: Math.round(sc.scrollHeight / S.layout.sy) };
	});
	out.width = Math.round(box.width);
	await page.mouse.move(box.x + box.width / 2, box.y + 40);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height + 400, { steps: 12 });
	await page.waitForTimeout(200);
	const held = await where();
	await page.mouse.up();
	await page.waitForTimeout(200);
	out.dragged = held;
	out.writingStillSeen = held.top < held.end && held.top + held.tall > held.end;
	// A finger takes the page further down than that; the slider follows at the foot of the strip, and a touch halfway up the strip comes back to the writing.
	await page.evaluate(() => { document.querySelector('.foolscap-scroller').scrollTop += 2500; });
	await page.waitForTimeout(300);
	out.scrolledOn = await where();
	const far = join(process.env.OUT || tmpdir(), `overview-far-${dark ? 'dark' : 'light'}.png`);
	await page.locator('.foolscap-overview').screenshot({ path: far });
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await page.waitForTimeout(300);
	out.touchedBack = await where();
	out.backInWriting = out.touchedBack.top < out.touchedBack.end;
	await page.evaluate(() => { document.querySelector('.foolscap-scroller').scrollTop = 0; });
	await page.waitForTimeout(300);
	const shot = join(process.env.OUT || tmpdir(), `overview-${dark ? 'dark' : 'light'}.png`);
	await page.locator('.foolscap-overview').screenshot({ path: shot });
	console.log(dark ? 'dark' : 'light', JSON.stringify(out), shot);
	await browser.close();
}

// No blank frame when the page is laid out afresh (zoom, overview), toolbar spacing, and a PDF's pages placed as full-width sheets.
import { open } from './lib.mjs';
const log = (k, v) => console.log(k.padEnd(44), JSON.stringify(v));
{
	const { browser, page } = await open('');
	// --- no blank frame after the page is laid out afresh
	const r = await page.evaluate(async () => {
		const F = window.foolscap; F.load(''); await new Promise((r) => setTimeout(r, 100));
		for (let i = 0; i < 6; i++) await window.ink.play(window.ink.specimen(30, 18 + 14 * i, 0.9));
		await new Promise((r) => setTimeout(r, 200));
		const sc = document.querySelector('.foolscap-scroller');
		const inked = () => { let n = 0; const v = sc.getBoundingClientRect(); for (const c of document.querySelectorAll('.foolscap-tile')) { const b = c.getBoundingClientRect(); if (b.bottom < v.top || b.top > v.bottom) continue; const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(c.height, 1200)).data; for (let i = 0; i < d.length; i += 4 * 7) if (d[i] < 90) n++; } return n; };
		const frames = async (k) => { const out = []; for (let i = 0; i < k; i++) { await new Promise((r) => requestAnimationFrame(r)); out.push(inked()); } return out; };
		const res = { before: inked() };
		F.tools.overview = true; F.host.toolsChanged(); res.overviewOn = await frames(4);
		F.tools.overview = false; F.host.toolsChanged(); res.overviewOff = await frames(4);
		F.surface.setPage({ spacing: 8 }); res.rightAfterSetPage = inked();
		// zoom by wheel (ctrl), then let it commit
		F.surface.setPinch(true); await new Promise((r) => setTimeout(r, 50));
		sc.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -40, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
		const z = []; const t0 = performance.now();
		while (performance.now() - t0 < 500) { await new Promise((r) => requestAnimationFrame(r)); z.push(inked()); }
		res.zoomMin = Math.min(...z); res.zoom = F.surface.layout.zoom;
		return res;
	});
	for (const [k, v] of Object.entries(r)) log(k, v);
	await browser.close();
}
for (const layout of ['scroll', 'pages']) {
	const { browser, page } = await open(layout === 'pages' ? '?layout=pages' : '');
	const r = await page.evaluate(async (layout) => {
		const F = window.foolscap; F.load(''); await new Promise((r) => setTimeout(r, 100)); F.surface.setPage({ layout }); await new Promise((r) => setTimeout(r, 100));
		const md = (i) => ({ md: `![[Sudoku p${i}.png|pdf page]]`, w: 210, h: 297 });
		F.next([md(1), md(2), md(3)], null);
		await F.surface.insert('image'); await new Promise((r) => setTimeout(r, 200));
		const cards = F.surface.notebook.cards.map((c) => [c.x, Math.round(c.y), c.w, Math.round(c.h ?? 0)]);
		const tool = F.tools.tool;
		document.querySelector('.foolscap-toolbar [aria-label="Undo"]').click(); await new Promise((r) => setTimeout(r, 50));
		const afterUndo = F.surface.notebook.cards.length;
		F.next([md(1)], null); await F.surface.insert('image'); await new Promise((r) => setTimeout(r, 100));
		return { cards, tool, afterUndo, single: F.surface.notebook.cards.map((c) => [c.x, Math.round(c.y), c.w]), toolAfterSingle: F.tools.tool, md: F.markdown().includes('Sudoku p1.png|pdf page'), paged: F.surface.layout.paged };
	}, layout);
	console.log(layout); for (const [k, v] of Object.entries(r)) log('  ' + k, v);
	await browser.close();
}

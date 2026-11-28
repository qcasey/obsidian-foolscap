// A card that is only a link is as wide as its title.
import { open } from './lib.mjs';
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; F.load(''); await new Promise((r) => setTimeout(r, 100));
	const out = [];
	for (const name of ['Obsidian Notes', 'A', 'A much longer note title that will not fit in sixty millimetres at all']) {
		F.next(`[[${name}]]`, null); await S.insert('link'); await new Promise((r) => setTimeout(r, 500));
		const c = S.notebook.cards[S.notebook.cards.length - 1]; const nodes = document.querySelectorAll('.foolscap-card'); const node = nodes[nodes.length - 1]; const a = node.querySelector('a');
		const range = document.createRange(); range.selectNodeContents(a);
		out.push({ name: name.slice(0, 16), w: c.w, h: +(c.h ?? 0).toFixed(1), cardPx: Math.round(node.getBoundingClientRect().width), lines: range.getClientRects().length, frame: Math.round(document.querySelector('.foolscap-selection').getBoundingClientRect().width) });
	}
	return out;
});
for (const x of r) console.log(JSON.stringify(x));
await page.screenshot({ path: 'link-width.png', clip: { x: 250, y: 300, width: 700, height: 220 } });
await browser.close();

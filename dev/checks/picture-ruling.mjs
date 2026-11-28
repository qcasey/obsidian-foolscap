// Ruled lines are left out under a picture on a card, and come back when it goes.
import { open } from './lib.mjs';
const log = (k, v) => console.log(k.padEnd(36), JSON.stringify(v));
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; F.load(''); await new Promise((r) => setTimeout(r, 100));
	const out = {};
	const col = document.querySelector('.foolscap-column');
	// how many ruled-line pixels (darker than paper) in a tile region given in page mm
	const lines = (x0, y0, x1, y1) => { let n = 0; for (const c of document.querySelectorAll('.foolscap-tile')) { const cr = c.getBoundingClientRect(), pr = col.getBoundingClientRect(); const k = c.width / cr.width; const L = S.layout; const px0 = (pr.left + x0 * L.sx - cr.left) * k, px1 = (pr.left + x1 * L.sx - cr.left) * k, py0 = (pr.top + L.toCss(y0) - cr.top) * k, py1 = (pr.top + L.toCss(y1) - cr.top) * k; const X0 = Math.max(0, Math.round(px0)), Y0 = Math.max(0, Math.round(py0)), W = Math.min(c.width, Math.round(px1)) - X0, H = Math.min(c.height, Math.round(py1)) - Y0; if (W <= 0 || H <= 0) continue; const d = c.getContext('2d').getImageData(X0, Y0, W, H).data; const paper = [d[0], d[1], d[2]]; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 253) + Math.abs(d[i + 2] - 233) > 30) n++; } return n; };
	F.next('![[photo.png]]', null); await S.insert('image'); await new Promise((r) => setTimeout(r, 600));
	const c = S.notebook.cards[0]; out.card = [c.x, +c.y.toFixed(1), c.w, +(c.h ?? 0).toFixed(1)];
	const inner = [c.x + 4, c.y + 4, c.x + c.w - 4, c.y + (c.h ?? 20) - 4];
	out.rulingUnderPicture = lines(...inner);
	out.rulingBeside = lines(c.x + c.w + 6, c.y + 4, c.x + c.w + 6 + c.w - 8, c.y + (c.h ?? 20) - 4);
	// write over it: ink still lands in the tile under the picture
	S.setTool('pen'); await window.ink.play([window.ink.pen(window.ink.gen.line(c.x + 5, c.y + 8, c.x + c.w - 5, c.y + 12))]); await new Promise((r) => setTimeout(r, 100));
	out.inkOverPicture = lines(...inner) > 50;
	document.querySelector('.foolscap-toolbar [aria-label="Undo"]').click(); await new Promise((r) => setTimeout(r, 100));
	out.afterUndoInk = lines(...inner);
	// move the picture away: the ruling comes back where it was, and goes where it is now
	S.setTool('select'); S.select([], [c], undefined); S.moveSelection?.(0, 60);
	return out;
});
for (const [k, v] of Object.entries(r)) log(k, v);
await page.screenshot({ path: 'picture-ruling.png', clip: { x: 150, y: 150, width: 800, height: 500 } });
await browser.close();

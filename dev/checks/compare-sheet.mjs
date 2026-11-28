// The comparison sheet: opens empty, redraws the last writing four ways, "Use this" takes a row's settings. Leaves compare-sheet.png.
import { open } from './lib.mjs';
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	S.showCompare(); await wait(100);
	out.empty = document.querySelector('.foolscap-compare')?.textContent.slice(0, 60);
	document.querySelector('.foolscap-sheet-done').click();
	F.tools.pen = 'fountain'; F.tools.pens.fountain.motionSmoothing = 5; F.host.toolsChanged();
	const L = S.layout; let clock = 50000;
	const mk = (kind, q, t, pid) => { const r = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + q.x * L.sx, clientY: r.top + L.toCss(q.y), pressure: q.p, buttons: kind === 'pointerup' ? 0 : 1 }); Object.defineProperty(e, 'timeStamp', { value: t }); return e; };
	const jit = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return (s - Math.floor(s) - 0.5) * 0.06; };
	const write = (pts, pid) => {
		pts.forEach((q, i) => { const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, (clock += 1000 / 240), pid); (i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e); });
		sc.dispatchEvent(mk('pointerup', pts[pts.length - 1], (clock += 4), pid)); clock += 150;
	};
	// small quick letters: loops, a zigzag "w", an "l" with a sharp top
	let pid = 900;
	for (let k = 0; k < 4; k++) { const pts = []; for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2; pts.push({ x: 40 + k * 3.2 + Math.sin(a) * 1.1 + i * 0.03 + jit(i + k * 50), y: 42 - (1 - Math.cos(a)) * 1.4 + jit(i + 99), p: 0.25 + 0.2 * Math.sin(a / 2) }); } write(pts, pid++); await wait(20); }
	{ const pts = []; for (let i = 0; i <= 60; i++) { const leg = Math.floor(i / 12), u = (i % 12) / 12; pts.push({ x: 54 + leg * 1.2 + u * 1.2 + jit(i), y: (leg % 2 ? 42 - u * 3 : 39 + u * 3) + jit(i + 7), p: 0.35 }); } write(pts, pid++); await wait(20); }
	{ const pts = []; for (let i = 0; i <= 50; i++) { const u = i / 50; pts.push({ x: 62 + (u < 0.5 ? u : 1 - u) * 0.6 + jit(i), y: u < 0.5 ? 42 - u * 12 : 36 + (u - 0.5) * 12, p: 0.3 + 0.3 * u }); } write(pts, pid++); await wait(20); }
	out.strokes = S.notebook.strokes.length;
	S.showCompare(); await wait(300);
	const sheet = document.querySelector('.foolscap-compare');
	const cv = [...sheet.querySelectorAll('canvas')];
	const sig = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, h = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) { n++; h = (h * 31 + i) | 0; } return n + ':' + h; };
	out.heads = [...sheet.querySelectorAll('.foolscap-compare-head span')].map((s) => s.textContent);
	out.sizes = cv.map((c) => `${c.width}x${c.height}`);
	out.at5 = cv.map(sig);
	out.allDifferAt5 = new Set(out.at5).size === 4;
	const seg = [...sheet.querySelectorAll('.foolscap-segmented')];
	out.choices = seg.map((s) => [...s.children].map((b) => b.textContent + (b.classList.contains('is-active') ? '*' : '')).join(' '));
	seg[0].children[0].click(); await wait(50);
	out.allSameAt0 = new Set(cv.map(sig)).size === 1;
	[...seg[0].children].find((b) => b.textContent === '8').click(); await wait(50);
	return out;
});
console.log(JSON.stringify(r, null, 1));
await page.screenshot({ path: 'compare-sheet.png' });
const after = await page.evaluate(async () => {
	const sheet = document.querySelector('.foolscap-compare'); const F = window.foolscap;
	[...sheet.querySelectorAll('.foolscap-compare-head .foolscap-link')][3].click(); await new Promise((r) => setTimeout(r, 50));
	return { tools: [F.tools.adaptive, F.tools.settle, F.tools.pens.fountain.motionSmoothing], heads: [...sheet.querySelectorAll('.foolscap-compare-head span')].map((s) => s.textContent) };
});
console.log(JSON.stringify(after));
await browser.close();

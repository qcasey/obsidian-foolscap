// The same strokes from positions rounded to half a css pixel, as an iPad gives them: plain at 2, plain at 6, and smoothing without trailing. Leaves three pictures to compare.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const shots = [];
for (const [name, set] of [['plain2', { adaptive: false, settle: false, ms: 2 }], ['plain6', { adaptive: false, settle: false, ms: 6 }], ['untrailed2', { adaptive: false, settle: true, ms: 2 }]]) {
	const r = await page.evaluate(async (set) => {
		const F = window.foolscap; const S = F.surface;
		const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		F.load(''); await wait(150);
		F.tools.pen = 'fountain'; Object.assign(F.tools, { lead: 0, adaptive: set.adaptive, settle: set.settle }); F.tools.pens.fountain.motionSmoothing = set.ms; F.host.toolsChanged();
		const L = S.layout; let clock = 30000 + Math.random() * 100;
		const r0 = col.getBoundingClientRect();
		// client positions rounded to half a css pixel, as an iPad gives them
		const mk = (kind, q, t, pid) => { const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: Math.round((r0.left + q.x * L.sx) * 2) / 2, clientY: Math.round((r0.top + L.toCss(q.y)) * 2) / 2, pressure: q.p, buttons: kind === 'pointerup' ? 0 : 1 }); Object.defineProperty(e, 'timeStamp', { value: t }); return e; };
		const write = (pts, pid) => { pts.forEach((q, i) => { const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, (clock += 1000 / 240), pid); (i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e); }); sc.dispatchEvent(mk('pointerup', pts[pts.length - 1], (clock += 4), pid)); clock += 200; };
		let pid = 300 + Math.floor(Math.random() * 500);
		// warm-up strokes so the rounding is known, then a V and an "o w"
		for (let k = 0; k < 2; k++) { const pts = []; for (let i = 0; i < 60; i++) pts.push({ x: 150 + i * 0.1, y: 60 + k, p: 0.3 }); write(pts, pid++); }
		const ease = (u) => (1 - Math.cos(u * Math.PI)) / 2;
		{ const pts = []; for (let i = 0; i <= 44; i++) { const u = i / 44; pts.push(u < 0.5 ? { x: 40 + ease(u * 2) * 1.6, y: 40 + ease(u * 2) * 5.5, p: 0.45 } : { x: 41.6 + ease(u * 2 - 1) * 2.6, y: 45.5 - ease(u * 2 - 1) * 5.2, p: 0.35 }); } write(pts, pid++); }
		{ const pts = []; for (let i = 0; i <= 90; i++) { const a = (i / 90) * Math.PI * 2.2; pts.push({ x: 47 + Math.sin(a) * 1.3 + i * 0.012, y: 43.6 - Math.cos(a) * 1.7, p: 0.3 + 0.1 * Math.sin(a) }); } write(pts, pid++); }
		{ const pts = []; for (let i = 0; i <= 110; i++) { const u = i / 110; pts.push({ x: 50 + u * 6, y: 43 + Math.sin(u * Math.PI * 3) * 1.6 * (1 - u * 0.4), p: 0.3 }); } write(pts, pid++); }
		await wait(1200);
		const c = col.getBoundingClientRect();
		return { hud: document.querySelector('.foolscap-hud')?.textContent.split('\n')[3], clip: { x: c.left + 38 * L.sx, y: c.top + L.toCss(38.5), width: 20 * L.sx, height: L.toCss(47) - L.toCss(38.5) } };
	}, set);
	console.log(name, r.hud);
	await page.screenshot({ path: `rounded-positions-${name}.png`, clip: r.clip });
	shots.push(`rounded-positions-${name}.png`);
}
await browser.close();

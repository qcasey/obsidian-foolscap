// Squares of page copied under a hovering pencil must never be used stale: across a crossing stroke with the tip leading, after undo, after zoom.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const L = S.layout; let clock = 20000; let pid = 600;
	const mk = (kind, q, down) => { const r0 = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r0.left + q.x * L.sx, clientY: r0.top + L.toCss(q.y), pressure: down ? 0.4 : 0, buttons: down ? 1 : 0 }); Object.defineProperty(e, 'timeStamp', { value: (clock += 4.17) }); return e; };
	const hover = (q) => { S.readiedAt = 0; const e = mk('pointermove', q, false); document.elementFromPoint(e.clientX, e.clientY).dispatchEvent(e); };
	const write = (pts) => { pid++; pts.forEach((q, i) => { const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, true); (i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e); }); sc.dispatchEvent(mk('pointerup', pts.at(-1), false)); clock += 200; };
	const line = (x0, y0, x1, y1, n = 60) => Array.from({ length: n }, (_, i) => ({ x: x0 + (x1 - x0) * i / (n - 1), y: y0 + (y1 - y0) * i / (n - 1) }));
	const dark = (q) => { const c = document.querySelector('.foolscap-tile'); const cr = c.getBoundingClientRect(), pr = col.getBoundingClientRect(); const k = c.width / cr.width; const X = Math.round((pr.left + q.x * L.sx - cr.left) * k), Y = Math.round((pr.top + L.toCss(q.y) - cr.top) * k); const d = c.getContext('2d').getImageData(X - 2, Y - 2, 5, 5).data; let n = 0; for (let j = 0; j < d.length; j += 4) if (d[j] < 110) n++; return n; };
	const snap = () => { const c = document.querySelector('.foolscap-tile'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
	const far = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 90) n++; return n; };
	F.tools.pen = 'ballpoint'; F.tools.lead = 16; F.tools.pens.ballpoint.size = 0.8; F.host.toolsChanged();
	// 1. A, hover over it, then B across it with the tip leading (so the page under the tip is put back again and again)
	write(line(30, 40, 60, 40)); hover({ x: 45, y: 40 }); hover({ x: 45, y: 40 });
	write(line(45, 30, 45, 50));
	const live = snap(); out.crossInk = [dark({ x: 35, y: 40 }), dark({ x: 55, y: 40 }), dark({ x: 45, y: 33 }), dark({ x: 45, y: 47 })];
	S.repaint({ minX: 0, minY: 0, maxX: 210, maxY: 400 }); await wait(50);
	out.liveVsRepaintedFarPixels = far(live, snap());
	// 2. hover over A, undo both, write C elsewhere close by: nothing undone may come back
	hover({ x: 35, y: 40 }); S.undo(); S.undo(); await wait(50);
	out.blankAfterUndo = dark({ x: 35, y: 40 });
	write(line(33, 38, 37, 43)); // crosses where A was
	out.strokes = S.notebook.strokes.length;
	out.ghostOfA = [dark({ x: 50, y: 40 }), dark({ x: 31, y: 40 })];
	const live2 = snap(); S.repaint({ minX: 0, minY: 0, maxX: 210, maxY: 400 }); await wait(50); out.liveVsRepainted2 = far(live2, snap());
	// 3. hover, zoom changes the tiles, write: old copies must not be used
	hover({ x: 80, y: 60 }); S.setZoom?.(S.zoom * 1.5); await wait(400);
	write(line(78, 58, 84, 62));
	const live3 = snap(); S.repaint({ minX: 0, minY: 0, maxX: 210, maxY: 400 }); await wait(50); out.liveVsRepainted3 = far(live3, snap());
	await wait(1100);
	out.hud = document.querySelector('.foolscap-hud').textContent.split('\n').filter((l) => /^hover/.test(l));
	return out;
});
console.log(JSON.stringify(r, null, 1));
await browser.close();

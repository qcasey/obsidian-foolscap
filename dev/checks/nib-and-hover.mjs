// Nib turns with the pencil (angles saved per stroke, the hover dot, the readout), and a hovering pencil readying a tile.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const rad = (d) => d * Math.PI / 180;
	F.tools.pen = 'calligraphy'; F.tools.nibTurns = false; F.host.toolsChanged();
	const L = S.layout; let clock = 10000; let pid = 100;
	const mk = (kind, q, az, alt = 55, extra = {}) => { const r0 = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r0.left + q.x * L.sx, clientY: r0.top + L.toCss(q.y), pressure: kind === 'pointermove' && !extra.down ? 0 : 0.4, buttons: extra.down || kind === 'pointerdown' ? 1 : 0, altitudeAngle: rad(alt), azimuthAngle: rad(az), twist: extra.twist ?? 0 }); Object.defineProperty(e, 'timeStamp', { value: (clock += 1000 / 240) }); return e; };
	const hover = (q, az, n = 40, extra) => { for (let i = 0; i < n; i++) { const e = mk('pointermove', q, az, 55, extra); (document.elementFromPoint(e.clientX, e.clientY) || sc).dispatchEvent(e); } };
	const write = (x, y, az) => { pid++; hover({ x, y }, az); const pts = []; for (let i = 0; i < 50; i++) pts.push({ x: x + i * 0.15, y: y + Math.sin(i / 8) * 2 }); pts.forEach((q, i) => { const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, az, 55, { down: true }); (i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e); }); const e = mk('pointerup', pts[49], az); sc.dispatchEvent(e); clock += 300; };
	write(30, 30, 50); out.offAngle = S.notebook.strokes.at(-1).angle;
	F.tools.nibTurns = true; F.host.toolsChanged();
	write(30, 40, 50); out.usualHold = S.notebook.strokes.at(-1).angle;
	write(30, 50, 80); out.swung30 = S.notebook.strokes.at(-1).angle;
	write(30, 60, 130); out.leftHanded = S.notebook.strokes.at(-1).angle;
	// held upright: no bearing, the last one stands
	pid++; hover({ x: 30, y: 70 }, 200, 40); const up = mk('pointermove', { x: 30, y: 70 }, 300, 88); document.elementFromPoint(up.clientX, up.clientY).dispatchEvent(up);
	hover({ x: 60, y: 70 }, 20, 60, { twist: 37 });
	out.dot = document.querySelector('.foolscap-hover-dot').style.transform.replace(/translate\([^)]*\) /, '');
	await wait(1200);
	out.hud = document.querySelector('.foolscap-hud').textContent.split('\n').filter((l) => /^pen|drawn ahead/.test(l));
	F.tools.pen = 'ballpoint'; F.host.toolsChanged(); write(30, 80, 120); out.ballpoint = S.notebook.strokes.at(-1).angle;
	// round trip
	const text = F.save ? F.save() : null; out.saved = !!text;
	// hover readies a tile whose ink is still to come
	const tiles = [...S.tiles.values()]; const t = tiles[0]; t.pending = true; const before = S.spare.length;
	S.spare.length = 0; S.readiedAt = 0;
	hover({ x: t.x0 + 20, y: t.y0 + 20 }, 50, 3);
	out.readied = { pendingAfter: t.pending, spare: S.spare.length };
	await wait(1200);
	out.hud2 = document.querySelector('.foolscap-hud').textContent.split('\n').filter((l) => /drawn ahead/.test(l));
	return out;
});
console.log(JSON.stringify(r, null, 1));
await page.screenshot({ path: 'nib-and-hover.png' });
await browser.close();

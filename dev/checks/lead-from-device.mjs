// Lead the pen: the tip drawn from the plugin's own guess and from a device's predicted events, timed and untimed.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const run = async (leadFrom, lead, withGuess, untimed) => {
		F.load(''); await new Promise((r) => setTimeout(r, 100)); F.tools.lead = lead; F.tools.leadFrom = leadFrom; F.host.toolsChanged();
		const L = S.layout; let clock = 70000; const pid = 500 + Math.floor(Math.random() * 1000);
		const pts = Array.from({ length: 90 }, (_, i) => ({ x: 40 + i * 0.6, y: 40 + Math.sin(i / 9) * 6 }));
		const mk = (kind, q, t) => { const r = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + q.x * L.sx, clientY: r.top + L.toCss(q.y), pressure: 0.35, buttons: kind === 'pointerup' ? 0 : 1 }); Object.defineProperty(e, 'timeStamp', { value: t }); return e; };
		let tipSeen = 0;
		pts.forEach((q, i) => {
			const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, (clock += 4));
			if (withGuess) e.getPredictedEvents = () => [1, 2, 3].map((k) => mk('pointermove', pts[Math.min(pts.length - 1, i + k)] , untimed ? clock : clock + 4 * k));
			(i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e);
			if (i === 60) { // is there ink ahead of the last real sample?
				const c = [...document.querySelectorAll('.foolscap-tile')][0]; const cr = c.getBoundingClientRect(), pr = col.getBoundingClientRect(); const k = c.width / cr.width;
				const a = pts[62]; const X = Math.round((pr.left + a.x * L.sx - cr.left) * k), Y = Math.round((pr.top + L.toCss(a.y) - cr.top) * k);
				const d = c.getContext('2d').getImageData(X - 2, Y - 2, 5, 5).data; let dark = 0; for (let j = 0; j < d.length; j += 4) if (d[j] < 100) dark++; tipSeen = dark;
			}
		});
		sc.dispatchEvent(mk('pointerup', pts[pts.length - 1], (clock += 4))); await new Promise((r) => setTimeout(r, 1300));
		return { tipSeen, strokes: S.notebook.strokes.length, pts: JSON.stringify(Array.from(S.notebook.strokes[0].pts)), hud: document.querySelector('.foolscap-hud')?.textContent.split('\n')[3] };
	};
	const off = await run('own', 0, false), own = await run('own', 12, false), dev = await run('device', 12, true), devNone = await run('device', 12, false), devUntimed = await run('device', 12, true, true), devShort = await run('device', 4, true);
	out.tipAheadOfPen = { off: off.tipSeen, own: own.tipSeen, device: dev.tipSeen, deviceWithNoGuess: devNone.tipSeen, deviceUntimed: devUntimed.tipSeen, deviceLead4ms: devShort.tipSeen };
	out.huds = [devNone.hud, devUntimed.hud, own.hud];
	out.sameInkSaved = [own.pts === off.pts, dev.pts === off.pts, devNone.pts === off.pts, devUntimed.pts === off.pts];
	out.hud = dev.hud;
	return out;
});
console.log(JSON.stringify(r, null, 1));
await browser.close();

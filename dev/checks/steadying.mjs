// The four ways of steadying a quick zigzag: is there ink under the pen mid-stroke, how far are corners cut, does lifting change pixels?
import { open } from './lib.mjs';
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const snap = () => { const c = document.querySelector('.foolscap-tile'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
	const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 8) n++; return n; };
	const run = async (set) => {
		F.load(''); await wait(120);
		Object.assign(F.tools, { lead: 0, leadFrom: 'own', adaptive: false, settle: false }, set.tools); F.tools.pens[F.tools.pen].motionSmoothing = set.ms ?? 5; F.host.toolsChanged();
		const L = S.layout; let clock = 90000 + Math.random() * 1000; const pid = 700 + Math.floor(Math.random() * 1000);
		// a quick zigzag with sharp turns, 0.5 mm a sample (120 mm/s)
		const pts = []; for (let i = 0; i < 120; i++) { const leg = Math.floor(i / 20), u = (i % 20) / 20; pts.push({ x: 40 + leg * 6 + u * 6, y: leg % 2 ? 52 - u * 12 : 40 + u * 12 }); }
		const mk = (kind, q, t) => { const r = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + q.x * L.sx, clientY: r.top + L.toCss(q.y), pressure: 0.4, buttons: kind === 'pointerup' ? 0 : 1 }); Object.defineProperty(e, 'timeStamp', { value: t }); return e; };
		let behind = 0, seen = 0;
		pts.forEach((q, i) => {
			const e = mk(i ? 'pointerrawupdate' : 'pointerdown', q, (clock += 1000 / 240));
			(i ? sc : document.elementFromPoint(e.clientX, e.clientY)).dispatchEvent(e);
			if (i > 5 && i % 20 === 12) { // mid-leg: is there ink under the pen right now?
				const c = document.querySelector('.foolscap-tile'); const cr = c.getBoundingClientRect(), pr = col.getBoundingClientRect(); const k = c.width / cr.width;
				const X = Math.round((pr.left + q.x * L.sx - cr.left) * k), Y = Math.round((pr.top + L.toCss(q.y) - cr.top) * k);
				const d = c.getContext('2d').getImageData(X - 1, Y - 1, 3, 3).data; let dark = 0; for (let j = 0; j < d.length; j += 4) if (d[j] < 120) dark++;
				seen++; if (dark < 5) behind++;
			}
		});
		const beforeLift = snap();
		sc.dispatchEvent(mk('pointerup', pts[pts.length - 1], (clock += 4))); await wait(80);
		const afterLift = snap();
		const stroke = S.notebook.strokes[0];
		// how close does the saved line come to each corner of the zigzag?
		let miss = 0;
		for (let leg = 1; leg < 6; leg++) { const cx = 40 + leg * 6, cy = leg % 2 ? 52 : 40; let best = 9; for (let i = 0; i < stroke.pts.length; i += 3) best = Math.min(best, Math.hypot(stroke.pts[i] / 100 - cx, stroke.pts[i + 1] / 100 - cy)); miss = Math.max(miss, best); }
		// and does a rebuild from the saved points give the page the same ink?
		const live = snap(); S.rebuild?.(); F.load(F.save ? F.save() : ''); await wait(200);
		return { strokes: S.notebook.strokes.length, points: stroke.pts.length / 3, inkNotUnderPen: `${behind}/${seen}`, pixelsChangedByLift: diff(beforeLift, afterLift), worstCornerMissMm: +miss.toFixed(3) };
	};
	out.plain = await run({});
	out.eased = await run({ tools: { adaptive: true } });
	out.untrailed = await run({ tools: { settle: true } });
	out.both = await run({ tools: { adaptive: true, settle: true } });
	out.untrailedLead8 = await run({ tools: { settle: true, lead: 8 } });
	out.plainLead8 = await run({ tools: { lead: 8 } });
	out.untrailedAt0 = await run({ tools: { settle: true }, ms: 0 });
	return out;
});
for (const [k, v] of Object.entries(r)) console.log(k.padEnd(16), JSON.stringify(v));
await browser.close();

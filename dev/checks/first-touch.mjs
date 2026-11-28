// How long the first sample of a stroke takes on a busy page, with and without a hover beforehand.
import { open } from './lib.mjs';
import { readFileSync } from 'node:fs';
const { browser, page } = await open('');
// A notebook with plenty of ink in it, in the old JSON form (what `foolscap.serialize()` gives): NOTEBOOK=/path/to/file
if (!process.env.NOTEBOOK) throw new Error('set NOTEBOOK to a serialized notebook with a few hundred strokes');
const text = readFileSync(process.env.NOTEBOOK, 'utf8');
const r = await page.evaluate(async (text) => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller'), col = document.querySelector('.foolscap-column');
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	F.load(text); await wait(1500);
	out.strokes = S.notebook.strokes.length;
	const L = S.layout; let clock = 5000; let pid = 40;
	const mk = (kind, q, down) => { const r0 = col.getBoundingClientRect(); const e = new PointerEvent(kind, { pointerId: pid, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: r0.left + q.x * L.sx, clientY: r0.top + L.toCss(q.y), pressure: down ? 0.4 : 0, buttons: down ? 1 : 0 }); Object.defineProperty(e, 'timeStamp', { value: (clock += 4.17) }); return e; };
	// the tile with the most ink in view
	const tiles = [...S.tiles.values()];
	const busy = (t) => S.notebook.strokes.filter((s) => s.box.maxX > t.x0 && s.box.minX < t.x0 + L.tw && s.box.maxY > t.y0 && s.box.minY < t.y0 + L.th).length;
	const t = tiles.sort((a, b) => busy(b) - busy(a))[0]; out.inkInTile = busy(t);
	const q = { x: t.x0 + L.tw / 2, y: t.y0 + L.th / 2 };
	sc.scrollTop = Math.max(0, L.toCss(q.y) - 300); await wait(800);
	const t2 = [...S.tiles.values()].find((u) => u.key === t.key) || t;
	out.inView = !!document.elementFromPoint(col.getBoundingClientRect().left + q.x * L.sx, col.getBoundingClientRect().top + L.toCss(q.y));
	const spent = {}; for (const name of ['inkTile', 'lay', 'putBack', 'measure', 'advance', 'feed', 'inkStored', 'predict', 'hover', 'ready']) { const f = S[name]; if (typeof f !== 'function') continue; S[name] = function (...a) { const t0 = performance.now(); try { return f.apply(this, a); } finally { spent[name] = (spent[name] || 0) + performance.now() - t0; } }; }
	const first = (prepare) => {
		pid++; t2.pending = true; S.spare.length = 0; S.readiedAt = 0;
		if (prepare) { const h = mk('pointermove', q, false); const t0 = performance.now(); document.elementFromPoint(h.clientX, h.clientY).dispatchEvent(h); out.hoverMs = +(performance.now() - t0).toFixed(2); }
		const e = mk('pointerdown', q, true); const el = document.elementFromPoint(e.clientX, e.clientY);
		for (const k in spent) delete spent[k]; const a = performance.now(); el.dispatchEvent(e); const b = performance.now(); out.last = Object.fromEntries(Object.entries(spent).map(([k, v]) => [k, +v.toFixed(2)]));
		sc.dispatchEvent(mk('pointerup', q, false)); S.undo();
		return +(b - a).toFixed(2);
	};
	out.firstTouchMs = { unprepared: [first(false), first(false), first(false)], afterHover: [first(true), first(true), first(true)] };
	return out;
}, text);
console.log(JSON.stringify(r));
await browser.close();

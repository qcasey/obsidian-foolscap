// What would Safari make of the outline? Slow writing on a pixel grid, at several smoothings,
// through the fill emulator: pixels inside the ink that came out empty (holes) or pale, and how
// far edge pixels are from the true coverage. To compare with an older outline, get it with
//   git show <commit>:src/ink/painter.ts > /tmp/painter-old.ts
// and trace with its Sweep alongside. 0.4.6 was checked against 0.4.5 this way.
import { test } from 'node:test';
import { Sweep as New, StrokePainter } from '../../src/ink/painter';
import { PENS } from '../../src/ink/pens';
import { Q, Shaper } from '../../src/ink/shaper';
import { Rec, accumulate } from './fill-emulator-lib';
const PX = 11.52; // device px per mm on the iPad at zoom 1 (dpr 2)
function wind(polys: number[][], x: number, y: number) { let w = 0; for (const p of polys) for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; const x0 = p[i]!, y0 = p[i + 1]!, x1 = p[j]!, y1 = p[j + 1]!; if (y0 <= y) { if (y1 > y && (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0) > 0) w++; } else if (y1 <= y && (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0) < 0) w--; } return w; }
test('emu', () => {
	let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	const G = 0.5 / 4.8; // half a CSS px in mm
	const kinds: Record<string, (i: number) => [number, number, number]> = {
		'smooth loops, fast': (i) => { const a = i * 0.11; return [1 + a * 0.5 + Math.sin(a) * 1.2, 4 - (1 - Math.cos(a)) * 1.6, 0.3 + 0.15 * Math.sin(a)]; },
		'small slow letters on the half-pixel grid': (i) => { const a = i * 0.035; return [Math.round((1 + a * 0.35 + Math.sin(a) * 0.6 + (rnd() - 0.5) * 0.04) / G) * G, Math.round((3.5 - (1 - Math.cos(a * 1.7)) * 0.9 + (rnd() - 0.5) * 0.04) / G) * G, 0.3 + 0.15 * Math.sin(i * 0.05) + (rnd() - 0.5) * 0.06]; },
	};
	const G2 = 0.117;
	kinds['dawdling'] = (i) => { const a = i * 0.05; return [Math.round((1 + i * 0.02 + Math.sin(a) * 1.5 + (rnd() - 0.5) * 0.1) / G2) * G2, Math.round((3 + Math.cos(a * 1.3) * 2 + (rnd() - 0.5) * 0.1) / G2) * G2, 0.25 + 0.2 * Math.sin(i * 0.07) + (rnd() - 0.5) * 0.1]; };
	delete kinds['smooth loops, fast'];
	for (const [name, at] of Object.entries(kinds)) for (const [ms, settle] of [[0, false], [2, false], [6, false], [2, true], [6, true]] as const) for (const pen of ['fountain'] as const) {
		const def = PENS[pen]; const sh = new Shaper(def, { ...def.tuning, motionSmoothing: ms }, def.size, true, { settle });
		const n = name.startsWith('smooth') ? 220 : 500;
		for (let i = 0; i < n; i++) { const [x, y, p] = at(i); sh.push(x, y, p, i * 4.1667); }
		sh.finish();
		const sp = new StrokePainter(1.5 / PX); for (let i = 0; i < sh.out.length; i += 3) sp.add(sh.out[i]! / Q, sh.out[i + 1]! / Q, sh.out[i + 2]! / Q); sp.end();
		const W = 150, H = 70; const res: string[] = [];
		const recN = new Rec(PX); new New(def).trace(recN as unknown as Path2D, sp.nibs); recN.flush();
		// the true ink: the new outline under the non-zero rule, 6×6 samples a pixel
		const ref = new Float32Array(W * H);
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let c = 0; for (let sy = 0; sy < 6; sy++) for (let sx = 0; sx < 6; sx++) if (wind(recN.polys, x + (sx + 0.5) / 6, y + (sy + 0.5) / 6) !== 0) c++; ref[y * W + x] = c / 36; }
		for (const [label, S] of [['now', New]] as const) {
			const rec = new Rec(PX); new S(def).trace(rec as unknown as Path2D, sp.nibs); rec.flush();
			const acc = accumulate(rec.polys, W, H);
			let holes = 0, light = 0, edge = 0, over = 0, under = 0, edgeN = 0, verts = 0;
			for (const p of rec.polys) verts += p.length / 2;
			for (let i = 0; i < W * H; i++) { const got = Math.min(1, Math.abs(acc[i]!)); const want = ref[i]!; if (want > 0.999) { if (got < 0.5) holes++; else if (got < 0.9) light++; } else if (want > 0.02) { edgeN++; edge += Math.abs(got - want); if (got > want + 0.08) over++; if (got < want - 0.08) under++; } }
			res.push(`${label}: holes ${holes}, pale ${light}, edge error ${(100 * edge / edgeN).toFixed(1)}% (darker ${over}, lighter ${under} of ${edgeN}), ${verts} points`);
		}
		let rev = 0; for (let i = 6; i < sh.out.length; i += 3) { const ax = sh.out[i - 3]! - sh.out[i - 6]!, ay = sh.out[i - 2]! - sh.out[i - 5]!, bx = sh.out[i]! - sh.out[i - 3]!, by = sh.out[i + 1]! - sh.out[i - 2]!; if (ax * bx + ay * by < 0) rev++; }
		console.log(`${name} | ${pen} smoothing ${ms}${settle ? ' untrailed' : ''} | points ${sh.out.length / 3}, turns past a right angle ${rev} | ${res.join(' | ')}`);
	}
});

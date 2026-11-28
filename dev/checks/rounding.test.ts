// What rounding a pencil's positions to a device pixel costs, and what gets it back.
// Three made-up paths (small letters, a long quick stroke, a V with a sharp foot) through the
// shaper from exact positions and from rounded ones. "kinks" is how far each point sits off the
// line between its neighbours, in device pixels: the lumpiness of the line.
// Found with this: exact 0.12 px; rounded, plain smoothing 2 / 4 / 6: 0.29 / 0.19 / 0.18;
// rounded, smoothing without trailing: 0.15, with the foot of the V kept.
import { test } from 'node:test';
import { PENS } from '../../src/ink/pens';
import { Q, Shaper } from '../../src/ink/shaper';
const PXMM = 10.4, G = 0.5 / 5.2;
type P = (t: number) => [number, number];
const paths: Record<string, { at: P; T: number }> = {
	'small letters, 5-40 mm/s': { at: (t) => [20 + 12 * t + 0.8 * Math.sin(2 * Math.PI * 3.1 * t), 20 + 1.6 * Math.sin(2 * Math.PI * 2.3 * t + 1)], T: 1.6 },
	'long quick stroke, 120 mm/s': { at: (t) => [20 + 60 * t + 8 * t * t, 20 + 104 * t - 30 * t * t], T: 0.25 },
	// down a leg, slowing into a sharp corner, and up the other: speed 0 at the corner
	'a V, sharp at the foot': { at: (t) => { const u = Math.min(1, t / 0.4); const s = (1 - Math.cos(u * Math.PI * 2)) / 2; const leg = u < 0.5 ? 1 - Math.cos(u * Math.PI) : 1 + (-Math.cos(u * Math.PI)); const d = leg; return d < 1 ? [20 + d * 2, 20 + d * 6] : [22 + (d - 1) * 2.2, 26 - (d - 1) * 6]; }, T: 0.4 },
};
function off(at: P, x: number, y: number, t: number): number { let best = Infinity; for (let u = t - 0.09; u <= t + 0.03; u += 0.0003) { const [a, b] = at(u); best = Math.min(best, Math.hypot(x - a, y - b)); } return best; }
test('q', () => {
	const pen = PENS.fountain; const g = G;
	const opts: [string, number, object][] = [['plain 2', 2, {}], ['plain 4', 4, {}], ['plain 6', 6, {}], ['untrailed 0 (no grain)', 0, { settle: true }], ['untrailed 0', 0, { settle: true, grain: g }], ['untrailed 2', 2, { settle: true, grain: g }], ['untrailed 4', 4, { settle: true, grain: g }], ['both 2', 2, { settle: true, adaptive: true, grain: g }]];
	for (const [name, { at, T }] of Object.entries(paths)) {
		console.log(`== ${name}`);
		for (const [label, ms, st] of [['exact positions, smoothing 0', 0, {}] as [string, number, object], ...opts]) {
			const exact = label.startsWith('exact');
			const sh = new Shaper(pen, { ...pen.tuning, motionSmoothing: ms }, pen.size, true, st);
			const times: number[] = []; let trail = 0, tn = 0, tailLen = 0;
			const N = Math.round(T * 240);
			for (let i = 0; i <= N; i++) {
				const t = i / 240; let [x, y] = at(t);
				if (!exact) { x = Math.round(x / G) * G; y = Math.round(y / G) * G; }
				const before = sh.out.length; sh.push(x, y, 0.35, 1000 + t * 1000);
				for (let k = before; k < sh.out.length; k += 3) times.push(t);
				if (i > 10) { const [ix, iy] = at(t); trail += Math.hypot(sh.out[sh.out.length - 3]! / Q - ix, sh.out[sh.out.length - 2]! / Q - iy); tn++; }
			}
			const before = sh.out.length; sh.finish(); for (let k = before; k < sh.out.length; k += 3) times.push(T);
			let sum = 0, worst = 0, rough = 0, rn = 0, n = 0;
			for (let k = 0; k < sh.out.length; k += 3) {
				const d = off(at, sh.out[k]! / Q, sh.out[k + 1]! / Q, times[k / 3]!) * PXMM; sum += d * d; worst = Math.max(worst, d); n++;
				if (k >= 3 && k + 5 < sh.out.length) { const ax = sh.out[k - 3]! / Q, ay = sh.out[k - 2]! / Q, bx = sh.out[k + 3]! / Q, by = sh.out[k + 4]! / Q, px = sh.out[k]! / Q, py = sh.out[k + 1]! / Q; const L = Math.hypot(bx - ax, by - ay) || 1; const dev = Math.abs((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / L * PXMM; rough += dev * dev; rn++; }
			}
			// how close the ink gets to the foot of the V
			let foot = ''; if (name.startsWith('a V')) { let best = Infinity; for (let k = 0; k < sh.out.length; k += 3) best = Math.min(best, Math.hypot(sh.out[k]! / Q - 22, sh.out[k + 1]! / Q - 26)); foot = ` | misses the foot by ${(best * PXMM).toFixed(2)} px`; }
			console.log(`${label.padEnd(34)} | kinks ${Math.sqrt(rough / Math.max(1, rn)).toFixed(3)} px | off path rms ${Math.sqrt(sum / n).toFixed(2)}, worst ${worst.toFixed(2)} px | settled ink ${(trail / tn).toFixed(2)} mm behind${foot}`);
		}
	}
});

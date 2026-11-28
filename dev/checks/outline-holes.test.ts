// Does the outline of a stroke ever leave a hole, wind backwards, or spill outside the nib's sweep?
// A slow hand on positions rounded to a pixel grid: the case that left holes before 0.4.6.
// Prints only the trials that go wrong, so silence is a pass. Slow: a few seconds a seed.
import { test } from 'node:test';
import { emptyBox, nibsBox, StrokePainter, Sweep } from '../../src/ink/painter';
import { PENS } from '../../src/ink/pens';
import { Q, Shaper } from '../../src/ink/shaper';
class FakePath {
	polys: [number, number][][] = [];
	moveTo(x: number, y: number) { this.polys.push([[x, y]]); }
	lineTo(x: number, y: number) { this.polys[this.polys.length - 1]?.push([x, y]); }
	arc(x: number, y: number, r: number, from: number, to: number, acw = false) { this.ellipse(x, y, r, r, 0, from, to, acw); }
	ellipse(x: number, y: number, rx: number, ry: number, rot: number, from: number, to: number, acw = false) {
		const turn = Math.PI * 2; let d = to - from;
		if (!acw) { if (d < 0) d = (d % turn) + turn; if (d > turn) d = turn; } else { if (d > 0) d = (d % turn) - turn; if (d < -turn) d = -turn; }
		const n = Math.max(2, Math.ceil(Math.abs(d) / 0.05)); const c = Math.cos(rot), sn = Math.sin(rot);
		for (let i = 0; i <= n; i++) { const a = from + (d * i) / n; const px = rx * Math.cos(a), py = ry * Math.sin(a); this.lineTo(x + px * c - py * sn, y + px * sn + py * c); }
	}
	closePath() {}
	winding(x: number, y: number) { let w = 0; for (const poly of this.polys) for (let i = 0; i < poly.length; i++) { const p = poly[i]!, q = poly[(i + 1) % poly.length]!; if (p[1] <= y) { if (q[1] > y && (q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1]) > 0) w++; } else if (q[1] <= y && (q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1]) < 0) w--; } return w; }
}
function depth(nibs: number[], nib: { aspect: number; angle: number }, x: number, y: number) {
	const rot = (-nib.angle * Math.PI) / 180, c = Math.cos(rot), sn = Math.sin(rot), k = Math.min(1, Math.max(0.05, nib.aspect));
	const to = (px: number, py: number): [number, number] => [px * c + py * sn, (-px * sn + py * c) / k];
	const [qx, qy] = to(x, y); let best = Infinity;
	for (let i = 0; i + 2 < nibs.length; i += 3) { const [ax, ay] = to(nibs[i]!, nibs[i + 1]!); if (Math.abs(qx - ax) > 3 || Math.abs(qy - ay) > 3) continue; best = Math.min(best, Math.hypot(qx - ax, qy - ay) / nibs[i + 2]!); }
	return best;
}
test('holes', () => {
	for (let s0 = 1; s0 < 12; s0++) {
	let seed = s0 * 7919; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	for (const [pen, ms, jit, speed] of [['fountain', 0, 0.05, 0.03]] as const) {
		for (const step of [0.15]) {
			const def = PENS[pen]; const sh = new Shaper(def, { ...def.tuning, motionSmoothing: ms }, def.size, true);
			for (let i = 0; i < 300; i++) { const a = i * 0.05; const G = 0.117; sh.push(Math.round((20 + i * speed + Math.sin(a) * 1.5 + (rnd() - 0.5) * 2 * jit) / G) * G, Math.round((20 + Math.cos(a * 1.3) * 2 + (rnd() - 0.5) * 2 * jit) / G) * G, 0.25 + 0.2 * Math.sin(i * 0.07) + (rnd() - 0.5) * 0.1, i * 4.1667); }
			sh.finish();
			const p = new StrokePainter(step); for (let i = 0; i < sh.out.length; i += 3) p.add(sh.out[i]! / Q, sh.out[i + 1]! / Q, sh.out[i + 2]! / Q); p.end();
			const path = new FakePath(); new Sweep(def).trace(path as unknown as Path2D, p.nibs);
			const box = emptyBox(); nibsBox(p.nibs, 0, p.count, box);
			let inside = 0, holes = 0, wrong = 0, spill = 0;
			// a fast winding count: flatten once, bucket edges by row
			const edges: number[][] = []; for (const poly of path.polys) for (let i = 0; i < poly.length; i++) { const a = poly[i]!, b = poly[(i + 1) % poly.length]!; edges.push([a[0], a[1], b[0], b[1]]); }
			const wind = (x: number, y: number) => { let w = 0; for (const e of edges) { if (e[1]! <= y) { if (e[3]! > y && (e[2]! - e[0]!) * (y - e[1]!) - (x - e[0]!) * (e[3]! - e[1]!) > 0) w++; } else if (e[3]! <= y && (e[2]! - e[0]!) * (y - e[1]!) - (x - e[0]!) * (e[3]! - e[1]!) < 0) w--; } return w; };
			for (let y = box.minY; y <= box.maxY; y += 0.025) for (let x = box.minX; x <= box.maxX; x += 0.025) {
				const d = depth(p.nibs, def, x, y); if (d > 1.3) continue; const w = wind(x, y);
				if (d < 0.97) { inside++; if (w === 0) { holes++; if (holes === 1) { console.log('hole at', x.toFixed(3), y.toFixed(3)); const near: string[] = []; for (let i = 0; i < p.nibs.length; i += 3) if (Math.hypot(p.nibs[i]! - x, p.nibs[i + 1]! - y) < 0.5) near.push(`${i / 3}:[${p.nibs[i]!.toFixed(4)},${p.nibs[i + 1]!.toFixed(4)},${p.nibs[i + 2]!.toFixed(4)}]`); console.log(near.join(' ')); } } else if (w < 0) wrong++; } else if (d > 1.15 && w !== 0) spill++;
			}
			if (holes) console.log(`seed ${s0} ${pen} smoothing ${ms} jitter ${jit} step ${step}: placements ${p.count}, inside ${inside}, holes ${holes}, wound backwards ${wrong}, outside ${spill}`);
		}
	}
	}
});

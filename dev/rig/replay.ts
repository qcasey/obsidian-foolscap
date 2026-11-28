// Put a log saved by the rig ("Save log") through the real pen and say how lumpy the line comes out:
// as the page was handed the pencil's samples, with repeated samples left out, and from what the
// pencil really did, rounded and exact.
//
//   xcrun devicectl device copy from --device <id> --domain-type appDataContainer \
//     --domain-identifier org.photopanda.foolscap-rig --source Documents/rig-HHMMSS.json --destination log.json
//   npx esbuild dev/rig/replay.ts --bundle --platform=node --format=esm --outfile=/tmp/replay.mjs && node /tmp/replay.mjs log.json
//
// Since 0.4.11 the pen itself leaves repeats out, so the first two lines of each block agree.
import { readFileSync } from 'node:fs';
import { Shaper, Q } from '../../src/ink/shaper';
import { PENS } from '../../src/ink/pens';
const d = JSON.parse(readFileSync(process.argv[2]!, 'utf8'));
const SX = Number(process.argv[3] ?? 5.2); // css px per mm at zoom 1 (a guess; only scales the numbers)
type Smp = { x: number; y: number; p: number; t: number };
const seen: number[] = d.seen, h: number[] = d.page.heard;
// native strokes
const nat: Smp[][] = [];
for (let i = 0; i < seen.length; i += 6) { const r = seen.slice(i, i + 6); if (r[0] === 0) nat.push([]); nat[nat.length - 1]?.push({ x: r[1]!, y: r[2]!, p: r[3]!, t: r[4]! }); }
// heard strokes exactly as a page gets them: down, then for each pointermove its coalesced list, then up
const heard: Smp[][] = []; let cur: Smp[] | null = null;
for (let i = 0; i < h.length; i += 8) {
	const [kind, which, x, y, p, t, , buttons] = h.slice(i, i + 8) as number[];
	if (kind === 0) { cur = [{ x: x!, y: y!, p: p!, t: t! }]; heard.push(cur); }
	else if (kind === 1 && which === 1 && buttons === 1 && cur) cur.push({ x: x!, y: y!, p: p!, t: t! });
	else if (kind === 2 && cur) { cur.push({ x: x!, y: y!, p: p!, t: t! }); cur = null; }
}
const inOrder = (s: Smp[]) => { const out: Smp[] = []; for (const q of s) { const l = out[out.length - 1]; if (l && (q.t < l.t || (q.t === l.t && q.x === l.x && q.y === l.y))) continue; out.push(q); } return out; };
const round = (s: Smp[]) => s.map((q) => ({ ...q, x: Math.round(q.x * 2) / 2, y: Math.round(q.y * 2) / 2 }));
const grain = 0.5 / SX;
const rough = (strokes: Smp[][], steadying: object) => {
	let sum = 0, m = 0, pts = 0, back = 0;
	for (const s of strokes) {
		if (s.length < 12) continue;
		const sh = new Shaper(PENS.fountain, { ...PENS.fountain.tuning, motionSmoothing: Number(d.page.motion ?? 0) }, 0.45, true, steadying);
		for (const q of s) sh.push(q.x / SX, q.y / SX, q.p || 0.02, q.t);
		sh.finish();
		const o = sh.out; pts += o.length / 3;
		for (let k = 3; k + 5 < o.length; k += 3) {
			const ax = o[k]! - o[k - 3]!, ay = o[k + 1]! - o[k - 2]!, bx = o[k + 3]! - o[k]!, by = o[k + 4]! - o[k + 1]!;
			if (ax * bx + ay * by < 0) back++; // the line doubles back on itself
			const len = Math.hypot(o[k + 3]! - o[k - 3]!, o[k + 4]! - o[k - 2]!) || 1;
			sum += (Math.abs((o[k + 3]! - o[k - 3]!) * (o[k + 1]! - o[k - 2]!) - (o[k + 4]! - o[k - 2]!) * (o[k]! - o[k - 3]!)) / len / Q) ** 2; m++;
		}
	}
	return `${(Math.sqrt(sum / m) * 1000).toFixed(1).padStart(6)} µm lumpy, ${String(back).padStart(4)} doublings-back in ${pts} points`;
};
const rep = heard.reduce((a, s) => a + s.length, 0), ord = heard.reduce((a, s) => a + inOrder(s).length, 0), n = nat.reduce((a, s) => a + s.length, 0);
console.log(`samples: pencil gave ${n}; page was handed ${rep}; ${ord} of those are new`);
for (const [name, st] of [['plain (smoothing ' + d.page.motion + ')', {}], ['smooth without trailing, long', { settle: true, grain }]] as const) {
	console.log(name);
	console.log('  as the page was handed them  ', rough(heard, st));
	console.log('  the same, repeats left out   ', rough(heard.map(inOrder), st));
	console.log('  pencil, rounded by the rig   ', rough(nat.map(round), st));
	console.log('  pencil, exact                ', rough(nat, 'settle' in st ? { settle: true } : {}));
}

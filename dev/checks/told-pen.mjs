// foolscap.pen(): samples handed to the surface as plain numbers, exact and rounded. This is the door a native shell would use.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const col = document.querySelector('.foolscap-column'); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const L = S.layout; const r0 = col.getBoundingClientRect(); let clock = 123456.0;
	const at = (i) => [r0.left + (40 + i * 0.137) * L.sx, r0.top + L.toCss(40 + Math.sin(i / 9) * 3), 0.4, (clock += 1000 / 240)];
	const stroke = (hold) => {
		F.pen('hover', at(0), hold); F.pen('hover', at(0), hold);
		F.pen('down', at(0), hold);
		for (let i = 1; i < 90; i += 2) F.pen('move', [...at(i), ...at(i + 1)], hold);
		F.pen('up', at(91), hold); clock += 300;
	};
	F.tools.pen = 'calligraphy'; F.tools.nibTurns = true; F.tools.settle = true; F.host.toolsChanged();
	stroke({ up: 0.9, round: 70 * Math.PI / 180, roll: 12 });
	const a = S.notebook.strokes.at(-1);
	out.exact = { points: a.pts.length / 3, angle: a.angle, firstX: a.pts[0], grain: S.takes.at(-1).grain, samples: S.takes.at(-1).s.length / 4, fractional: S.takes.at(-1).s.slice(0, 8).map((v) => +v.toFixed(4)) };
	await wait(1100); out.hud1 = document.querySelector('.foolscap-hud').textContent.split('\n').filter((l) => /^pen|steady|late/.test(l));
	// a second surface state: rounded positions, as Safari would give them
	for (let k = 0; k < 2; k++) stroke({ up: 0.9, round: 70 * Math.PI / 180, rounded: true });
	out.rounded = { grain: +S.takes.at(-1).grain.toFixed(4), strokes: S.notebook.strokes.length };
	await wait(1100); out.hud2 = document.querySelector('.foolscap-hud').textContent.split('\n').filter((l) => /steady|positions/.test(l));
	return out;
});
console.log(JSON.stringify(r, null, 1));
await browser.close();

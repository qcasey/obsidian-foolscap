// Drive the dev harness (dev/harness.html) in headless Chrome with a made-up pen.
//
//   npm run harness                  build dev/harness.js first, and again after any change to src/
//   node dev/checks/basics.mjs       run one check; each prints what it found
//
// Needs Playwright and a Chrome. Neither is a dependency of the plugin:
//   npm i --no-save playwright       or point PLAYWRIGHT_DIR at a node_modules that has it
//   CHROME=/path/to/chrome           if it should not use the Chrome that is installed
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.FS_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function playwright() {
	try {
		return await import('playwright');
	} catch {
		return createRequire(process.env.PLAYWRIGHT_DIR || '/opt/npm-tools/node_modules/')('playwright');
	}
}

/** Open the harness. `query` is its query string, e.g. '?hud=1&dark=1'. The viewport is an 11-inch iPad's, at its pixel ratio. */
export async function open(query = '', viewport = { width: 1194, height: 834 }, scale = 2) {
	const { chromium } = await playwright();
	const where = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' };
	const browser = await chromium.launch({ ...where, args: ['--no-sandbox'] });
	const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
	page.on('console', (m) => {
		if (!m.text().includes('willReadFrequently')) console.log('[page]', m.text());
	});
	page.on('pageerror', (e) => console.log('[pageerror]', e.message));
	await page.goto('file://' + ROOT + '/dev/harness.html' + query);
	await page.waitForTimeout(300);
	await page.evaluate(installHelpers);
	return { browser, page };
}

// Runs in the page.
function installHelpers() {
	const HZ = 240, DT = 1000 / HZ;
	const gen = {
		// cursive loops like "elelel"
		loops(x0, y0, n, w, h, speed = 1) {
			const pts = []; const T = n * 2 * Math.PI; const step = 0.11 * speed;
			for (let a = 0; a <= T; a += step) {
				const tall = (Math.floor(a / (2 * Math.PI)) % 2) ? 1 : 0.55;
				const x = x0 + (a / (2 * Math.PI)) * w + Math.sin(a) * w * 0.32;
				const y = y0 - (1 - Math.cos(a)) * 0.5 * h * tall;
				pts.push([x, y]);
			}
			return pts;
		},
		arches(x0, y0, n, w, h) { // mmmm
			const pts = [];
			for (let a = 0; a <= n * Math.PI; a += 0.12) {
				pts.push([x0 + (a / Math.PI) * w, y0 - Math.abs(Math.sin(a)) * h]);
			}
			return pts;
		},
		zigzag(x0, y0, n, w, h) {
			const pts = [];
			for (let i = 0; i <= n * 16; i++) {
				const u = i / 16; const k = Math.floor(u); const f = u - k;
				pts.push([x0 + u * w, y0 - (k % 2 ? 1 - f : f) * h]);
			}
			return pts;
		},
		line(x0, y0, x1, y1, n = 40) {
			const pts = []; for (let i = 0; i <= n; i++) pts.push([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]); return pts;
		},
		circle(cx, cy, r, turns = 1.05) {
			const pts = []; for (let a = -Math.PI / 2; a <= turns * 2 * Math.PI - Math.PI / 2; a += 0.09) pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); return pts;
		},
		flourish(x0, y0, s) {
			const pts = [];
			for (let u = 0; u <= 1; u += 0.008) {
				const a = u * Math.PI * 3.2;
				pts.push([x0 + u * 46 * s + Math.sin(a) * 7 * s * (1 - u * 0.4), y0 + Math.cos(a * 0.9) * 6 * s * (1 - u) - u * 4 * s]);
			}
			return pts;
		},
	};
	// Attach pressure + time: heavier on downstrokes, ramp in and out.
	function pen(pts, { base = 0.16, down = 0.22, ramp = 6, slow = 1 } = {}) {
		const out = []; let t = 0;
		for (let i = 0; i < pts.length; i++) {
			const [x, y] = pts[i];
			const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
			const dy = next[1] - prev[1], dx = next[0] - prev[0];
			const dir = dy / (Math.hypot(dx, dy) || 1); // +1 = straight down
			let p = base + down * Math.max(0, dir) + 0.03 * Math.sin(i * 0.7);
			const edge = Math.min(i, pts.length - 1 - i);
			p *= Math.min(1, (edge + 0.3) / ramp);
			out.push({ x, y, p: Math.max(0.01, p), t });
			t += DT * slow;
		}
		return out;
	}
	async function play(strokes, { type = 'pen', frame = 0 } = {}) {
		const sc = document.querySelector('.foolscap-scroller');
		const col = document.querySelector('.foolscap-column');
		const L = window.foolscap.surface.layout;
		let id = 20; let clock = 1000;
		for (const s of strokes) {
			// bring the stroke into view first
			const want = L.toCss(s[0].y) - sc.clientHeight / 2;
			if (Math.abs(sc.scrollTop - want) > sc.clientHeight / 3 && L.zoom === 1) { sc.scrollTop = Math.max(0, want); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }
			const r = col.getBoundingClientRect();
			id++;
			const fire = (kind, q) => {
				const cy = r.top + L.toCss(q.y);
				const e = new PointerEvent(kind, { pointerId: id, pointerType: type, isPrimary: true, bubbles: true, cancelable: true,
					clientX: r.left + q.x * L.sx, clientY: cy, pressure: kind === 'pointerup' ? 0 : (type === 'pen' ? q.p : 0.5), buttons: kind === 'pointerup' ? 0 : 1, button: 0 });
				Object.defineProperty(e, 'timeStamp', { value: clock + q.t });
				(kind === 'pointerdown' ? document.elementFromPoint(e.clientX, e.clientY) ?? sc : sc).dispatchEvent(e);
			};
			fire('pointerdown', s[0]);
			for (let i = 1; i < s.length; i++) {
				fire('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', s[i]);
				if (frame && i % frame === 0) await new Promise((r) => requestAnimationFrame(r));
			}
			fire('pointerup', s[s.length - 1]);
			clock += s[s.length - 1].t + 300;
		}
	}
	// A page of varied marks starting at (x, y) mm; `k` scales the handwriting.
	function specimen(x, y, k = 1) {
		const S = [];
		S.push(pen(gen.loops(x, y, 9, 5.2 * k, 9 * k)));
		S.push(pen(gen.arches(x + 60 * k, y, 6, 4.2 * k, 5 * k)));
		S.push(pen(gen.zigzag(x + 96 * k, y, 8, 3.2 * k, 6 * k), { base: 0.2 }));
		S.push(pen(gen.circle(x + 138 * k, y - 4 * k, 4.5 * k)));
		S.push(pen(gen.line(x + 150 * k, y - 8 * k, x + 150 * k, y + 1 * k), { base: 0.3 }));
		S.push(pen(gen.line(x + 154 * k, y, x + 164 * k, y - 8 * k)));
		S.push(pen(gen.line(x + 157 * k, y - 8 * k, x + 167 * k, y)));
		S.push(pen([[x + 172 * k, y - 0.5]], { base: 0.3 }));
		return S;
	}
	window.ink = { gen, pen, play, specimen };
}

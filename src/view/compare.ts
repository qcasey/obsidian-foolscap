// "Which of these is my handwriting?" The last thing written, drawn again from the pen's
// own samples with each way of steadying the line, one above the other, with the path
// the pen really took laid over it. It shows the shape each setting leaves behind; how
// the line feels while it is being drawn is something only writing with it can tell.

import { inkColor } from '../ink/colors';
import { strokePath } from '../ink/painter';
import { PENS, type PenId } from '../ink/pens';
import { Q, Shaper, type Steadying } from '../ink/shaper';
import { heading, segmented } from './controls';
import { button, el, sizeCanvas } from './dom';
import { TAIL_WAIT, type SurfaceHost } from './host';

/** One stroke as the pen gave it. */
export interface Take {
	pen: PenId;
	/** Tip size, mm */
	size: number;
	color: string;
	/** The angle its nib was held at, degrees */
	angle: number;
	/** The pen reported force */
	force: boolean;
	/** The step its positions were rounded to, page mm; 0 if they were fine */
	grain: number;
	/** Samples, flat: x, y in page mm, force 0–1, time in ms */
	s: number[];
}

/** A pause this long between strokes, in ms, starts a new piece of writing. */
const PAUSE = 1500;
/** The most that is drawn again: strokes, and page mm across and down. */
const MOST = 40;
const WIDEST = 90;
const TALLEST = 30;

const WAYS: readonly { label: string; adaptive: boolean; settle: boolean }[] = [
	{ label: 'Plain', adaptive: false, settle: false },
	{ label: 'Eases off with speed', adaptive: true, settle: false },
	{ label: 'Without trailing', adaptive: false, settle: true },
	{ label: 'Both', adaptive: true, settle: true },
];

/** The last run of strokes written without a long pause, as far back as fits. */
export function lastWriting(takes: readonly Take[]): Take[] {
	const out: Take[] = [];
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = takes.length - 1; i >= 0 && out.length < MOST; i--) {
		const t = takes[i] as Take;
		const next = out[0];
		if (next && (next.s[3] as number) - (t.s[t.s.length - 1] as number) > PAUSE) break;
		let a = minX;
		let b = minY;
		let c = maxX;
		let d = maxY;
		for (let k = 0; k + 3 < t.s.length; k += 4) {
			a = Math.min(a, t.s[k] as number);
			c = Math.max(c, t.s[k] as number);
			b = Math.min(b, t.s[k + 1] as number);
			d = Math.max(d, t.s[k + 1] as number);
		}
		if (out.length && (c - a > WIDEST || d - b > TALLEST)) break;
		minX = a;
		minY = b;
		maxX = c;
		maxY = d;
		out.unshift(t);
	}
	return out;
}

/** One stroke's samples through the pen again. Returns the points it leaves, in the units strokes are saved in. */
export function reshape(take: Take, host: SurfaceHost, motion: number, width: number, steadying: Steadying): number[] {
	const tuning = { ...host.tools.pens[take.pen], motionSmoothing: motion, widthSmoothing: width };
	const shaper = new Shaper(PENS[take.pen], tuning, take.size, take.force, { ...steadying, grain: take.grain, wait: TAIL_WAIT[host.tools.tail] });
	for (let k = 0; k + 3 < take.s.length; k += 4) shaper.push(take.s[k] as number, take.s[k + 1] as number, take.s[k + 2] as number, take.s[k + 3] as number);
	shaper.finish();
	return shaper.out;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** A few values to choose between, always including the one in use. */
function around(values: readonly number[], current: number): number[] {
	return Array.from(new Set([...values, current])).sort((a, b) => a - b);
}

export function openCompare(root: HTMLElement, host: SurfaceHost, takes: readonly Take[]): () => void {
	const wrap = el(root, 'div', 'foolscap-sheet-wrap');
	const sheet = el(wrap, 'div', 'foolscap-sheet foolscap-compare');
	const close = () => wrap.remove();
	wrap.addEventListener('pointerdown', (e) => {
		if (e.target === wrap) close();
	});
	const finish = () => {
		const done = button(sheet, 'foolscap-sheet-done', null, close);
		done.textContent = 'Done';
		return close;
	};

	el(sheet, 'div', 'foolscap-sheet-title', 'Compare smoothing');
	const writing = lastWriting(takes);
	if (!writing.length) {
		el(sheet, 'p', undefined, 'Write a word or two with a pen, then open this again. It draws what you wrote with each way of steadying the line, so you can see what each one does to your own hand.');
		return finish();
	}
	el(sheet, 'p', undefined, 'The last thing you wrote, drawn again from the pencil\'s own samples with each way of steadying the line. The red hairline is the path the pencil really took.');

	const tools = host.tools;
	const pen = (writing[writing.length - 1] as Take).pen;
	let motion = tools.pens[pen].motionSmoothing;
	let width = tools.pens[pen].widthSmoothing;
	let path = true;

	heading(sheet, 'Motion smoothing');
	segmented(sheet, around([0, 2, 5, 8], motion).map((v) => ({ id: String(v), label: String(v) })), String(motion), (id) => {
		motion = Number(id);
		paint();
	});
	heading(sheet, 'Width smoothing');
	segmented(sheet, around([0, 0.2, 0.4, 0.7], width).map((v) => ({ id: String(v), label: pct(v) })), String(width), (id) => {
		width = Number(id);
		paint();
	});
	heading(sheet, 'Pencil\'s path');
	segmented(sheet, [{ id: 'on', label: 'Show' }, { id: 'off', label: 'Hide' }], 'on', (id) => {
		path = id === 'on';
		paint();
	});

	const rows = WAYS.map((way) => {
		const row = el(sheet, 'div', 'foolscap-compare-row');
		const head = el(row, 'div', 'foolscap-compare-head');
		const label = el(head, 'span');
		const use = button(head, 'foolscap-link', null, () => {
			tools.pens[pen].motionSmoothing = motion;
			tools.pens[pen].widthSmoothing = width;
			tools.adaptive = way.adaptive;
			tools.settle = way.settle;
			host.toolsChanged();
			paint();
		});
		use.textContent = 'Use this';
		const figure = el(row, 'div', 'foolscap-demo');
		return { way, label, use, canvas: el(figure, 'canvas') };
	});
	const rounded = writing.some((t) => t.grain > 0);
	el(
		sheet,
		'div',
		'foolscap-note',
		`Your ${PENS[pen].name.toLowerCase()}, enlarged. This is the shape each one leaves on the page.` +
			(rounded
				? ' This device rounds the pencil\'s place to a pixel, which is the fine staircase in the red path. The two rows without trailing iron it out at any setting; the other two only as far as the slider smooths it.'
				: ' With motion smoothing at 0 all four are the same line: the pencil\'s own.'),
	);

	// What was written, in page mm, with room for the width of the line.
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const t of writing) {
		for (let k = 0; k + 3 < t.s.length; k += 4) {
			minX = Math.min(minX, t.s[k] as number);
			maxX = Math.max(maxX, t.s[k] as number);
			minY = Math.min(minY, t.s[k + 1] as number);
			maxY = Math.max(maxY, t.s[k + 1] as number);
		}
	}
	const pad = 1.2;
	minX -= pad;
	minY -= pad;
	maxX += pad;
	maxY += pad;

	const win = root.ownerDocument.defaultView ?? window;
	const paint = () => {
		const dark = root.classList.contains('is-dark-paper');
		const dpr = win.devicePixelRatio || 1;
		for (const r of rows) {
			const yours =
				tools.adaptive === r.way.adaptive && tools.settle === r.way.settle && tools.pens[pen].motionSmoothing === motion && tools.pens[pen].widthSmoothing === width;
			r.label.textContent = yours ? `${r.way.label} · yours` : r.way.label;
			r.use.classList.toggle('is-hidden', yours);
			const w = r.canvas.clientWidth;
			if (!w) continue;
			// As large as fits the sheet, but not so large that a letter fills it or two rows cannot be seen at once.
			const scale = Math.min(w / (maxX - minX), 220 / (maxY - minY), 30);
			const h = Math.ceil((maxY - minY) * scale);
			r.canvas.style.height = `${h}px`;
			sizeCanvas(r.canvas, w, h, dpr);
			const ctx = r.canvas.getContext('2d');
			if (!ctx) continue;
			const left = (w - (maxX - minX) * scale) / 2;
			ctx.setTransform(dpr, 0, 0, dpr, (left - minX * scale) * dpr, -minY * scale * dpr);
			ctx.clearRect(minX * scale - left, minY * scale, w, h);
			for (const t of writing) {
				ctx.fillStyle = inkColor(t.color, dark);
				ctx.fill(strokePath(reshape(t, host, motion, width, r.way), { aspect: PENS[t.pen].aspect, angle: t.angle }, 1, scale / Q));
			}
			if (!path) continue;
			ctx.strokeStyle = 'rgba(255, 70, 50, 0.9)';
			ctx.lineWidth = 0.75;
			ctx.lineJoin = 'round';
			for (const t of writing) {
				ctx.beginPath();
				for (let k = 0; k + 3 < t.s.length; k += 4) {
					if (k) ctx.lineTo((t.s[k] as number) * scale, (t.s[k + 1] as number) * scale);
					else ctx.moveTo((t.s[k] as number) * scale, (t.s[k + 1] as number) * scale);
				}
				ctx.stroke();
			}
		}
	};
	win.requestAnimationFrame(paint);
	return finish();
}

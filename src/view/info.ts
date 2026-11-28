// "What does this slider do?" A sheet that says it in a sentence or two and shows it:
// the same stroke drawn by the real pen at the low end, at your setting, and at the top.

import { inkColor } from '../ink/colors';
import { strokePath } from '../ink/painter';
import { PENS, type PenTuning } from '../ink/pens';
import { Q, Shaper } from '../ink/shaper';
import { button, el, sizeCanvas } from './dom';
import { DOT_OPACITY, DOT_SIZE, type SurfaceHost } from './host';

export type InfoKey = keyof PenTuning | 'lead' | 'dot' | 'adaptive' | 'settle' | 'tail' | 'turns';

interface Sample {
	x: number;
	y: number;
	p: number;
}

interface Topic {
	title: string;
	body: string[];
	/** Slider ends, and what to call them */
	low: number;
	high: number;
	lowLabel: string;
	highLabel: string;
	format: (v: number) => string;
	/** The stroke that shows this setting off best, in a box w × h px */
	stroke: (w: number, h: number) => Sample[];
}

/** A steady pseudo-random wobble, the same every time. */
function tremor(i: number): number {
	const s = Math.sin(i * 12.9898) * 43758.5453;
	return (s - Math.floor(s)) * 2 - 1;
}

const wave = (w: number, h: number, press: (u: number, i: number) => number, n = 110): Sample[] => {
	const out: Sample[] = [];
	for (let i = 0; i <= n; i++) {
		const u = i / n;
		out.push({ x: 12 + (w - 24) * u, y: h / 2 - Math.sin(u * Math.PI * 2) * (h / 2 - 9), p: press(u, i) });
	}
	return out;
};

const pct = (v: number) => `${Math.round(v * 100)}%`;

const TOPICS: Record<keyof PenTuning, Topic> = {
	pressure: {
		title: 'Writing pressure',
		body: [
			'How hard you have to press to get the full width of the tip.',
			'Low needs a firm hand, so ordinary writing stays thin. High reaches full width at a light touch, so the line is bolder and has less left to give when you bear down.',
		],
		low: 1,
		high: 10,
		lowLabel: 'press hard',
		highLabel: 'light touch',
		format: String,
		// An ordinary, unhurried hand: never more than a third of what the pencil can sense.
		stroke: (w, h) => wave(w, h, (u) => 0.03 + 0.2 * Math.sin(Math.PI * u)),
	},
	minWidth: {
		title: 'Min width',
		body: [
			'How thin the line gets at the lightest touch, as a share of the tip size.',
			'Low lets strokes begin and end in a hairline. High keeps the line close to one width however you press; at 100% pressure does nothing at all.',
		],
		low: 0,
		high: 1,
		lowLabel: 'hairlines',
		highLabel: 'one width',
		format: pct,
		stroke: (w, h) => wave(w, h, (u) => 0.5 * Math.pow(Math.sin(Math.PI * u), 2)),
	},
	widthSmoothing: {
		title: 'Width smoothing',
		body: [
			'How quickly the thickness of the line follows a change in pressure.',
			'Low follows every flicker of force at once: lively, but it can look lumpy. High changes thickness gradually: even, but a stroke takes longer to swell and to taper.',
		],
		low: 0,
		high: 1,
		lowLabel: 'instant',
		highLabel: 'gradual',
		format: pct,
		// Force that jumps between light and firm, the way a hand does on downstrokes.
		stroke: (w, h) => wave(w, h, (_, i) => (Math.floor(i / 9) % 2 ? 0.42 : 0.07), 126),
	},
	motionSmoothing: {
		title: 'Motion smoothing',
		body: [
			'How much the path of the line itself is steadied. This moves the ink, not its thickness.',
			'At 0 the line goes exactly where the pencil went, shake included. Higher irons out wobble, but the ink trails the pencil slightly and tight corners round off, which matters most in small writing.',
		],
		low: 0,
		high: 10,
		lowLabel: 'exact',
		highLabel: 'steady',
		format: String,
		// Quick, sharp peaks with a slight tremble: what smoothing helps and what it costs.
		stroke: (w, h) => {
			const out: Sample[] = [];
			const n = 150;
			for (let i = 0; i <= n; i++) {
				const u = i / n;
				const saw = Math.abs(((u * 6) % 2) - 1);
				out.push({
					x: 12 + (w - 24) * u + tremor(i) * 0.9,
					y: 9 + saw * (h - 18) + tremor(i + 400) * 0.9,
					p: 0.25,
				});
			}
			return out;
		},
	},
};

/** Fill one demo stroke into `ctx`, in a band `h` tall starting `top` px down. */
function demo(ctx: CanvasRenderingContext2D, topic: Topic, pen: keyof typeof PENS, tuning: PenTuning, size: number, w: number, h: number, top: number): void {
	const def = PENS[pen];
	// Drawn large enough to see: a fine tip is shown bigger than life, a broad one is not.
	const scale = Math.max(5, Math.min(16, 7 / size));
	const shaper = new Shaper(def, tuning, size, true);
	topic.stroke(w, h).forEach((s, i) => shaper.push(s.x / scale, (s.y + top) / scale, s.p, i * (1000 / 240)));
	shaper.finish();
	ctx.fill(strokePath(shaper.out, def, 1, scale / Q));
}

export function openInfo(root: HTMLElement, host: SurfaceHost, key: InfoKey): () => void {
	const wrap = el(root, 'div', 'foolscap-sheet-wrap');
	const sheet = el(wrap, 'div', 'foolscap-sheet');
	const close = () => wrap.remove();
	wrap.addEventListener('pointerdown', (e) => {
		if (e.target === wrap) close();
	});

	if (key === 'lead') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Lead the pen');
		el(sheet, 'p', undefined, 'Every screen shows ink a moment after the pencil has moved on. This draws the tip of the line a few milliseconds ahead of the last real sample, guessing from the speed and direction of the stroke, so the ink seems to keep up.');
		el(sheet, 'p', undefined, 'The guess is replaced by what the pencil really did on the very next sample, and it is never saved. The cost is that the tip can overshoot for an instant on sharp turns. Off shows only real ink.');
		el(sheet, 'p', undefined, 'The guess can be the plugin\'s own, a straight line on from the speed and direction of the stroke, or the device\'s. An iPad predicts where its pencil is going and offers that to apps; it knows more about the pencil than a straight line does. With Device chosen, this setting is the furthest ahead its guess is followed, and where the device has no guess to give nothing leads the pen. The choice is only shown where the browser can pass a guess on.');
		el(sheet, 'p', 'foolscap-sheet-default', 'Default: off, and Foolscap.');
	} else if (key === 'adaptive') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Ease off with speed');
		el(sheet, 'p', undefined, 'Motion smoothing is one strength for the whole stroke: enough to steady a slow, careful line is enough to drag behind a quick one and round its corners.');
		el(sheet, 'p', undefined, 'With this on, the smoothing follows the pencil\'s speed. A slow stroke, where a wobble shows, is steadied more than the slider alone would. A fast one, where trailing shows, is steadied less. At an ordinary writing pace the two are about the same. However fast the pencil goes, the line never falls further behind than a set distance: about a twelfth of a millimetre for each step of the slider.');
		el(sheet, 'p', 'foolscap-sheet-default', 'Default: off. Does nothing with motion smoothing at 0.');
	} else if (key === 'settle') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Smooth without trailing');
		el(sheet, 'p', undefined, 'Ordinary smoothing only knows where the pencil has been, so the steadied line hangs back behind it and cuts inside every turn.');
		el(sheet, 'p', undefined, 'With this on, each point is steadied from what came just after it as well as what came before, so the line stays on the pencil\'s path. The cost is that the newest millimetre or so cannot be finished yet: it is drawn up to the pencil straight away and settles, very slightly, over the next few hundredths of a second as the pencil moves on. Lifting the pencil changes nothing: the line stays exactly as it last looked.');
		el(sheet, 'p', undefined, 'It also mends something the slider cannot mend without trailing. An iPad tells a web page where the pencil is only to the nearest pixel, so the raw path is a fine staircase and a lightly smoothed line has lumpy edges. Looking both ways, the line can be put through the middle of the steps, and it is then held to the pixel the pencil reported, so corners stay where you made them. This happens at any slider setting, 0 included; the slider adds steadiness on top.');
		el(sheet, 'p', 'foolscap-sheet-default', 'Default: on.');
	} else if (key === 'tail') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Settling tail');
		el(sheet, 'p', undefined, 'With Smooth without trailing on, the newest stretch of the line waits for the pencil to move a few pixels on before it is fixed, and until then it can shift by a hair. That stretch is the tail.');
		el(sheet, 'p', undefined, 'Long waits the longest, about 0.4 mm at a writing pace, and gives the smoothest line. Medium and Short wait less, about 0.3 and 0.25 mm, so less of the line is still settling under the pencil, and a little more of the pixel staircase is left in it.');
		el(sheet, 'p', undefined, 'This only matters where the pencil\'s position arrives rounded to a pixel, as it does on an iPad. Elsewhere all three are the same.');
		el(sheet, 'p', 'foolscap-sheet-default', 'Default: long.');
	} else if (key === 'turns') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Nib turns with the pencil');
		el(sheet, 'p', undefined, 'A broad nib has an edge, and where a stroke comes out thick or thin depends on which way that edge faces. Here the edge is fixed at 40° to the line of writing, however the pencil is held.');
		el(sheet, 'p', undefined, 'With this on, the edge sits square to the barrel, as it would on a real pen. The pencil reports which way it leans, and each stroke is written with the nib set to the hold it began with. Held the ordinary right-handed way it comes to about the same 40°; swing your hand round and the thicks and thins move with it. The hover dot shows the nib at the angle of the stroke before: an iPad does not tell a page like this one how a hovering pencil is held, only one that is writing.');
		el(sheet, 'p', undefined, 'The nib keeps one angle for the length of a stroke. Rolling the barrel between the fingers does not turn it: an iPad does not tell a page like this one about the roll.');
		el(sheet, 'p', 'foolscap-sheet-default', 'Default: off. The ballpoint is round and has no edge to turn.');
	} else if (key === 'dot') {
		el(sheet, 'div', 'foolscap-sheet-title', 'Hover dot');
		el(sheet, 'p', undefined, 'The mark under a pencil that is over the page but not yet on it. It is the nib itself: the same shape, held at the same angle, so a broad calligraphy nib shows as a slanted edge and a ballpoint as a round dot.');
		el(sheet, 'p', undefined, 'Size is a multiple of the tip: 100% is exactly the line the pen will draw at full pressure. Opacity is how solid the dot is; 0% hides it. Both are kept separately for each pen.');
		el(sheet, 'p', 'foolscap-sheet-default', `Defaults: size ${Math.round(DOT_SIZE * 100)}%, opacity ${Math.round(DOT_OPACITY * 100)}%.`);
	} else {
		const topic = TOPICS[key];
		const tools = host.tools;
		const state = tools.pens[tools.pen];
		el(sheet, 'div', 'foolscap-sheet-title', topic.title);
		for (const line of topic.body) el(sheet, 'p', undefined, line);
		el(sheet, 'p', 'foolscap-sheet-default', `Default for the ${PENS[tools.pen].name.toLowerCase()}: ${topic.format(PENS[tools.pen].tuning[key])}.`);

		const rows: { value: number; label: string }[] = [
			{ value: topic.low, label: `${topic.format(topic.low)} · ${topic.lowLabel}` },
			{ value: state[key], label: `${topic.format(state[key])} · yours` },
			{ value: topic.high, label: `${topic.format(topic.high)} · ${topic.highLabel}` },
		];
		const figure = el(sheet, 'div', 'foolscap-demo');
		const canvas = el(figure, 'canvas');
		const labels = el(figure, 'div', 'foolscap-demo-labels');
		for (const r of rows) el(labels, 'div', undefined, r.label);
		el(sheet, 'div', 'foolscap-note', `Drawn with your ${PENS[tools.pen].name.toLowerCase()} at its current size and other settings. Only this one setting differs between the three.`);

		const win = root.ownerDocument.defaultView ?? window;
		const paint = () => {
			const w = canvas.clientWidth;
			// Each row: a line for its label, then the stroke beneath it.
			const rowH = 68;
			const labelH = 18;
			const dpr = win.devicePixelRatio || 1;
			if (!w) return;
			canvas.style.height = `${rowH * rows.length}px`;
			sizeCanvas(canvas, w, rowH * rows.length, dpr);
			const ctx = canvas.getContext('2d');
			if (!ctx) return;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, rowH * rows.length);
			ctx.fillStyle = inkColor(tools.color, root.classList.contains('is-dark-paper'));
			rows.forEach((r, i) => demo(ctx, topic, tools.pen, { ...state, [key]: r.value }, state.size, w, rowH - labelH, i * rowH + labelH));
		};
		win.requestAnimationFrame(paint);
	}

	const done = button(sheet, 'foolscap-sheet-done', null, close);
	done.textContent = 'Done';
	return close;
}

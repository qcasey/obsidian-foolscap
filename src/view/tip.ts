// Experimental: a sheet for setting where the line goes relative to the pencil's tip.
// Two squares of a size: one to drag a knob about in, which sets the shift, and one to
// write in with the pen in hand, where the ink fades after a few seconds. A slider under
// them sets how much more the line moves as the pencil is laid flatter.

import { inkColor } from '../ink/colors';
import { strokePath, type Nib } from '../ink/painter';
import { PENS } from '../ink/pens';
import { Q, Shaper } from '../ink/shaper';
import { Hold, holdOf, TIP_MAX, tipOffset } from '../ink/tip';
import { slider } from './controls';
import { button, clamp, el, sizeCanvas } from './dom';
import { TAIL_WAIT, type SurfaceHost } from './host';

/** Side of each square, css px */
const SIDE = 150;
/** The knob snaps to this, css px */
const STEP = 0.25;
/** How long a test stroke stays as it was written, and how long it then takes to fade, ms */
const STAY = 2500;
const FADE = 1500;

interface Trial {
	shaper: Shaper;
	nib: Nib;
	/** When the pen lifted, ms; 0 while it is still down */
	ended: number;
}

const px = (v: number) => `${Number(Math.abs(v).toFixed(2))} px`;

/** The shift in words: "1.5 px left, 1.5 px up". */
export function tipWords(x: number, y: number): string {
	const parts: string[] = [];
	if (x) parts.push(`${px(x)} ${x < 0 ? 'left' : 'right'}`);
	if (y) parts.push(`${px(y)} ${y < 0 ? 'up' : 'down'}`);
	return parts.length ? parts.join(', ') : 'No shift';
}

/**
 * @param pxPerMm how big the page is drawn just now, so that the pen writes at its real size
 * @param dark    is the paper dark?
 */
export function openTip(root: HTMLElement, host: SurfaceHost, pxPerMm: number, dark: boolean): () => void {
	const win = root.ownerDocument.defaultView ?? window;
	const tools = host.tools;
	const wrap = el(root, 'div', 'foolscap-sheet-wrap');
	const sheet = el(wrap, 'div', 'foolscap-sheet foolscap-tip');
	let frame = 0;
	const close = () => {
		win.cancelAnimationFrame(frame);
		wrap.remove();
	};
	wrap.addEventListener('pointerdown', (e) => {
		if (e.target === wrap) close();
	});

	el(sheet, 'div', 'foolscap-sheet-title', 'Tip position (experimental)');
	el(sheet, 'p', undefined, 'If ink seems to land a little to one side of the pencil’s point, this moves it. Drag the knob in the left square, then write in the right one to see where the ink falls. It fades after a few seconds.');

	const squares = el(sheet, 'div', 'foolscap-tip-squares');
	const pad = el(squares, 'div', 'foolscap-tip-pad');
	pad.setAttribute('role', 'slider');
	pad.setAttribute('aria-label', 'Tip shift');
	pad.tabIndex = 0;
	const knob = el(pad, 'div', 'foolscap-tip-knob');
	const test = el(squares, 'div', 'foolscap-tip-test');
	const canvas = el(test, 'canvas');
	const words = el(sheet, 'div', 'foolscap-tip-words');

	// How far the knob can travel from the middle, css px: that is TIP_MAX.
	const REACH = SIDE / 2 - 14;
	const show = () => {
		const t = tools.tip;
		knob.style.transform = `translate(${(t.x / TIP_MAX) * REACH}px, ${(t.y / TIP_MAX) * REACH}px)`;
		words.textContent = tipWords(t.x, t.y);
		pad.setAttribute('aria-valuetext', words.textContent);
	};
	const set = (x: number, y: number) => {
		const snap = (v: number) => Number((Math.round(clamp(v, -TIP_MAX, TIP_MAX) / STEP) * STEP).toFixed(2)) || 0;
		const t = tools.tip;
		const nx = snap(x);
		const ny = snap(y);
		if (nx === t.x && ny === t.y) return;
		t.x = nx;
		t.y = ny;
		show();
		host.toolsChanged();
	};

	// The knob goes where the pointer is. A finger, the pencil or a mouse.
	let dragging: number | null = null;
	const follow = (e: PointerEvent) => {
		const r = pad.getBoundingClientRect();
		set(((e.clientX - r.left - r.width / 2) / REACH) * TIP_MAX, ((e.clientY - r.top - r.height / 2) / REACH) * TIP_MAX);
	};
	pad.addEventListener('pointerdown', (e) => {
		if (dragging !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
		dragging = e.pointerId;
		e.preventDefault();
		try {
			pad.setPointerCapture(e.pointerId);
		} catch {
			// Not a live pointer; it still follows while over the square.
		}
		follow(e);
	});
	pad.addEventListener('pointermove', (e) => {
		if (e.pointerId === dragging) follow(e);
	});
	const drop = (e: PointerEvent) => {
		if (e.pointerId === dragging) dragging = null;
	};
	pad.addEventListener('pointerup', drop);
	pad.addEventListener('pointercancel', drop);
	pad.addEventListener('keydown', (e) => {
		const by: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
		const d = by[e.key];
		if (!d) return;
		e.preventDefault();
		set(tools.tip.x + d[0], tools.tip.y + d[1]);
	});

	slider(sheet, {
		label: 'More as the pencil leans',
		min: -TIP_MAX,
		max: TIP_MAX,
		step: STEP,
		value: tools.tip.lean,
		format: (v) => (v ? `${px(v)} ${v > 0 ? 'away' : 'towards'}` : 'Off'),
		reset: { icon: (b) => host.icon(b, 'rotate-ccw'), value: 0 },
		onInput: (v) => {
			tools.tip.lean = v;
			host.toolsChanged();
		},
	});
	el(sheet, 'div', 'foolscap-note', 'Moves the line away from the barrel (or towards it) by this much with the pencil lying flat, less the more upright it is held, and not at all held straight up. The dot under a hovering pencil goes by how the pencil was held for the stroke before: an iPad does not say how a hovering pencil is held.');

	const reset = button(sheet, 'foolscap-link', null, () => {
		tools.tip.x = tools.tip.y = tools.tip.lean = 0;
		host.toolsChanged();
		close();
	});
	reset.textContent = 'Reset and close';
	const done = button(sheet, 'foolscap-sheet-done', null, close);
	done.textContent = 'Done';
	show();

	// ---- the square to write in: the pen in hand, through the same shift as the page

	const trials: Trial[] = [];
	const hold = new Hold();
	let live: { id: number; trial: Trial } | null = null;
	const dpr = win.devicePixelRatio || 1;
	sizeCanvas(canvas, SIDE, SIDE, dpr);
	const ctx = canvas.getContext('2d');
	const ink = inkColor(tools.color, dark);

	const paint = () => {
		frame = 0;
		if (!ctx) return;
		const now = performance.now();
		while (trials.length && trials[0]?.ended && now - trials[0].ended > STAY + FADE) trials.shift();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.setTransform(dpr * pxPerMm, 0, 0, dpr * pxPerMm, 0, 0);
		ctx.fillStyle = ink;
		for (const t of trials) {
			ctx.globalAlpha = t.ended ? clamp(1 - (now - t.ended - STAY) / FADE, 0, 1) : 1;
			const tail = t.shaper.tail;
			const pts = tail.length ? [...t.shaper.out, ...tail] : t.shaper.out;
			ctx.fill(strokePath(pts, t.nib, 1.5 / (pxPerMm * dpr), 1 / Q));
		}
		ctx.globalAlpha = 1;
		if (trials.length) frame = win.requestAnimationFrame(paint);
	};
	const queue = () => {
		if (!frame) frame = win.requestAnimationFrame(paint);
	};

	const feed = (trial: Trial, e: PointerEvent) => {
		const r = canvas.getBoundingClientRect();
		const pencil = e.pointerType === 'pen';
		if (pencil && tools.tip.lean && e.pressure > 0) {
			const held = holdOf(e);
			if (held) hold.take(held[0], held[1], e.timeStamp);
		}
		const [ox, oy] = pencil ? tipOffset(tools.tip, hold) : [0, 0];
		const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
		for (const s of all.length ? all : [e]) {
			const x = (s.clientX + ox - r.left) / pxPerMm;
			const y = (s.clientY + oy - r.top) / pxPerMm;
			if (!trial.shaper.old(x, y, s.timeStamp)) trial.shaper.push(x, y, s.pressure > 0 ? s.pressure : 0.02, s.timeStamp);
		}
		queue();
	};
	test.addEventListener('pointerdown', (e) => {
		if (live || (e.pointerType === 'mouse' && e.button !== 0)) return;
		e.preventDefault();
		try {
			test.setPointerCapture(e.pointerId);
		} catch {
			// Not a live pointer.
		}
		const pen = PENS[tools.pen];
		const state = tools.pens[tools.pen];
		const trial: Trial = {
			shaper: new Shaper(pen, state, state.size, e.pointerType === 'pen', {
				adaptive: tools.adaptive,
				settle: tools.settle,
				// A pencil's place comes rounded to a device pixel, as on the page.
				grain: e.pointerType === 'pen' ? 1 / dpr / pxPerMm : 0,
				wait: TAIL_WAIT[tools.tail],
			}),
			nib: { aspect: pen.aspect, angle: pen.angle },
			ended: 0,
		};
		trials.push(trial);
		live = { id: e.pointerId, trial };
		feed(trial, e);
	});
	test.addEventListener('pointermove', (e) => {
		if (live && e.pointerId === live.id) feed(live.trial, e);
	});
	const lift = (e: PointerEvent) => {
		if (!live || e.pointerId !== live.id) return;
		live.trial.shaper.finish();
		live.trial.ended = performance.now();
		live = null;
		queue();
	};
	test.addEventListener('pointerup', lift);
	test.addEventListener('pointercancel', lift);
	// The pencil's touches would otherwise scroll the sheet under it.
	for (const node of [pad, test]) node.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

	return close;
}

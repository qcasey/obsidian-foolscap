// The handful of controls the popovers are built from.

import { button, el, setDisabled } from './dom';

export interface Info {
	icon: (el: HTMLElement) => void;
	open: () => void;
}

export function heading(parent: HTMLElement, text: string, info?: Info): HTMLElement {
	const h = el(parent, 'div', 'foolscap-heading');
	el(h, 'span', undefined, text);
	if (info) {
		const b = button(h, 'foolscap-info', `About ${text.toLowerCase()}`, info.open);
		info.icon(b);
	}
	return h;
}

export interface SliderOptions {
	label: string;
	min: number;
	max: number;
	step: number;
	value: number;
	format: (v: number) => string;
	onInput: (v: number) => void;
	/** Adds an (i) beside the label */
	info?: Info;
	/** Adds a button beside the label that puts the slider back to this value. Dimmed while it is there already. */
	reset?: { icon: (el: HTMLElement) => void; value: number };
}

export interface SliderHandle {
	set(v: number): void;
}

/**
 * A labelled slider with its value at the right, and a − and + either side of the
 * track for the last small step a thumb is too coarse for.
 */
export function slider(parent: HTMLElement, o: SliderOptions): SliderHandle {
	const head = o.label ? heading(parent, o.label, o.info) : null;
	let resetBtn: HTMLElement | null = null;
	const reset = o.reset;
	if (head && reset) {
		resetBtn = button(head, 'foolscap-info foolscap-reset', `Reset ${o.label.toLowerCase()} to ${o.format(reset.value)}`, () => {
			if (Number(input.value) === reset.value) return;
			show(reset.value);
			o.onInput(reset.value);
		});
		reset.icon(resetBtn);
	}
	const row = el(parent, 'div', 'foolscap-slider');
	const decimals = (String(o.step).split('.')[1] ?? '').length;
	const snap = (v: number) => Number(Math.min(o.max, Math.max(o.min, v)).toFixed(decimals));

	const nudge = (dir: number) => {
		const v = snap(Number(input.value) + dir * o.step);
		if (v === Number(input.value)) return;
		show(v);
		o.onInput(v);
	};
	button(row, 'foolscap-step', `Decrease ${o.label.toLowerCase()}`.trim(), () => nudge(-1)).textContent = '−';
	const input = el(row, 'input', 'foolscap-range');
	input.type = 'range';
	input.min = String(o.min);
	input.max = String(o.max);
	input.step = String(o.step);
	input.value = String(o.value);
	if (o.label) input.setAttribute('aria-label', o.label);
	button(row, 'foolscap-step', `Increase ${o.label.toLowerCase()}`.trim(), () => nudge(1)).textContent = '+';
	const out = el(row, 'span', 'foolscap-slider-value', o.format(o.value));

	const mark = (v: number) => {
		out.textContent = o.format(v);
		if (resetBtn && reset) setDisabled(resetBtn, Math.abs(v - reset.value) < 1e-9);
	};
	const show = (v: number) => {
		input.value = String(v);
		mark(v);
	};
	mark(o.value);
	input.addEventListener('input', () => {
		const v = Number(input.value);
		mark(v);
		o.onInput(v);
	});
	return { set: show };
}

export interface Choice<T extends string> {
	id: T;
	label: string;
}

/** A row of mutually exclusive buttons. */
export function segmented<T extends string>(
	parent: HTMLElement,
	choices: readonly Choice<T>[],
	value: T,
	onPick: (id: T) => void,
): void {
	const row = el(parent, 'div', 'foolscap-segmented');
	for (const c of choices) {
		const b = button(row, 'foolscap-segment', null, () => {
			for (const other of Array.from(row.children)) other.classList.toggle('is-active', other === b);
			onPick(c.id);
		});
		b.textContent = c.label;
		if (c.id === value) b.classList.add('is-active');
	}
}

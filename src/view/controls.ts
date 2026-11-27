// The handful of controls the popovers are built from.

import { el } from './dom';

export function heading(parent: HTMLElement, text: string): HTMLElement {
	return el(parent, 'div', 'foolscap-heading', text);
}

export interface SliderOptions {
	label: string;
	min: number;
	max: number;
	step: number;
	value: number;
	format: (v: number) => string;
	onInput: (v: number) => void;
}

export interface SliderHandle {
	set(v: number): void;
}

/** A labelled slider with its value shown at the right, as in the pen settings sheet. */
export function slider(parent: HTMLElement, o: SliderOptions): SliderHandle {
	if (o.label) heading(parent, o.label);
	const row = el(parent, 'div', 'foolscap-slider');
	const input = el(row, 'input');
	input.type = 'range';
	input.min = String(o.min);
	input.max = String(o.max);
	input.step = String(o.step);
	input.value = String(o.value);
	if (o.label) input.setAttribute('aria-label', o.label);
	const out = el(row, 'span', 'foolscap-slider-value', o.format(o.value));
	input.addEventListener('input', () => {
		const v = Number(input.value);
		out.textContent = o.format(v);
		o.onInput(v);
	});
	return {
		set(v: number) {
			input.value = String(v);
			out.textContent = o.format(v);
		},
	};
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
		const b = el(row, 'button', 'foolscap-segment', c.label);
		b.type = 'button';
		if (c.id === value) b.classList.add('is-active');
		b.addEventListener('click', () => {
			for (const other of Array.from(row.children)) other.classList.toggle('is-active', other === b);
			onPick(c.id);
		});
	}
}

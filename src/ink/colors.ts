// Ink is stored by name, not by hex, so a notebook written on white paper by day
// stays readable on black paper at night: each ink has a value for both.

export interface InkDef {
	id: string;
	name: string;
	light: string;
	dark: string;
}

export const INKS: readonly InkDef[] = [
	{ id: 'ink', name: 'Black', light: '#16161a', dark: '#f1f1ee' },
	{ id: 'navy', name: 'Navy', light: '#10104e', dark: '#aeb8ff' },
	{ id: 'blue', name: 'Blue', light: '#1b56c4', dark: '#6ea8ff' },
	{ id: 'red', name: 'Red', light: '#b8281c', dark: '#ff7a68' },
	{ id: 'green', name: 'Green', light: '#1c7448', dark: '#62d49b' },
	{ id: 'purple', name: 'Purple', light: '#643a9c', dark: '#c4a0ff' },
	{ id: 'gray', name: 'Gray', light: '#70706c', dark: '#96968f' },
];

/**
 * Highlighter inks. A highlight is blended with what is under it rather than painted
 * over it: multiplied on light paper, screened on dark. Ink beneath stays crisp either
 * way, so `light` values are bright tints and `dark` values are deep ones.
 */
export const HIGHLIGHTS: readonly InkDef[] = [
	{ id: 'hl-yellow', name: 'Yellow', light: '#fff06a', dark: '#5e5400' },
	{ id: 'hl-green', name: 'Green', light: '#b9f5a2', dark: '#1d5a1a' },
	{ id: 'hl-pink', name: 'Pink', light: '#ffc4dd', dark: '#6b2448' },
	{ id: 'hl-blue', name: 'Blue', light: '#b3e2ff', dark: '#164068' },
	{ id: 'hl-orange', name: 'Orange', light: '#ffd49c', dark: '#6b3b0b' },
];

export const DEFAULT_HIGHLIGHT = 'hl-yellow';

const BY_ID = new Map([...INKS, ...HIGHLIGHTS].map((i) => [i.id, i]));

export const DEFAULT_INK = 'navy';

/** Resolve a stored ink for the paper it is about to be drawn on. Unknown names fall back to black. */
export function inkColor(id: string, darkPaper: boolean): string {
	if (id.startsWith('#')) return id;
	const ink = BY_ID.get(id) ?? INKS[0];
	if (!ink) return darkPaper ? '#ffffff' : '#000000';
	return darkPaper ? ink.dark : ink.light;
}

export function isInk(id: unknown): id is string {
	return typeof id === 'string' && (BY_ID.has(id) || /^#[0-9a-f]{6}$/i.test(id));
}

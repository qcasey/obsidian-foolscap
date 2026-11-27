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

const flipped = new Map<string, string>();

/**
 * A colour of your own (or one imported from another app) has only the one value. On
 * dark paper a dark one would vanish, so it is shown at the opposite lightness, same hue:
 * near-black indigo becomes pale lavender. Colours already light enough are left alone.
 */
function onDarkPaper(hex: string): string {
	const known = flipped.get(hex);
	if (known) return known;
	const r = parseInt(hex.slice(1, 3), 16) / 255;
	const g = parseInt(hex.slice(3, 5), 16) / 255;
	const b = parseInt(hex.slice(5, 7), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	let out = hex;
	if (l < 0.45) {
		const d = max - min;
		const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
		let h = 0;
		if (d !== 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
		const l2 = Math.max(0.72, 1 - l);
		const c = (1 - Math.abs(2 * l2 - 1)) * Math.min(s, 0.9);
		const x = c * (1 - Math.abs(((h + 6) % 2) - 1));
		const m = l2 - c / 2;
		const k = Math.floor((h + 6) % 6);
		const rgb = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k] ?? [0, 0, 0];
		out = `#${rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`;
	}
	flipped.set(hex, out);
	return out;
}

/** The highlighter closest to a colour, for highlights that come from elsewhere. */
export function nearestHighlight(hex: string): string {
	const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
	const [r, g, b] = rgb(hex);
	let best = DEFAULT_HIGHLIGHT;
	let far = Infinity;
	for (const ink of HIGHLIGHTS) {
		const [r2, g2, b2] = rgb(ink.light);
		const d = ((r ?? 0) - (r2 ?? 0)) ** 2 + ((g ?? 0) - (g2 ?? 0)) ** 2 + ((b ?? 0) - (b2 ?? 0)) ** 2;
		if (d < far) {
			far = d;
			best = ink.id;
		}
	}
	return best;
}

/** Resolve a stored ink for the paper it is about to be drawn on. Unknown names fall back to black. */
export function inkColor(id: string, darkPaper: boolean): string {
	if (id.startsWith('#')) return darkPaper ? onDarkPaper(id) : id;
	const ink = BY_ID.get(id) ?? INKS[0];
	if (!ink) return darkPaper ? '#ffffff' : '#000000';
	return darkPaper ? ink.dark : ink.light;
}

export function isInk(id: unknown): id is string {
	return typeof id === 'string' && (BY_ID.has(id) || /^#[0-9a-f]{6}$/i.test(id));
}

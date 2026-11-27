// How ink is written inside a Markdown note.
//
// A notebook that is a Markdown file is read by Obsidian's search like any other note.
// Ink written as numbers or letters would turn up in every search for a year, a colour
// or a short word. So ink is packed using sixteen punctuation marks and nothing else:
// no search for words or numbers can ever land in it.
//
// Numbers are written least significant part first, three bits to a mark, the fourth
// bit saying "more follows". Small numbers, which is nearly all of them once points
// are stored as differences, take one or two marks.

import { DEFAULT_INK, isInk } from '../ink/colors';
import { boxOf, type Stroke } from './notebook';

const MARKS = "!&'()+,-./:;?@{}";

const VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < MARKS.length; i++) VALUE[MARKS.charCodeAt(i)] = i;

/** Named inks by number. Numbers are part of the file format: add, never renumber. */
const INK_CODES: Record<string, number> = {
	ink: 1,
	navy: 2,
	blue: 3,
	red: 4,
	green: 5,
	purple: 6,
	gray: 7,
	'hl-yellow': 17,
	'hl-green': 18,
	'hl-pink': 19,
	'hl-blue': 20,
	'hl-orange': 21,
};
const INK_NAMES = new Map(Object.entries(INK_CODES).map(([name, code]) => [code, name]));

class Writer {
	private readonly codes: number[] = [];

	put(v: number): void {
		while (v >= 8) {
			this.codes.push(MARKS.charCodeAt(8 + (v % 8)));
			v = Math.floor(v / 8);
		}
		this.codes.push(MARKS.charCodeAt(v));
	}

	/** A number that may be negative: sign folded into the lowest bit. */
	signed(v: number): void {
		this.put(v < 0 ? -2 * v - 1 : 2 * v);
	}

	toString(): string {
		let out = '';
		for (let i = 0; i < this.codes.length; i += 8192) out += String.fromCharCode(...this.codes.slice(i, i + 8192));
		return out;
	}
}

/** Every number in a packed line, or null if it holds anything that is not a mark. */
function numbers(line: string, from: number): number[] | null {
	const out: number[] = [];
	let v = 0;
	let scale = 1;
	let open = false;
	for (let i = from; i < line.length; i++) {
		const c = line.charCodeAt(i);
		const d = c < 128 ? (VALUE[c] as number) : -1;
		if (d < 0) return null;
		v += (d & 7) * scale;
		if (d & 8) {
			scale *= 8;
			open = true;
		} else {
			out.push(v);
			v = 0;
			scale = 1;
			open = false;
		}
	}
	return open ? null : out;
}

const unsign = (v: number) => (v % 2 ? -(v + 1) / 2 : v / 2);

export function packStroke(s: Stroke): string {
	const w = new Writer();
	if (s.color.startsWith('#')) {
		w.put(0);
		w.put(parseInt(s.color.slice(1), 16));
	} else {
		w.put(INK_CODES[s.color] ?? 1);
	}
	w.put(Math.round(s.aspect * 1000));
	w.signed(Math.round(s.angle * 10));
	w.put(s.hl ? 1 : 0);
	const p = s.pts;
	for (let i = 0; i < p.length; i++) w.signed(i < 3 ? (p[i] as number) : (p[i] as number) - (p[i - 3] as number));
	return w.toString();
}

export function unpackStroke(line: string, from = 0): Stroke | null {
	const n = numbers(line, from);
	if (!n || n.length < 4) return null;
	let at = 0;
	let color: string;
	const code = n[at++] as number;
	if (code === 0) color = `#${(n[at++] as number).toString(16).padStart(6, '0').slice(-6)}`;
	else color = INK_NAMES.get(code) ?? DEFAULT_INK;
	if (!isInk(color)) color = DEFAULT_INK;
	const aspect = (n[at++] as number) / 1000;
	const angle = unsign(n[at++] as number) / 10;
	const flags = n[at++] as number;
	const count = n.length - at;
	if (count < 3) return null;
	const len = count - (count % 3);
	const pts: number[] = new Array<number>(len);
	for (let i = 0; i < len; i++) {
		const v = unsign(n[at + i] as number);
		pts[i] = i < 3 ? v : (pts[i - 3] as number) + v;
	}
	const stroke: Stroke = { color, aspect: aspect > 0 && aspect <= 1 ? aspect : 1, angle, pts, box: boxOf(pts) };
	if (flags & 1) stroke.hl = true;
	return stroke;
}

/** Any text, as marks: two per byte of UTF-8. */
export function packText(text: string): string {
	const bytes = new TextEncoder().encode(text);
	const codes: number[] = new Array<number>(bytes.length * 2);
	for (let i = 0; i < bytes.length; i++) {
		const b = bytes[i] as number;
		codes[i * 2] = MARKS.charCodeAt(b >> 4);
		codes[i * 2 + 1] = MARKS.charCodeAt(b & 15);
	}
	let out = '';
	for (let i = 0; i < codes.length; i += 8192) out += String.fromCharCode(...codes.slice(i, i + 8192));
	return out;
}

export function unpackText(packed: string, from = 0): string | null {
	const n = packed.length - from;
	if (n % 2) return null;
	const bytes = new Uint8Array(n / 2);
	for (let i = 0; i < n; i += 2) {
		const a = packed.charCodeAt(from + i);
		const b = packed.charCodeAt(from + i + 1);
		const hi = a < 128 ? (VALUE[a] as number) : -1;
		const lo = b < 128 ? (VALUE[b] as number) : -1;
		if (hi < 0 || lo < 0) return null;
		bytes[i / 2] = (hi << 4) | lo;
	}
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
}

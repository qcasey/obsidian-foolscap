// How ink is written inside a Markdown note.
//
// A notebook that is a Markdown file is read by Obsidian's search like any other note.
// Ink written as numbers or letters would turn up in every search for a year, a colour
// or a short word. So ink is packed using sixteen punctuation marks and nothing else:
// no search for words or numbers can ever land in it.
//
// Sixteen marks is four bits a mark, and a notebook is nearly all points, so how few
// bits a point takes decides how big the file is. A stroke's points are written as:
//
//   - how many there are, and the first one whole;
//   - for each one after, how far it is from where the last two said it would be (a pen
//     mostly carries on as it was going, so this is a small number), and how much the
//     width changed (usually not at all);
//   - each of those in a Rice code: a few low bits written plainly and the rest counted
//     out in ones. How many low bits is worked out afresh at every point from the sizes
//     of the numbers so far in that stroke, the same way by writer and reader, so slow
//     careful writing and fast scrawl each get the code that suits them.
//
// It is exact: what is read back is what was written, to the hundredth of a millimetre.
//
// Whole numbers elsewhere (and everything, in notebooks written before 0.4) are written
// least significant part first, three bits to a mark, the fourth bit saying "more follows".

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

/** A stroke the way notebooks before 0.4 wrote it. Still read; written only for a stroke the newer form cannot hold. */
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

// ---------------------------------------------------------------- points, bit by bit

/** Above this many ones a number is written out plainly instead: 30 bits. */
const ESCAPE = 16;
const PLAIN_BITS = 30;
const PLAIN_LIMIT = 2 ** PLAIN_BITS;

/**
 * How many low bits to write plainly, from the numbers seen so far: the smallest count
 * that makes the part left over average under one. Whole-number arithmetic only, so every
 * device arrives at the same answer.
 */
class Gauge {
	/** Low bits to write plainly for the next number */
	k = 0;
	private sum: number;
	private count = 1;

	constructor(start: number) {
		this.sum = start;
		this.settle();
	}

	saw(v: number): void {
		this.sum += v < 1048576 ? v : 1048576;
		if (++this.count === 16) {
			this.sum = Math.ceil(this.sum / 2);
			this.count = 8;
		}
		this.settle();
	}

	private settle(): void {
		let k = 0;
		let reach = this.count;
		while (k < 24 && reach < this.sum) {
			reach *= 2;
			k++;
		}
		this.k = k;
	}
}

const fold = (v: number) => (v < 0 ? -2 * v - 1 : 2 * v);

class BitWriter {
	readonly codes: number[] = [];
	private cur = 0;
	private n = 0;

	bit(b: number): void {
		this.cur = this.cur * 2 + b;
		if (++this.n === 4) {
			this.codes.push(MARKS.charCodeAt(this.cur));
			this.cur = this.n = 0;
		}
	}

	/** `count` bits of `v`, highest first. */
	plain(v: number, count: number): void {
		for (let i = count - 1; i >= 0; i--) this.bit(Math.floor(v / 2 ** i) % 2);
	}

	rice(v: number, g: Gauge): void {
		const k = g.k;
		const q = Math.floor(v / 2 ** k);
		if (q < ESCAPE) {
			for (let i = 0; i < q; i++) this.bit(1);
			this.bit(0);
			this.plain(v % 2 ** k, k);
		} else {
			for (let i = 0; i < ESCAPE; i++) this.bit(1);
			this.plain(v, PLAIN_BITS);
		}
		g.saw(v);
	}

	end(): void {
		while (this.n) this.bit(0);
	}
}

class BitReader {
	private cur = 0;
	private n = 0;
	/** Ran off the end of the line */
	short = false;

	constructor(
		private readonly line: string,
		private at: number,
	) {}

	private fill(): void {
		const c = this.at < this.line.length ? this.line.charCodeAt(this.at++) : 128;
		const d = c < 128 ? (VALUE[c] as number) : -1;
		if (d < 0) {
			this.short = true;
			this.cur = 0;
		} else {
			this.cur = d;
		}
		this.n = 4;
	}

	plain(count: number): number {
		let v = 0;
		while (count > 0) {
			if (!this.n) this.fill();
			const take = count < this.n ? count : this.n;
			this.n -= take;
			v = v * (1 << take) + ((this.cur >> this.n) & ((1 << take) - 1));
			count -= take;
		}
		return v;
	}

	rice(g: Gauge): number {
		const k = g.k;
		let q = 0;
		for (; q < ESCAPE; q++) {
			if (!this.n) this.fill();
			this.n--;
			if (!((this.cur >> this.n) & 1)) break;
			if (this.short) return 0;
		}
		const v = q < ESCAPE ? q * 2 ** k + this.plain(k) : this.plain(PLAIN_BITS);
		g.saw(v);
		return v;
	}
}

/** Starting guesses for how big the numbers run: position, in hundredths of a millimetre, and width. */
const gauges = (): [Gauge, Gauge, Gauge] => [new Gauge(6), new Gauge(6), new Gauge(1)];

/** A stroke's points, packed. Null if a jump in it is too long for this form (it is then written the old way). */
export function packPoints(p: ArrayLike<number>): string | null {
	const n = Math.floor(p.length / 3);
	if (n < 1) return null;
	const head = new Writer();
	head.put(n);
	head.signed(p[0] as number);
	head.signed(p[1] as number);
	head.signed(p[2] as number);
	const bits = new BitWriter();
	const [gx, gy, gw] = gauges();
	let dx = 0;
	let dy = 0;
	for (let i = 1; i < n; i++) {
		const nx = (p[i * 3] as number) - (p[i * 3 - 3] as number);
		const ny = (p[i * 3 + 1] as number) - (p[i * 3 - 2] as number);
		const x = fold(nx - dx);
		const y = fold(ny - dy);
		const w = fold((p[i * 3 + 2] as number) - (p[i * 3 - 1] as number));
		if (x >= PLAIN_LIMIT || y >= PLAIN_LIMIT || w >= PLAIN_LIMIT) return null;
		bits.rice(x, gx);
		bits.rice(y, gy);
		bits.rice(w, gw);
		dx = nx;
		dy = ny;
	}
	bits.end();
	return head.toString() + marksOf(bits.codes);
}

function marksOf(codes: number[]): string {
	let out = '';
	for (let i = 0; i < codes.length; i += 8192) out += String.fromCharCode(...codes.slice(i, i + 8192));
	return out;
}

/** Reads whole numbers one at a time from a place in a line. */
class Cursor {
	bad = false;

	constructor(
		private readonly line: string,
		public at: number,
	) {}

	next(): number {
		let v = 0;
		let scale = 1;
		for (;;) {
			const c = this.at < this.line.length ? this.line.charCodeAt(this.at++) : 128;
			const d = c < 128 ? (VALUE[c] as number) : -1;
			if (d < 0) {
				this.bad = true;
				return 0;
			}
			v += (d & 7) * scale;
			if (!(d & 8)) return v;
			scale *= 8;
		}
	}
}

function unpackPoints(line: string, from: number): number[] | null {
	const c = new Cursor(line, from);
	const n = c.next();
	const pts: number[] = [unsign(c.next()), unsign(c.next()), unsign(c.next())];
	// A point is at least three bits, so a line cannot hold more than this many.
	if (c.bad || n < 1 || (n - 1) * 3 > (line.length - c.at) * 4) return null;
	const bits = new BitReader(line, c.at);
	const [gx, gy, gw] = gauges();
	let dx = 0;
	let dy = 0;
	for (let i = 1; i < n; i++) {
		dx += unsign(bits.rice(gx));
		dy += unsign(bits.rice(gy));
		const w = unsign(bits.rice(gw));
		if (bits.short) return null;
		pts.push((pts[i * 3 - 3] as number) + dx, (pts[i * 3 - 2] as number) + dy, (pts[i * 3 - 1] as number) + w);
	}
	return pts;
}

/** The look of a stroke, which a run of strokes usually shares. */
function sameStyle(a: Stroke, b: Stroke): boolean {
	return a.color === b.color && a.aspect === b.aspect && a.angle === b.angle && !a.hl === !b.hl && !a.head === !b.head;
}

/**
 * A stroke as a line of the ink block: its look, then its points. A stroke that looks
 * like the one before it in the file says only that, which is most strokes.
 * Returns the kind of line as its first character.
 */
export function packLine(s: Stroke, prev: Stroke | undefined): string {
	const points = (s.packed ??= packPoints(s.pts) ?? undefined);
	if (points === undefined) return `|${packStroke(s)}`;
	if (prev && sameStyle(s, prev)) return `=${MARKS[0] as string}${points}`;
	const w = new Writer();
	if (s.color.startsWith('#')) {
		w.put(1);
		w.put(parseInt(s.color.slice(1), 16));
	} else {
		w.put((INK_CODES[s.color] ?? 1) + 1);
	}
	w.put(Math.round(s.aspect * 1000));
	w.signed(Math.round(s.angle * 10));
	w.put((s.hl ? 1 : 0) + (s.head ? 2 : 0));
	return `=${w.toString()}${points}`;
}

/** Read a line written by `packLine`. `prev` is the stroke before it in the file. */
export function unpackLine(line: string, prev: Stroke | undefined): Stroke | null {
	if (line[0] === '|') return unpackStroke(line, 1);
	if (line[0] !== '=') return null;
	const c = new Cursor(line, 1);
	const code = c.next();
	let color: string;
	let aspect: number;
	let angle: number;
	let hl: boolean;
	let head: boolean;
	if (code === 0) {
		if (!prev) return null;
		color = prev.color;
		aspect = prev.aspect;
		angle = prev.angle;
		hl = !!prev.hl;
		head = !!prev.head;
	} else {
		if (code === 1) color = `#${c.next().toString(16).padStart(6, '0').slice(-6)}`;
		else color = INK_NAMES.get(code - 1) ?? DEFAULT_INK;
		if (!isInk(color)) color = DEFAULT_INK;
		aspect = c.next() / 1000;
		angle = unsign(c.next()) / 10;
		const flags = c.next();
		hl = (flags & 1) === 1;
		head = (flags & 2) === 2;
		if (!(aspect > 0 && aspect <= 1)) aspect = 1;
	}
	if (c.bad) return null;
	const pts = unpackPoints(line, c.at);
	if (!pts) return null;
	const stroke: Stroke = { color, aspect, angle, pts, box: boxOf(pts), packed: line.slice(c.at) };
	if (hl) stroke.hl = true;
	if (head) stroke.head = true;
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

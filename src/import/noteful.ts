// Import from Noteful: read a `.noteful` export and turn it into a notebook.
//
// The format is not documented; this was worked out from exported notebooks and checked
// against Noteful's own PDF export of one of them. What is understood:
//
//   - The file ends with a directory: every part of it by id, offset and size. One part
//     is the document (its pages, in order, each with its paper and the id of its ink),
//     and each page's ink is a part of its own.
//   - Everything but the ink is written as fields: a number, a type, a value. Types nest.
//   - Ink is a run of records. A stroke is its points, either as plain numbers or packed
//     into 16 bits each within the stroke's bounds: x, y and, for a pen that answers to
//     pressure, the half-width of the line at that point. A stroke that was partly rubbed
//     out keeps all its points and says which part of each segment is gone.
//   - Lengths are in 1/132 inch.
//
// Nothing here is guessed silently: anything in the file that is not understood is left
// out and named in the report.

import { nearestHighlight } from '../ink/colors';
import { boxOf, PAGE_W, type Notebook, type PageSettings, type Stroke } from '../model/notebook';

const MAGIC = 0xaabbccde;
/** Noteful's unit: 132 to the inch. */
const UNITS_PER_PT = 132 / 72;
/** Hundredths of a millimetre, as strokes are stored */
const Q = 100;

export interface ImportReport {
	title: string;
	pages: number;
	strokes: number;
	/** Strokes that had been partly erased in Noteful, restored as the pieces that were left */
	erased: number;
	highlights: number;
	/** What was in the file and could not be brought across, in plain words */
	skipped: string[];
}

type Value = number | string | Bytes | Group | Value[] | Size;

interface Bytes {
	kind: 'bytes';
	at: number;
	length: number;
}

/** Fields nested inside a field. Read only when asked for, so a part of the file nobody needs cannot stop the import. */
interface Group {
	kind: 'group';
	at: number;
	length: number;
}

interface Size {
	kind: 'size';
	w: number;
	h: number;
}

interface Field {
	id: number;
	value: Value;
}

class Unreadable extends Error {}

/** Reads the nested fields everything but ink is written in. */
class Fields {
	private readonly view: DataView;

	constructor(private readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	/** The fields of a group, as far as they can be read. */
	open(g: Value | undefined): Field[] {
		if (!g || typeof g !== 'object' || Array.isArray(g) || g.kind !== 'group') return [];
		return this.read(g.at, g.at + g.length, true);
	}

	/** `lenient` returns what was read before anything unknown, instead of giving up. */
	read(at: number, end: number, lenient = false): Field[] {
		const out: Field[] = [];
		try {
			this.into(out, at, end);
		} catch (e) {
			if (!lenient || !(e instanceof Unreadable || e instanceof RangeError)) throw e;
		}
		return out;
	}

	private into(out: Field[], at: number, end: number): void {
		let p = at;
		while (p + 4 <= end) {
			const id = this.view.getUint16(p);
			const type = this.view.getUint16(p + 2);
			p += 4;
			let value: Value;
			if (type & 0x400) {
				// A list: a count, then that many values.
				const n = this.view.getUint32(p);
				p += 4;
				if (n > end - p) throw new Unreadable(`a list of ${n} at ${p}`);
				const list: Value[] = [];
				for (let i = 0; i < n; i++) {
					const [v, next] = this.value(type & 0xff, p, end);
					list.push(v);
					p = next;
				}
				value = list;
			} else {
				[value, p] = this.value(type & 0xff, p, end);
			}
			// A value that syncs carries the time it was last changed.
			if (type & 0x800) p += 8;
			out.push({ id, value });
		}
	}

	private value(type: number, p: number, end: number): [Value, number] {
		const v = this.view;
		switch (type) {
			case 0x01:
				return [v.getUint8(p), p + 1];
			case 0x02:
			case 0x13:
				return [Number(v.getBigInt64(p)), p + 8];
			case 0x03:
				return [v.getFloat32(p), p + 4];
			case 0x04:
			case 0x20:
				return [v.getFloat64(p), p + 8];
			case 0x12:
				return [v.getInt32(p), p + 4];
			case 0x11:
				return [{ kind: 'size', w: v.getFloat64(p + 6), h: v.getFloat64(p + 14) }, p + 22];
			case 0x05:
			case 0x06:
			case 0x07: {
				const n = v.getUint32(p);
				const from = p + 4;
				if (from + n > end) throw new Unreadable(`a value of ${n} bytes at ${p}`);
				if (type === 0x05) return [new TextDecoder().decode(this.bytes.subarray(from, from + n)), from + n];
				return [{ kind: type === 0x06 ? 'bytes' : 'group', at: from, length: n }, from + n];
			}
			default:
				throw new Unreadable(`a field of type ${type} at ${p}`);
		}
	}
}

const field = (fields: Field[], id: number): Value | undefined => fields.find((f) => f.id === id)?.value;
const text = (v: Value | undefined): string => (typeof v === 'string' ? v : '');
const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);
const strings = (v: Value | undefined): string[] => list(v).filter((x): x is string => typeof x === 'string');
const numbers = (v: Value | undefined): number[] => list(v).filter((x): x is number => typeof x === 'number');

/** A stroke as Noteful has it: x, y and half-width per point, in its units. */
interface RawStroke {
	color: string;
	highlight: boolean;
	pts: number[];
}

interface Ink {
	strokes: RawStroke[];
	erased: number;
	/** Set if the ink stopped being readable part-way */
	problem: string | null;
}

const hex = (r: number, g: number, b: number): string =>
	`#${[r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

/**
 * What is left of a stroke after its erased parts are taken out. `mask` holds two numbers
 * per segment, a and b: the stretch from 1 − b to a along that segment is gone.
 */
export function unerased(pts: readonly number[], mask: readonly number[]): number[][] {
	const n = pts.length / 3;
	const at = (i: number, t: number): [number, number, number] => {
		const a = i * 3;
		const b = Math.min(n - 1, i + 1) * 3;
		const mix = (k: number) => (pts[a + k] as number) + ((pts[b + k] as number) - (pts[a + k] as number)) * t;
		return [mix(0), mix(1), mix(2)];
	};
	const runs: number[][] = [];
	let run: number[] | null = null;
	const close = () => {
		if (run && run.length >= 3) runs.push(run);
		run = null;
	};
	for (let i = 0; i + 1 < n; i++) {
		const gone0 = 1 - (mask[i * 2 + 1] ?? 0);
		const gone1 = mask[i * 2] ?? 0;
		// Up to two stretches of the segment survive: before the gap and after it.
		const kept: [number, number][] = gone1 <= gone0 ? [[0, 1]] : [];
		if (gone1 > gone0) {
			if (gone0 > 1e-4) kept.push([0, gone0]);
			if (gone1 < 1 - 1e-4) kept.push([gone1, 1]);
		}
		if (!kept.length || (kept[0] as [number, number])[0] > 0) close();
		for (const [from, to] of kept) {
			if (!run || from > 0) {
				close();
				run = [...at(i, from)];
			}
			run.push(...at(i, to));
			if (to < 1) close();
		}
	}
	close();
	return runs;
}

/** Read one page's ink. */
function readInk(bytes: Uint8Array, at: number, length: number): Ink {
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const end = at + length;
	const ink: Ink = { strokes: [], erased: 0, problem: null };
	let color = '#000000';
	let highlight = false;
	let p = at;
	while (p < end) {
		if (v.getUint8(p) !== 0xf1) {
			ink.problem = 'some ink on a page was in a form this importer does not know';
			break;
		}
		const kind = v.getUint8(p + 1);
		if (kind === 2) {
			// A change of pen: its colour, and whether it is a highlighter.
			color = hex(v.getFloat64(p + 2), v.getFloat64(p + 10), v.getFloat64(p + 18));
			highlight = v.getUint16(p + 34) === 1 || v.getFloat64(p + 26) < 0.99;
			p += 44;
			continue;
		}
		if (kind !== 1) {
			ink.problem = 'a page holds something that is not a pen stroke (a shape, perhaps)';
			break;
		}
		const flags = v.getUint16(p + 10);
		if (flags > 3) {
			ink.problem = 'some strokes use a pen feature this importer does not know';
			break;
		}
		const pressure = (flags & 1) !== 0;
		// The pen's size in points; a stroke without pressure is this wide all along.
		const flat = (v.getFloat64(p + 40) * UNITS_PER_PT) / 2;
		const count = Number(v.getBigUint64(p + 48));
		let q = p + 56;
		let mask: number[] | null = null;
		if (flags & 2) {
			const segments = Number(v.getBigUint64(q));
			q += 8;
			if (segments > count || q + segments * 8 > end) {
				ink.problem = 'a partly erased stroke could not be read';
				break;
			}
			mask = [];
			for (let i = 0; i < segments * 2; i++) mask.push(v.getFloat32(q + i * 4));
			q += segments * 8;
		}
		const per = pressure ? 3 : 2;
		if (count > 1_000_000 || q + count * per * 2 > end) {
			ink.problem = 'a stroke ran past the end of its page';
			break;
		}
		const pts: number[] = [];
		// Very short strokes are written as plain numbers; the rest are packed within their bounds.
		let plain = count < 4;
		if (count === 4 && q + 16 * per <= end) {
			const f = (i: number) => v.getFloat32(q + i * 4);
			plain = Math.abs(f(per) - f(0)) < 80 && Math.abs(f(per + 1) - f(1)) < 80 && Math.abs(f(0)) < 8000 && Math.abs(f(1)) < 8000 && (!pressure || (f(2) > 0 && f(2) < 30));
			for (let i = 0; plain && i < 4 * per; i++) if (!(Math.abs(f(i)) < 8000)) plain = false;
		}
		if (plain) {
			for (let i = 0; i < count; i++) {
				pts.push(v.getFloat32(q), v.getFloat32(q + 4), pressure ? v.getFloat32(q + 8) : flat);
				q += per * 4;
			}
		} else {
			const x0 = v.getFloat32(q);
			const xr = v.getFloat32(q + 4);
			const y0 = v.getFloat32(q + 8);
			const yr = v.getFloat32(q + 12);
			const w0 = pressure ? v.getFloat32(q + 16) : flat;
			const wr = pressure ? v.getFloat32(q + 20) : 0;
			q += per * 8;
			for (let i = 0; i < count; i++) {
				pts.push(x0 + (v.getUint16(q) / 65535) * xr, y0 + (v.getUint16(q + 2) / 65535) * yr, pressure ? w0 + (v.getUint16(q + 4) / 65535) * wr : flat);
				q += per * 2;
			}
		}
		if (q > end) {
			ink.problem = 'a stroke ran past the end of its page';
			break;
		}
		p = q;
		if (mask) {
			ink.erased++;
			for (const piece of unerased(pts, mask)) ink.strokes.push({ color, highlight, pts: piece });
		} else if (pts.length >= 3) {
			ink.strokes.push({ color, highlight, pts });
		}
	}
	return ink;
}

interface Paper {
	/** Line height and thickness, points; 0 for unruled */
	lh: number;
	lw: number;
	name: string;
	color: number;
}

function readPaper(json: string): Paper {
	const paper: Paper = { lh: 0, lw: 0.5, name: '', color: 0xffffff };
	try {
		const raw = JSON.parse(json) as { lh?: unknown; lw?: unknown; name?: unknown; pc?: unknown };
		if (typeof raw.lh === 'number' && raw.lh > 0) paper.lh = raw.lh;
		if (typeof raw.lw === 'number' && raw.lw > 0) paper.lw = raw.lw;
		if (typeof raw.name === 'string') paper.name = raw.name;
		if (typeof raw.pc === 'number') paper.color = raw.pc;
	} catch {
		// No description of the paper: plain.
	}
	return paper;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Turn a `.noteful` file into a notebook. Each Noteful page is fitted to the width of the
 * page, so writing is the size on screen it was in Noteful, and the pages follow one
 * another down an endless sheet with a line's gap between them. Throws if the file is not
 * a Noteful export at all.
 */
export function importNoteful(bytes: Uint8Array, defaults: PageSettings): { notebook: Notebook; report: ImportReport } {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const n = bytes.length;
	if (n < 32 || view.getUint32(0) !== MAGIC || view.getUint32(n - 16) !== MAGIC) throw new Error('This is not a Noteful notebook');
	const dirAt = Number(view.getBigUint64(n - 12));
	const dirLen = view.getUint32(n - 4);
	if (dirAt + dirLen > n - 16) throw new Error('The end of this Noteful file is damaged');
	const reader = new Fields(bytes);
	let dir: Field[];
	try {
		dir = reader.read(dirAt, dirAt + dirLen);
	} catch {
		throw new Error('The contents list of this Noteful file could not be read');
	}
	const ids = strings(field(dir, 10));
	const offsets = numbers(field(dir, 11));
	const sizes = numbers(field(dir, 12));
	const part = (id: string): [number, number] | null => {
		const i = ids.indexOf(id);
		const at = offsets[i];
		const size = sizes[i];
		return i >= 0 && at !== undefined && size !== undefined && at + size <= n ? [at, size] : null;
	};

	const report: ImportReport = { title: '', pages: 0, strokes: 0, erased: 0, highlights: 0, skipped: [] };
	const skip = (what: string) => {
		if (!report.skipped.includes(what)) report.skipped.push(what);
	};

	// The document is listed twice under its id: `n:` is a short description of it (field 3
	// is its name) and `d:` is the document itself.
	const docId = strings(field(dir, 2))[0] ?? '';
	const about = part(`n:${docId}`);
	if (about) {
		try {
			report.title = text(field(reader.read(about[0], about[0] + about[1]), 3));
		} catch {
			// Nameless is fine: the file's own name will do.
		}
	}
	const docPart = part(`d:${docId}`);
	if (!docPart) throw new Error('This Noteful file has no document in it');
	let doc: Field[];
	try {
		doc = reader.read(docPart[0], docPart[0] + docPart[1]);
	} catch {
		throw new Error('The page list of this Noteful file could not be read');
	}
	// Fields 4, 5, 7 and 10 of the document are its other kinds of object. Empty in every
	// notebook this was built from, so what they hold is not known: count them rather than drop them quietly.
	let extras = 0;
	for (const id of [4, 5, 7, 10]) extras += list(field(reader.open(field(doc, id)), 0)).length;

	let pages = list(field(reader.open(field(doc, 2)), 0)).map((entry) => {
		const page = reader.open(entry);
		const setup = reader.open(field(page, 4));
		const size = field(setup, 0);
		return {
			ink: text(field(reader.open(field(page, 2)), 0)),
			order: text(field(page, 5)),
			w: typeof size === 'object' && !Array.isArray(size) && size.kind === 'size' ? size.w : 0,
			h: typeof size === 'object' && !Array.isArray(size) && size.kind === 'size' ? size.h : 0,
			paper: readPaper(text(field(setup, 6))),
			background: text(field(setup, 5)),
		};
	});
	// Pages are not stored in order: each carries a sort key, compared character by character.
	if (pages.every((p) => p.order)) pages.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
	// The notebook's cover is a page too. It is brought across only if something is written on it. Empty pages at the end are not.
	pages = pages.filter((p) => p.background !== 'cb.cover' || p.ink);
	while (pages.length > 1 && !pages[pages.length - 1]?.ink) pages.pop();

	// One ruling for the whole notebook: the one most of its pages use.
	const tally = new Map<number, number>();
	for (const p of pages) if (p.background !== 'cb.cover') tally.set(p.paper.lh, (tally.get(p.paper.lh) ?? 0) + 1);
	const common = Array.from(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
	const typical = pages.find((p) => p.paper.lh === common && p.background !== 'cb.cover') ?? pages.find((p) => p.paper.lh === common);
	const model = typical?.paper ?? readPaper('');
	const width = typical && typical.w > 0 ? typical.w : 1449.92;
	const k = PAGE_W / width; // mm per unit
	const spacing = common > 0 ? clamp(common * UNITS_PER_PT * k, 4, 14) : defaults.spacing;
	const name = model.name.toLowerCase();
	const light = ((model.color >> 16) & 255) + ((model.color >> 8) & 255) + (model.color & 255) > 384;
	const white = ((model.color >> 16) & 255) > 250 && ((model.color >> 8) & 255) > 250 && (model.color & 255) > 250;
	const page: PageSettings = {
		...defaults,
		layout: 'scroll',
		paper: light ? 'dynamic' : defaults.night,
		day: white ? 'white' : 'yellow',
		ruling: common <= 0 || name.includes('blank') || name.includes('plain') ? 'blank' : name.includes('grid') || name.includes('square') ? 'grid' : name.includes('dot') ? 'dots' : 'ruled',
		spacing: Math.round(spacing * 1000) / 1000,
		lineWidth: clamp(Math.round(model.lw * UNITS_PER_PT * k * 100) / 100, 0.05, 0.6),
		margin: false,
	};
	if (tally.size > 1) skip('some pages had different ruling from the rest; the notebook uses the most common one, so writing on those pages will not sit on the lines');
	if (pages.some((p) => p.background && !p.background.startsWith('cb.'))) skip('page backgrounds that are not plain ruled paper (a PDF or picture behind the writing)');

	const strokes: Stroke[] = [];
	let top = 0;
	for (const p of pages) {
		const scale = PAGE_W / (p.w > 0 ? p.w : width);
		const height = (p.h > 0 ? p.h : width * 0.774) * scale;
		const at = p.ink ? part(p.ink) : null;
		if (p.ink && !at) skip('the ink of a page was missing from the file');
		if (at) {
			try {
				const inkFields = reader.read(at[0], at[0] + at[1], true);
				// Field 5 of a page's ink lists whatever else is on the page: text boxes, pictures, shapes.
				extras += list(field(reader.open(field(inkFields, 5)), 0)).length;
				const blob = field(inkFields, 2);
				if (typeof blob === 'object' && !Array.isArray(blob) && blob.kind === 'bytes') {
					const ink = readInk(bytes, blob.at, blob.length);
					if (ink.problem) skip(ink.problem);
					report.erased += ink.erased;
					for (const s of ink.strokes) {
						const pts: number[] = [];
						for (let i = 0; i + 2 < s.pts.length; i += 3) {
							pts.push(
								Math.round((s.pts[i] as number) * scale * Q),
								Math.round(((s.pts[i + 1] as number) * scale + top) * Q),
								Math.max(1, Math.round((s.pts[i + 2] as number) * 2 * scale * Q)),
							);
						}
						const stroke: Stroke = { color: s.color, aspect: 1, angle: 0, pts, box: boxOf(pts) };
						if (s.highlight) {
							stroke.color = nearestHighlight(s.color);
							stroke.hl = true;
							stroke.aspect = 0.3;
							stroke.angle = 90;
							report.highlights++;
						}
						strokes.push(stroke);
					}
				}
			} catch (e) {
				skip(`the ink of a page could not be read${e instanceof Unreadable ? ` (${e.message})` : ''}`);
			}
		}
		report.pages++;
		// On to the next page: a whole number of lines down, so the ruling stays under the writing, plus a line of air.
		const unit = page.ruling === 'blank' ? 1 : page.spacing;
		top = Math.round((top + (Math.ceil(height / unit - 0.05) + 1) * unit) * Q) / Q;
	}
	if (extras) skip(`${extras} thing${extras === 1 ? '' : 's'} on the pages that ${extras === 1 ? 'is' : 'are'} not handwriting (typed text, pictures or shapes)`);
	report.strokes = strokes.length;
	return { notebook: { page, strokes, cards: [], bookmarks: [], marked: 0, text: {} }, report };
}

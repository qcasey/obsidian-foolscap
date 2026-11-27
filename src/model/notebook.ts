// The notebook file: page settings plus strokes. Plain JSON, one stroke per entry.
//
// A stroke stores the nib points the pen actually laid down (see ink/shaper.ts), not raw
// pen samples, so old writing never changes shape when the pen engine is tuned later.

import { DEFAULT_INK, isInk } from '../ink/colors';
import type { Box } from '../ink/painter';
import { Q } from '../ink/shaper';

export type Layout = 'scroll' | 'pages';
export type PaperColor = 'white' | 'yellow' | 'gray' | 'black';
export type PaperMode = 'dynamic' | PaperColor;
export type Ruling = 'blank' | 'ruled' | 'grid' | 'dots';

export interface PageSettings {
	layout: Layout;
	/** A fixed colour, or `dynamic`: `day` on a light theme, `night` on a dark one. */
	paper: PaperMode;
	day: 'white' | 'yellow';
	night: 'black' | 'gray';
	ruling: Ruling;
	/** Distance between lines, mm */
	spacing: number;
	/** Thickness of the ruling, mm */
	lineWidth: number;
	/** The red margin line of a legal pad */
	margin: boolean;
}

export const DEFAULT_PAGE: PageSettings = {
	layout: 'scroll',
	paper: 'dynamic',
	day: 'yellow',
	night: 'black',
	ruling: 'ruled',
	spacing: 7,
	lineWidth: 0.15,
	margin: true,
};

export const SPACING_MIN = 4;
export const SPACING_MAX = 14;
export const LINE_WIDTH_MIN = 0.05;
export const LINE_WIDTH_MAX = 0.6;

export interface Stroke {
	/** Ink name, see ink/colors.ts */
	color: string;
	/** Nib minor/major axis */
	aspect: number;
	/** Pen angle, degrees */
	angle: number;
	/** A highlighter stroke: blended with what is under it instead of painted over it */
	hl?: boolean;
	/** Flat x, y, w in hundredths of a millimetre */
	pts: number[];
	/** Bounds in mm, nib included */
	box: Box;
	/** Cached geometry for the current zoom, and the zoom it was built for */
	path?: Path2D;
	pathStep?: number;
	/** Cached file form: strokes never change once written */
	json?: string;
}

export interface Notebook {
	page: PageSettings;
	strokes: Stroke[];
}

const FORMAT = 'foolscap';
const VERSION = 1;

export function emptyNotebook(page: PageSettings): Notebook {
	return { page: { ...page }, strokes: [] };
}

export function boxOf(pts: ArrayLike<number>): Box {
	const b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (let i = 0; i + 2 < pts.length; i += 3) {
		const x = (pts[i] as number) / Q;
		const y = (pts[i + 1] as number) / Q;
		const r = (pts[i + 2] as number) / Q / 2;
		if (x - r < b.minX) b.minX = x - r;
		if (y - r < b.minY) b.minY = y - r;
		if (x + r > b.maxX) b.maxX = x + r;
		if (y + r > b.maxY) b.maxY = y + r;
	}
	return b;
}

export function normalizePage(raw: unknown, fallback: PageSettings = DEFAULT_PAGE): PageSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
		typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d;
	const num = (v: unknown, lo: number, hi: number, d: number) =>
		typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
	return {
		layout: pick(r.layout, ['scroll', 'pages'] as const, fallback.layout),
		paper: pick(r.paper, ['dynamic', 'white', 'yellow', 'gray', 'black'] as const, fallback.paper),
		day: pick(r.day, ['white', 'yellow'] as const, fallback.day),
		night: pick(r.night, ['black', 'gray'] as const, fallback.night),
		ruling: pick(r.ruling, ['blank', 'ruled', 'grid', 'dots'] as const, fallback.ruling),
		spacing: num(r.spacing, SPACING_MIN, SPACING_MAX, fallback.spacing),
		lineWidth: num(r.lineWidth, LINE_WIDTH_MIN, LINE_WIDTH_MAX, fallback.lineWidth),
		margin: typeof r.margin === 'boolean' ? r.margin : fallback.margin,
	};
}

/** Points are written as a first point followed by differences, which keeps the numbers short. */
function encodeStroke(s: Stroke): string {
	const p = s.pts;
	const d: number[] = new Array<number>(p.length);
	for (let i = 0; i < p.length; i++) d[i] = i < 3 ? (p[i] as number) : (p[i] as number) - (p[i - 3] as number);
	return `{"c":${JSON.stringify(s.color)},"a":${s.aspect},"r":${s.angle},${s.hl ? '"h":1,' : ''}"p":[${d.join(',')}]}`;
}

function decodeStroke(raw: unknown): Stroke | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	if (!Array.isArray(r.p) || r.p.length < 3) return null;
	const n = r.p.length - (r.p.length % 3);
	const pts: number[] = new Array<number>(n);
	for (let i = 0; i < n; i++) {
		const v: unknown = r.p[i];
		if (typeof v !== 'number' || !Number.isFinite(v)) return null;
		pts[i] = i < 3 ? v : (pts[i - 3] as number) + v;
	}
	const aspect = typeof r.a === 'number' && r.a > 0 && r.a <= 1 ? r.a : 1;
	const angle = typeof r.r === 'number' && Number.isFinite(r.r) ? r.r : 0;
	const stroke: Stroke = { color: isInk(r.c) ? r.c : DEFAULT_INK, aspect, angle, pts, box: boxOf(pts) };
	if (r.h === 1) stroke.hl = true;
	return stroke;
}

export function serialize(nb: Notebook): string {
	const strokes = nb.strokes.map((s) => (s.json ??= encodeStroke(s)));
	const head = JSON.stringify({ format: FORMAT, version: VERSION, page: nb.page });
	// One stroke per line: a sync conflict or a diff then touches only the strokes that changed.
	return `${head.slice(0, -1)},"strokes":[\n${strokes.join(',\n')}\n]}\n`;
}

/** Parse a notebook file. An empty file is a new notebook; anything unreadable throws. */
export function parse(text: string, defaults: PageSettings): Notebook {
	if (!text.trim()) return emptyNotebook(defaults);
	const raw = JSON.parse(text) as unknown;
	if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== FORMAT) {
		throw new Error('Not a Foolscap notebook');
	}
	const r = raw as { page?: unknown; strokes?: unknown };
	const strokes: Stroke[] = [];
	if (Array.isArray(r.strokes)) {
		for (const s of r.strokes) {
			const stroke = decodeStroke(s);
			if (stroke) strokes.push(stroke);
		}
	}
	return { page: normalizePage(r.page, defaults), strokes };
}

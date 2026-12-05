// The notebook: page settings, strokes, cards and the text read from the handwriting.
// This file also reads and writes the original plain-JSON `.foolscap` form; the Markdown
// form that new notebooks use is in markdown.ts.
//
// A stroke stores the nib points the pen actually laid down (see ink/shaper.ts), not raw
// pen samples, so old writing never changes shape when the pen engine is tuned later.

import { DEFAULT_INK, isInk } from '../ink/colors';
import type { Box } from '../ink/painter';
import { Q } from '../ink/shaper';

/** The page is 210 mm wide. A sheet, where sheets matter (pages layout, export), is A4. */
export const PAGE_W = 210;
export const PAGE_H = 297;

export type Layout = 'scroll' | 'pages';
export type PaperColor = 'white' | 'yellow' | 'gray' | 'black';
export type PaperMode = 'dynamic' | PaperColor;
export type Ruling = 'blank' | 'ruled' | 'grid' | 'dots';

/** A mark round the edge of the view, for a black page on a screen whose black is the same as its bezel: none, a thin line, or a soft shadow. */
export type Edge = 'off' | 'line' | 'shadow';
export const EDGES: readonly Edge[] = ['off', 'line', 'shadow'];

export type TapDim = 'off' | 'double' | 'triple';
export const TAP_DIMS: readonly TapDim[] = ['off', 'double', 'triple'];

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
	/** What marks the edge of the view, if anything */
	edge: Edge;
	/** Quick taps of a finger on the page that dim the screen: two, three, or never */
	tapDim: TapDim;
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
	edge: 'off',
	tapDim: 'off',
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
	/** Cached file forms (JSON and packed): a stroke rarely changes once written */
	json?: string;
	packed?: string;
}

/**
 * A small block of Markdown placed on the page: a link, an embedded note, an image, or
 * a few words. Obsidian renders it, so links in it are real links.
 */
export interface Card {
	/** Top-left corner and width, mm. Height follows the content. */
	x: number;
	y: number;
	w: number;
	md: string;
	/** Height, mm, as last measured on screen. Saved, so a card that is not on screen still has its size. */
	h?: number;
	/** Words that go with the card but are not shown: what a picture of a printed page says. Kept so that search finds them. */
	text?: string;
}

/** A place kept in the notebook: a tab at the left edge of the page, this far down it. */
export interface Bookmark {
	/** mm from the top of the notebook */
	y: number;
	/** What a link names it by, as a note's block is named: [[Notebook#^mark-3]]. Letters, digits and hyphens. */
	id: string;
	/** One of BOOKMARK_COLORS, by name */
	color: BookmarkColor;
}

/** The colours a bookmark comes in. The names are part of the file format. */
export const BOOKMARK_COLORS = {
	red: '#e5484d',
	orange: '#f08c2e',
	green: '#30a46c',
	blue: '#3e7bfa',
	purple: '#8e4ec6',
} as const;
export type BookmarkColor = keyof typeof BOOKMARK_COLORS;
export const DEFAULT_BOOKMARK: BookmarkColor = 'red';
export const isBookmarkColor = (v: unknown): v is BookmarkColor => typeof v === 'string' && Object.prototype.hasOwnProperty.call(BOOKMARK_COLORS, v);

/** The number in a name of the kind bookmarks are given, mark-7; 0 for any other name. */
const markNumber = (id: string): number => {
	const n = /^mark-(\d+)$/i.exec(id);
	return n ? Number(n[1]) : 0;
};

/** The highest number among these bookmarks' names, or `given` if that is higher. */
export function bookmarkCount(marks: readonly Bookmark[], given = 0): number {
	return marks.reduce((top, m) => Math.max(top, markNumber(m.id)), Number.isSafeInteger(given) && given > 0 ? given : 0);
}

/**
 * A name for a new bookmark: mark-1, mark-2 and so on. `given` is the highest number the
 * notebook has ever given out, so that the name of a bookmark since removed is not given
 * again and a link to the old one never lands on the new.
 */
export function nextBookmarkId(marks: readonly Bookmark[], given = 0): string {
	return `mark-${bookmarkCount(marks, given) + 1}`;
}

/** What someone typed as a bookmark's name, made fit for a link: letters, digits and hyphens. Empty if nothing is left. */
export function bookmarkName(raw: string): string {
	return raw
		.trim()
		.replace(/^[#^]+/, '')
		.replace(/[\s_]+/g, '-')
		.replace(/[^A-Za-z0-9-]/g, '')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 40)
		.replace(/-$/, '');
}

/** The name in a link's `#^name`, or null if the link names no block. */
export function blockOf(subpath: unknown): string | null {
	const m = typeof subpath === 'string' ? /^#?\^([A-Za-z0-9-]+)$/.exec(subpath.trim()) : null;
	return m ? (m[1] as string) : null;
}

/** What a page of handwriting says, and the ink it was read from. */
export interface PageText {
	hash: string;
	text: string;
}

export interface Notebook {
	page: PageSettings;
	strokes: Stroke[];
	cards: Card[];
	bookmarks: Bookmark[];
	/** The highest number a bookmark here has ever been named with (mark-7 is 7), removed ones included */
	marked: number;
	/** Text read from the handwriting, by sheet (0 is the first 297 mm). Never shown on the page. */
	text: Record<number, PageText>;
}

export const CARD_MIN_W = 12;

const FORMAT = 'foolscap';
const VERSION = 1;

/** How a card says what it shows is a page of a document: paper to be written on, not a photograph. */
export const PDF_ALT = 'pdf page';

/** A card's Markdown for one page of a PDF. `link` is the PDF as a link would name it. */
export const pdfPageCard = (link: string, page: number): string => `![[${link}#page=${page}|${PDF_ALT}]]`;

/**
 * The PDF and page a card shows, if that is all the card is. Read with or without the `!`:
 * a notebook shown inside another is handed its embeds as links.
 */
export function pdfPageOf(md: string): { link: string; page: number } | null {
	const m = /^!?\[\[([^\]|#]+\.pdf)#page=(\d+)\|pdf page\]\]$/i.exec(md.trim());
	return m ? { link: m[1] as string, page: Number(m[2]) } : null;
}

/** The strip of paper left showing between one page of a document and the next, mm. */
export const PAGE_GAP = 3;

/**
 * The pages of a document as cards down a scrolling notebook, each the full width of the
 * page and as tall as its own shape makes it, one under another with a thin strip of paper
 * between. Whatever size and way round the pages are, none leaves a stretch of empty paper
 * after it, as a fixed sheet would.
 * @param pages each page's Markdown, its height over its width, and its words if they are known
 */
export function sheetCards(pages: readonly { md: string; aspect: number; text?: string }[]): Card[] {
	const cards: Card[] = [];
	let y = 0;
	for (const p of pages) {
		const h = Math.round(PAGE_W * p.aspect * 100) / 100;
		const card: Card = { x: 0, y: Math.round(y * 100) / 100, w: PAGE_W, md: p.md, h };
		if (p.text?.trim()) card.text = p.text.trim();
		cards.push(card);
		y += h + PAGE_GAP;
	}
	return cards;
}

export function emptyNotebook(page: PageSettings): Notebook {
	return { page: { ...page }, strokes: [], cards: [], bookmarks: [], marked: 0, text: {} };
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
		edge: pick(r.edge, EDGES, fallback.edge),
		// 0.4.26 kept a yes or no, and yes was three taps.
		tapDim: r.tapDim === true ? 'triple' : r.tapDim === false ? 'off' : pick(r.tapDim, TAP_DIMS, fallback.tapDim),
	};
}

export function normalizeCard(raw: unknown): Card | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
	const x = num(r.x);
	const y = num(r.y);
	const w = num(r.w);
	if (x === null || y === null || w === null || typeof r.md !== 'string') return null;
	const card: Card = { x: Math.min(PAGE_W - CARD_MIN_W, Math.max(0, x)), y: Math.max(0, y), w: Math.min(PAGE_W, Math.max(CARD_MIN_W, w)), md: r.md };
	const h = num(r.h);
	if (h !== null && h > 0) card.h = h;
	return card;
}

export const cardData = (c: Card): Pick<Card, 'x' | 'y' | 'w' | 'md'> => ({ x: c.x, y: c.y, w: c.w, md: c.md });

/** A card's height, mm: measured if it has been on screen, otherwise a guess from its text. */
export function cardHeight(c: Card): number {
	if (c.h) return c.h;
	const lines = c.md.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length * 1.9) / c.w)), 0);
	return Math.max(8, lines * 5.5 + 4);
}

/** The sheet a stroke belongs to: the one its middle is on. */
export function sheetOf(s: Stroke): number {
	return Math.max(0, Math.floor((s.box.minY + s.box.maxY) / 2 / PAGE_H));
}

/**
 * A fingerprint of the ink on each sheet that has any. A transcript is kept with the
 * fingerprint of the ink it was read from, so a sheet is only read again once it changes.
 */
export function inkHashes(nb: Notebook): Map<number, string> {
	const acc = new Map<number, number>();
	for (const s of nb.strokes) {
		if (s.hl) continue; // a highlight changes nothing about what is written
		const sheet = sheetOf(s);
		let h = acc.get(sheet) ?? 0x811c9dc5;
		const p = s.pts;
		for (let i = 0; i < p.length; i++) h = Math.imul(h ^ (p[i] as number), 16777619);
		acc.set(sheet, Math.imul(h ^ p.length, 16777619));
	}
	const out = new Map<number, string>();
	for (const [sheet, h] of acc) out.set(sheet, (h >>> 0).toString(36));
	return out;
}

/** The bottom of everything on the page, mm. */
export function contentBottom(nb: Notebook): number {
	let bottom = 0;
	for (const s of nb.strokes) if (s.box.maxY > bottom) bottom = s.box.maxY;
	for (const c of nb.cards) bottom = Math.max(bottom, c.y + cardHeight(c));
	return bottom;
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
	const extra: { cards?: unknown; marks?: unknown; marked?: number; text?: unknown } = {};
	if (nb.cards.length) extra.cards = nb.cards.map(cardData);
	if (nb.bookmarks.length) extra.marks = bookmarkData(nb.bookmarks);
	if (nb.marked > 0) extra.marked = nb.marked;
	if (Object.keys(nb.text).length) extra.text = nb.text;
	const head = JSON.stringify({ format: FORMAT, version: VERSION, page: nb.page, ...extra });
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
	const r = raw as { page?: unknown; strokes?: unknown; cards?: unknown; marks?: unknown; marked?: unknown; text?: unknown };
	const strokes: Stroke[] = [];
	if (Array.isArray(r.strokes)) {
		for (const s of r.strokes) {
			const stroke = decodeStroke(s);
			if (stroke) strokes.push(stroke);
		}
	}
	const bookmarks = normalizeBookmarks(r.marks);
	return { page: normalizePage(r.page, defaults), strokes, cards: normalizeCards(r.cards), bookmarks, marked: bookmarkCount(bookmarks, r.marked as number), text: normalizeText(r.text) };
}

export function normalizeCards(raw: unknown): Card[] {
	const cards: Card[] = [];
	if (Array.isArray(raw)) {
		for (const c of raw) {
			const card = normalizeCard(c);
			if (card) cards.push(card);
		}
	}
	return cards;
}

export const MAX_BOOKMARKS = 200;

/** Bookmarks as the file keeps them: how far down each is, mm, its name, and its colour unless it is the usual one. */
export const bookmarkData = (marks: readonly Bookmark[]): { y: number; id: string; c?: string }[] =>
	marks.map((m) => ({ y: Math.round(m.y * 100) / 100, id: m.id, ...(m.color === DEFAULT_BOOKMARK ? {} : { c: m.color }) }));

/**
 * Bookmarks from a file. 0.4.18 wrote each as a bare number; those are given names in
 * order, the same every time the file is read, until it is next saved.
 */
export function normalizeBookmarks(raw: unknown): Bookmark[] {
	const marks: Bookmark[] = [];
	if (!Array.isArray(raw)) return marks;
	const unnamed: Bookmark[] = [];
	const taken = new Set<string>();
	for (const item of raw as unknown[]) {
		const r = (typeof item === 'number' ? { y: item } : item && typeof item === 'object' ? item : {}) as { y?: unknown; id?: unknown; c?: unknown };
		if (typeof r.y !== 'number' || !Number.isFinite(r.y) || r.y < 0 || marks.length >= MAX_BOOKMARKS) continue;
		const mark: Bookmark = { y: r.y, id: '', color: isBookmarkColor(r.c) ? r.c : DEFAULT_BOOKMARK };
		// Two names that differ only in capitals are one name to a link.
		if (typeof r.id === 'string' && /^[A-Za-z0-9-]+$/.test(r.id) && !taken.has(r.id.toLowerCase())) {
			mark.id = r.id;
			taken.add(r.id.toLowerCase());
		} else unnamed.push(mark);
		marks.push(mark);
	}
	for (const mark of unnamed) mark.id = nextBookmarkId(marks);
	return marks;
}

export function normalizeText(raw: unknown): Record<number, PageText> {
	const out: Record<number, PageText> = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		const sheet = Number(k);
		const t = v as Partial<PageText> | null;
		if (!Number.isInteger(sheet) || sheet < 0 || !t || typeof t.hash !== 'string') continue;
		out[sheet] = { hash: t.hash, text: typeof t.text === 'string' ? t.text : '' };
	}
	return out;
}

function sameStroke(x: Stroke, y: Stroke): boolean {
	if (x.color !== y.color || x.aspect !== y.aspect || x.angle !== y.angle || !x.hl !== !y.hl || x.pts.length !== y.pts.length) return false;
	const p = x.pts;
	const q = y.pts;
	for (let k = 0; k < p.length; k++) if (p[k] !== q[k]) return false;
	return true;
}

/**
 * How a notebook that has just arrived (from the file) stands to the one on screen:
 * `same` if they put the same thing on the page; `behind` if it is the one on screen from
 * a little earlier, lacking only strokes written since; `different` otherwise.
 */
export function comparePages(arrived: Notebook, here: Notebook): 'same' | 'behind' | 'different' {
	if (arrived.strokes.length > here.strokes.length || arrived.cards.length !== here.cards.length) return 'different';
	if (JSON.stringify(arrived.page) !== JSON.stringify(here.page)) return 'different';
	if (JSON.stringify(bookmarkData(arrived.bookmarks)) !== JSON.stringify(bookmarkData(here.bookmarks))) return 'different';
	for (let i = 0; i < arrived.cards.length; i++) {
		const x = arrived.cards[i] as Card;
		const y = here.cards[i] as Card;
		if (x.x !== y.x || x.y !== y.y || x.w !== y.w || x.md !== y.md) return 'different';
	}
	for (let i = 0; i < arrived.strokes.length; i++) if (!sameStroke(arrived.strokes[i] as Stroke, here.strokes[i] as Stroke)) return 'different';
	return arrived.strokes.length === here.strokes.length ? 'same' : 'behind';
}

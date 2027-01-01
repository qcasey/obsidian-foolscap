// What the notebook surface needs from whoever embeds it. In Obsidian that is the
// plugin; in the dev harness it is a few lines of script. The surface itself imports
// nothing from Obsidian, which is what lets it run in a bare browser tab.

import { DEFAULT_HIGHLIGHT, DEFAULT_INK, INKS, isInk } from '../ink/colors';
import {
	clampTuning,
	HIGHLIGHT_MAX,
	HIGHLIGHT_MIN,
	HIGHLIGHTER,
	PEN_IDS,
	PENS,
	SIZE_MAX,
	SIZE_MIN,
	type PenId,
	type PenTuning,
} from '../ink/pens';
import { normalizeTip, type TipShift } from '../ink/tip';
import type { Trying } from './variants';
import { DEFAULT_BOOKMARK, isBookmarkColor, type BookmarkColor, type Card, type Notebook, type PageSettings, type Stroke, type TapDim } from '../model/notebook';

/** The tools that write. */
export type Marker = 'pen' | 'highlighter';
/** `select` is the lasso; `space` opens or closes room between lines. */
export type Tool = Marker | 'eraser' | 'select' | 'space';
export const TOOLS: readonly Tool[] = ['pen', 'highlighter', 'eraser', 'select', 'space'];

export interface PenState extends PenTuning {
	/** Tip size, mm */
	size: number;
	/** The dot under a hovering pencil: its size as a multiple of the tip, and how solid it is (0 hides it). */
	dotSize: number;
	dotOpacity: number;
}

export const DOT_SIZE = 1;
export const DOT_OPACITY = 0.55;

/** A pen kept for later: which pen, its ink, and every setting it had. */
export interface Favorite {
	pen: PenId;
	color: string;
	state: PenState;
	/** What its owner calls it. Absent until it is given a name. */
	name?: string;
}

export const MAX_FAVORITES = 8;

/**
 * A pen or a highlighter kept within reach over the page, in the row or the ring. A pen is
 * kept as a favourite is, with its ink and every setting; a highlighter with its size and colour.
 */
export type Quick = ({ kind: 'pen' } & Favorite) | { kind: 'highlighter'; size: number; color: string };

export const MAX_QUICK = 12;

/** The least of a circle the ring's pens are spread round, and the steps it is set in, degrees */
export const RING_ARC_MIN = 120;
export const RING_ARC_STEP = 30;
/** Longest name a favourite can have, characters */
export const MAX_FAVORITE_NAME = 16;
export const MAX_CUSTOM_INKS = 12;

/** What was last copied from a notebook. Shared, so it pastes into any other. */
export interface Clip {
	strokes: Stroke[];
	cards: Card[];
}

/** Where the toolbar lives: floating at a side of the page, or in the app's title bar. */
export type ToolbarPlace = 'left' | 'right' | 'top' | 'bottom' | 'header';
/** The places a toolbar can float; in full screen there is no title bar to sit in */
export const FLOATING: readonly ToolbarPlace[] = ['left', 'right', 'top', 'bottom'];
/** What a faint toolbar may be set to, percent: tens from 10 to 100. Anything else is `fallback`. */
export function fadeTo(v: unknown, fallback: number): number {
	return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(10, Math.round(v / 10) * 10)) : fallback;
}
/** An edge of the view the toolbar can stand at */
export type BarSide = 'left' | 'right' | 'top' | 'bottom';

/** The kinds of card the Insert button offers. */
export type InsertKind = 'link' | 'embed' | 'image' | 'photo' | 'text';

/** One card of several inserted together: its Markdown, and its width and height on the page in mm. */
export interface Inserted {
	md: string;
	w: number;
	h: number;
}

/** The toolbar's state. Shared by every open notebook and remembered between sessions. */
export interface ToolState {
	tool: Tool;
	/** The tool last in hand other than the eraser: what a squeeze goes back to. */
	last: Exclude<Tool, 'eraser'>;
	/** The writing tool last in hand. */
	marker: Marker;
	pen: PenId;
	color: string;
	pens: Record<PenId, PenState>;
	/** `erase`: the highlighter takes highlighting off where it goes, and leaves writing alone, until a colour is picked again */
	highlighter: { size: number; color: string; erase: boolean };
	/** Eraser radius, mm */
	eraser: number;
	/** `precise` removes only what is under the eraser; `stroke` removes whole strokes. */
	eraserMode: 'precise' | 'stroke';
	/** How far ahead of the pen the tip is drawn, ms. 0 draws only real ink. */
	lead: number;
	/** Whose guess the tip is: the plugin's own, from the stroke's speed, or the device's, where it offers one */
	leadFrom: 'own' | 'device';
	/** A broad nib is set, stroke by stroke, to the way the pencil is being held */
	nibTurns: boolean;
	/** Motion smoothing eases off as the pen speeds up */
	adaptive: boolean;
	/** Motion smoothing looks both ways, so the line does not trail; its newest stretch settles as the pen moves on */
	settle: boolean;
	/** How long the settling stretch is: the full wait, or shorter with a little more of the pixel staircase left in the line */
	tail: Tail;
	/** Show the overview strip down the right-hand side. */
	overview: boolean;
	/** The colour a new bookmark is given: the one last picked */
	bookmark: BookmarkColor;
	/** Inks added with the colour picker, as #rrggbb */
	customInks: string[];
	/** The inks in the order their owner put them: ids, his own colours among them. One not named here comes after those that are. */
	inkOrder: string[];
	favorites: Favorite[];
	/** The pens and highlighters over the page, in the order they were added. None until some are added there. */
	quick: Quick[];
	/** Show those as large buttons floating over the page */
	palette: boolean;
	/**
	 * Where that row has been dragged to: how far across and down the view it is, each from 0 to 1.
	 * Taken to a side of the view it stands there as a column (`col`).
	 * Null until it is moved, and then it sits at the middle of the top.
	 */
	paletteAt: PalettePlace | null;
	/**
	 * Where along each edge of the view the toolbar has been dragged to, from 0 (the top, or the left) to 1.
	 * An edge it has not been moved along is not named, and there it stands in the middle.
	 */
	barAt: Partial<Record<BarSide, number>>;
	/** How the floating favourites are laid out: a row (a column at a side of the view), or a ring round a dot that opens and shuts it */
	paletteShape: 'row' | 'ring';
	/** The ring is open: its pens stand round the dot. Shut, only the dot shows. */
	ringOpen: boolean;
	/** How much of a circle the ring's pens are spread round, degrees: from RING_ARC_MIN to 360, the whole circle */
	ringArc: number;
	/** Where the ring's dot has been dragged to, as far across and down the view as it can go, each from 0 to 1. Null until it is moved. */
	ringAt: { x: number; y: number } | null;
	/** Experimental: the line drawn a little way off from where the pencil says its tip is. All 0 unless asked for. */
	tip: TipShift;
	/** A variant of a favourite that is being tried. Not kept between sessions. */
	trying: Trying | null;
}

export interface PalettePlace {
	x: number;
	y: number;
	col: boolean;
}

export type Tail = 'long' | 'medium' | 'short';
/** The share of the full settling wait each tail keeps */
export const TAIL_WAIT: Record<Tail, number> = { long: 1, medium: 0.7, short: 0.45 };

export function defaultTools(): ToolState {
	const pens = {} as Record<PenId, PenState>;
	for (const id of PEN_IDS) pens[id] = { size: PENS[id].size, ...PENS[id].tuning, dotSize: DOT_SIZE, dotOpacity: DOT_OPACITY };
	return {
		tool: 'pen',
		last: 'pen',
		marker: 'pen',
		pen: 'fountain',
		color: DEFAULT_INK,
		pens,
		highlighter: { size: HIGHLIGHTER.size, color: DEFAULT_HIGHLIGHT, erase: false },
		eraser: 3,
		eraserMode: 'precise',
		lead: 0,
		leadFrom: 'own',
		nibTurns: false,
		adaptive: false,
		settle: true,
		tail: 'long',
		overview: false,
		bookmark: DEFAULT_BOOKMARK,
		customInks: [],
		inkOrder: [],
		favorites: [],
		quick: [],
		palette: false,
		paletteAt: null,
		barAt: {},
		paletteShape: 'row',
		ringOpen: true,
		ringArc: 360,
		ringAt: null,
		tip: normalizeTip(null),
		trying: null,
	};
}

const num = (v: unknown, lo: number, hi: number, f: number) =>
	typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : f;

function normalizePen(id: PenId, p: Partial<PenState> | undefined): PenState {
	return {
		size: num(p?.size, SIZE_MIN, SIZE_MAX, PENS[id].size),
		...clampTuning(p, PENS[id].tuning),
		dotSize: num(p?.dotSize, 0.5, 4, DOT_SIZE),
		dotOpacity: num(p?.dotOpacity, 0, 1, DOT_OPACITY),
	};
}

const isPen = (v: unknown): v is PenId => typeof v === 'string' && (PEN_IDS as readonly string[]).includes(v);

export function normalizeTools(raw: unknown): ToolState {
	const d = defaultTools();
	if (!raw || typeof raw !== 'object') return d;
	const r = raw as Partial<ToolState>;
	for (const id of PEN_IDS) d.pens[id] = normalizePen(id, r.pens?.[id]);
	if (TOOLS.includes(r.tool as Tool)) d.tool = r.tool as Tool;
	if (r.last && r.last !== ('eraser' as string) && TOOLS.includes(r.last)) d.last = r.last;
	if (d.tool !== 'eraser') d.last = d.tool;
	if (r.marker === 'pen' || r.marker === 'highlighter') d.marker = r.marker;
	else if (d.last === 'pen' || d.last === 'highlighter') d.marker = d.last;
	if (d.tool === 'pen' || d.tool === 'highlighter') d.marker = d.tool;
	if (isPen(r.pen)) d.pen = r.pen;
	if (isInk(r.color)) d.color = r.color;
	d.highlighter.size = num(r.highlighter?.size, HIGHLIGHT_MIN, HIGHLIGHT_MAX, d.highlighter.size);
	if (isInk(r.highlighter?.color)) d.highlighter.color = r.highlighter.color;
	d.highlighter.erase = r.highlighter?.erase === true;
	d.eraser = num(r.eraser, 0.5, 15, d.eraser);
	if (r.eraserMode === 'precise' || r.eraserMode === 'stroke') d.eraserMode = r.eraserMode;
	d.lead = num(r.lead, 0, 40, d.lead);
	if (r.leadFrom === 'own' || r.leadFrom === 'device') d.leadFrom = r.leadFrom;
	d.nibTurns = r.nibTurns === true;
	d.adaptive = r.adaptive === true;
	if (typeof r.settle === 'boolean') d.settle = r.settle;
	if (r.tail === 'long' || r.tail === 'medium' || r.tail === 'short') d.tail = r.tail;
	d.overview = r.overview === true;
	if (isBookmarkColor(r.bookmark)) d.bookmark = r.bookmark;
	if (Array.isArray(r.customInks)) {
		d.customInks = r.customInks.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, MAX_CUSTOM_INKS);
	}
	if (Array.isArray(r.favorites)) {
		for (const f of r.favorites as Partial<Favorite>[]) {
			if (!f || !isPen(f.pen) || !isInk(f.color) || d.favorites.length >= MAX_FAVORITES) continue;
			const fav: Favorite = { pen: f.pen, color: f.color, state: normalizePen(f.pen, f.state) };
			const name = typeof f.name === 'string' ? favoriteName(f.name) : '';
			if (name) fav.name = name;
			d.favorites.push(fav);
		}
	}
	if (Array.isArray(r.inkOrder)) d.inkOrder = Array.from(new Set(r.inkOrder.filter((id): id is string => isInk(id)))).slice(0, INKS.length + MAX_CUSTOM_INKS);
	if (Array.isArray(r.quick)) {
		for (const q of r.quick as Partial<Quick>[]) {
			if (!q || !isInk(q.color) || d.quick.length >= MAX_QUICK) continue;
			if (q.kind === 'highlighter') d.quick.push({ kind: 'highlighter', size: num(q.size, HIGHLIGHT_MIN, HIGHLIGHT_MAX, d.highlighter.size), color: q.color });
			else if (q.kind === 'pen' && isPen(q.pen)) {
				const pen: Quick = { kind: 'pen', pen: q.pen, color: q.color, state: normalizePen(q.pen, q.state) };
				const name = typeof q.name === 'string' ? favoriteName(q.name) : '';
				if (name) pen.name = name;
				d.quick.push(pen);
			}
		}
	}
	d.palette = r.palette === true;
	const at = r.paletteAt;
	if (at && typeof at === 'object' && Number.isFinite(at.x) && Number.isFinite(at.y)) d.paletteAt = { x: num(at.x, 0, 1, 0.5), y: num(at.y, 0, 1, 0), col: at.col === true };
	const bar = r.barAt as Partial<Record<BarSide, unknown>> | undefined;
	if (bar && typeof bar === 'object') {
		for (const side of FLOATING as readonly BarSide[]) if (Number.isFinite(bar[side])) d.barAt[side] = num(bar[side], 0, 1, 0.5);
	}
	if (r.paletteShape === 'ring') d.paletteShape = 'ring';
	if (typeof r.ringOpen === 'boolean') d.ringOpen = r.ringOpen;
	d.ringArc = Math.round(num(r.ringArc, RING_ARC_MIN, 360, 360) / RING_ARC_STEP) * RING_ARC_STEP;
	const ring = r.ringAt;
	if (ring && typeof ring === 'object' && Number.isFinite(ring.x) && Number.isFinite(ring.y)) d.ringAt = { x: num(ring.x, 0, 1, 0.5), y: num(ring.y, 0, 1, 0.5) };
	d.tip = normalizeTip(r.tip);
	return d;
}

/** A name as typed, made fit to keep: one line, no longer than there is room to show. */
export function favoriteName(typed: string): string {
	return typed.replace(/\s+/g, ' ').trim().slice(0, MAX_FAVORITE_NAME);
}

/** The pen inks there are, the built-in ones and the owner's own, in the order the owner has put them. */
export function orderedInks(t: ToolState): string[] {
	const all = [...INKS.map((i) => i.id), ...t.customInks];
	const place = (id: string): number => {
		const at = t.inkOrder.indexOf(id);
		return at < 0 ? t.inkOrder.length : at;
	};
	// A stable sort: inks the order does not name keep the order they always had, after the rest.
	return all.map((id, i) => ({ id, i })).sort((a, b) => place(a.id) - place(b.id) || a.i - b.i).map((x) => x.id);
}

/** Move one thing in a list from one place to another, as a new list. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
	const out = list.slice();
	if (from < 0 || from >= out.length) return out;
	const [item] = out.splice(from, 1);
	out.splice(Math.max(0, Math.min(out.length, to)), 0, item as T);
	return out;
}

/** Take a favourite in hand: its pen, its ink and every setting it was kept with. */
export function useFavorite(t: ToolState, f: Favorite): void {
	t.pen = f.pen;
	t.color = f.color;
	t.pens[f.pen] = { ...f.state };
	if (f.color.startsWith('#') && !t.customInks.includes(f.color)) t.customInks = [...t.customInks, f.color].slice(-MAX_CUSTOM_INKS);
	selectTool(t, 'pen');
}

/**
 * Pick a tool. `toggle` is the squeeze: to the eraser from any other tool, and from
 * the eraser back to whichever tool was last in hand.
 */
export function selectTool(t: ToolState, tool: Tool | 'toggle'): void {
	if (tool === 'toggle') tool = t.tool === 'eraser' ? t.last : 'eraser';
	t.tool = tool;
	if (tool !== 'eraser') t.last = tool;
	if (tool === 'pen' || tool === 'highlighter') t.marker = tool;
}

/** The pen or highlighter in hand, as it would be kept over the page. With another tool in hand, the one that last wrote. */
export function quickInHand(t: ToolState): Quick {
	const marker = t.tool === 'pen' || t.tool === 'highlighter' ? t.tool : t.marker;
	if (marker === 'highlighter') return { kind: 'highlighter', size: t.highlighter.size, color: t.highlighter.color };
	const pen: Quick = { kind: 'pen', pen: t.pen, color: t.color, state: { ...t.pens[t.pen] } };
	// A favourite keeps its name over the page.
	const name = t.favorites.find((f) => sameFavorite(f, t))?.name;
	if (name) pen.name = name;
	return pen;
}

/** Are these the same pen, or the same highlighter? A name does not make two pens differ. */
export function sameQuick(a: Quick, b: Quick): boolean {
	if (a.kind === 'highlighter') return b.kind === 'highlighter' && a.color === b.color && Math.abs(a.size - b.size) < 1e-6;
	if (b.kind === 'highlighter') return false;
	if (a.pen !== b.pen || a.color !== b.color) return false;
	return (Object.keys(a.state) as (keyof PenState)[]).every((k) => Math.abs(a.state[k] - b.state[k]) < 1e-6);
}

/** Which of those over the page is in hand, or -1: only while a pen or a highlighter is the tool. */
export function quickAt(t: ToolState): number {
	if (t.tool !== 'pen' && t.tool !== 'highlighter') return -1;
	// A highlighter that is taking highlighting off is none of those kept: they are kept by their colour.
	if (t.tool === 'highlighter' && t.highlighter.erase) return -1;
	const hand = quickInHand(t);
	return t.quick.findIndex((q) => sameQuick(q, hand));
}

/** Can what is in hand be added over the page? Not twice, and not past the most there is room for. */
export function canAddQuick(t: ToolState): boolean {
	if (t.quick.length >= MAX_QUICK) return false;
	const hand = quickInHand(t);
	return !t.quick.some((q) => sameQuick(q, hand));
}

/** Keep what is in hand over the page, after those already there. False if it is there already, or there is no room. */
export function addQuick(t: ToolState): boolean {
	if (!canAddQuick(t)) return false;
	t.quick = [...t.quick, quickInHand(t)];
	return true;
}

/** Take one of those over the page in hand. */
export function useQuick(t: ToolState, q: Quick): void {
	if (q.kind === 'pen') {
		useFavorite(t, q);
		return;
	}
	t.highlighter = { size: q.size, color: q.color, erase: false };
	if (q.color.startsWith('#') && !t.customInks.includes(q.color)) t.customInks = [...t.customInks, q.color].slice(-MAX_CUSTOM_INKS);
	selectTool(t, 'highlighter');
}

export function sameFavorite(f: Favorite, t: ToolState): boolean {
	if (f.pen !== t.pen || f.color !== t.color) return false;
	const s = t.pens[t.pen];
	return (Object.keys(f.state) as (keyof PenState)[]).every((k) => Math.abs(f.state[k] - s[k]) < 1e-6);
}

export interface SurfaceHost {
	/** Live toolbar state. The surface mutates it and then calls `toolsChanged`. */
	tools: ToolState;
	/** Persist the toolbar state and refresh any other open notebook's toolbar. */
	toolsChanged(): void;
	/** The notebook was edited; save when things are quiet. */
	changed(): void;
	/** Draw a named icon into an element (Lucide names). */
	icon(el: HTMLElement, name: string): void;
	/** Is the app on a dark theme right now? Decides day or night paper. */
	dark(): boolean;
	/** Show the pen diagnostics readout? */
	diagnostics(): boolean;
	/** Keep the current page settings as the default for new notebooks. */
	saveDefaultPage(page: PageSettings): void;
	/** Render a card's Markdown into an element. Returns what undoes it. */
	renderCard(el: HTMLElement, md: string): () => void;
	/** Follow a link found in a card. */
	openLink(href: string, newTab: boolean): void;
	/**
	 * Ask for something to insert; resolves to the card's Markdown, or null if nothing was chosen.
	 * Something that is several cards at once (the pages of a PDF) comes as a list, each with its size.
	 */
	insert(kind: InsertKind): Promise<string | Inserted[] | null>;
	/** Let the card's Markdown be edited; null leaves it alone. */
	editCard(md: string): Promise<string | null>;
	/** What was last copied, in any notebook. */
	clip: Clip | null;
	/** Where the toolbar goes. `slot` is the place in the app's title bar, where there is one. */
	toolbar(): { place: ToolbarPlace; slot: HTMLElement | null };
	/** The bar was dragged to another edge of the view: keep that as its place. Without this the bar keeps to the edge it was given. */
	moveToolbar?(side: BarSide): void;
	/** Something about this notebook the writer should know: shown as a warning sign in the toolbar, opened by pressing it. */
	alert?(): { label: string; open(): void } | null;
	/**
	 * Keep some ink as a notebook of its own. Resolves to the Markdown of a card that shows it
	 * (an embed of the new notebook), or null if it could not be made.
	 */
	extract?(notebook: Notebook): Promise<string | null>;
	/** The view moved to another part of the notebook and has come to rest. */
	scrolled?(): void;
	/** A link to a bookmark in this notebook, as it would be written in a note; null where there is nothing to link to. */
	bookmarkLink?(id: string): string | null;
	/** How round the corners of the screen are, css px; 0 or absent where they are square, or nobody knows. The mark round the edge of the page follows them. */
	corner?(): number;
	/** Is there a button in the toolbar that dims the screen? Off unless the settings say so. */
	dim?(): boolean;
	/** Quick taps of a finger on the page that dim the screen: two, three, or never. Never unless the settings say so. */
	tapDim?(): TapDim;
	/** How much of the toolbar at an edge of the page shows once it has been left alone a few seconds, from 0.1 to 1. At 1, or unsaid, it never goes faint. */
	fade?(): number;
	/**
	 * How the page zooms. `pinch`: two fingers always zoom, with no button to allow it first.
	 * `keep`: a pane made narrower keeps the writing its size and shows part of the page.
	 * Absent, both are off.
	 */
	zoom?(): { pinch: boolean; keep: boolean };
	/**
	 * How wide the page last stood whole on this device, css px, with the screen turned the way
	 * `turn` says (0 where nobody has said). A notebook opened in a narrower pane starts at that size.
	 */
	wholeWidth?: { get(turn: string): number; set(turn: string, px: number): void };
	/** Give the notebook the whole window, or give the window back. Absent where there is nothing to hide. */
	full?: { on(): boolean; set(on: boolean): void };
}

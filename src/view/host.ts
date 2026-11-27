// What the notebook surface needs from whoever embeds it. In Obsidian that is the
// plugin; in the dev harness it is a few lines of script. The surface itself imports
// nothing from Obsidian, which is what lets it run in a bare browser tab.

import { DEFAULT_HIGHLIGHT, DEFAULT_INK, isInk } from '../ink/colors';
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
import type { Card, Notebook, PageSettings, Stroke } from '../model/notebook';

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
}

export const MAX_FAVORITES = 8;
export const MAX_CUSTOM_INKS = 12;

/** What was last copied from a notebook. Shared, so it pastes into any other. */
export interface Clip {
	strokes: Stroke[];
	cards: Card[];
}

/** Where the toolbar lives: floating at a side of the page, or in the app's title bar. */
export type ToolbarPlace = 'left' | 'right' | 'header';

/** The kinds of card the Insert button offers. */
export type InsertKind = 'link' | 'embed' | 'image' | 'photo' | 'text';

/** Experiments. On this branch they start switched on. */
export interface Lab {
	/** Two fingers tapped together undo; three redo */
	tapUndo: boolean;
	/** Scribbling back and forth over writing rubs it out */
	scribble: boolean;
	/** A line drawn and then held still is pulled straight */
	straighten: boolean;
	/** Writing can be marked as a heading and found again in a list of contents */
	headings: boolean;
	/** What is in view can be watched being written again, stroke by stroke */
	replay: boolean;
}

export const LAB_DEFAULT: Lab = { tapUndo: true, scribble: true, straighten: true, headings: true, replay: true };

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
	/** The writing tool last in hand: whose colour the ink button shows. */
	marker: Marker;
	pen: PenId;
	color: string;
	pens: Record<PenId, PenState>;
	highlighter: { size: number; color: string };
	/** Eraser radius, mm */
	eraser: number;
	/** `precise` removes only what is under the eraser; `stroke` removes whole strokes. */
	eraserMode: 'precise' | 'stroke';
	/** How far ahead of the pen the tip is drawn, ms. 0 draws only real ink. */
	lead: number;
	/** Show the overview strip down the right-hand side. */
	overview: boolean;
	/** Inks added with the colour picker, as #rrggbb */
	customInks: string[];
	favorites: Favorite[];
}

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
		highlighter: { size: HIGHLIGHTER.size, color: DEFAULT_HIGHLIGHT },
		eraser: 3,
		eraserMode: 'precise',
		lead: 0,
		overview: false,
		customInks: [],
		favorites: [],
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
	d.eraser = num(r.eraser, 0.5, 15, d.eraser);
	if (r.eraserMode === 'precise' || r.eraserMode === 'stroke') d.eraserMode = r.eraserMode;
	d.lead = num(r.lead, 0, 40, d.lead);
	d.overview = r.overview === true;
	if (Array.isArray(r.customInks)) {
		d.customInks = r.customInks.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, MAX_CUSTOM_INKS);
	}
	if (Array.isArray(r.favorites)) {
		for (const f of r.favorites as Partial<Favorite>[]) {
			if (!f || !isPen(f.pen) || !isInk(f.color) || d.favorites.length >= MAX_FAVORITES) continue;
			d.favorites.push({ pen: f.pen, color: f.color, state: normalizePen(f.pen, f.state) });
		}
	}
	return d;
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
	/** Things being tried out, each of which can be switched off. */
	lab?(): Lab;
	/** Something about this notebook the writer should know: shown as a warning sign in the toolbar, opened by pressing it. */
	alert?(): { label: string; open(): void } | null;
	/**
	 * Keep some ink as a notebook of its own. Resolves to the Markdown of a card that shows it
	 * (an embed of the new notebook), or null if it could not be made.
	 */
	extract?(notebook: Notebook): Promise<string | null>;
	/** The view moved to another part of the notebook and has come to rest. */
	scrolled?(): void;
}

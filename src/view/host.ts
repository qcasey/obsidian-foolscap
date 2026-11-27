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
import type { PageSettings } from '../model/notebook';

/** The tools that write. */
export type Marker = 'pen' | 'highlighter';
export type Tool = Marker | 'eraser';

export interface PenState extends PenTuning {
	/** Tip size, mm */
	size: number;
}

/** The toolbar's state. Shared by every open notebook and remembered between sessions. */
export interface ToolState {
	tool: Tool;
	/** The writing tool last in hand: what a squeeze goes back to from the eraser. */
	last: Marker;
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
}

export function defaultTools(): ToolState {
	const pens = {} as Record<PenId, PenState>;
	for (const id of PEN_IDS) pens[id] = { size: PENS[id].size, ...PENS[id].tuning };
	return {
		tool: 'pen',
		last: 'pen',
		pen: 'fountain',
		color: DEFAULT_INK,
		pens,
		highlighter: { size: HIGHLIGHTER.size, color: DEFAULT_HIGHLIGHT },
		eraser: 3,
		eraserMode: 'precise',
		lead: 0,
		overview: false,
	};
}

export function normalizeTools(raw: unknown): ToolState {
	const d = defaultTools();
	if (!raw || typeof raw !== 'object') return d;
	const r = raw as Partial<ToolState>;
	const num = (v: unknown, lo: number, hi: number, f: number) =>
		typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : f;
	for (const id of PEN_IDS) {
		const p = r.pens?.[id];
		d.pens[id] = { size: num(p?.size, SIZE_MIN, SIZE_MAX, PENS[id].size), ...clampTuning(p, PENS[id].tuning) };
	}
	if (r.tool === 'pen' || r.tool === 'eraser' || r.tool === 'highlighter') d.tool = r.tool;
	if (r.last === 'pen' || r.last === 'highlighter') d.last = r.last;
	if (d.tool !== 'eraser') d.last = d.tool;
	if (typeof r.pen === 'string' && (PEN_IDS as readonly string[]).includes(r.pen)) d.pen = r.pen;
	if (isInk(r.color)) d.color = r.color;
	d.highlighter.size = num(r.highlighter?.size, HIGHLIGHT_MIN, HIGHLIGHT_MAX, d.highlighter.size);
	if (isInk(r.highlighter?.color)) d.highlighter.color = r.highlighter.color;
	d.eraser = num(r.eraser, 0.5, 15, d.eraser);
	if (r.eraserMode === 'precise' || r.eraserMode === 'stroke') d.eraserMode = r.eraserMode;
	d.lead = num(r.lead, 0, 40, d.lead);
	d.overview = r.overview === true;
	return d;
}

/**
 * Pick a tool. `toggle` is the squeeze: to the eraser from a writing tool, and from
 * the eraser back to whichever writing tool was last in hand.
 */
export function selectTool(t: ToolState, tool: Tool | 'toggle'): void {
	if (tool === 'toggle') tool = t.tool === 'eraser' ? t.last : 'eraser';
	t.tool = tool;
	if (tool !== 'eraser') t.last = tool;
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
}

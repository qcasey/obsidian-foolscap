// Page geometry. Ink lives in millimetres on a page 210 mm wide; the view fits that
// width to the pane, times a zoom. Vertically the notebook is one continuous column of
// ink. "Pages" only changes how it is shown: every 297 mm becomes a sheet with a gap
// after it. Switching layouts or zooming therefore never moves a stroke.
//
// The page is drawn on a grid of canvas tiles. At 1× a tile is the full width and a
// third of a page tall; zooming in divides each of those evenly, so a tile never grows
// past its 1× size on screen however far in you go.

import { PAGE_H, PAGE_W } from '../model/notebook';

export { PAGE_H, PAGE_W };
/** The notebook grows in bands of this height, three to a page. */
export const BAND_H = 99;
export const BANDS_PER_PAGE = PAGE_H / BAND_H;
export const ZOOM_MAX = 5;

/** Widest the page is drawn at 1×, css px. Beyond this it sits centred in the pane. */
const MAX_WIDTH = 1400;

/** How wide the whole page is drawn in a pane of this width, css px: what a zoom of 1 comes to. */
export function fitWidth(paneWidth: number, paged: boolean): number {
	const inset = paged ? 16 : 0;
	return Math.max(120, Math.min(MAX_WIDTH, Math.floor(paneWidth - inset * 2)));
}

/**
 * The zoom that draws the page `want` css px wide in a pane of this width: for keeping the
 * writing its size when the pane changes. Never less than the whole page (1), and a hair
 * over the whole page is the whole page.
 */
export function zoomForWidth(want: number, paneWidth: number, paged: boolean): number {
	const z = want / fitWidth(paneWidth, paged);
	return z < 1.04 ? 1 : Math.min(ZOOM_MAX, z);
}

/**
 * Where along its edge of the view a bar stands, from 0 (the start of the edge) to 1 (its end),
 * when its leading end is wanted `lead` css px along an edge `span` long. `keep` is kept clear at
 * each end for the curve that runs the bar into the edge. Close to the middle it is the middle.
 */
export function edgePlace(lead: number, size: number, span: number, keep: number): number {
	const room = span - size - keep * 2;
	if (room <= 0) return 0.5;
	const at = Math.min(1, Math.max(0, (lead - keep) / room));
	return Math.abs(at - 0.5) * room < 10 ? 0.5 : at;
}

/**
 * Which edge of a view `w` by `h` a bar held at (x, y) belongs at, given the edge it is at now.
 * It stays at its own edge until it has been carried well clear of it (`clear` css px) and is
 * then nearer another, so sliding along an edge, even into a corner, never changes edges.
 */
export function edgeFor<S extends 'left' | 'right' | 'top' | 'bottom'>(x: number, y: number, w: number, h: number, now: S, clear = 90): S | 'left' | 'right' | 'top' | 'bottom' {
	const far = { left: x, right: w - x, top: y, bottom: h - y };
	if (far[now] <= clear) return now;
	let best: 'left' | 'right' | 'top' | 'bottom' = now;
	for (const side of ['left', 'right', 'top', 'bottom'] as const) if (far[side] < far[best]) best = side;
	return best;
}

export class PageLayout {
	paged = false;
	zoom = 1;
	/** Tiles across the page, and down each band */
	div = 1;
	/** One tile, css px (whole numbers, so tiles meet exactly) */
	tileW = 0;
	tileH = 0;
	/** One tile, mm */
	tw = PAGE_W;
	th = BAND_H;
	/** Column width, css px */
	width = 0;
	/** css px per mm, across and down. They differ by a rounding hair. */
	sx = 1;
	sy = 1;
	/** Pages layout: space above the first sheet and between sheets, css px */
	gap = 0;

	configure(paneWidth: number, paged: boolean, zoom = 1): void {
		this.paged = paged;
		this.zoom = Math.min(ZOOM_MAX, Math.max(1, zoom));
		this.div = Math.max(1, Math.ceil(this.zoom - 1e-6));
		const fit = fitWidth(paneWidth, paged);
		this.tileW = Math.max(1, Math.round((fit * this.zoom) / this.div));
		this.width = this.tileW * this.div;
		this.sx = this.width / PAGE_W;
		this.tileH = Math.max(1, Math.round((BAND_H * this.sx) / this.div));
		this.sy = (this.tileH * this.div) / BAND_H;
		this.tw = PAGE_W / this.div;
		this.th = BAND_H / this.div;
		this.gap = paged ? 16 : 0;
	}

	get rowsPerPage(): number {
		return BANDS_PER_PAGE * this.div;
	}

	get pageH(): number {
		return this.tileH * this.rowsPerPage;
	}

	/** css top of a tile row within the column */
	rowTop(row: number): number {
		if (!this.paged) return row * this.tileH;
		const page = Math.floor(row / this.rowsPerPage);
		return this.pageTop(page) + (row - page * this.rowsPerPage) * this.tileH;
	}

	pageTop(page: number): number {
		return this.gap + page * (this.pageH + this.gap);
	}

	/** Column height for a notebook of `bands` bands */
	height(bands: number): number {
		if (!this.paged) return bands * this.div * this.tileH;
		return this.gap + Math.ceil(bands / BANDS_PER_PAGE) * (this.pageH + this.gap);
	}

	/** First and last tile row touching a css span of the column */
	rowsIn(top: number, bottom: number, bands: number): [number, number] {
		let a: number;
		let b: number;
		if (!this.paged) {
			a = Math.floor(top / this.tileH);
			b = Math.floor(bottom / this.tileH);
		} else {
			a = this.rowAt(top, false);
			b = this.rowAt(bottom, true);
		}
		return [Math.max(0, a), Math.min(bands * this.div - 1, b)];
	}

	private rowAt(css: number, before: boolean): number {
		const per = this.rowsPerPage;
		const pitch = this.pageH + this.gap;
		const page = Math.floor((css - this.gap) / pitch);
		const local = css - this.gap - page * pitch;
		if (local >= this.pageH) return before ? page * per + per - 1 : (page + 1) * per;
		return page * per + Math.floor(local / this.tileH);
	}

	/** mm down the notebook → css px down the column */
	toCss(y: number): number {
		if (!this.paged) return y * this.sy;
		const page = Math.floor(y / PAGE_H);
		return this.pageTop(page) + (y - page * PAGE_H) * this.sy;
	}

	/**
	 * css px down the column → mm down the notebook, or null in the gap between sheets.
	 * With `page` given, the answer is clamped onto that sheet: a stroke stays on the page it began on.
	 */
	toDoc(css: number, page?: number): number | null {
		if (!this.paged) return Math.max(0, css / this.sy);
		if (page !== undefined) {
			const local = (css - this.pageTop(page)) / this.sy;
			return page * PAGE_H + Math.min(PAGE_H, Math.max(0, local));
		}
		const pitch = this.pageH + this.gap;
		const p = Math.floor((css - this.gap) / pitch);
		const local = css - this.gap - p * pitch;
		if (p < 0 || local < 0 || local > this.pageH) return null;
		return p * PAGE_H + local / this.sy;
	}

	/** Like `toDoc`, but a point in a gap snaps to the nearest sheet edge. For scrolling and zooming, not for ink. */
	toDocNear(css: number): number {
		const y = this.toDoc(css);
		if (y !== null) return y;
		const pitch = this.pageH + this.gap;
		const p = Math.max(0, Math.floor((css - this.gap) / pitch));
		return css - this.pageTop(p) > this.pageH ? (p + 1) * PAGE_H : p * PAGE_H;
	}
}

// Page geometry. Ink lives in millimetres on a page 210 mm wide; the view fits that
// width to the pane. Vertically the notebook is one continuous column of ink. "Pages"
// only changes how it is shown: every 297 mm becomes a sheet with a gap after it.
// Switching between the two layouts therefore never moves a stroke.

export const PAGE_W = 210;
export const PAGE_H = 297;
/** Canvases are bands of this height, three to a page. */
export const TILE_H = 99;
export const TILES_PER_PAGE = PAGE_H / TILE_H;

/** Widest the page is drawn, css px. Beyond this it sits centred in the pane. */
const MAX_WIDTH = 1400;

export class PageLayout {
	paged = false;
	/** Column width, css px */
	width = 0;
	/** Height of one canvas band, css px (whole) */
	tileH = 0;
	/** css px per mm, across and down. They differ by a rounding hair so bands tile exactly. */
	sx = 1;
	sy = 1;
	/** Pages layout: space above the first sheet and between sheets, css px */
	gap = 0;

	configure(paneWidth: number, paged: boolean): void {
		this.paged = paged;
		const inset = paged ? 16 : 0;
		this.width = Math.max(120, Math.min(MAX_WIDTH, Math.floor(paneWidth - inset * 2)));
		this.sx = this.width / PAGE_W;
		this.tileH = Math.max(1, Math.round(TILE_H * this.sx));
		this.sy = this.tileH / TILE_H;
		this.gap = paged ? 16 : 0;
	}

	get pageH(): number {
		return this.tileH * TILES_PER_PAGE;
	}

	/** css top of a band within the column */
	tileTop(i: number): number {
		if (!this.paged) return i * this.tileH;
		const page = Math.floor(i / TILES_PER_PAGE);
		return this.gap + page * (this.pageH + this.gap) + (i - page * TILES_PER_PAGE) * this.tileH;
	}

	pageTop(page: number): number {
		return this.gap + page * (this.pageH + this.gap);
	}

	/** Column height for a notebook of `tiles` bands */
	height(tiles: number): number {
		if (!this.paged) return tiles * this.tileH;
		const pages = Math.ceil(tiles / TILES_PER_PAGE);
		return this.gap + pages * (this.pageH + this.gap);
	}

	/** First and last band touching a css span of the column */
	tilesIn(top: number, bottom: number, count: number): [number, number] {
		let a: number;
		let b: number;
		if (!this.paged) {
			a = Math.floor(top / this.tileH);
			b = Math.floor(bottom / this.tileH);
		} else {
			a = this.tileAt(top, false);
			b = this.tileAt(bottom, true);
		}
		return [Math.max(0, a), Math.min(count - 1, b)];
	}

	private tileAt(css: number, before: boolean): number {
		const pitch = this.pageH + this.gap;
		const page = Math.floor((css - this.gap) / pitch);
		const local = css - this.gap - page * pitch;
		if (local >= this.pageH) return before ? page * TILES_PER_PAGE + TILES_PER_PAGE - 1 : (page + 1) * TILES_PER_PAGE;
		return page * TILES_PER_PAGE + Math.floor(local / this.tileH);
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
}

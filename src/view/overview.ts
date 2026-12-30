// The overview strip: the whole notebook in miniature down the right-hand side, with a
// slider marking what is on screen. Drag it to move through a long notebook.
//
// Ink is drawn once into an off-screen strip and only blitted while scrolling, so the
// strip costs nothing per frame. It is rebuilt, shortly after, whenever ink changes.

import { inkColor } from '../ink/colors';
import { Q } from '../ink/shaper';
import { BOOKMARK_COLORS, cardHeight, type Bookmark, type Card, type Stroke } from '../model/notebook';
import type { PaperLook } from '../paper/paper';
import { el, sizeCanvas } from './dom';
import { PAGE_H, PAGE_W } from './layout';

export interface OverviewSource {
	scroller: HTMLElement;
	strokes(): readonly Stroke[];
	cards(): readonly Card[];
	bookmarks(): readonly Bookmark[];
	look(): PaperLook;
	paged(): boolean;
	/** Height of the notebook, mm */
	extent(): number;
	/** Height of the viewport, mm */
	viewHeight(): number;
	/** Where the top of the viewport is, mm down the notebook */
	viewTop(): number;
	/** The bottom of everything on the page, bookmarks too, mm */
	contentEnd(): number;
	/** Bring this place, mm down the notebook, to the top of the viewport. */
	scrollTo(mm: number): void;
}

/** Clean paper the strip keeps below the last of the writing, in viewports: room for the next lines, and no further. */
const SPARE = 0.5;

/**
 * How far down the strip reaches, mm. It ends a little below the last of the writing, not at
 * the end of the paper, so the slider cannot be dragged off into empty sheets. A view already
 * further down than that (a finger scrolled there) is still within it, so the slider always
 * says where the view is.
 */
export function overviewReach(end: number, viewH: number, extent: number, viewTop: number): number {
	const written = Math.min(Math.max(extent, viewH), end + viewH * SPARE);
	return Math.max(viewH, written, viewTop + viewH);
}

/**
 * How wide the strip is in a pane of this width, css px. A wide pane (an iPad on its side)
 * gives it more, so the writing in it is drawn half as large again; a narrow one keeps the page.
 */
export function overviewWidth(pane: number): number {
	return Math.round(Math.min(140, Math.max(92, pane * 0.115)));
}

/** Thinnest a line is drawn, css px: fine enough that a word keeps its shape and does not close up into a block. */
const MIN_LINE = 0.55;
/** Thinnest a highlight is drawn in the strip, css px */
const MIN_BAND = 3;
/** How wide the flag at the strip's right edge is that marks a highlight, css px */
const FLAG = 7;

/** A stretch of the notebook with highlighting in it, mm down, and the colour it is flagged in */
interface Band {
	y0: number;
	y1: number;
	color: string;
}

/**
 * A highlighter's colour made strong enough to find in the strip. On the page a highlight is
 * pale so that writing shows through it; a few pixels of that on paper cannot be seen.
 */
export function vivid(hex: string, dark: boolean): string {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex);
	if (!m) return hex;
	const n = parseInt(m[1] as string, 16);
	const r = (n >> 16) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;
	// A grey has no hue to strengthen.
	if (d < 0.04) return hex;
	let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	h = (h * 60 + 360) % 360;
	// Yellow and green look lighter than blue at the same lightness, so they are taken darker.
	const l = (dark ? 0.6 : 0.5) - (h > 40 && h < 170 ? 0.07 : 0);
	return `hsl(${Math.round(h)} 95% ${Math.round(l * 100)}%)`;
}

/** Where the highlights are, top to bottom: those of one colour that touch or nearly touch are one band. */
export function highlightBands(strokes: readonly Stroke[], dark: boolean): Band[] {
	const bands: Band[] = [];
	for (const s of strokes) {
		if (!s.hl || s.pts.length < 3) continue;
		let y0 = Infinity;
		let y1 = -Infinity;
		let half = 0;
		for (let i = 0; i + 2 < s.pts.length; i += 3) {
			const y = (s.pts[i + 1] as number) / Q;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
			half = Math.max(half, (s.pts[i + 2] as number) / Q / 2);
		}
		bands.push({ y0: y0 - half, y1: y1 + half, color: vivid(inkColor(s.color, dark), dark) });
	}
	bands.sort((a, b) => a.y0 - b.y0);
	const merged: Band[] = [];
	for (const b of bands) {
		const last = merged.filter((m) => m.color === b.color).pop();
		if (last && b.y0 <= last.y1 + 1) last.y1 = Math.max(last.y1, b.y1);
		else merged.push(b);
	}
	return merged;
}

export class Overview {
	readonly el: HTMLElement;
	private readonly canvas: HTMLCanvasElement;
	private readonly win: Window;
	private readonly observer: ResizeObserver;
	private strip: HTMLCanvasElement | null = null;
	/** Where the highlights are, from the last build */
	private bands: Band[] = [];
	/** Strip pixels per css px */
	private density = 1;
	private stale = true;
	private timer = 0;
	/** The pointer dragging the slider, where on the slider it holds, and how far the strip reached when it took hold, mm */
	private drag: { id: number; grab: number; reach: number } | null = null;
	/** How far down the strip reaches, from the last draw, mm */
	private reach = 0;
	/** Slider geometry from the last draw, css px */
	private track = 0;
	private thumb = 0;
	private thumbTop = 0;

	constructor(
		root: HTMLElement,
		private readonly src: OverviewSource,
	) {
		this.win = root.ownerDocument.defaultView ?? window;
		this.el = el(root, 'div', 'foolscap-overview');
		this.canvas = el(this.el, 'canvas');
		this.el.addEventListener('pointerdown', this.onDown);
		this.el.addEventListener('pointermove', this.onMove);
		this.el.addEventListener('pointerup', this.onUp);
		this.el.addEventListener('pointercancel', this.onUp);
		this.observer = new ResizeObserver(() => this.invalidate(true));
		this.observer.observe(this.el);
	}

	/** Ink, paper or size changed. `now` rebuilds on the next frame instead of after a pause. */
	invalidate(now = false): void {
		this.stale = true;
		this.win.clearTimeout(this.timer);
		this.timer = this.win.setTimeout(() => this.draw(), now ? 0 : 350);
	}

	/** The page scrolled: move the slider. */
	sync(): void {
		if (!this.stale) this.draw();
	}

	destroy(): void {
		this.win.clearTimeout(this.timer);
		this.observer.disconnect();
		this.el.remove();
	}

	/** Draw the writing into the off-screen strip. It is as long as what is written; paper below that is filled in when shown. */
	private build(w: number, docH: number, scale: number): void {
		const look = this.src.look();
		// As sharp as the screen, short of a strip so long it would be all memory.
		let density = this.win.devicePixelRatio || 1;
		const cap = Math.min(16000 / Math.max(1, docH), Math.sqrt(6_000_000 / Math.max(1, w * docH)));
		density = Math.max(0.5, Math.min(density, cap));
		this.density = density;
		const strip = this.strip ?? this.el.ownerDocument.createElement('canvas');
		this.strip = strip;
		sizeCanvas(strip, w, docH, density);
		const ctx = strip.getContext('2d', { alpha: false });
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = look.fill;
		ctx.fillRect(0, 0, strip.width, strip.height);

		const k = scale * density; // strip px per mm
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		// At this size writing cannot be read, so it is drawn to be recognised instead. Ink is
		// drawn fine and a little see-through, so a word keeps its outline, the gaps between
		// words stay open and only heavy writing comes out dark. Highlights go underneath as
		// bands of a strong colour, and are flagged at the edge when the strip is shown.
		const gap = (0.3 / scale) * Q; // skip points closer than about a third of a css px
		const paint = (highlights: boolean): void => {
			ctx.globalAlpha = highlights ? 0.85 : 0.8;
			for (const s of this.src.strokes()) {
				const p = s.pts;
				if (p.length < 3 || !!s.hl !== highlights) continue;
				let width = 0;
				for (let i = 2; i < p.length; i += 3) width += p[i] as number;
				width = (width / (p.length / 3) / Q) * scale;
				const color = inkColor(s.color, look.dark);
				ctx.strokeStyle = highlights ? vivid(color, look.dark) : color;
				ctx.lineWidth = Math.max(width, highlights ? MIN_BAND : MIN_LINE) * density;
				ctx.beginPath();
				let lx = p[0] as number;
				let ly = p[1] as number;
				ctx.moveTo((lx / Q) * k, (ly / Q) * k);
				for (let i = 3; i + 2 < p.length; i += 3) {
					const x = p[i] as number;
					const y = p[i + 1] as number;
					if (Math.abs(x - lx) + Math.abs(y - ly) < gap && i + 5 < p.length) continue;
					ctx.lineTo((x / Q) * k, (y / Q) * k);
					lx = x;
					ly = y;
				}
				// A dot has no length to draw; a line back to where it began gives it one.
				if (p.length < 6) ctx.lineTo((lx / Q) * k, (ly / Q) * k);
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		};
		paint(true);
		paint(false);
		this.bands = highlightBands(this.src.strokes(), look.dark);
		ctx.fillStyle = look.dark ? 'rgba(150,170,255,0.55)' : 'rgba(60,90,200,0.4)';
		for (const c of this.src.cards()) ctx.fillRect(c.x * k, c.y * k, Math.max(2, c.w * k), Math.max(2, cardHeight(c) * k));
		this.stale = false;
	}

	private draw(): void {
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (!w || !h) return;
		const scale = w / PAGE_W; // css px per mm
		const end = this.src.contentEnd();
		if (this.stale || !this.strip) this.build(w, Math.max(1, Math.ceil(end * scale) + 2), scale);
		const strip = this.strip;
		if (!strip) return;

		const dpr = this.win.devicePixelRatio || 1;
		sizeCanvas(this.canvas, w, h, dpr);
		const ctx = this.canvas.getContext('2d');
		if (!ctx) return;
		const look = this.src.look();
		const viewH = this.src.viewHeight();
		const viewTop = this.src.viewTop();
		// While the slider is held the strip keeps the reach it had, so it does not shift under the finger.
		const reach = this.drag ? this.drag.reach : overviewReach(end, viewH, this.src.extent(), viewTop);
		this.reach = reach;
		const docH = Math.max(1, reach * scale);
		const run = reach - viewH;
		const p = run > 0 ? Math.min(1, Math.max(0, viewTop / run)) : 0;

		// A notebook longer than the strip slides through it as you scroll, as in an editor's minimap.
		const track = Math.min(h, docH);
		const off = docH > h ? p * (docH - h) : 0;
		const thumb = Math.min(track, Math.max(14, viewH * scale));
		const thumbTop = p * (track - thumb);
		this.track = track;
		this.thumb = thumb;
		this.thumbTop = thumbTop;

		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = look.dark ? '#141416' : '#ececec';
		ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
		// Paper as far as the strip reaches, and the writing over it.
		ctx.fillStyle = look.fill;
		ctx.fillRect(0, 0, this.canvas.width, Math.round(track * dpr));
		const d = this.density;
		const sh = Math.min(strip.height - off * d, track * d);
		if (sh > 0) ctx.drawImage(strip, 0, off * d, strip.width, sh, 0, 0, this.canvas.width, (sh / d) * dpr);
		// Sheet numbers down the edge: landmarks in a long notebook, whichever layout it is in.
		ctx.font = `600 ${8 * dpr}px -apple-system, "Segoe UI", sans-serif`;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'top';
		const sheet = PAGE_H * scale;
		for (let n = Math.max(0, Math.floor(off / sheet)); n * sheet - off < track; n++) {
			const y = Math.round((n * sheet - off) * dpr);
			if (n > 0 && y >= 0) {
				ctx.fillStyle = look.rule;
				ctx.fillRect(0, y, this.canvas.width, Math.max(1, Math.round(dpr)));
			}
			// A number that would be cut off by the end of the strip is left out.
			if (n * sheet - off + 12 > track) continue;
			ctx.fillStyle = look.dark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.42)';
			ctx.fillText(String(n + 1), this.canvas.width - 3 * dpr, y + 3 * dpr);
		}
		// Highlights: a flag at the right edge level with each, in its colour, so they can be found from across the strip.
		for (const b of this.bands) {
			const top = b.y0 * scale - off;
			const tall = Math.max(4, (b.y1 - b.y0) * scale);
			if (top + tall < 0 || top > track) continue;
			ctx.fillStyle = b.color;
			ctx.fillRect(this.canvas.width - FLAG * dpr, Math.round(top * dpr), FLAG * dpr, Math.round(tall * dpr));
		}
		// Bookmarks: a line right across and a tab at the left, each in its own colour, drawn over the strip so they stay sharp and plain to see.
		for (const m of this.src.bookmarks()) {
			const y = m.y * scale - off;
			if (y < -4 || y > track + 4) continue;
			ctx.fillStyle = BOOKMARK_COLORS[m.color];
			const line = Math.max(2, Math.round(2 * dpr));
			const at = Math.round(y * dpr - line / 2);
			ctx.fillRect(0, at, this.canvas.width, line);
			ctx.beginPath();
			ctx.moveTo(0, at + line / 2 - 5 * dpr);
			ctx.lineTo(9 * dpr, at + line / 2 - 5 * dpr);
			ctx.lineTo(13 * dpr, at + line / 2);
			ctx.lineTo(9 * dpr, at + line / 2 + 5 * dpr);
			ctx.lineTo(0, at + line / 2 + 5 * dpr);
			ctx.fill();
		}
		ctx.fillStyle = look.dark ? 'rgba(255,255,255,0.16)' : 'rgba(40,60,110,0.14)';
		ctx.fillRect(0, thumbTop * dpr, this.canvas.width, thumb * dpr);
		ctx.fillStyle = look.dark ? 'rgba(255,255,255,0.4)' : 'rgba(40,60,110,0.38)';
		ctx.fillRect(0, thumbTop * dpr, this.canvas.width, Math.max(1, dpr));
		ctx.fillRect(0, (thumbTop + thumb) * dpr - Math.max(1, dpr), this.canvas.width, Math.max(1, dpr));
	}

	/** Put the slider's top at `y - grab` down the strip. The furthest that goes is the end of the strip's reach. */
	private scrollTo(y: number, grab: number): void {
		const run = this.track - this.thumb;
		const far = (this.drag?.reach ?? this.reach) - this.src.viewHeight();
		if (far <= 0 || run <= 0) return;
		this.src.scrollTo(Math.min(1, Math.max(0, (y - grab) / run)) * far);
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (this.drag) return;
		e.preventDefault();
		const y = e.clientY - this.el.getBoundingClientRect().top;
		// Grab the slider where it was touched; touching elsewhere brings the slider there.
		const onThumb = y >= this.thumbTop && y <= this.thumbTop + this.thumb;
		this.drag = { id: e.pointerId, grab: onThumb ? y - this.thumbTop : this.thumb / 2, reach: this.reach };
		try {
			this.el.setPointerCapture(e.pointerId);
		} catch {
			// A synthetic pointer; dragging still works while it stays over the strip.
		}
		this.scrollTo(y, this.drag.grab);
	};

	private readonly onMove = (e: PointerEvent): void => {
		if (!this.drag || e.pointerId !== this.drag.id) return;
		this.scrollTo(e.clientY - this.el.getBoundingClientRect().top, this.drag.grab);
	};

	private readonly onUp = (e: PointerEvent): void => {
		if (!this.drag || e.pointerId !== this.drag.id) return;
		this.drag = null;
		// The strip may reach less far now that the view has come back up.
		this.sync();
	};
}

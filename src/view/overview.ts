// The overview strip: the whole notebook in miniature down the right-hand side, with a
// slider marking what is on screen. Drag it to move through a long notebook.
//
// Ink is drawn once into an off-screen strip and only blitted while scrolling, so the
// strip costs nothing per frame. It is rebuilt, shortly after, whenever ink changes.

import { inkColor } from '../ink/colors';
import { Q } from '../ink/shaper';
import { cardHeight, type Bookmark, type Card, type Stroke } from '../model/notebook';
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
}

/** Thinnest a line is drawn, css px, so small writing still reads as texture. */
const MIN_LINE = 1;
/** The colour of a bookmark, here and on the page (see the style sheet) */
const BOOKMARK = '#e5484d';

export class Overview {
	readonly el: HTMLElement;
	private readonly canvas: HTMLCanvasElement;
	private readonly win: Window;
	private readonly observer: ResizeObserver;
	private strip: HTMLCanvasElement | null = null;
	/** Strip pixels per css px */
	private density = 1;
	private stale = true;
	private timer = 0;
	private drag: { id: number; grab: number } | null = null;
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
		// At this size writing cannot be read, so it is drawn to be recognised instead:
		// every line at full strength and no thinner than a firm pencil mark, highlights as
		// solid bands of their colour, cards as blocks.
		const gap = (0.6 / scale) * Q; // skip points closer than about half a css px
		const paint = (highlights: boolean): void => {
			for (const s of this.src.strokes()) {
				const p = s.pts;
				if (p.length < 3 || !!s.hl !== highlights) continue;
				let width = 0;
				for (let i = 2; i < p.length; i += 3) width += p[i] as number;
				width = (width / (p.length / 3) / Q) * scale;
				ctx.strokeStyle = inkColor(s.color, look.dark);
				ctx.lineWidth = Math.max(width * (highlights ? 1 : 1.6), highlights ? 2.5 : MIN_LINE) * density;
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
				ctx.stroke();
			}
		};
		paint(true);
		paint(false);
		ctx.fillStyle = look.dark ? 'rgba(150,170,255,0.55)' : 'rgba(60,90,200,0.4)';
		for (const c of this.src.cards()) ctx.fillRect(c.x * k, c.y * k, Math.max(2, c.w * k), Math.max(2, cardHeight(c) * k));

		// Sheet numbers down the edge: landmarks in a long notebook, whichever layout it is in.
		const size = 8 * density;
		ctx.font = `600 ${size}px -apple-system, "Segoe UI", sans-serif`;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'top';
		for (let n = 0; n * PAGE_H * k < strip.height; n++) {
			const y = Math.round(n * PAGE_H * k);
			if (n > 0) {
				ctx.fillStyle = look.rule;
				ctx.fillRect(0, y, strip.width, Math.max(1, Math.round(density)));
			}
			ctx.fillStyle = look.dark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.42)';
			ctx.fillText(String(n + 1), strip.width - 3 * density, y + 3 * density);
		}
		ctx.globalAlpha = 1;
		this.stale = false;
	}

	private draw(): void {
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (!w || !h) return;
		const scale = w / PAGE_W; // css px per mm
		const docH = Math.max(1, this.src.extent() * scale);
		if (this.stale || !this.strip) this.build(w, docH, scale);
		const strip = this.strip;
		if (!strip) return;

		const dpr = this.win.devicePixelRatio || 1;
		sizeCanvas(this.canvas, w, h, dpr);
		const ctx = this.canvas.getContext('2d');
		if (!ctx) return;
		const look = this.src.look();
		const sc = this.src.scroller;
		const max = sc.scrollHeight - sc.clientHeight;
		const p = max > 0 ? Math.min(1, Math.max(0, sc.scrollTop / max)) : 0;

		// A notebook longer than the strip slides through it as you scroll, as in an editor's minimap.
		const track = Math.min(h, docH);
		const off = docH > h ? p * (docH - h) : 0;
		const thumb = Math.min(track, Math.max(14, this.src.viewHeight() * scale));
		const thumbTop = p * (track - thumb);
		this.track = track;
		this.thumb = thumb;
		this.thumbTop = thumbTop;

		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = look.dark ? '#141416' : '#ececec';
		ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
		const d = this.density;
		const sh = Math.min(strip.height - off * d, track * d);
		if (sh > 0) ctx.drawImage(strip, 0, off * d, strip.width, sh, 0, 0, this.canvas.width, (sh / d) * dpr);
		// Bookmarks: a line right across and a tab at the left, drawn over the strip so they stay sharp and plain to see.
		ctx.fillStyle = BOOKMARK;
		for (const m of this.src.bookmarks()) {
			const y = m.y * scale - off;
			if (y < -4 || y > track + 4) continue;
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

	private scrollTo(y: number, grab: number): void {
		const sc = this.src.scroller;
		const max = sc.scrollHeight - sc.clientHeight;
		const run = this.track - this.thumb;
		if (max <= 0 || run <= 0) return;
		sc.scrollTop = Math.min(1, Math.max(0, (y - grab) / run)) * max;
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (this.drag) return;
		e.preventDefault();
		const y = e.clientY - this.el.getBoundingClientRect().top;
		// Grab the slider where it was touched; touching elsewhere brings the slider there.
		const onThumb = y >= this.thumbTop && y <= this.thumbTop + this.thumb;
		this.drag = { id: e.pointerId, grab: onThumb ? y - this.thumbTop : this.thumb / 2 };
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
		if (this.drag && e.pointerId === this.drag.id) this.drag = null;
	};
}

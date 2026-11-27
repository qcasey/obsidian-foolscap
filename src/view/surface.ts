// The notebook surface: a scrolling column of paper, the tools that work on it, and
// undo. No Obsidian imports (see host.ts).
//
// How ink reaches the screen:
//   - The page is a grid of opaque canvas tiles. Only the ones near the viewport exist.
//   - A stroke is drawn straight into those tiles from inside the pointer event. Each
//     event touches only the few pixels around the new piece of line: they are put back
//     to how they were before the stroke, then the stroke's shapes there are filled as
//     one path. Ink already down comes out pixel for pixel the same, the new piece joins
//     it without a seam, and nothing at all is redrawn when the pen lifts.
//   - Tiles are rebuilt from the stored strokes when they scroll into view, the pane
//     resizes or zooms, or ink is removed. The rebuild runs the same points through the
//     same painter and fills each stroke as one path.

import { inkColor } from '../ink/colors';
import { cut, touches } from '../ink/erase';
import { boxIsEmpty, emptyBox, joinBox, nibsBox, StrokePainter, strokePath, Sweep, type Box, type Nib } from '../ink/painter';
import { HIGHLIGHTER, PENS } from '../ink/pens';
import { Q, Shaper } from '../ink/shaper';
import { boxOf, emptyNotebook, DEFAULT_PAGE, type Notebook, type PageSettings, type Stroke } from '../model/notebook';
import { paintPaper, paperLook, type PaperLook } from '../paper/paper';
import { clamp, el, sizeCanvas } from './dom';
import { selectTool, type SurfaceHost, type Tool } from './host';
import { Hud } from './hud';
import { openInfo, type InfoKey } from './info';
import { BAND_H, BANDS_PER_PAGE, PAGE_H, PAGE_W, PageLayout, ZOOM_MAX } from './layout';
import { Overview } from './overview';
import { Toolbar } from './toolbar';

interface Tile {
	key: number;
	row: number;
	col: number;
	/** Top-left corner on the page, mm */
	x0: number;
	y0: number;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	/** Device px per mm */
	kx: number;
	ky: number;
	/** Stored strokes still to be drawn into it */
	pending: boolean;
}

/** One reversible change to the stroke list. An undo step is a run of these. */
interface Step {
	add: boolean;
	stroke: Stroke;
	index: number;
}

interface Gesture {
	pointerId: number;
	erase: boolean;
	/** Where the column sits in the window, refreshed if the page moves mid-stroke */
	left: number;
	top: number;
	stale: boolean;
	/** Pages layout: the sheet this gesture is confined to */
	page: number | undefined;
	shaper?: Shaper;
	painter?: StrokePainter;
	sweep?: Sweep;
	box: Box;
	color: string;
	nib: Nib;
	highlight: boolean;
	/** What an eraser gesture has done so far */
	steps: Step[];
	/** Last eraser position, mm */
	ex: number;
	ey: number;
	/** Page area last covered by the predicted tip, mm */
	tip: Box | null;
	/** The page as it was before this stroke, in small squares, copied the first time the stroke reaches each */
	cells: Map<number, HTMLCanvasElement>;
	/** A tile came or went under the stroke, so it needs one honest repaint at the end */
	shifted: boolean;
}

/** A zoom in progress: the page is scaled as a picture until the fingers lift, then redrawn sharp. */
interface LiveZoom {
	from: number;
	to: number;
	/** The point of the page held under the fingers, mm */
	docX: number;
	docY: number;
	/** Its place in the column at the starting zoom, css px */
	px: number;
	py: number;
	/** The column's corner in the window when the zoom began */
	left: number;
	top: number;
	/** Where the fingers are now, window px */
	cx: number;
	cy: number;
	/** Finger spread when the pinch began, px (0 for a wheel zoom) */
	spread: number;
}

/** A contact wider than this (css px radius) is a resting hand, not a fingertip. */
const PALM_RADIUS = 38;
/** Longest predicted tip, mm. Keeps a flick from throwing ink across the page. */
const MAX_LEAD_MM = 4;
/** Side of the squares the page is backed up in while a stroke crosses it, device px */
const CELL = 256;

export class Surface {
	readonly root: HTMLElement;
	readonly layout = new PageLayout();
	notebook: Notebook = emptyNotebook(DEFAULT_PAGE);
	/** Pinch (or ctrl-scroll) zooms the page. Off by default so a stray pinch cannot. */
	pinch = false;

	private readonly scroller: HTMLElement;
	private readonly column: HTMLElement;
	private readonly frames: HTMLElement;
	private readonly cursor: HTMLElement;
	private readonly dot: HTMLElement;
	private readonly toolbar: Toolbar;
	private readonly win: Window;
	private readonly observer: ResizeObserver;
	private hud: Hud | null = null;
	private overview: Overview | null = null;
	private closeInfo: (() => void) | null = null;
	/** Spare backup squares, kept so a stroke never waits on creating a canvas */
	private readonly spare: HTMLCanvasElement[] = [];

	private readonly tiles = new Map<number, Tile>();
	/** Length of the notebook, in bands */
	private bands = BANDS_PER_PAGE;
	private look: PaperLook = paperLook(DEFAULT_PAGE, false);
	private zoom = 1;
	private dpr = 1;
	private rawDpr = 1;
	private pendingScroll: number | null = null;
	/** Painter sub-step, mm */
	private step = 0.1;
	private undoStack: Step[][] = [];
	private redoStack: Step[][] = [];
	private gesture: Gesture | null = null;
	private live: LiveZoom | null = null;
	private liveTimer = 0;
	private lastPen = -1e9;
	private syncQueued = false;
	private inkQueued = false;
	private paneWidth = 0;
	/** The browser tags a pencil's touches, so native finger scrolling can stay on */
	private readonly tagsStylus: boolean;
	private pan: { id: number; x: number; y: number } | null = null;
	private readonly rawMoves: boolean;
	private destroyed = false;

	constructor(parent: HTMLElement, readonly host: SurfaceHost) {
		this.win = parent.ownerDocument.defaultView ?? window;
		this.root = el(parent, 'div', 'foolscap-root');
		this.scroller = el(this.root, 'div', 'foolscap-scroller');
		this.column = el(this.scroller, 'div', 'foolscap-column');
		this.frames = el(this.column, 'div', 'foolscap-frames');
		this.cursor = el(this.root, 'div', 'foolscap-eraser-cursor');
		this.dot = el(this.root, 'div', 'foolscap-hover-dot');
		this.toolbar = new Toolbar(this.root, this);

		// WebKit tags the touches an Apple Pencil makes, so there the browser keeps native
		// finger scrolling and we refuse only the pencil's. Elsewhere a pen would scroll the
		// page like a finger, so scrolling by touch is switched off and done by hand.
		const touchProto = (this.win as unknown as { Touch?: { prototype: object } }).Touch?.prototype;
		this.tagsStylus = !!touchProto && 'touchType' in touchProto;
		this.scroller.classList.toggle('is-manual-pan', !this.tagsStylus);
		this.rawMoves = 'onpointerrawupdate' in this.win;

		const s = this.scroller;
		s.addEventListener('pointerdown', this.onDown);
		s.addEventListener('pointermove', this.onMove);
		if (this.rawMoves) s.addEventListener('pointerrawupdate', this.onRawMove as EventListener);
		s.addEventListener('pointerup', this.onUp);
		s.addEventListener('pointercancel', this.onUp);
		s.addEventListener('pointerleave', this.onLeave);
		s.addEventListener('scroll', this.onScroll, { passive: true });
		s.addEventListener('contextmenu', this.onContextMenu);
		s.addEventListener('wheel', this.onWheel, { passive: false });
		for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
			this.root.addEventListener(type, this.onTouch, { passive: false, capture: true });
		}
		this.root.addEventListener('dragstart', this.onContextMenu);

		this.observer = new ResizeObserver(() => this.relayout());
		this.observer.observe(this.scroller);
		this.refreshTools();
	}

	// ---------------------------------------------------------------- public

	load(notebook: Notebook): void {
		this.endGesture('discard');
		this.notebook = notebook;
		this.undoStack = [];
		this.redoStack = [];
		this.bands = BANDS_PER_PAGE;
		this.scroller.scrollTop = 0;
		this.rebuild();
		this.toolbar.refresh();
	}

	/** Change page settings. Paper and ruling repaint in place; a layout change keeps your place. */
	setPage(patch: Partial<PageSettings>): void {
		const anchor = this.anchor();
		Object.assign(this.notebook.page, patch);
		this.rebuild();
		this.restore(anchor);
		this.host.changed();
	}

	setTool(tool: Tool | 'toggle'): void {
		selectTool(this.host.tools, tool);
		this.host.toolsChanged();
	}

	/** Toolbar state changed somewhere (this notebook or another). */
	refreshTools(): void {
		const tools = this.host.tools;
		this.toolbar.refresh();
		this.cursor.classList.remove('is-visible');
		this.dot.classList.remove('is-visible');

		const wantHud = this.host.diagnostics();
		if (wantHud && !this.hud) this.hud = new Hud(this.root, () => tools.lead);
		else if (!wantHud && this.hud) {
			this.hud.destroy();
			this.hud = null;
		}

		if (tools.overview && !this.overview) {
			this.root.classList.add('has-overview');
			this.overview = new Overview(this.root, {
				scroller: this.scroller,
				strokes: () => this.notebook.strokes,
				look: () => this.look,
				paged: () => this.layout.paged,
				extent: () => this.bands * BAND_H,
				viewHeight: () => this.scroller.clientHeight / this.layout.sy,
			});
		} else if (!tools.overview && this.overview) {
			this.overview.destroy();
			this.overview = null;
			this.root.classList.remove('has-overview');
		}
	}

	/** The app theme changed: dynamic paper may need to turn over. */
	themeChanged(): void {
		const next = paperLook(this.notebook.page, this.host.dark());
		if (next !== this.look) this.rebuild();
	}

	/** Allow or forbid zooming. Turning it off goes back to the whole page width. */
	setPinch(on: boolean): void {
		this.pinch = on;
		if (!on && this.zoom !== 1) {
			const r = this.scroller.getBoundingClientRect();
			this.zoomTo(1, r.left + r.width / 2, r.top + r.height / 3);
		}
		this.toolbar.refresh();
	}

	/** Explain a pen setting, with a demonstration. */
	showInfo(key: InfoKey): void {
		this.closeInfo?.();
		this.closeInfo = openInfo(this.root, this.host, key);
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	undo(): void {
		const op = this.undoStack.pop();
		if (!op) return;
		for (let i = op.length - 1; i >= 0; i--) this.apply(op[i] as Step, true);
		this.redoStack.push(op);
		this.afterEdit();
	}

	redo(): void {
		const op = this.redoStack.pop();
		if (!op) return;
		for (const step of op) this.apply(step, false);
		this.undoStack.push(op);
		this.afterEdit();
	}

	/** Where the top of the viewport is, in mm down the notebook. */
	get scrollY(): number {
		return this.anchor();
	}

	set scrollY(mm: number) {
		// Before the pane has a size there is nothing to scroll; keep it for the first layout.
		if (!this.paneWidth) this.pendingScroll = mm;
		else this.restore(mm);
	}

	/** True while the pen is on the page. Saving waits for this to clear. */
	get busy(): boolean {
		return this.gesture !== null;
	}

	destroy(): void {
		this.destroyed = true;
		this.win.clearTimeout(this.liveTimer);
		this.observer.disconnect();
		this.hud?.destroy();
		this.overview?.destroy();
		this.closeInfo?.();
		this.toolbar.destroy();
		for (const t of this.tiles.values()) this.release(t);
		this.root.remove();
	}

	// ---------------------------------------------------------------- layout

	private relayout(): void {
		const w = this.scroller.clientWidth;
		const dpr = this.win.devicePixelRatio || 1;
		if (!w || (w === this.paneWidth && dpr === this.rawDpr)) {
			this.syncTiles();
			return;
		}
		const anchor = this.paneWidth ? this.anchor() : (this.pendingScroll ?? 0);
		this.pendingScroll = null;
		this.rebuild();
		this.restore(anchor);
	}

	/** Throw away every tile and lay the notebook out again for the current pane, zoom, paper and theme. */
	private rebuild(): void {
		if (this.destroyed) return;
		this.endGesture('cut');
		const w = this.scroller.clientWidth;
		this.paneWidth = w;
		const L = this.layout;
		L.configure(w || 800, this.notebook.page.layout === 'pages', this.zoom);
		// Cap the pixel density so one tile stays a comfortable size on a very wide pane.
		const raw = (this.rawDpr = this.win.devicePixelRatio || 1);
		const budget = 6_000_000 / (L.tileW * L.tileH);
		this.dpr = Math.min(raw, Math.max(1, Math.sqrt(budget)));
		this.step = 1.5 / (L.sx * this.dpr);
		this.look = paperLook(this.notebook.page, this.host.dark());

		for (const t of this.tiles.values()) this.release(t);
		this.tiles.clear();

		this.root.classList.toggle('is-paged', L.paged);
		this.root.classList.toggle('is-dark-paper', this.look.dark);
		this.root.classList.toggle('is-zoomed', L.zoom > 1);
		this.root.style.setProperty('--foolscap-paper', this.look.fill);
		this.column.style.width = `${L.width}px`;
		this.bands = Math.max(this.bands, this.inkBands());
		this.sizeColumn();
		this.syncTiles();
		this.toolbar.refresh();
		this.overview?.invalidate(true);
	}

	/** Bands needed to hold the ink there is */
	private inkBands(): number {
		let bottom = 0;
		for (const s of this.notebook.strokes) if (s.box.maxY > bottom) bottom = s.box.maxY;
		const bands = Math.floor(bottom / BAND_H) + 1;
		return this.layout.paged ? Math.ceil(bands / BANDS_PER_PAGE) * BANDS_PER_PAGE : bands;
	}

	private sizeColumn(): void {
		const L = this.layout;
		this.column.style.height = `${L.height(this.bands)}px`;
		if (!L.paged) {
			this.frames.replaceChildren();
			return;
		}
		const pages = Math.ceil(this.bands / BANDS_PER_PAGE);
		while (this.frames.childElementCount > pages) this.frames.lastElementChild?.remove();
		while (this.frames.childElementCount < pages) el(this.frames, 'div', 'foolscap-page');
		let i = 0;
		for (const f of Array.from(this.frames.children) as HTMLElement[]) {
			f.style.top = `${L.pageTop(i++)}px`;
			f.style.height = `${L.pageH}px`;
		}
	}

	/** Scrolling down makes more paper: more column when scrolling freely, a new sheet in pages. */
	private grow(): boolean {
		const L = this.layout;
		const viewH = this.scroller.clientHeight;
		const bottom = this.scroller.scrollTop + viewH;
		let want = this.bands;
		if (!L.paged) {
			want = Math.max(want, Math.ceil((bottom + viewH) / (L.tileH * L.div)));
		} else {
			// Reaching the foot of the last sheet lays down the next one.
			while (bottom > L.height(want) - viewH * 0.4) want += BANDS_PER_PAGE;
		}
		if (want === this.bands) return false;
		this.bands = want;
		this.sizeColumn();
		this.overview?.invalidate();
		return true;
	}

	private syncTiles(): void {
		if (this.destroyed || !this.paneWidth) return;
		this.grow();
		const L = this.layout;
		const sc = this.scroller;
		const viewH = sc.clientHeight;
		const my = viewH * 0.75;
		const mx = sc.clientWidth * 0.5;
		const [r0, r1] = L.rowsIn(sc.scrollTop - my, sc.scrollTop + viewH + my, this.bands);
		const c0 = Math.max(0, Math.floor((sc.scrollLeft - mx) / L.tileW));
		const c1 = Math.min(L.div - 1, Math.floor((sc.scrollLeft + sc.clientWidth + mx) / L.tileW));
		for (const t of Array.from(this.tiles.values())) {
			if (t.row < r0 || t.row > r1 || t.col < c0 || t.col > c1) {
				this.release(t);
				this.tiles.delete(t.key);
			}
		}
		for (let r = r0; r <= r1; r++) {
			for (let c = c0; c <= c1; c++) if (!this.tiles.has(r * 8 + c)) this.createTile(r, c);
		}
	}

	private queueInk(): void {
		if (this.inkQueued) return;
		this.inkQueued = true;
		this.win.requestAnimationFrame(() => this.inkPending());
	}

	private createTile(row: number, col: number): void {
		const L = this.layout;
		const canvas = el(this.column, 'canvas', 'foolscap-tile');
		sizeCanvas(canvas, L.tileW, L.tileH, this.dpr);
		canvas.style.left = `${col * L.tileW}px`;
		canvas.style.top = `${L.rowTop(row)}px`;
		canvas.style.width = `${L.tileW}px`;
		canvas.style.height = `${L.tileH}px`;
		// Opaque, and hinted low-latency where the browser supports it (Chromium; WebKit ignores it).
		const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
		if (!ctx) {
			canvas.remove();
			return;
		}
		const tile: Tile = {
			key: row * 8 + col,
			row,
			col,
			x0: col * L.tw,
			y0: row * L.th,
			canvas,
			ctx,
			kx: canvas.width / L.tw,
			ky: canvas.height / L.th,
			pending: true,
		};
		this.tiles.set(tile.key, tile);
		this.paper(tile);
		this.queueInk();
		if (this.gesture) this.gesture.shifted = true;
	}

	private release(t: Tile): void {
		// Zeroing the size frees the backing store at once instead of waiting on the collector.
		t.canvas.width = t.canvas.height = 0;
		t.canvas.remove();
	}

	// ---------------------------------------------------------------- painting

	private paper(t: Tile): void {
		// Ruling restarts at the top of every sheet.
		const sheetY = this.layout.paged ? t.y0 % PAGE_H : t.y0;
		t.ctx.setTransform(1, 0, 0, 1, 0, 0);
		paintPaper(t.ctx, t.canvas.width, t.canvas.height, t.x0, sheetY, t.kx, t.ky, this.notebook.page, this.look);
	}

	/** Point a tile's context at page millimetres. */
	private aim(t: Tile): void {
		t.ctx.setTransform(t.kx, 0, 0, t.ky, -t.x0 * t.kx, -t.y0 * t.ky);
	}

	private pathOf(s: Stroke): Path2D {
		if (!s.path || s.pathStep !== this.step) {
			s.path = strokePath(s.pts, s, this.step, 1 / Q);
			s.pathStep = this.step;
		}
		return s.path;
	}

	/**
	 * How a stroke meets what is under it. Ink covers. A highlight tints: multiplied on
	 * light paper and screened on dark, so writing shows through it at full strength.
	 */
	private blend(highlight: boolean | undefined): GlobalCompositeOperation {
		return highlight ? (this.look.dark ? 'screen' : 'multiply') : 'source-over';
	}

	/** Draw every stored stroke that touches `box` into a tile. */
	private inkStored(t: Tile, box: Box): void {
		const dark = this.look.dark;
		const ctx = t.ctx;
		this.aim(t);
		for (const s of this.notebook.strokes) {
			const b = s.box;
			if (b.maxY < box.minY || b.minY > box.maxY || b.maxX < box.minX || b.minX > box.maxX) continue;
			ctx.globalCompositeOperation = this.blend(s.hl);
			ctx.fillStyle = inkColor(s.color, dark);
			ctx.fill(this.pathOf(s));
		}
		ctx.globalCompositeOperation = 'source-over';
	}

	private inkPending(): void {
		this.inkQueued = false;
		if (this.destroyed) return;
		const started = performance.now();
		for (const t of this.tiles.values()) {
			if (!t.pending) continue;
			// A frame's worth at a time, so a fast scroll through a full notebook stays smooth.
			if (performance.now() - started > 8) {
				this.queueInk();
				return;
			}
			this.inkTile(t);
		}
	}

	private inkTile(t: Tile): void {
		t.pending = false;
		this.inkStored(t, { minX: t.x0, maxX: t.x0 + this.layout.tw, minY: t.y0, maxY: t.y0 + this.layout.th });
	}

	/** The part of a tile, in whole device pixels, that a page rectangle covers (grown by `pad` px), or null. */
	private clip(t: Tile, box: Box, pad: number): [number, number, number, number] | null {
		const x0 = Math.max(0, Math.floor((box.minX - t.x0) * t.kx) - pad);
		const y0 = Math.max(0, Math.floor((box.minY - t.y0) * t.ky) - pad);
		const x1 = Math.min(t.canvas.width, Math.ceil((box.maxX - t.x0) * t.kx) + pad);
		const y1 = Math.min(t.canvas.height, Math.ceil((box.maxY - t.y0) * t.ky) + pad);
		return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
	}

	/**
	 * Draw the stroke in progress wherever it reaches into `box` (mm). The hot path while writing.
	 *
	 * The pixels of `box` are first put back to how they were before the stroke began, then
	 * every shape of the stroke that reaches them is filled as a single path. Filling them
	 * together is what keeps the edge clean: separate fills would each antialias the
	 * same edge pixels again and the line would thicken and roughen as it grew. For a
	 * highlighter it is also what keeps a stroke that doubles back on itself one even tint.
	 */
	private lay(g: Gesture, box: Box, tip: number[] | null): void {
		if (!g.painter || !g.sweep) return;
		let path: Path2D | null = null;
		for (const t of this.tiles.values()) {
			// A pixel beyond the ink, so the clip edge never cuts through antialiasing.
			const r = this.clip(t, box, 1);
			if (!r) continue;
			if (t.pending) this.inkTile(t);
			if (!path) {
				path = new Path2D();
				const pad = 3 / t.kx;
				g.sweep.traceIn(path, g.painter.nibs, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad });
				if (tip) g.sweep.trace(path, tip);
			}
			const ctx = t.ctx;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			this.putBack(g, t, r[0], r[1], r[2], r[3]);
			ctx.save();
			ctx.beginPath();
			ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
			ctx.clip();
			this.aim(t);
			ctx.globalCompositeOperation = this.blend(g.highlight);
			ctx.fillStyle = inkColor(g.color, this.look.dark);
			ctx.fill(path);
			ctx.restore();
		}
	}

	/** Restore a rectangle of a tile to its state before the stroke, backing it up first if this is the stroke's first visit. */
	private putBack(g: Gesture, t: Tile, x0: number, y0: number, x1: number, y1: number): void {
		for (let cy = Math.floor(y0 / CELL); cy * CELL < y1; cy++) {
			for (let cx = Math.floor(x0 / CELL); cx * CELL < x1; cx++) {
				const key = (t.key * 64 + cy) * 64 + cx;
				const ox = cx * CELL;
				const oy = cy * CELL;
				let cell = g.cells.get(key);
				if (!cell) {
					cell = this.spare.pop() ?? this.root.ownerDocument.createElement('canvas');
					if (cell.width !== CELL) cell.width = cell.height = CELL;
					cell.getContext('2d', { alpha: false })?.drawImage(t.canvas, ox, oy, CELL, CELL, 0, 0, CELL, CELL);
					g.cells.set(key, cell);
					continue; // just copied: these pixels are already as they were
				}
				const l = Math.max(x0, ox);
				const tp = Math.max(y0, oy);
				const w = Math.min(x1, ox + CELL) - l;
				const h = Math.min(y1, oy + CELL) - tp;
				if (w > 0 && h > 0) t.ctx.drawImage(cell, l - ox, tp - oy, w, h, l, tp, w, h);
			}
		}
	}

	/** Repaint one rectangle of the page from scratch: paper, then the strokes that remain. */
	private repaint(box: Box): void {
		if (boxIsEmpty(box)) return;
		const pad = 0.4;
		const region: Box = { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad };
		for (const t of this.tiles.values()) {
			if (t.pending) continue;
			const r = this.clip(t, region, 0);
			if (!r) continue;
			const ctx = t.ctx;
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.beginPath();
			ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
			ctx.clip();
			this.paper(t);
			this.inkStored(t, region);
			ctx.restore();
		}
	}

	// ---------------------------------------------------------------- editing

	private apply(step: Step, reverse: boolean): void {
		const strokes = this.notebook.strokes;
		if (step.add !== reverse) {
			strokes.splice(Math.min(step.index, strokes.length), 0, step.stroke);
		} else {
			const at = strokes[step.index] === step.stroke ? step.index : strokes.lastIndexOf(step.stroke);
			if (at >= 0) strokes.splice(at, 1);
		}
		this.repaint(step.stroke.box);
	}

	/** Make a change and remember it. */
	private perform(steps: Step[], step: Step): void {
		this.apply(step, false);
		steps.push(step);
	}

	private afterEdit(): void {
		this.toolbar.refresh();
		this.overview?.invalidate();
		this.host.changed();
	}

	/** Rub the eraser from its last position to (x, y), mm. */
	private eraseTo(g: Gesture, x: number, y: number): void {
		const r = this.host.tools.eraser;
		// Step along the path so a quick swipe leaves no gaps between samples.
		const far = Math.hypot(x - g.ex, y - g.ey);
		const n = Math.max(1, Math.ceil(far / (r * 0.5)));
		for (let i = 1; i <= n; i++) this.eraseAt(g, g.ex + ((x - g.ex) * i) / n, g.ey + ((y - g.ey) * i) / n, r);
		g.ex = x;
		g.ey = y;
	}

	private eraseAt(g: Gesture, x: number, y: number, r: number): void {
		const strokes = this.notebook.strokes;
		const precise = this.host.tools.eraserMode === 'precise';
		const qx = x * Q;
		const qy = y * Q;
		for (let i = strokes.length - 1; i >= 0; i--) {
			const s = strokes[i];
			if (!s) continue;
			const b = s.box;
			if (x < b.minX - r || x > b.maxX + r || y < b.minY - r || y > b.maxY + r) continue;
			if (precise) {
				// Only what is under the eraser goes: the stroke is cut and its other parts stay.
				const pieces = cut(s.pts, qx, qy, r * Q);
				if (!pieces) continue;
				this.perform(g.steps, { add: false, stroke: s, index: i });
				pieces.forEach((pts, k) => {
					const piece: Stroke = { color: s.color, aspect: s.aspect, angle: s.angle, pts, box: boxOf(pts) };
					if (s.hl) piece.hl = true;
					this.perform(g.steps, { add: true, stroke: piece, index: i + k });
				});
			} else if (touches(s.pts, qx, qy, r * Q)) {
				this.perform(g.steps, { add: false, stroke: s, index: i });
			}
		}
	}

	// ---------------------------------------------------------------- input

	private measure(g: Gesture): void {
		const c = this.column.getBoundingClientRect();
		g.left = c.left;
		g.top = c.top;
		g.stale = false;
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (e.pointerType === 'pen') this.lastPen = performance.now();
		if (this.gesture || this.live) return;
		if (e.pointerType === 'touch') {
			if (!this.tagsStylus && e.isPrimary) this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
			return;
		}
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		// The scroller itself is the gutter beside the page and the scrollbar.
		if (e.target === this.scroller) return;
		this.toolbar.closePopover();
		this.dot.classList.remove('is-visible');

		const tools = this.host.tools;
		const g: Gesture = {
			pointerId: e.pointerId,
			// A stylus that reports its eraser end erases whatever the toolbar says.
			erase: tools.tool === 'eraser' || (e.buttons & 32) !== 0,
			left: 0,
			top: 0,
			stale: false,
			page: undefined,
			box: emptyBox(),
			color: '',
			nib: { aspect: 1, angle: 0 },
			highlight: false,
			steps: [],
			ex: 0,
			ey: 0,
			tip: null,
			cells: new Map(),
			shifted: false,
		};
		this.measure(g);
		const L = this.layout;
		const y = L.toDoc(e.clientY - g.top);
		if (y === null) return; // between sheets
		if (L.paged) g.page = Math.floor(y / PAGE_H);

		e.preventDefault();
		try {
			this.scroller.setPointerCapture(e.pointerId);
		} catch {
			// Not a live pointer (a synthetic event); the stroke still works without capture.
		}
		this.gesture = g;

		if (g.erase) {
			g.ex = (e.clientX - g.left) / L.sx;
			g.ey = y;
		} else if (tools.tool === 'highlighter') {
			g.highlight = true;
			g.color = tools.highlighter.color;
			g.nib = { aspect: HIGHLIGHTER.aspect, angle: HIGHLIGHTER.angle };
			// Full force always: a highlighter lays one width whatever the hand does.
			g.shaper = new Shaper(HIGHLIGHTER, HIGHLIGHTER.tuning, tools.highlighter.size, true);
		} else {
			const pen = PENS[tools.pen];
			const state = tools.pens[tools.pen];
			g.color = tools.color;
			g.nib = { aspect: pen.aspect, angle: pen.angle };
			g.shaper = new Shaper(pen, state, state.size, e.pointerType === 'pen');
		}
		if (g.shaper) {
			g.painter = new StrokePainter(this.step);
			g.sweep = new Sweep(g.nib);
		}
		this.feed(g, e, [e]);
	};

	private readonly onMove = (e: PointerEvent): void => {
		if (e.pointerType === 'pen') this.lastPen = performance.now();
		const g = this.gesture;
		if (g && e.pointerId === g.pointerId) {
			// Where raw updates exist they carry the stroke; this event would only repeat them.
			if (!this.rawMoves) this.moved(g, e);
			return;
		}
		if (this.pan && e.pointerId === this.pan.id) {
			this.scroller.scrollTop -= e.clientY - this.pan.y;
			this.scroller.scrollLeft -= e.clientX - this.pan.x;
			this.pan.x = e.clientX;
			this.pan.y = e.clientY;
			return;
		}
		if (!g && e.pointerType !== 'touch') this.hover(e);
	};

	private readonly onRawMove = (e: PointerEvent): void => {
		const g = this.gesture;
		if (g && e.pointerId === g.pointerId) this.moved(g, e);
	};

	private moved(g: Gesture, e: PointerEvent): void {
		// The browser may fold several pen samples into one event; take all of them.
		const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
		this.feed(g, e, all.length > 0 ? all : [e]);
	}

	private readonly onUp = (e: PointerEvent): void => {
		if (this.pan && e.pointerId === this.pan.id) this.pan = null;
		const g = this.gesture;
		if (!g || e.pointerId !== g.pointerId) return;
		if (e.pointerType === 'pen') this.lastPen = performance.now();
		this.endGesture('finish');
		try {
			this.scroller.releasePointerCapture(e.pointerId);
		} catch {
			// Never captured.
		}
	};

	private readonly onLeave = (): void => {
		this.dot.classList.remove('is-visible');
		if (!this.gesture) this.cursor.classList.remove('is-visible');
	};

	private readonly onContextMenu = (e: Event): void => {
		e.preventDefault();
	};

	private readonly onScroll = (): void => {
		if (this.gesture) this.gesture.stale = true;
		this.dot.classList.remove('is-visible');
		if (this.syncQueued) return;
		this.syncQueued = true;
		this.win.requestAnimationFrame(() => {
			this.syncQueued = false;
			this.syncTiles();
			this.overview?.sync();
		});
	};

	/**
	 * Touch events, which on iPadOS run alongside pointer events. Three jobs: stop the
	 * Pencil from scrolling the page (its touches are tagged `stylus`), stop a resting
	 * hand from scrolling it while the pen is at work, and read a two-finger pinch.
	 */
	private readonly onTouch = (e: TouchEvent): void => {
		if (this.live?.spread) {
			this.pinchMove(e);
			return;
		}
		if (!(e.target instanceof Node) || !this.scroller.contains(e.target)) return;
		if (e.type !== 'touchstart' && e.type !== 'touchmove') return;
		const touches = e.changedTouches;
		let stylus = touches.length > 0;
		let palm = false;
		for (let i = 0; i < touches.length; i++) {
			const t: (Touch & { touchType?: string }) | undefined = touches[i];
			if (!t) continue;
			if (t.touchType !== 'stylus') stylus = false;
			if (Math.max(t.radiusX || 0, t.radiusY || 0) >= PALM_RADIUS) palm = true;
		}
		if (stylus) {
			if (e.cancelable) e.preventDefault();
			// Keep the app's own swipe gestures (sidebars) from reading a pen stroke.
			e.stopPropagation();
			return;
		}
		if (e.type !== 'touchstart' || !e.cancelable) return;
		const penBusy = this.gesture !== null || performance.now() - this.lastPen < 150;
		if (penBusy || palm) {
			e.preventDefault();
			return;
		}
		if (this.pinch && e.touches.length === 2) {
			// Two fingers with zoom allowed: take the gesture from the browser.
			e.preventDefault();
			this.pinchStart(e);
		}
	};

	private readonly onWheel = (e: WheelEvent): void => {
		// A trackpad pinch arrives as a wheel event with ctrl held.
		if (!this.pinch || !e.ctrlKey) return;
		e.preventDefault();
		if (!this.live) this.zoomStart(e.clientX, e.clientY, 0);
		const z = this.live;
		if (!z) return;
		z.cx = e.clientX;
		z.cy = e.clientY;
		z.to = clamp(z.to * Math.exp(-e.deltaY * 0.01), 1, ZOOM_MAX);
		this.zoomPreview();
		this.win.clearTimeout(this.liveTimer);
		this.liveTimer = this.win.setTimeout(() => this.zoomCommit(), 180);
	};

	/** Take in a batch of samples for the gesture in progress. */
	private feed(g: Gesture, parent: PointerEvent, samples: readonly PointerEvent[]): void {
		const started = this.hud ? performance.now() : 0;
		if (g.stale) this.measure(g);
		const L = this.layout;

		if (g.erase) {
			for (const s of samples) {
				const y = L.toDoc(s.clientY - g.top, g.page);
				if (y !== null) this.eraseTo(g, (s.clientX - g.left) / L.sx, y);
			}
			this.showCursor(parent.clientX, parent.clientY);
		} else if (g.shaper && g.painter) {
			const before = g.painter.count;
			const out = g.shaper.out;
			for (const s of samples) {
				const x = clamp((s.clientX - g.left) / L.sx, 0, PAGE_W);
				const y = L.toDoc(s.clientY - g.top, g.page) ?? 0;
				// Some browsers report a pressed pen at zero force for its first sample.
				const p = g.highlight ? 1 : s.pressure > 0 ? s.pressure : 0.02;
				if (g.shaper.push(x, y, p, s.timeStamp)) {
					const k = out.length - 3;
					g.painter.add((out[k] as number) / Q, (out[k + 1] as number) / Q, (out[k + 2] as number) / Q);
				}
			}
			this.advance(g, before, false);
		}

		if (this.hud) {
			this.hud.sample(parent);
			this.hud.event(samples.length, performance.now() - started);
		}
	}

	/**
	 * Put what the gesture gained since placement `before` on the page, with the predicted
	 * tip if that is switched on. `last` is the pen lifting: no tip, only ink.
	 */
	private advance(g: Gesture, before: number, last: boolean): void {
		if (!g.painter || !g.shaper) return;
		const box = emptyBox();
		const count = g.painter.count;
		if (count > before) {
			// From the placement before the new ones: the join to it is new too.
			nibsBox(g.painter.nibs, before - 1, count, box);
			joinBox(g.box, box);
		}
		// Whatever the last tip covered goes back to paper and real ink.
		if (g.tip) joinBox(box, g.tip);
		g.tip = null;
		const tip = last ? null : this.predict(g);
		if (tip) {
			g.tip = emptyBox();
			nibsBox(tip, 0, tip.length / 3, g.tip);
			joinBox(box, g.tip);
		}
		if (!boxIsEmpty(box)) this.lay(g, box, tip);
	}

	/**
	 * Optional: where the nib will be a few milliseconds from now, to hide the delay
	 * between the pen and the screen. The tip is drawn with the ink but is not ink; the
	 * next event takes it back and draws what the pen really did.
	 */
	private predict(g: Gesture): number[] | null {
		const lead = this.host.tools.lead;
		const sh = g.shaper;
		if (!(lead > 0) || !sh || !g.painter) return null;
		let dx = sh.vx * lead;
		let dy = sh.vy * lead;
		const far = Math.hypot(dx, dy);
		if (far < 0.05) return null;
		if (far > MAX_LEAD_MM) {
			dx *= MAX_LEAD_MM / far;
			dy *= MAX_LEAD_MM / far;
		}
		const ahead = g.painter.fork();
		ahead.add(sh.rawX, sh.rawY, sh.width);
		ahead.add(sh.rawX + dx, sh.rawY + dy, sh.width * 0.9);
		ahead.end();
		return ahead.nibs;
	}

	/**
	 * End the gesture in progress. `finish` is a normal pen lift. `cut` keeps the stroke
	 * as far as it got (the page is about to be rebuilt under it). `discard` forgets it.
	 */
	private endGesture(how: 'finish' | 'cut' | 'discard'): void {
		const g = this.gesture;
		if (!g) return;
		this.gesture = null;
		// The eraser's circle goes with the pen; a hovering pencil brings it back.
		this.cursor.classList.remove('is-visible');

		if (g.erase) {
			if (g.steps.length) {
				this.undoStack.push(g.steps);
				this.redoStack = [];
				if (how !== 'discard') this.afterEdit();
			}
			return;
		}
		if (!g.shaper || !g.painter) return;
		const out = g.shaper.out;
		if (how === 'finish') {
			const before = g.painter.count;
			if (g.shaper.finish()) {
				const k = out.length - 3;
				g.painter.add((out[k] as number) / Q, (out[k + 1] as number) / Q, (out[k + 2] as number) / Q);
			}
			g.painter.end();
			this.advance(g, before, true);
		}
		for (const cell of g.cells.values()) if (this.spare.length < 48) this.spare.push(cell);
		g.cells.clear();
		if (how === 'discard' || out.length < 3) return;

		const stroke: Stroke = { color: g.color, aspect: g.nib.aspect, angle: g.nib.angle, pts: out, box: boxOf(out) };
		if (g.highlight) stroke.hl = true;
		const index = this.notebook.strokes.length;
		this.notebook.strokes.push(stroke);
		this.undoStack.push([{ add: true, stroke, index }]);
		this.redoStack = [];
		// The page moved under the pen: some tile missed part of this stroke. Draw it there properly.
		if (how === 'finish' && g.shifted) this.repaint(stroke.box);
		this.afterEdit();
		if (how === 'finish' && !this.destroyed && this.paneWidth) this.syncTiles();
	}

	// ---------------------------------------------------------------- zoom

	private zoomStart(cx: number, cy: number, spread: number): void {
		const L = this.layout;
		const c = this.column.getBoundingClientRect();
		const px = clamp(cx - c.left, 0, L.width);
		const py = cy - c.top;
		this.endGesture('finish');
		this.toolbar.closePopover();
		this.live = {
			from: this.zoom,
			to: this.zoom,
			docX: px / L.sx,
			docY: L.toDocNear(py),
			px,
			py,
			left: c.left,
			top: c.top,
			cx,
			cy,
			spread,
		};
	}

	/** Show the zoom in progress by scaling the page as it stands. Cheap, and slightly soft until committed. */
	private zoomPreview(): void {
		const z = this.live;
		if (!z) return;
		const f = z.to / z.from;
		this.column.style.setProperty('--foolscap-live', `translate(${z.cx - z.left - f * z.px}px, ${z.cy - z.top - f * z.py}px) scale(${f})`);
	}

	private zoomCommit(): void {
		const z = this.live;
		if (!z) return;
		this.live = null;
		this.column.style.removeProperty('--foolscap-live');
		// Close enough to the whole page is the whole page.
		this.zoomTo(z.to < 1.04 ? 1 : z.to, z.cx, z.cy, z.docX, z.docY);
	}

	/** Redraw at a new zoom with page point (docX, docY) under window point (cx, cy). */
	private zoomTo(zoom: number, cx: number, cy: number, docX?: number, docY?: number): void {
		const L = this.layout;
		if (docX === undefined || docY === undefined) {
			const c = this.column.getBoundingClientRect();
			docX = clamp(cx - c.left, 0, L.width) / L.sx;
			docY = L.toDocNear(cy - c.top);
		}
		this.zoom = clamp(zoom, 1, ZOOM_MAX);
		this.rebuild();
		const r = this.scroller.getBoundingClientRect();
		const side = Math.max(0, (this.scroller.clientWidth - L.width) / 2);
		this.scroller.scrollLeft = Math.max(0, docX * L.sx + side - (cx - r.left));
		this.scroller.scrollTop = Math.max(0, L.toCss(docY) - (cy - r.top));
		this.syncTiles();
		this.overview?.sync();
	}

	private pinchStart(e: TouchEvent): void {
		const a = e.touches[0];
		const b = e.touches[1];
		if (!a || !b) return;
		const spread = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
		if (spread < 10) return;
		this.zoomStart((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, spread);
	}

	private pinchMove(e: TouchEvent): void {
		const z = this.live;
		if (!z) return;
		if (e.cancelable) e.preventDefault();
		const a = e.touches[0];
		const b = e.touches[1];
		if (e.type === 'touchend' || e.type === 'touchcancel' || !a || !b) {
			this.zoomCommit();
			return;
		}
		// Spreading zooms; moving both fingers together slides the page along with them.
		z.cx = (a.clientX + b.clientX) / 2;
		z.cy = (a.clientY + b.clientY) / 2;
		z.to = clamp((z.from * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / z.spread, 1, ZOOM_MAX);
		this.zoomPreview();
	}

	// ---------------------------------------------------------------- cursors

	private showCursor(clientX: number, clientY: number): void {
		const r = this.root.getBoundingClientRect();
		const d = this.host.tools.eraser * 2 * this.layout.sx;
		const c = this.cursor;
		c.style.width = c.style.height = `${d}px`;
		c.style.transform = `translate(${clientX - r.left - d / 2}px, ${clientY - r.top - d / 2}px)`;
		c.classList.add('is-visible');
	}

	/**
	 * The pencil is over the page but not on it. Show where it will land: the eraser's
	 * circle, or a dot the size and colour of the tip. A mouse has its own cursor, so
	 * it gets the dot only where a "mouse" may really be a hovering pencil.
	 */
	private hover(e: PointerEvent): void {
		const tools = this.host.tools;
		this.hud?.sample(e);
		if (tools.tool === 'eraser') {
			this.showCursor(e.clientX, e.clientY);
			return;
		}
		if (e.pointerType !== 'pen' && !(e.pointerType === 'mouse' && this.tagsStylus)) return;
		if (e.target === this.scroller) {
			this.dot.classList.remove('is-visible');
			return;
		}
		const size = tools.tool === 'highlighter' ? tools.highlighter.size : tools.pens[tools.pen].size;
		const color = tools.tool === 'highlighter' ? tools.highlighter.color : tools.color;
		const d = clamp(size * this.layout.sx, 4, 28);
		const r = this.root.getBoundingClientRect();
		const dot = this.dot;
		dot.style.width = dot.style.height = `${d}px`;
		dot.style.background = inkColor(color, tools.tool === 'highlighter' ? false : this.look.dark);
		dot.style.transform = `translate(${e.clientX - r.left - d / 2}px, ${e.clientY - r.top - d / 2}px)`;
		dot.classList.add('is-visible');
	}

	// ---------------------------------------------------------------- misc

	private anchor(): number {
		if (!this.paneWidth) return 0;
		return this.layout.toDocNear(this.scroller.scrollTop);
	}

	private restore(mm: number): void {
		const need = Math.floor(mm / BAND_H) + 1;
		if (need > this.bands) {
			this.bands = this.layout.paged ? Math.ceil(need / BANDS_PER_PAGE) * BANDS_PER_PAGE : need;
			this.sizeColumn();
		}
		this.grow();
		this.scroller.scrollTop = mm > 0 ? Math.round(this.layout.toCss(mm)) : 0;
		this.syncTiles();
		this.overview?.sync();
	}
}

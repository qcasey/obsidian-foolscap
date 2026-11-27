// The notebook surface: a scrolling column of paper, the pen and eraser on it, and
// undo. No Obsidian imports (see host.ts).
//
// How ink reaches the screen:
//   - The page is a stack of opaque canvas bands. Only the ones near the viewport exist.
//   - A stroke is drawn straight into those bands from inside the pointer event. Each
//     event touches only the few pixels around the new piece of line: they are put back
//     to how they were before the stroke, then the stroke's shapes there are filled as
//     one path. Ink already down comes out pixel for pixel the same, the new piece joins
//     it without a seam, and nothing at all is redrawn when the pen lifts.
//   - Bands are rebuilt from the stored strokes when they scroll into view, the pane
//     resizes, or ink is removed. The rebuild runs the same points through the same
//     painter and fills each stroke as one path, so it lands on the same pixels.

import { inkColor } from '../ink/colors';
import { boxIsEmpty, emptyBox, joinBox, nibsBox, StrokePainter, strokePath, Sweep, type Box, type Nib } from '../ink/painter';
import { PENS } from '../ink/pens';
import { Q, Shaper } from '../ink/shaper';
import { boxOf, emptyNotebook, DEFAULT_PAGE, type Notebook, type PageSettings, type Stroke } from '../model/notebook';
import { paintPaper, paperLook, type PaperLook } from '../paper/paper';
import { clamp, el, sizeCanvas } from './dom';
import type { SurfaceHost, Tool } from './host';
import { Hud } from './hud';
import { PAGE_H, PAGE_W, PageLayout, TILE_H, TILES_PER_PAGE } from './layout';
import { Toolbar } from './toolbar';

interface Tile {
	index: number;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	/** Device px per mm */
	kx: number;
	ky: number;
	/** Stored strokes still to be drawn into it */
	pending: boolean;
}

type Op = { kind: 'add'; stroke: Stroke } | { kind: 'erase'; items: { stroke: Stroke; index: number }[] };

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
	erased: { stroke: Stroke; index: number }[];
	/** Page area last covered by the predicted tip, mm */
	tip: Box | null;
	/** The page as it was before this stroke, in small squares, copied the first time the stroke reaches each */
	cells: Map<number, HTMLCanvasElement>;
	/** A band came or went under the stroke, so it needs one honest repaint at the end */
	shifted: boolean;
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

	private readonly scroller: HTMLElement;
	private readonly column: HTMLElement;
	private readonly frames: HTMLElement;
	private readonly cursor: HTMLElement;
	private readonly toolbar: Toolbar;
	private readonly win: Window;
	private readonly observer: ResizeObserver;
	private hud: Hud | null = null;
	/** Spare backup squares, kept so a stroke never waits on creating a canvas */
	private readonly spare: HTMLCanvasElement[] = [];

	private readonly tiles = new Map<number, Tile>();
	private tileCount = TILES_PER_PAGE;
	private look: PaperLook = paperLook(DEFAULT_PAGE, false);
	private dpr = 1;
	private rawDpr = 1;
	private pendingScroll: number | null = null;
	/** Painter sub-step, mm */
	private step = 0.1;
	private undoStack: Op[] = [];
	private redoStack: Op[] = [];
	private gesture: Gesture | null = null;
	private lastPen = -1e9;
	private syncQueued = false;
	private inkQueued = false;
	private paneWidth = 0;
	/** Fingers pan by hand where the browser cannot tell a pen from a finger for us */
	private readonly manualPan: boolean;
	private pan: { id: number; y: number } | null = null;
	private readonly rawMoves: boolean;
	private destroyed = false;

	constructor(parent: HTMLElement, readonly host: SurfaceHost) {
		this.win = parent.ownerDocument.defaultView ?? window;
		this.root = el(parent, 'div', 'foolscap-root');
		this.scroller = el(this.root, 'div', 'foolscap-scroller');
		this.column = el(this.scroller, 'div', 'foolscap-column');
		this.frames = el(this.column, 'div', 'foolscap-frames');
		this.cursor = el(this.root, 'div', 'foolscap-eraser-cursor');
		this.toolbar = new Toolbar(this.root, this);

		// WebKit tags the touches an Apple Pencil makes, so there the browser keeps native
		// finger scrolling and we refuse only the pencil's. Elsewhere a pen would scroll the
		// page like a finger, so scrolling by touch is switched off and done by hand.
		const touchProto = (this.win as unknown as { Touch?: { prototype: object } }).Touch?.prototype;
		const tagsStylus = !!touchProto && 'touchType' in touchProto;
		this.manualPan = !tagsStylus;
		this.scroller.classList.toggle('is-manual-pan', this.manualPan);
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
		this.root.addEventListener('touchstart', this.onTouch, { passive: false, capture: true });
		this.root.addEventListener('touchmove', this.onTouch, { passive: false, capture: true });
		this.root.addEventListener('dragstart', this.onContextMenu);

		this.observer = new ResizeObserver(() => this.relayout());
		this.observer.observe(this.root);
		this.applyDiagnostics();
	}

	// ---------------------------------------------------------------- public

	load(notebook: Notebook): void {
		this.endGesture('discard');
		this.notebook = notebook;
		this.undoStack = [];
		this.redoStack = [];
		this.tileCount = TILES_PER_PAGE;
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
		const t = this.host.tools;
		t.tool = tool === 'toggle' ? (t.tool === 'pen' ? 'eraser' : 'pen') : tool;
		this.host.toolsChanged();
	}

	/** Toolbar state changed somewhere (this notebook or another). */
	refreshTools(): void {
		this.toolbar.refresh();
		if (this.host.tools.tool !== 'eraser') this.cursor.classList.remove('is-visible');
		this.applyDiagnostics();
	}

	/** The app theme changed: dynamic paper may need to turn over. */
	themeChanged(): void {
		const next = paperLook(this.notebook.page, this.host.dark());
		if (next !== this.look) this.rebuild();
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
		this.apply(op, true);
		this.redoStack.push(op);
		this.afterEdit();
	}

	redo(): void {
		const op = this.redoStack.pop();
		if (!op) return;
		this.apply(op, false);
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
		this.observer.disconnect();
		this.hud?.destroy();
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

	/** Throw away every band and lay the notebook out again for the current pane, paper and theme. */
	private rebuild(): void {
		if (this.destroyed) return;
		this.endGesture('cut');
		const w = this.scroller.clientWidth;
		this.paneWidth = w;
		// Cap the pixel density so one band stays a comfortable size on a very wide pane.
		const raw = (this.rawDpr = this.win.devicePixelRatio || 1);
		this.layout.configure(w || 800, this.notebook.page.layout === 'pages');
		const budget = 6_000_000 / (this.layout.width * this.layout.tileH);
		this.dpr = Math.min(raw, Math.max(1, Math.sqrt(budget)));
		this.step = 1.5 / (this.layout.sx * this.dpr);
		this.look = paperLook(this.notebook.page, this.host.dark());

		for (const t of this.tiles.values()) this.release(t);
		this.tiles.clear();

		this.root.classList.toggle('is-paged', this.layout.paged);
		this.root.classList.toggle('is-dark-paper', this.look.dark);
		this.root.style.setProperty('--foolscap-paper', this.look.fill);
		this.column.style.width = `${this.layout.width}px`;
		this.tileCount = Math.max(this.tileCount, this.inkTiles());
		this.sizeColumn();
		this.syncTiles();
	}

	/** Bands needed to hold the ink there is */
	private inkTiles(): number {
		let bottom = 0;
		for (const s of this.notebook.strokes) if (s.box.maxY > bottom) bottom = s.box.maxY;
		const tiles = Math.floor(bottom / TILE_H) + 1;
		return this.layout.paged ? Math.ceil(tiles / TILES_PER_PAGE) * TILES_PER_PAGE : tiles;
	}

	private sizeColumn(): void {
		const L = this.layout;
		this.column.style.height = `${L.height(this.tileCount)}px`;
		if (!L.paged) {
			this.frames.replaceChildren();
			return;
		}
		const pages = Math.ceil(this.tileCount / TILES_PER_PAGE);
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
		let want = this.tileCount;
		if (!L.paged) {
			want = Math.max(want, Math.ceil((bottom + viewH) / L.tileH));
		} else {
			// Reaching the foot of the last sheet lays down the next one.
			while (bottom > L.height(want) - viewH * 0.4) want += TILES_PER_PAGE;
		}
		if (want === this.tileCount) return false;
		this.tileCount = want;
		this.sizeColumn();
		return true;
	}

	private syncTiles(): void {
		if (this.destroyed || !this.paneWidth) return;
		this.grow();
		const top = this.scroller.scrollTop;
		const viewH = this.scroller.clientHeight;
		const margin = viewH * 0.75;
		const [a, b] = this.layout.tilesIn(top - margin, top + viewH + margin, this.tileCount);
		for (const [i, t] of this.tiles) {
			if (i < a || i > b) {
				this.release(t);
				this.tiles.delete(i);
			}
		}
		for (let i = a; i <= b; i++) if (!this.tiles.has(i)) this.createTile(i);
	}

	private queueInk(): void {
		if (this.inkQueued) return;
		this.inkQueued = true;
		this.win.requestAnimationFrame(() => this.inkPending());
	}

	private createTile(index: number): void {
		const L = this.layout;
		const canvas = el(this.column, 'canvas', 'foolscap-tile');
		sizeCanvas(canvas, L.width, L.tileH, this.dpr);
		canvas.style.top = `${L.tileTop(index)}px`;
		canvas.style.height = `${L.tileH}px`;
		// Opaque, and hinted low-latency where the browser supports it (Chromium; WebKit ignores it).
		const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
		if (!ctx) {
			canvas.remove();
			return;
		}
		const tile: Tile = { index, canvas, ctx, kx: canvas.width / PAGE_W, ky: canvas.height / TILE_H, pending: true };
		this.tiles.set(index, tile);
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

	/** Top of a band measured from the top of its sheet, mm */
	private sheetY(index: number): number {
		return (this.layout.paged ? index % TILES_PER_PAGE : index) * TILE_H;
	}

	private paper(t: Tile): void {
		t.ctx.setTransform(1, 0, 0, 1, 0, 0);
		paintPaper(t.ctx, t.canvas.width, t.canvas.height, this.sheetY(t.index), t.kx, t.ky, this.notebook.page, this.look);
	}

	/** Point a band's context at page millimetres. */
	private aim(t: Tile): void {
		t.ctx.setTransform(t.kx, 0, 0, t.ky, 0, -t.index * TILE_H * t.ky);
	}

	private pathOf(s: Stroke): Path2D {
		if (!s.path || s.pathStep !== this.step) {
			s.path = strokePath(s.pts, s, this.step, 1 / Q);
			s.pathStep = this.step;
		}
		return s.path;
	}

	/** Draw every stored stroke that touches `box` into a band. */
	private inkStored(t: Tile, box: Box): void {
		const dark = this.look.dark;
		this.aim(t);
		for (const s of this.notebook.strokes) {
			const b = s.box;
			if (b.maxY < box.minY || b.minY > box.maxY || b.maxX < box.minX || b.minX > box.maxX) continue;
			t.ctx.fillStyle = inkColor(s.color, dark);
			t.ctx.fill(this.pathOf(s));
		}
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
		const y = t.index * TILE_H;
		this.inkStored(t, { minX: -Infinity, maxX: Infinity, minY: y, maxY: y + TILE_H });
	}

	/**
	 * Draw the stroke in progress wherever it reaches into `box` (mm). The hot path while writing.
	 *
	 * The pixels of `box` are first put back to how they were before the stroke began, then
	 * every shape of the stroke that reaches them is filled as a single path. Filling them
	 * together is what keeps the edge clean: separate fills would each antialias the
	 * same edge pixels again and the line would thicken and roughen as it grew.
	 */
	private lay(g: Gesture, box: Box, tip: number[] | null): void {
		if (!g.painter || !g.sweep) return;
		const a = Math.max(0, Math.floor(box.minY / TILE_H));
		const b = Math.floor(box.maxY / TILE_H);
		let path: Path2D | null = null;
		for (let i = a; i <= b; i++) {
			const t = this.tiles.get(i);
			if (!t) continue;
			if (t.pending) this.inkTile(t);
			// Whole device pixels, a pixel beyond the ink, so the clip edge never cuts through antialiasing.
			const x0 = Math.max(0, Math.floor(box.minX * t.kx) - 1);
			const y0 = Math.max(0, Math.floor((box.minY - i * TILE_H) * t.ky) - 1);
			const x1 = Math.min(t.canvas.width, Math.ceil(box.maxX * t.kx) + 1);
			const y1 = Math.min(t.canvas.height, Math.ceil((box.maxY - i * TILE_H) * t.ky) + 1);
			if (x1 <= x0 || y1 <= y0) continue;
			if (!path) {
				path = new Path2D();
				const pad = 3 / t.kx;
				g.sweep.traceIn(path, g.painter.nibs, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad });
				if (tip) g.sweep.trace(path, tip);
			}
			const ctx = t.ctx;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			this.putBack(g, t, x0, y0, x1, y1);
			ctx.save();
			ctx.beginPath();
			ctx.rect(x0, y0, x1 - x0, y1 - y0);
			ctx.clip();
			this.aim(t);
			ctx.fillStyle = inkColor(g.color, this.look.dark);
			ctx.fill(path);
			ctx.restore();
		}
	}

	/** Restore a rectangle of a band to its state before the stroke, backing it up first if this is the stroke's first visit. */
	private putBack(g: Gesture, t: Tile, x0: number, y0: number, x1: number, y1: number): void {
		const cols = Math.ceil(t.canvas.width / CELL);
		for (let cy = Math.floor(y0 / CELL); cy * CELL < y1; cy++) {
			for (let cx = Math.floor(x0 / CELL); cx * CELL < x1; cx++) {
				const key = (t.index * 64 + cy) * cols + cx;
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
		const a = Math.max(0, Math.floor(region.minY / TILE_H));
		const b = Math.floor(region.maxY / TILE_H);
		for (let i = a; i <= b; i++) {
			const t = this.tiles.get(i);
			if (!t || t.pending) continue;
			const x0 = Math.floor(region.minX * t.kx);
			const y0 = Math.floor((region.minY - i * TILE_H) * t.ky);
			const x1 = Math.ceil(region.maxX * t.kx);
			const y1 = Math.ceil((region.maxY - i * TILE_H) * t.ky);
			const ctx = t.ctx;
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.beginPath();
			ctx.rect(x0, y0, x1 - x0, y1 - y0);
			ctx.clip();
			paintPaper(ctx, t.canvas.width, t.canvas.height, this.sheetY(i), t.kx, t.ky, this.notebook.page, this.look);
			this.inkStored(t, region);
			ctx.restore();
		}
	}

	// ---------------------------------------------------------------- editing

	private apply(op: Op, reverse: boolean): void {
		const strokes = this.notebook.strokes;
		if ((op.kind === 'add') === reverse) {
			// Take ink away: an add being undone, or an erase being redone.
			const gone = op.kind === 'add' ? [op.stroke] : op.items.map((i) => i.stroke);
			for (const s of gone) {
				const at = strokes.lastIndexOf(s);
				if (at >= 0) strokes.splice(at, 1);
				this.repaint(s.box);
			}
		} else if (op.kind === 'add') {
			strokes.push(op.stroke);
			this.repaint(op.stroke.box);
		} else {
			// Put erased strokes back where they were, last out first in.
			for (let i = op.items.length - 1; i >= 0; i--) {
				const item = op.items[i];
				if (!item) continue;
				strokes.splice(Math.min(item.index, strokes.length), 0, item.stroke);
				this.repaint(item.stroke.box);
			}
		}
	}

	private afterEdit(): void {
		this.toolbar.refresh();
		this.host.changed();
	}

	private eraseAt(g: Gesture, x: number, y: number): void {
		const r = this.host.tools.eraser;
		const strokes = this.notebook.strokes;
		const qx = x * Q;
		const qy = y * Q;
		for (let i = strokes.length - 1; i >= 0; i--) {
			const s = strokes[i];
			if (!s) continue;
			const b = s.box;
			if (x < b.minX - r || x > b.maxX + r || y < b.minY - r || y > b.maxY + r) continue;
			if (!touches(s.pts, qx, qy, r * Q)) continue;
			strokes.splice(i, 1);
			g.erased.push({ stroke: s, index: i });
			this.repaint(s.box);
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
		if (this.gesture) return;
		if (e.pointerType === 'touch') {
			if (this.manualPan && e.isPrimary) this.pan = { id: e.pointerId, y: e.clientY };
			return;
		}
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		// The scroller itself is the gutter beside the page and the scrollbar.
		if (e.target === this.scroller) return;
		this.toolbar.closePopover();

		const g: Gesture = {
			pointerId: e.pointerId,
			// A stylus that reports its eraser end erases whatever the toolbar says.
			erase: this.host.tools.tool === 'eraser' || (e.buttons & 32) !== 0,
			left: 0,
			top: 0,
			stale: false,
			page: undefined,
			box: emptyBox(),
			color: '',
			nib: { aspect: 1, angle: 0 },
			erased: [],
			tip: null,
			cells: new Map(),
			shifted: false,
		};
		this.measure(g);
		const y = this.layout.toDoc(e.clientY - g.top);
		if (y === null) return; // between sheets
		if (this.layout.paged) g.page = Math.floor(y / PAGE_H);

		e.preventDefault();
		try {
			this.scroller.setPointerCapture(e.pointerId);
		} catch {
			// Not a live pointer (a synthetic event); the stroke still works without capture.
		}
		this.gesture = g;

		if (!g.erase) {
			const tools = this.host.tools;
			const pen = PENS[tools.pen];
			const state = tools.pens[tools.pen];
			g.shaper = new Shaper(pen, state, state.size, e.pointerType === 'pen');
			g.painter = new StrokePainter(this.step);
			g.color = tools.color;
			g.nib = { aspect: pen.aspect, angle: pen.angle };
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
			this.pan.y = e.clientY;
			return;
		}
		if (!g && e.pointerType !== 'touch' && this.host.tools.tool === 'eraser') this.showCursor(e.clientX, e.clientY);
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
		if (!this.gesture) this.cursor.classList.remove('is-visible');
	};

	private readonly onContextMenu = (e: Event): void => {
		e.preventDefault();
	};

	private readonly onScroll = (): void => {
		if (this.gesture) this.gesture.stale = true;
		if (this.syncQueued) return;
		this.syncQueued = true;
		this.win.requestAnimationFrame(() => {
			this.syncQueued = false;
			this.syncTiles();
		});
	};

	/**
	 * Touch events, which on iPadOS run alongside pointer events. Two jobs: stop the
	 * Pencil from scrolling the page (its touches are tagged `stylus`), and stop a
	 * resting hand from scrolling it while the pen is at work.
	 */
	private readonly onTouch = (e: TouchEvent): void => {
		if (!(e.target instanceof Node) || !this.scroller.contains(e.target)) return;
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
		if (penBusy || palm) e.preventDefault();
	};

	/** Take in a batch of samples for the gesture in progress. */
	private feed(g: Gesture, parent: PointerEvent, samples: readonly PointerEvent[]): void {
		const started = this.hud ? performance.now() : 0;
		if (g.stale) this.measure(g);
		const L = this.layout;

		if (g.erase) {
			for (const s of samples) {
				const y = L.toDoc(s.clientY - g.top, g.page);
				if (y !== null) this.eraseAt(g, (s.clientX - g.left) / L.sx, y);
			}
			this.showCursor(parent.clientX, parent.clientY);
		} else if (g.shaper && g.painter) {
			const before = g.painter.count;
			const out = g.shaper.out;
			for (const s of samples) {
				const x = clamp((s.clientX - g.left) / L.sx, 0, PAGE_W);
				const y = L.toDoc(s.clientY - g.top, g.page) ?? 0;
				// Some browsers report a pressed pen at zero force for its first sample.
				const p = s.pressure > 0 ? s.pressure : 0.02;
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

		if (g.erase) {
			if (how !== 'discard' && g.erased.length) {
				this.undoStack.push({ kind: 'erase', items: g.erased });
				this.redoStack = [];
				this.afterEdit();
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
		this.notebook.strokes.push(stroke);
		this.undoStack.push({ kind: 'add', stroke });
		this.redoStack = [];
		// The page moved under the pen: some band missed part of this stroke. Draw it there properly.
		if (how === 'finish' && g.shifted) this.repaint(stroke.box);
		this.afterEdit();
		if (how === 'finish' && !this.destroyed && this.paneWidth) this.syncTiles();
	}

	// ---------------------------------------------------------------- cursor

	private showCursor(clientX: number, clientY: number): void {
		const r = this.root.getBoundingClientRect();
		const d = this.host.tools.eraser * 2 * this.layout.sx;
		const c = this.cursor;
		c.style.width = c.style.height = `${d}px`;
		c.style.transform = `translate(${clientX - r.left - d / 2}px, ${clientY - r.top - d / 2}px)`;
		c.classList.add('is-visible');
	}

	// ---------------------------------------------------------------- misc

	private anchor(): number {
		if (!this.paneWidth) return 0;
		const top = this.scroller.scrollTop;
		return this.layout.toDoc(top) ?? this.layout.toDoc(top + this.layout.gap + 1) ?? 0;
	}

	private restore(mm: number): void {
		const need = Math.floor(mm / TILE_H) + 1;
		if (need > this.tileCount) {
			this.tileCount = this.layout.paged ? Math.ceil(need / TILES_PER_PAGE) * TILES_PER_PAGE : need;
			this.sizeColumn();
		}
		this.grow();
		this.scroller.scrollTop = mm > 0 ? Math.round(this.layout.toCss(mm)) : 0;
		this.syncTiles();
	}

	private applyDiagnostics(): void {
		const want = this.host.diagnostics();
		if (want && !this.hud) this.hud = new Hud(this.root, () => this.host.tools.lead);
		else if (!want && this.hud) {
			this.hud.destroy();
			this.hud = null;
		}
	}
}

/** Does a circle of radius `r` at (x, y) touch the stroke? All in hundredths of a millimetre. */
function touches(pts: readonly number[], x: number, y: number, r: number): boolean {
	const n = pts.length;
	let ax = pts[0] as number;
	let ay = pts[1] as number;
	let aw = pts[2] as number;
	if (n === 3) return Math.hypot(x - ax, y - ay) <= r + aw / 2;
	for (let i = 3; i + 2 < n; i += 3) {
		const bx = pts[i] as number;
		const by = pts[i + 1] as number;
		const bw = pts[i + 2] as number;
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const reach = r + Math.max(aw, bw) / 2;
		const ex = x - (ax + dx * t);
		const ey = y - (ay + dy * t);
		if (ex * ex + ey * ey <= reach * reach) return true;
		ax = bx;
		ay = by;
		aw = bw;
	}
	return false;
}

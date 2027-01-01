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
import { bracketSide, copyCard, copyStroke, inside, lassoed, polyBox, rotateStroke, scaleStroke, shiftStroke } from '../ink/select';
import { boxIsEmpty, emptyBox, joinBox, nibsBox, StrokePainter, strokePath, Sweep, type Box, type Nib } from '../ink/painter';
import { HIGHLIGHTER, nibAngleHeld, PENS, type PenDef } from '../ink/pens';
import { Q, Shaper } from '../ink/shaper';
import { Hold, holdOf, tipOffset } from '../ink/tip';
import {
	boxOf,
	CARD_MIN_W,
	cardData,
	cardHeight,
	contentBottom,
	DEFAULT_PAGE,
	emptyNotebook,
	bookmarkCount,
	bookmarkName,
	MAX_BOOKMARKS,
	nextBookmarkId,
	type Bookmark,
	type BookmarkColor,
	type Card,
	type Notebook,
	type PageSettings,
	type Stroke,
} from '../model/notebook';
import { paintPaper, paperLook, type PaperLook } from '../paper/paper';
import { BookmarkLayer } from './bookmarks';
import { CardLayer } from './cards';
import { button, clamp, el, sizeCanvas } from './dom';
import { DOT_OPACITY, selectTool, TAIL_WAIT, type Inserted, type InsertKind, type SurfaceHost, type Tool } from './host';
import { Hud } from './hud';
import { openCompare, type Take } from './compare';
import { openInfo, type InfoKey } from './info';
import { BAND_H, BANDS_PER_PAGE, PAGE_H, PAGE_W, PageLayout, ZOOM_MAX, zoomForWidth } from './layout';
import { Overview, overviewWidth } from './overview';
import { arrived, timed } from './stalls';
import { EMBED_PAD } from './static';
import { openTip } from './tip';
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
	/** Goes up whenever anything is drawn into it, so a copy of its pixels can tell if it is still true */
	rev: number;
}

/** A copy of one square of a tile, made ahead of a stroke that will want the page as it was. */
interface Kept {
	tile: Tile;
	rev: number;
	cell: HTMLCanvasElement;
}

type CardShape = Pick<Card, 'x' | 'y' | 'w' | 'md'>;

/** One reversible change to the notebook. An undo step is a run of these. */
type Step =
	| { kind: 'stroke'; add: boolean; stroke: Stroke; index: number }
	| { kind: 'card'; add: boolean; card: Card; index: number }
	/** Slide strokes and cards together; dx, dy in hundredths of a millimetre, so the way back is exact */
	| { kind: 'move'; strokes: Stroke[]; cards: Card[]; marks?: Bookmark[]; dx: number; dy: number }
	| { kind: 'edit'; card: Card; from: CardShape; to: CardShape }
	| { kind: 'mark'; add: boolean; mark: Bookmark; index: number }
	/** A bookmark dragged up or down the page, mm */
	| { kind: 'slide'; mark: Bookmark; from: number; to: number }
	| { kind: 'tint'; mark: Bookmark; from: BookmarkColor; to: BookmarkColor }
	| { kind: 'name'; mark: Bookmark; from: string; to: string };

/** A pen-down that is neither writing nor erasing: the lasso and space tools. */
interface Aux {
	kind: 'lasso' | 'move' | 'resize' | 'rotate' | 'space';
	/** Where it began, mm */
	x0: number;
	y0: number;
	/** The lasso's loop, mm, and the same line as it is drawn on screen */
	loop: number[];
	trail: string;
	left: number;
	top: number;
	/** The change so far: a slide in mm, a scale, or a turn in radians, clockwise */
	dx: number;
	dy: number;
	scale: number;
	turn: number;
	/** Space tool: what lies below the pen, and how far up it can come before it meets what is above */
	strokes: Stroke[];
	cards: Card[];
	marks: Bookmark[];
	room: number;
	/** Space tool: what sets that limit, mm: the lowest thing above the pen and the highest thing below it. Empty when nothing is below. */
	stops: Box[];
	/** Moving a selection: where the pointer last was in the window, and how hard it is pushing at the top (below 0) or bottom edge of the view */
	cx: number;
	cy: number;
	push: number;
	/** The pointer has left the spot it came down on: until then it may be a tap */
	far: boolean;
}

/** What the lasso holds. Its strokes are lifted off the page into `float` so they can be dragged. */
interface Selection {
	strokes: Stroke[];
	cards: Card[];
	/** Bounds of everything held, mm, and of the ink alone */
	box: Box;
	ink: Box;
	page: number | undefined;
	/** How far the ink has been turned since it was taken hold of, radians, and where its middle would be if it were turned back, mm */
	turned: number;
	home: { x: number; y: number } | null;
}

interface Gesture {
	pointerId: number;
	erase: boolean;
	/** The rubbing is the highlighter's: only highlighting goes, as wide as the highlighter, and writing is left */
	hlOnly?: boolean;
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
	aux?: Aux;
	/** Set when the device's guess leads the pen: x, y in page mm and ms ahead, for each point it gave with the latest event. Empty when it gave none, and then nothing leads. */
	ahead?: number[];
	/** The pen's own samples for this stroke, kept so it can be drawn again with other settings */
	take?: Take;
}

/** How many recent strokes are kept as the pen gave them, for comparing settings. */
const TAKES = 60;

/**
 * The step a device rounds its positions to, worked out from the positions themselves:
 * whether they ever fall between whole css pixels, and how far between. Safari on an
 * iPad gives a pencil's place to the device pixel and no finer.
 */
class Fineness {
	private seen = 0;
	/** The coarsest step every position so far is a multiple of: 1, a half, a quarter, or 0 for none of them */
	private fits = 1;

	/** @param guess the step to assume while only a few positions have been seen: a device pixel */
	constructor(private readonly guess: number) {}

	add(v: number): void {
		this.seen++;
		while (this.fits > 0 && Math.abs(v / this.fits - Math.round(v / this.fits)) > 2e-3) this.fits = this.fits > 0.3 ? this.fits / 2 : 0;
	}

	/** The step in css px, or 0 if positions are finer than a quarter of one. */
	get step(): number {
		// A few whole numbers in a row do not yet say the device cannot do halves.
		return this.seen < 48 ? Math.min(this.fits, this.guess) : this.fits;
	}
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
	/** The limit it is pressed against, as last announced */
	edge: string;
	/** Two fingers that have only slid the page so far: no zoom until they spread or close in earnest. */
	sliding: boolean;
}

/** A contact wider than this (css px radius) is a resting hand, not a fingertip. */
const PALM_RADIUS = 38;
/** How near the top or bottom of the view, css px, a held selection starts to pull the page along */
const EDGE = 64;
/** Longest predicted tip, mm. Keeps a flick from throwing ink across the page. */
const MAX_LEAD_MM = 4;
/** Side of the squares the page is backed up in while a stroke crosses it, device px */
const CELL = 256;
/** How far the handle that turns a selection stands off from it, css px (the style sheet says the same) */
const ARM = 30;
/** How far a pointer may wander from where it came down and still be a tap, css px */
const TAP_SLOP = 6;
/** Two taps this close together are a double tap, ms */
const DOUBLE_TAP = 450;
/** Taps of a finger this close together, ms and css px, are one after another: three dim the screen */
const TAP_GAP = 400;
const TAP_REACH = 44;
const NO_SHIFT: readonly [number, number] = [0, 0];
const NO_ZOOMS = { pinch: false, keep: false };
/** How far two fingers may spread or close, as a share of their spread (natural log), and still only be sliding the page. A guess. */
const SLIDE_SLACK = 0.08;
/** Paper kept around lifted ink so its antialiased edge is not clipped, mm */
const FLOAT_PAD = 0.5;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Where a card's corner goes when its middle is carried `turn` radians round (cx, cy), mm. The card itself stays upright. */
function turned(c: Card, cx: number, cy: number, turn: number): [number, number] {
	const h = cardHeight(c);
	const mx = c.x + c.w / 2 - cx;
	const my = c.y + h / 2 - cy;
	return [cx + mx * Math.cos(turn) - my * Math.sin(turn) - c.w / 2, cy + mx * Math.sin(turn) + my * Math.cos(turn) - h / 2];
}

export class Surface {
	readonly root: HTMLElement;
	readonly layout = new PageLayout();
	notebook: Notebook = emptyNotebook(DEFAULT_PAGE);
	/** Pinch (or ctrl-scroll) zooms the page: the toolbar's switch, used where the settings do not have two fingers always zoom. */
	pinch = false;
	/** The page's width as last laid out, css px: what a narrower pane keeps to. 0 before the first layout. */
	private wantW = 0;
	/** Which way up the screen was at the last layout */
	private turned = '';
	/** Has the page been given its first size in a pane? */
	private sized = false;

	private readonly scroller: HTMLElement;
	private readonly column: HTMLElement;
	private readonly frames: HTMLElement;
	private readonly cursor: HTMLElement;
	private readonly dot: HTMLElement;
	private readonly frame: HTMLElement;
	private readonly arm: HTMLElement;
	private readonly band: HTMLElement;
	/** Rings round the two things that keep a gap from closing further */
	private readonly stops: HTMLElement[];
	private readonly lasso: SVGPathElement;
	private readonly actions: HTMLElement;
	private readonly toastEl: HTMLElement;
	private readonly cards: CardLayer;
	private readonly marks: BookmarkLayer;
	private readonly toolbar: Toolbar;
	/** The cover over the whole window while the screen is dimmed */
	private dimmer: HTMLElement | null = null;
	private readonly win: Window;
	private readonly observer: ResizeObserver;
	private hud: Hud | null = null;
	private overview: Overview | null = null;
	private closeInfo: (() => void) | null = null;
	/** The last strokes written, as the pen gave them */
	private takes: Take[] = [];
	/** How finely each kind of pointer reports where it is */
	private fineness = new Map<string, Fineness>();
	/** Which way the pencil's barrel leans, steadied: a unit vector on the screen, and when it was last told */
	private lean: { x: number; y: number; at: number } | null = null;
	/** How the pencil was last held while it was on the page: what the line is moved by, if it is set to move with the lean */
	private readonly hold = new Hold();
	/** When the page under a hovering pencil was last looked over, ms */
	private readiedAt = 0;
	/** Squares of the page copied ahead of a stroke, by the key a stroke would file them under */
	private kept = new Map<number, Kept>();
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
	/** Where the view was the last time it was seen to move, mm down the notebook: its place once it is hidden or taken out of the page */
	private place = 0;
	/** Painter sub-step, mm */
	private step = 0.1;
	private undoStack: Step[][] = [];
	private redoStack: Step[][] = [];
	private gesture: Gesture | null = null;
	private live: LiveZoom | null = null;
	private liveTimer = 0;
	private lastPen = -1e9;
	private syncQueued = false;
	private restTimer = 0;
	/** Per picture card, the patches of page under its pictures, where the paper is left without ruling */
	private plain = new Map<Card, Box[]>();
	private inkQueued = false;
	private paneWidth = 0;
	/** The browser tags a pencil's touches, so native finger scrolling can stay on */
	private readonly tagsStylus: boolean;
	private pan: { id: number; x: number; y: number } | null = null;
	/** The frame request that is carrying the page along under a held selection, and when it last ran */
	private carrying = 0;
	private carried = 0;
	/** A finger that has just come down and may turn out to be a tap */
	private tap: { id: number; x: number; y: number; t: number } | null = null;
	private sel: Selection | null = null;
	/** When the arm that turns a selection was last tapped, ms; long ago if the last thing done to it was not a tap */
	private armTap = -1e9;
	/** The quick taps of a finger so far: how many, and where and when the last one was. Two or three dim the screen, if the settings ask. */
	private taps = { n: 0, x: 0, y: 0, t: -1e9 };
	/** Strokes lifted off the page by the lasso: the tiles leave them out */
	private readonly floating = new Set<Stroke>();
	private float: HTMLCanvasElement | null = null;
	/** Page area waiting to be repainted after edits */
	private dirty: Box = emptyBox();
	private toastTimer = 0;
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
		this.frame = el(this.column, 'div', 'foolscap-selection');
		el(this.frame, 'div', 'foolscap-selection-handle');
		this.arm = el(this.frame, 'div', 'foolscap-selection-arm');
		host.icon(el(this.arm, 'div', 'foolscap-selection-turn'), 'rotate-cw');
		this.band = el(this.column, 'div', 'foolscap-space-band');
		el(this.band, 'span');
		this.stops = [el(this.column, 'div', 'foolscap-space-stop'), el(this.column, 'div', 'foolscap-space-stop')];
		const svg = parent.ownerDocument.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', 'foolscap-lasso');
		this.lasso = parent.ownerDocument.createElementNS(SVG_NS, 'path');
		svg.appendChild(this.lasso);
		this.root.appendChild(svg);
		this.actions = el(this.root, 'div', 'foolscap-actions');
		this.toastEl = el(this.root, 'div', 'foolscap-toast');
		this.cards = new CardLayer(
			this.column,
			(node, md) => host.renderCard(node, md),
			(card) => this.cardResized(card),
		);
		this.marks = new BookmarkLayer(this.root, this.column, {
			icon: (node, name) => host.icon(node, name),
			toCss: (y) => this.layout.toCss(y),
			toDoc: (css) => clamp(this.layout.toDocNear(css), 0, this.bands * BAND_H),
			grabs: (e) => this.grabsBookmark(e),
			moved: (mark, y) => {
				const to = Math.round(y * Q) / Q;
				if (to !== mark.y) this.commit([{ kind: 'slide', mark, from: mark.y, to }]);
				else this.marks.sync(this.notebook.bookmarks);
			},
			tint: (mark, color) => {
				if (color !== mark.color) this.commit([{ kind: 'tint', mark, from: mark.color, to: color }]);
				// The next new bookmark comes in the colour last picked.
				if (host.tools.bookmark !== color) {
					host.tools.bookmark = color;
					host.toolsChanged();
				}
			},
			...(host.bookmarkLink ? { link: (mark: Bookmark) => this.copyBookmarkLink(mark) } : {}),
			rename: (mark, raw) => this.renameBookmark(mark, raw),
			reveal: (mark, top, bottom) => this.revealBookmark(mark, top, bottom),
			remove: (mark) => this.commit([{ kind: 'mark', add: false, mark, index: this.notebook.bookmarks.indexOf(mark) }]),
		});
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
		this.dropSelection();
		this.dirty = emptyBox();
		this.plain = new Map();
		this.notebook = notebook;
		this.undoStack = [];
		this.redoStack = [];
		this.bands = BANDS_PER_PAGE;
		this.scroller.scrollTop = 0;
		this.place = 0;
		this.pendingScroll = null;
		this.openSize(this.scroller.clientWidth);
		this.rebuild();
		this.inkVisible();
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
		if (tools.tool !== 'select') this.deselect();
		if (tools.tool === 'eraser') this.eraseInstead();
		// Two fingers no longer zoom and the button is off: a page left zoomed would have no way back.
		if (!this.pinches && !this.zooms.keep && this.zoom !== 1 && this.paneWidth) this.fitWidth();
		this.root.dataset.tool = tools.tool;
		this.root.dataset.edge = this.notebook.page.edge;
		this.toolbar.refresh();
		this.clearTabs();
		this.showActions();
		this.cursor.classList.remove('is-visible');
		this.dot.classList.remove('is-visible');

		const wantHud = this.host.diagnostics();
		if (wantHud && !this.hud) {
			this.hud = new Hud(
				this.root,
				() => `${tools.lead} ms${tools.lead > 0 && tools.leadFrom === 'device' ? ' device' : ''}`,
				() => {
					const step = this.fineness.get('pen')?.step ?? 0;
					const grain = tools.settle && step > 0 ? `, steps of ${(step / this.layout.sx).toFixed(2)} mm ironed out` : '';
					return `${tools.pens[tools.pen].motionSmoothing}${tools.adaptive ? ' eased' : ''}${tools.settle ? ` untrailed${grain}${tools.tail === 'long' ? '' : `, ${tools.tail} tail`}` : ''}`;
				},
			);
		} else if (!wantHud && this.hud) {
			this.hud.destroy();
			this.hud = null;
		}

		if (tools.overview && !this.overview) {
			this.root.classList.add('has-overview');
			this.overview = new Overview(this.root, {
				scroller: this.scroller,
				strokes: () => this.notebook.strokes,
				cards: () => this.notebook.cards,
				bookmarks: () => this.notebook.bookmarks,
				look: () => this.look,
				paged: () => this.layout.paged,
				extent: () => this.bands * BAND_H,
				viewHeight: () => this.scroller.clientHeight / this.layout.sy,
				viewTop: () => this.layout.toDocNear(this.scroller.scrollTop),
				contentEnd: () => this.notebook.bookmarks.reduce((b, m) => Math.max(b, m.y), contentBottom(this.notebook)),
				scrollTo: (mm) => {
					this.scroller.scrollTop = this.layout.toCss(mm);
				},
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
		if (next !== this.look) {
			this.rebuild();
			this.inkVisible();
		}
	}

	/** Allow or forbid zooming. Turning it off goes back to the whole page width. */
	setPinch(on: boolean): void {
		this.pinch = on;
		if (!on) this.fitWidth();
		this.toolbar.refresh();
	}

	/** Show the whole width of the page. */
	fitWidth(): void {
		if (this.zoom === 1) return;
		const r = this.scroller.getBoundingClientRect();
		this.zoomTo(1, r.left + r.width / 2, r.top + r.height / 3);
		this.toolbar.refresh();
	}

	/** What the settings say of zooming. */
	get zooms(): { pinch: boolean; keep: boolean } {
		return this.host.zoom?.() ?? NO_ZOOMS;
	}

	/** Do two fingers zoom the page just now? */
	private get pinches(): boolean {
		return this.pinch || this.zooms.pinch;
	}

	/** Which way up the screen is, as far as the browser says: a turn of the screen is not a narrower pane. */
	private turn(): string {
		// An iPad older than iPadOS 16.4 does not say; there a turn counts as a change of width.
		const angle = this.win.screen?.orientation?.angle ?? 0;
		return String(Math.abs(angle) % 180);
	}

	/** Explain a pen setting, with a demonstration. */
	showInfo(key: InfoKey): void {
		this.closeInfo?.();
		this.closeInfo = openInfo(this.root, this.host, key);
	}

	/** Set where the line goes relative to the pencil's tip, with a square to try it in. */
	showTip(): void {
		this.closeInfo?.();
		this.toolbar.closePopover();
		this.closeInfo = openTip(this.root, this.host, this.layout.sx, this.look.dark);
	}

	/** Draw the last thing written again, with each way of steadying it, to compare. */
	showCompare(): void {
		this.closeInfo?.();
		this.toolbar.closePopover();
		this.closeInfo = openCompare(this.root, this.host, this.takes);
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	undo(): void {
		this.deselect();
		const op = this.undoStack.pop();
		if (!op) return;
		for (let i = op.length - 1; i >= 0; i--) this.apply(op[i] as Step, true);
		this.redoStack.push(op);
		this.afterEdit();
	}

	redo(): void {
		this.deselect();
		const op = this.redoStack.pop();
		if (!op) return;
		for (const step of op) this.apply(step, false);
		this.undoStack.push(op);
		this.afterEdit();
	}

	/** Where the top of the viewport is, in mm down the notebook. */
	get scrollY(): number {
		// Before the first layout the place is the one waiting to be put back, not the top.
		if (!this.paneWidth) return this.pendingScroll ?? 0;
		// Out of the page (its tab is being closed) or hidden, the view has no place of its own to read: it reads as the top.
		// The place it was last seen at stands.
		return this.scroller.clientHeight ? this.anchor() : this.place;
	}

	set scrollY(mm: number) {
		// Before the pane has a size there is nothing to scroll; keep it for the first layout.
		if (!this.paneWidth) this.pendingScroll = mm;
		else this.restore(mm);
	}

	/** How far the page is zoomed in: 1 is the whole width. */
	get zoomLevel(): number {
		return this.zoom;
	}

	/** True while the pen is on the page. Saving waits for this to clear. */
	get busy(): boolean {
		return this.gesture !== null;
	}

	/** Is the pen on the page, over it, or only just gone? Work that would hold up ink should wait. */
	get penNear(): boolean {
		return this.gesture !== null || performance.now() - this.lastPen < 4000;
	}

	destroy(): void {
		this.destroyed = true;
		this.win.clearTimeout(this.liveTimer);
		this.win.clearTimeout(this.toastTimer);
		this.observer.disconnect();
		this.undim();
		this.cards.destroy();
		this.marks.destroy();
		this.hud?.destroy();
		this.overview?.destroy();
		this.closeInfo?.();
		this.toolbar.destroy();
		for (const t of this.tiles.values()) this.release(t);
		this.root.remove();
	}

	// ---------------------------------------------------------------- layout

	private relayout(): void {
		timed('laying out the page', () => this.layoutNow());
		this.roundCorners();
	}

	/**
	 * The mark round the edge of the page follows the corners of the screen, where the screen has
	 * round ones and a corner of the view lies in one: each corner of the view that is at a corner
	 * of the window is given the screen's radius, and the others stay square.
	 */
	private roundCorners(): void {
		const radius = this.host.corner?.() ?? 0;
		const r = this.root.getBoundingClientRect();
		const near = (a: number, b: number) => Math.abs(a - b) < 3;
		const left = near(r.left, 0);
		const right = near(r.right, this.win.innerWidth);
		const top = near(r.top, 0);
		const bottom = near(r.bottom, this.win.innerHeight);
		const set = (name: string, on: boolean) => this.root.style.setProperty(`--foolscap-corner-${name}`, `${radius > 0 && on ? radius : 0}px`);
		set('tl', top && left);
		set('tr', top && right);
		set('br', bottom && right);
		set('bl', bottom && left);
	}

	private layoutNow(): void {
		// The overview's width goes by the pane's, and the page has what is left.
		const pane = this.root.clientWidth;
		if (pane) this.root.style.setProperty('--foolscap-overview', `${overviewWidth(pane)}px`);
		const w = this.scroller.clientWidth;
		const dpr = this.win.devicePixelRatio || 1;
		if (!w || (w === this.paneWidth && dpr === this.rawDpr)) {
			this.syncTiles();
			return;
		}
		const anchor = this.paneWidth ? this.anchor() : (this.pendingScroll ?? 0);
		this.pendingScroll = null;
		this.keepSize(w);
		this.rebuild();
		this.restore(anchor);
	}

	/**
	 * The pane has a new width. Where the settings ask, the writing keeps its size: a narrower
	 * pane shows part of the page, to be slid across, and a pane wide enough shows it whole
	 * again. A notebook newly opened starts at the width the page last stood whole on this
	 * device. Turning the screen is left as it was: the page keeps its zoom, not its width.
	 */
	private keepSize(w: number): void {
		if (!this.sized) {
			this.openSize(w);
			return;
		}
		const turn = this.turn();
		const turnedNow = turn !== this.turned;
		this.turned = turn;
		if (!this.zooms.keep || turnedNow || !this.wantW) return;
		this.zoom = zoomForWidth(this.wantW, w, this.notebook.page.layout === 'pages');
	}

	/** The first time the page is laid out in a pane: start at the width it last stood whole on this device, if this pane is narrower. */
	private openSize(w: number): void {
		if (this.sized || !w) return;
		this.sized = true;
		this.turned = this.turn();
		if (!this.zooms.keep) return;
		const want = this.host.wholeWidth?.get(this.turned) ?? 0;
		if (want > 0) this.zoom = zoomForWidth(want, w, this.notebook.page.layout === 'pages');
	}

	/** Throw away every tile and lay the notebook out again for the current pane, zoom, paper and theme. */
	private rebuild(): void {
		if (this.destroyed) return;
		this.endGesture('cut');
		this.root.dataset.edge = this.notebook.page.edge;
		this.roundCorners();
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
		if (w) {
			this.wantW = L.width;
			const whole = this.host.wholeWidth;
			if (whole && L.zoom === 1 && this.zooms.keep && whole.get(this.turned) !== L.width) whole.set(this.turned, L.width);
		}
		this.bands = Math.max(this.bands, this.inkBands());
		this.sizeColumn();
		this.syncTiles();
		this.cards.sync(this.notebook.cards, L.sx, (y) => L.toCss(y), ...this.seenMm());
		this.marks.sync(this.notebook.bookmarks);
		this.clearTabs();
		this.refloat();
		this.toolbar.refresh();
		this.overview?.invalidate(true);
	}

	/** Bands needed to hold the ink there is */
	private inkBands(): number {
		// A bookmark below the last of the writing still needs paper to sit on.
		const bottom = this.notebook.bookmarks.reduce((b, m) => Math.max(b, m.y), contentBottom(this.notebook));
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

	/** The stretch of the notebook in the view, mm from its top. */
	private seenMm(): [number, number] {
		const sc = this.scroller;
		if (!this.paneWidth) return [0, PAGE_H];
		return [this.layout.toDocNear(sc.scrollTop), this.layout.toDocNear(sc.scrollTop + sc.clientHeight)];
	}

	private syncTiles(): void {
		if (this.destroyed || !this.paneWidth) return;
		this.grow();
		this.cards.view(...this.seenMm());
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
			rev: 0,
		};
		this.tiles.set(tile.key, tile);
		this.paper(tile);
		this.queueInk();
		if (this.gesture) this.gesture.shifted = true;
	}

	private release(t: Tile): void {
		for (const [key, k] of this.kept) {
			if (k.tile !== t) continue;
			this.kept.delete(key);
			if (this.spare.length < 48) this.spare.push(k.cell);
		}
		// Zeroing the size frees the backing store at once instead of waiting on the collector.
		t.canvas.width = t.canvas.height = 0;
		t.canvas.remove();
	}

	// ---------------------------------------------------------------- painting

	private paper(t: Tile): void {
		t.rev++;
		// Ruling restarts at the top of every sheet.
		const sheetY = this.layout.paged ? t.y0 % PAGE_H : t.y0;
		t.ctx.setTransform(1, 0, 0, 1, 0, 0);
		paintPaper(t.ctx, t.canvas.width, t.canvas.height, t.x0, sheetY, t.kx, t.ky, this.notebook.page, this.look);
		if (!this.plain.size) return;
		// Under a picture the paper is left plain. The picture lets the page show through, so that ink
		// written on it shows; ruled lines showing through it as well would run across the picture.
		this.aim(t);
		t.ctx.fillStyle = this.look.fill;
		const L = this.layout;
		for (const boxes of this.plain.values()) {
			for (const b of boxes) {
				if (b.maxX < t.x0 || b.minX > t.x0 + L.tw || b.maxY < t.y0 || b.minY > t.y0 + L.th) continue;
				t.ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
			}
		}
		t.ctx.setTransform(1, 0, 0, 1, 0, 0);
	}

	/**
	 * Bring the plain patches of paper in line with where the pictures are now, and repaint
	 * wherever that changed: where a picture was, the ruling comes back; where one is, it goes.
	 */
	private syncPictures(): void {
		const next = new Map<Card, Box[]>();
		for (const c of this.notebook.cards) {
			const boxes = this.cards.pictures(c);
			if (boxes.length) next.set(c, boxes);
		}
		const changed: Box[] = [];
		const same = (a: Box[] | undefined, b: Box[] | undefined): boolean => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
		for (const [c, boxes] of this.plain) if (!same(boxes, next.get(c))) changed.push(...boxes);
		for (const [c, boxes] of next) if (!same(boxes, this.plain.get(c))) changed.push(...boxes);
		this.plain = next;
		for (const b of changed) this.repaint(b);
	}

	/** Point a tile's context at page millimetres. */
	private aim(t: Tile): void {
		// Everything drawn on a tile in page millimetres comes through here.
		t.rev++;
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
		const lifted = this.floating.size > 0;
		for (const s of this.notebook.strokes) {
			const b = s.box;
			if (b.maxY < box.minY || b.minY > box.maxY || b.maxX < box.minX || b.minX > box.maxX) continue;
			if (lifted && this.floating.has(s)) continue;
			ctx.globalCompositeOperation = this.blend(s.hl);
			ctx.fillStyle = inkColor(s.color, dark);
			ctx.fill(this.pathOf(s));
		}
		ctx.globalCompositeOperation = 'source-over';
	}

	/** Is any of this tile on screen? */
	private inView(t: Tile): boolean {
		const top = this.layout.rowTop(t.row);
		const sc = this.scroller;
		return top < sc.scrollTop + sc.clientHeight && top + this.layout.tileH > sc.scrollTop;
	}

	/**
	 * Ink the tiles on screen now, before the browser next paints. After the page has been
	 * laid out afresh (a zoom, the overview opening, the pane changing width) every tile is
	 * new and bare; left to the queue, the page would show for a frame or two as blank paper
	 * and the writing would flash back in.
	 */
	private inkVisible(): void {
		if (this.destroyed) return;
		for (const t of this.tiles.values()) if (t.pending && this.inView(t)) this.inkTile(t);
	}

	private inkPending(): void {
		this.inkQueued = false;
		if (this.destroyed) return;
		const started = performance.now();
		// What can be seen first, then the margin above and below.
		const order = Array.from(this.tiles.values()).filter((t) => t.pending);
		order.sort((a, b) => Number(this.inView(b)) - Number(this.inView(a)));
		for (const t of order) {
			// A frame's worth at a time, so a fast scroll through a full notebook stays smooth
			// and a pen that comes down meanwhile is not kept waiting.
			if (performance.now() - started > 8) {
				this.queueInk();
				return;
			}
			this.inkTile(t);
		}
	}

	private inkTile(t: Tile): void {
		t.pending = false;
		timed('drawing the page', () => this.inkStored(t, { minX: t.x0, maxX: t.x0 + this.layout.tw, minY: t.y0, maxY: t.y0 + this.layout.th }));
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
	 * the stretch of the stroke that reaches them is filled as a single outline. Filling
	 * it whole is what keeps the edge clean: separate fills would each antialias the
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
				// The tip rides on the same outline as the ink it continues, so there is no seam where they meet.
				g.sweep.traceIn(path, g.painter.nibs, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad }, tip);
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
					// Copied already, while the pencil hovered, and nothing has touched the tile since.
					const kept = this.kept.get(key);
					const ready = !!kept && kept.tile === t && kept.rev === t.rev;
					if (g.cells.size === 0) this.hud?.began(ready);
					if (kept && ready) {
						this.kept.delete(key);
						g.cells.set(key, kept.cell);
						continue;
					}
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
				if (w > 0 && h > 0) {
					t.rev++;
					t.ctx.drawImage(cell, l - ox, tp - oy, w, h, l, tp, w, h);
				}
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

	/** Make or unmake one change. The page is repainted afterwards, all at once (see `flush`). */
	private apply(step: Step, reverse: boolean): void {
		const nb = this.notebook;
		switch (step.kind) {
			case 'stroke': {
				const strokes = nb.strokes;
				if (step.add !== reverse) {
					strokes.splice(Math.min(step.index, strokes.length), 0, step.stroke);
				} else {
					const at = strokes[step.index] === step.stroke ? step.index : strokes.lastIndexOf(step.stroke);
					if (at >= 0) strokes.splice(at, 1);
				}
				joinBox(this.dirty, step.stroke.box);
				break;
			}
			case 'card': {
				if (step.add !== reverse) nb.cards.splice(Math.min(step.index, nb.cards.length), 0, step.card);
				else {
					const at = nb.cards.indexOf(step.card);
					if (at >= 0) nb.cards.splice(at, 1);
				}
				break;
			}
			case 'move': {
				const dx = reverse ? -step.dx : step.dx;
				const dy = reverse ? -step.dy : step.dy;
				for (const s of step.strokes) {
					joinBox(this.dirty, s.box);
					shiftStroke(s, dx, dy);
					joinBox(this.dirty, s.box);
				}
				for (const c of step.cards) {
					c.x = Math.round(c.x * Q + dx) / Q;
					c.y = Math.round(c.y * Q + dy) / Q;
				}
				for (const m of step.marks ?? []) m.y = Math.round(m.y * Q + dy) / Q;
				break;
			}
			case 'edit':
				Object.assign(step.card, reverse ? step.from : step.to);
				break;
			case 'mark': {
				const marks = nb.bookmarks;
				if (step.add !== reverse) marks.splice(Math.min(Math.max(0, step.index), marks.length), 0, step.mark);
				else {
					const at = marks.indexOf(step.mark);
					if (at >= 0) marks.splice(at, 1);
				}
				break;
			}
			case 'slide':
				step.mark.y = reverse ? step.from : step.to;
				break;
			case 'tint':
				step.mark.color = reverse ? step.from : step.to;
				break;
			case 'name':
				step.mark.id = reverse ? step.from : step.to;
				break;
		}
	}

	/** Make a change and remember it. */
	private perform(steps: Step[], step: Step): void {
		this.apply(step, false);
		steps.push(step);
	}

	/** Make a whole change, as one thing to undo. */
	private commit(steps: Step[]): void {
		if (!steps.length) return;
		for (const step of steps) this.apply(step, false);
		this.record(steps);
	}

	private record(steps: Step[]): void {
		if (!steps.length) return;
		this.undoStack.push(steps);
		this.redoStack = [];
		this.afterEdit();
	}

	/** Repaint whatever edits have touched since the last time. */
	private flush(): void {
		if (boxIsEmpty(this.dirty)) return;
		const box = this.dirty;
		this.dirty = emptyBox();
		this.repaint(box);
	}

	private afterEdit(): void {
		this.flush();
		const need = this.inkBands();
		if (need > this.bands) {
			this.bands = need;
			this.sizeColumn();
		}
		const L = this.layout;
		this.cards.sync(this.notebook.cards, L.sx, (y) => L.toCss(y), ...this.seenMm());
		this.marks.sync(this.notebook.bookmarks);
		this.syncPictures();
		this.toolbar.refresh();
		this.overview?.invalidate();
		this.host.changed();
	}

	/** Rub the eraser from its last position to (x, y), mm. */
	private eraseTo(g: Gesture, x: number, y: number): void {
		const r = g.hlOnly ? this.host.tools.highlighter.size / 2 : this.host.tools.eraser;
		// Step along the path so a quick swipe leaves no gaps between samples.
		const far = Math.hypot(x - g.ex, y - g.ey);
		const n = Math.max(1, Math.ceil(far / (r * 0.5)));
		for (let i = 1; i <= n; i++) this.eraseAt(g, g.ex + ((x - g.ex) * i) / n, g.ey + ((y - g.ey) * i) / n, r);
		g.ex = x;
		g.ey = y;
		this.flush();
	}

	private eraseAt(g: Gesture, x: number, y: number, r: number): void {
		const strokes = this.notebook.strokes;
		// The highlighter taking highlighting off takes only what it goes over, whichever way the eraser is set.
		const precise = g.hlOnly || this.host.tools.eraserMode === 'precise';
		const qx = x * Q;
		const qy = y * Q;
		for (let i = strokes.length - 1; i >= 0; i--) {
			const s = strokes[i];
			if (!s || (g.hlOnly && !s.hl)) continue;
			const b = s.box;
			if (x < b.minX - r || x > b.maxX + r || y < b.minY - r || y > b.maxY + r) continue;
			if (precise) {
				// Only what is under the eraser goes: the stroke is cut and its other parts stay.
				const pieces = cut(s.pts, qx, qy, r * Q);
				if (!pieces) continue;
				this.perform(g.steps, { kind: 'stroke', add: false, stroke: s, index: i });
				pieces.forEach((pts, k) => {
					const piece: Stroke = { color: s.color, aspect: s.aspect, angle: s.angle, pts, box: boxOf(pts) };
					if (s.hl) piece.hl = true;
					this.perform(g.steps, { kind: 'stroke', add: true, stroke: piece, index: i + k });
				});
			} else if (touches(s.pts, qx, qy, r * Q)) {
				this.perform(g.steps, { kind: 'stroke', add: false, stroke: s, index: i });
			}
		}
	}

	/**
	 * The eraser was chosen while the pen was down and writing: a squeeze that took a moment
	 * to arrive, and a hand that had already begun to rub. The pen stops writing there and
	 * erases from here on, without having to be lifted. What it wrote since it came down was
	 * meant as rubbing, so that stroke is taken off the page and the eraser is run over where
	 * it went. Nothing is lost by it: the stroke is kept as a step of its own, so undoing once
	 * brings back what was rubbed out and the stroke with it, and once more takes the stroke away.
	 */
	private eraseInstead(): void {
		const was = this.gesture;
		if (!was || was.erase || was.aux || !was.shaper) return;
		const strokes = this.notebook.strokes;
		const before = strokes.length;
		this.endGesture('finish');
		const g: Gesture = {
			pointerId: was.pointerId,
			erase: true,
			left: was.left,
			top: was.top,
			stale: true,
			page: was.page,
			box: emptyBox(),
			color: '',
			nib: { aspect: 1, angle: 0 },
			highlight: false,
			steps: [],
			ex: was.shaper.rawX,
			ey: was.shaper.rawY,
			tip: null,
			cells: new Map(),
			shifted: false,
		};
		this.gesture = g;
		const stroke = strokes.length > before ? strokes[strokes.length - 1] : undefined;
		if (!stroke) return;
		this.perform(g.steps, { kind: 'stroke', add: false, stroke, index: strokes.length - 1 });
		// Along the line it drew, at the spacing the eraser itself steps at.
		const pts = stroke.pts;
		const gap = this.host.tools.eraser * 0.5;
		g.ex = (pts[0] as number) / Q;
		g.ey = (pts[1] as number) / Q;
		const r = this.host.tools.eraser;
		this.eraseAt(g, g.ex, g.ey, r);
		for (let i = 3; i + 2 < pts.length; i += 3) {
			const x = (pts[i] as number) / Q;
			const y = (pts[i + 1] as number) / Q;
			if (i + 5 < pts.length && Math.hypot(x - g.ex, y - g.ey) < gap) continue;
			this.eraseAt(g, x, y, r);
			g.ex = x;
			g.ey = y;
		}
		this.flush();
	}

	// ---------------------------------------------------------------- input

	/**
	 * How far from the reported tip the line is to go, css px (experimental, see ink/tip.ts).
	 * Nothing, and no work, unless it has been set; and only ever for a pencil.
	 */
	private tipShift(e: PointerEvent): readonly [number, number] {
		const tip = this.host.tools.tip;
		if (e.pointerType !== 'pen' || (!tip.x && !tip.y && !tip.lean)) return NO_SHIFT;
		// A hovering pencil does not say how it is held, or says upright: only one on the glass is believed.
		if (tip.lean && (e.pressure > 0 || (e.buttons & 1) !== 0)) {
			const held = holdOf(e);
			if (held) this.hold.take(held[0], held[1], e.timeStamp);
		}
		return tipOffset(tip, this.hold);
	}

	private measure(g: Gesture): void {
		const c = this.column.getBoundingClientRect();
		g.left = c.left;
		g.top = c.top;
		g.stale = false;
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (e.pointerType === 'pen') {
			this.lastPen = performance.now();
			arrived(e.timeStamp, this.lastPen, true);
		}
		if (this.gesture || this.live) return;
		if (e.pointerType === 'touch') {
			if (!this.tagsStylus && e.isPrimary) this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
			// A fingertip, not a resting hand, and not while the pen is at work.
			const finger = e.isPrimary && Math.max(e.width, e.height) < PALM_RADIUS * 2 && performance.now() - this.lastPen > 400;
			this.tap = finger ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null;
			// A fingertip on what the lasso holds moves it, as the pen would. Anywhere else it scrolls.
			if (!finger || !this.overSelection(e.clientX, e.clientY)) return;
			this.tap = null;
			this.pan = null;
		}
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		// With a mouse every click is the pen; holding ctrl or cmd follows a link in a card instead.
		if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey) && this.follow(e.clientX, e.clientY, true)) return;
		// The scroller itself is the gutter beside the page and the scrollbar.
		if (e.target === this.scroller) return;
		this.toolbar.closePopover();
		this.dot.classList.remove('is-visible');

		const tools = this.host.tools;
		const g: Gesture = {
			pointerId: e.pointerId,
			// A stylus that reports its eraser end erases whatever the toolbar says.
			erase: tools.tool === 'eraser' || (e.buttons & 32) !== 0 || this.unhighlighting,
			hlOnly: tools.tool !== 'eraser' && (e.buttons & 32) === 0 && this.unhighlighting,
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
		// The lasso and the space tool go by where the pencil says it is.
		const [ox, oy] = !g.erase && (tools.tool === 'select' || tools.tool === 'space') ? NO_SHIFT : this.tipShift(e);
		const y = L.toDoc(e.clientY + oy - g.top);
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
			g.ex = (e.clientX + ox - g.left) / L.sx;
			g.ey = y;
		} else if (tools.tool === 'select' || tools.tool === 'space') {
			this.auxStart(g, clamp((e.clientX - g.left) / L.sx, 0, PAGE_W), y);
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
			this.leaning(e);
			g.nib = { aspect: pen.aspect, angle: this.nibAngle(pen) };
			// The pointer's rounding, as a length on the page at this zoom.
			const fine = this.fine(e.pointerType);
			fine.add(e.clientX);
			fine.add(e.clientY);
			const grain = fine.step / L.sx;
			g.shaper = new Shaper(pen, state, state.size, e.pointerType === 'pen', { adaptive: tools.adaptive, settle: tools.settle, grain, wait: TAIL_WAIT[tools.tail] });
			g.take = { pen: tools.pen, size: state.size, color: tools.color, angle: g.nib.angle, force: e.pointerType === 'pen', grain, s: [] };
		}
		if (g.shaper) {
			g.painter = new StrokePainter(this.step);
			g.sweep = new Sweep(g.nib);
		}
		this.feed(g, e, [e]);
	};

	private readonly onMove = (e: PointerEvent): void => {
		if (e.pointerType === 'pen') {
			this.lastPen = performance.now();
			// A hovering pencil already shows how finely this device places it.
			const fine = this.fine('pen');
			fine.add(e.clientX);
			fine.add(e.clientY);
		}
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
		const tap = this.tap;
		if (tap && e.pointerId === tap.id) {
			this.tap = null;
			const quick = performance.now() - tap.t < 400 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10;
			if (e.type === 'pointerup' && quick && !this.gesture) {
				if (this.thirdTap(e.clientX, e.clientY)) this.dim();
				else this.follow(e.clientX, e.clientY, false);
			} else this.taps.n = 0;
		}
		const g = this.gesture;
		if (!g || e.pointerId !== g.pointerId) return;
		if (e.pointerType === 'pen') this.lastPen = performance.now();
		// A stroke the system interrupts keeps its ink; a lasso, move or space drag is called off.
		this.endGesture(e.type === 'pointercancel' && g.aux ? 'cut' : 'finish');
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
		if (this.scroller.clientHeight) this.place = this.anchor();
		this.tap = null;
		this.dot.classList.remove('is-visible');
		this.placeActions();
		if (this.syncQueued) return;
		this.syncQueued = true;
		this.win.requestAnimationFrame(() => {
			this.syncQueued = false;
			this.syncTiles();
			this.overview?.sync();
		});
		// Tell the host once the page has come to rest, so it can remember the place.
		if (this.host.scrolled) {
			this.win.clearTimeout(this.restTimer);
			this.restTimer = this.win.setTimeout(() => {
				if (!this.destroyed) this.host.scrolled?.();
			}, 600);
		}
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
			else if (this.hud) {
				this.hud.position('touch', t.clientX, t.clientY);
				if (e.type === 'touchmove') this.hud.age('touch', performance.now() - e.timeStamp);
			}
			if (Math.max(t.radiusX || 0, t.radiusY || 0) >= PALM_RADIUS) palm = true;
		}
		if (stylus) {
			if (e.cancelable) e.preventDefault();
			// Keep the app's own swipe gestures (sidebars) from reading a pen stroke.
			e.stopPropagation();
			return;
		}
		if (e.type !== 'touchstart' || !e.cancelable) return;
		// A finger landing on the selection is about to move it: the page must not scroll under it.
		const first = touches[0];
		if (!palm && e.touches.length === 1 && first && this.overSelection(first.clientX, first.clientY)) {
			e.preventDefault();
			return;
		}
		const penBusy = this.gesture !== null || performance.now() - this.lastPen < 150;
		if (penBusy || palm) {
			e.preventDefault();
			return;
		}
		if (this.pinches && e.touches.length === 2) {
			// Two fingers with zoom allowed: take the gesture from the browser.
			e.preventDefault();
			this.pinchStart(e);
		}
	};

	private readonly onWheel = (e: WheelEvent): void => {
		// A trackpad pinch arrives as a wheel event with ctrl held.
		if (!this.pinches || !e.ctrlKey) return;
		e.preventDefault();
		if (!this.live) this.zoomStart(e.clientX, e.clientY, 0);
		const z = this.live;
		if (!z) return;
		z.cx = e.clientX;
		z.cy = e.clientY;
		this.zoomAim(z, z.to * Math.exp(-e.deltaY * 0.01));
		this.zoomPreview();
		this.win.clearTimeout(this.liveTimer);
		this.liveTimer = this.win.setTimeout(() => this.zoomCommit(), 180);
	};

	/** Take in a batch of samples for the gesture in progress. */
	private feed(g: Gesture, parent: PointerEvent, samples: readonly PointerEvent[]): void {
		const started = performance.now();
		// How long has the oldest of these samples been waiting to get here?
		if (parent.pointerType === 'pen') arrived((samples[0] ?? parent).timeStamp, started, false);
		if (g.stale) this.measure(g);
		const L = this.layout;
		const [ox, oy] = g.aux ? NO_SHIFT : this.tipShift(parent);

		if (g.aux) {
			this.auxMove(g, g.aux, parent);
		} else if (g.erase) {
			for (const s of samples) {
				const y = L.toDoc(s.clientY + oy - g.top, g.page);
				if (y !== null) this.eraseTo(g, (s.clientX + ox - g.left) / L.sx, y);
			}
			this.showCursor(parent.clientX + ox, parent.clientY + oy);
		} else if (g.shaper && g.painter) {
			const before = g.painter.count;
			const out = g.shaper.out;
			const fine = this.fine(parent.pointerType);
			for (const s of samples) {
				const x = clamp((s.clientX + ox - g.left) / L.sx, 0, PAGE_W);
				const y = L.toDoc(s.clientY + oy - g.top, g.page) ?? 0;
				// Some browsers report a pressed pen at zero force for its first sample.
				const p = g.highlight ? 1 : s.pressure > 0 ? s.pressure : 0.02;
				// A batch of samples handed over a second time: nothing in it is new.
				if (g.shaper.old(x, y, s.timeStamp)) {
					this.hud?.again();
					continue;
				}
				g.take?.s.push(x, y, p, s.timeStamp);
				fine.add(s.clientX);
				fine.add(s.clientY);
				// Usually one point or none; a line that settles can release several at once.
				const added = g.shaper.push(x, y, p, s.timeStamp);
				for (let k = out.length - 3 * added; k < out.length; k += 3) {
					g.painter.add((out[k] as number) / Q, (out[k + 1] as number) / Q, (out[k + 2] as number) / Q);
				}
			}
			// The device's guess at what comes next, if that is what leads the pen.
			g.ahead = undefined;
			const tools = this.host.tools;
			const offers = typeof (parent as PointerEvent & { getPredictedEvents?: unknown }).getPredictedEvents === 'function';
			const device = offers && tools.lead > 0 && tools.leadFrom === 'device';
			const guess = device || (offers && this.hud) ? (parent as PointerEvent & { getPredictedEvents: () => PointerEvent[] }).getPredictedEvents() : undefined;
			if (device) g.ahead = [];
			if (guess?.length) {
				const from = (samples[samples.length - 1] ?? parent).timeStamp;
				// Some browsers stamp every guess with the time of the event it came with; then all of them are used.
				const timed = (guess[guess.length - 1] as PointerEvent).timeStamp > from;
				if (device) {
					const ahead = g.ahead as number[];
					for (const p of guess) {
						const y = L.toDoc(p.clientY + oy - g.top, g.page);
						const ms = p.timeStamp - from;
						if (y === null || (timed && (!(ms > 0) || ms > tools.lead))) continue;
						ahead.push(clamp((p.clientX + ox - g.left) / L.sx, 0, PAGE_W), y, ms);
					}
				}
				this.hud?.guessed(guess.length, timed ? (guess[guess.length - 1] as PointerEvent).timeStamp - from : null);
			} else if (device) this.hud?.guessed(0, null);
			this.advance(g, before, false);
		}

		this.leaning(parent);
		if (this.hud) {
			this.hud.sample(parent, g.shaper && !g.highlight && this.host.tools.nibTurns && g.nib.aspect <= 0.995 ? g.nib.angle : undefined);
			for (const s of samples) this.hud.position('pointer', s.clientX, s.clientY, s.timeStamp);
			if (parent.pointerType === 'pen') this.hud.age('pointer', started - (samples[samples.length - 1] ?? parent).timeStamp, started - (samples[0] ?? parent).timeStamp);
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
	 * What is drawn beyond the ink: the stretch of line still settling, if the pen is set
	 * to steady without trailing, and then, optionally, where the nib will be a few
	 * milliseconds from now, to hide the delay between the pen and the screen. All of it
	 * is drawn with the ink but is not ink; the next event takes it back and draws again.
	 */
	private predict(g: Gesture): number[] | null {
		const lead = this.host.tools.lead;
		const sh = g.shaper;
		if (!sh || !g.painter) return null;
		const tail = sh.tail;
		if (!(lead > 0)) return tail.length ? this.settling(g.painter, tail).nibs : null;
		if (tail.length) {
			// The tail already runs to the pen; the guess carries on from there.
			const ahead = this.settling(g.painter, tail, false);
			if (g.ahead) this.along(ahead, sh, g.ahead);
			else {
				const dx = sh.vx * lead;
				const dy = sh.vy * lead;
				const far = Math.hypot(dx, dy);
				const k = far > MAX_LEAD_MM ? MAX_LEAD_MM / far : 1;
				if (far >= 0.05) ahead.add(sh.rawX + dx * k, sh.rawY + dy * k, sh.width * 0.9);
			}
			ahead.end();
			return ahead.nibs;
		}
		if (g.ahead) {
			const ahead = g.painter.fork();
			ahead.add(sh.rawX, sh.rawY, sh.width);
			if (this.along(ahead, sh, g.ahead) < 0.05) return null;
			ahead.end();
			return ahead.nibs;
		}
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

	private fine(pointer: string): Fineness {
		let f = this.fineness.get(pointer);
		if (!f) this.fineness.set(pointer, (f = new Fineness(1 / this.dpr)));
		return f;
	}

	/** A painter carried on from the ink through the stretch of line that is still settling. */
	private settling(painter: StrokePainter, tail: readonly number[], end = true): StrokePainter {
		const ahead = painter.fork();
		for (let i = 0; i + 2 < tail.length; i += 3) ahead.add((tail[i] as number) / Q, (tail[i + 1] as number) / Q, (tail[i + 2] as number) / Q);
		if (end) ahead.end();
		return ahead;
	}

	/** Carry a painter on through the device's guess, no further than the longest lead allowed. Returns how far it went, mm. */
	private along(ahead: StrokePainter, sh: Shaper, guess: readonly number[]): number {
		let px = sh.rawX;
		let py = sh.rawY;
		let far = 0;
		for (let i = 0; i + 2 < guess.length; i += 3) {
			const x = guess[i] as number;
			const y = guess[i + 1] as number;
			far += Math.hypot(x - px, y - py);
			if (far > MAX_LEAD_MM) break;
			ahead.add(x, y, sh.width * (1 - 0.1 * ((i / 3 + 1) / (guess.length / 3))));
			px = x;
			py = y;
		}
		return far;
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
		if (g.aux) {
			this.auxEnd(g, g.aux, how === 'finish');
			return;
		}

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
			const added = g.shaper.finish();
			for (let k = out.length - 3 * added; k < out.length; k += 3) {
				g.painter.add((out[k] as number) / Q, (out[k + 1] as number) / Q, (out[k + 2] as number) / Q);
			}
			g.painter.end();
			if (g.take && g.take.s.length) {
				this.takes.push(g.take);
				if (this.takes.length > TAKES) this.takes.shift();
			}
			this.advance(g, before, true);
		}
		for (const cell of g.cells.values()) if (this.spare.length < 48) this.spare.push(cell);
		g.cells.clear();
		if (how === 'discard' || out.length < 3) return;

		const stroke: Stroke = { color: g.color, aspect: g.nib.aspect, angle: g.nib.angle, pts: out, box: boxOf(out) };
		if (g.highlight) stroke.hl = true;
		const index = this.notebook.strokes.length;
		this.notebook.strokes.push(stroke);
		this.undoStack.push([{ kind: 'stroke', add: true, stroke, index }]);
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
			edge: '',
			sliding: spread > 0 && this.zooms.pinch,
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
		const fit = z.to < 1.04;
		// Two fingers that only slid the page have already scrolled it: there is nothing to redraw.
		if (z.sliding) return;
		if (fit && z.from > 1 && z.edge !== 'Fit') this.toast('Fit');
		this.zoomTo(fit ? 1 : z.to, z.cx, z.cy, z.docX, z.docY);
	}

	/** Set the zoom a pinch or scroll is asking for, and say so when it runs into either limit. */
	private zoomAim(z: LiveZoom, want: number): void {
		z.to = clamp(want, 1, ZOOM_MAX);
		const edge = want <= 1 ? 'Fit' : want >= ZOOM_MAX ? `${ZOOM_MAX * 100}%` : '';
		if (edge && edge !== z.edge) this.toast(edge);
		z.edge = edge;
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
		this.inkVisible();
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
		const cx = (a.clientX + b.clientX) / 2;
		const cy = (a.clientY + b.clientY) / 2;
		const spread = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
		if (z.sliding) {
			// Where two fingers always zoom, they are far more often sliding the page, or resting on it.
			// Until they spread or close by more than SLIDE_SLACK the page only scrolls under them.
			if (Math.abs(Math.log(spread / z.spread)) < SLIDE_SLACK) {
				this.scroller.scrollLeft -= cx - z.cx;
				this.scroller.scrollTop -= cy - z.cy;
				z.cx = cx;
				z.cy = cy;
				return;
			}
			// In earnest: the zoom starts from here, with the page as it now lies.
			this.zoomStart(cx, cy, spread);
			if (this.live) this.live.sliding = false;
			return;
		}
		z.cx = cx;
		z.cy = cy;
		this.zoomAim(z, (z.from * spread) / z.spread);
		this.zoomPreview();
	}

	// ---------------------------------------------------------------- lasso and space

	/** Where a pointer is on the page, mm, held to the sheet the gesture began on. */
	private where(g: Gesture, e: { clientX: number; clientY: number }): { x: number; y: number } {
		const L = this.layout;
		return { x: clamp((e.clientX - g.left) / L.sx, 0, PAGE_W), y: L.toDoc(e.clientY - g.top, g.page) ?? g.aux?.y0 ?? 0 };
	}

	private auxStart(g: Gesture, x: number, y: number): void {
		const root = this.root.getBoundingClientRect();
		const aux: Aux = { kind: 'lasso', x0: x, y0: y, loop: [], trail: '', left: root.left, top: root.top, dx: 0, dy: 0, scale: 1, turn: 0, strokes: [], cards: [], marks: [], room: 0, stops: [], cx: 0, cy: 0, push: 0, far: false };
		g.aux = aux;
		if (this.host.tools.tool === 'space') {
			aux.kind = 'space';
			// Everything that starts below the pen moves; it can come up until it meets what is above.
			let above = 0;
			let top = Infinity;
			// The two things that would meet first, kept so they can be pointed out when the gap will close no further.
			const meet: { over: Box | null; under: Box | null } = { over: null, under: null };
			const sort = (box: Box): boolean => {
				if (box.minY >= y) {
					if (box.minY < top) meet.under = box;
					top = Math.min(top, box.minY);
					return true;
				}
				if (box.maxY > above) meet.over = box;
				above = Math.max(above, box.maxY);
				return false;
			};
			for (const s of this.notebook.strokes) if (sort(s.box)) aux.strokes.push(s);
			for (const c of this.notebook.cards) {
				if (sort({ minX: c.x, minY: c.y, maxX: c.x + c.w, maxY: c.y + cardHeight(c) })) aux.cards.push(c);
			}
			// Bookmarks below go along with what they mark; they are never in the way.
			aux.marks = this.notebook.bookmarks.filter((m) => m.y >= y);
			aux.room = top === Infinity ? 0 : Math.max(0, top - above);
			aux.stops = top === Infinity ? [] : [meet.over, meet.under].filter((b): b is Box => b !== null);
			return;
		}
		if (!this.sel) return;
		const grip = this.gripAt(x, y);
		if (grip) aux.kind = grip;
		else this.deselect();
	}

	/**
	 * Where the handle that turns the selection is, mm. It stands off the edge of the frame, as far
	 * round from the top as the ink has been turned since it was taken hold of, so it shows which way
	 * up the ink is; on the opposite side when that would put it off the paper. `ex`, `ey` is where its
	 * arm leaves the frame, and `turn` the way the arm points, radians clockwise from straight up.
	 * Cards do not turn, so cards alone have none.
	 */
	private armAt(sel: Selection): { x: number; y: number; ex: number; ey: number; turn: number } | null {
		if (!sel.strokes.length) return null;
		const b = sel.box;
		const reach = ARM / this.layout.sy;
		const top = sel.page !== undefined ? sel.page * PAGE_H : 0;
		const bottom = sel.page !== undefined ? top + PAGE_H : Infinity;
		const cx = (b.minX + b.maxX) / 2;
		const cy = (b.minY + b.maxY) / 2;
		const at = (turn: number) => {
			const dx = Math.sin(turn);
			const dy = -Math.cos(turn);
			// How far from the middle that way before the frame is met.
			const out = Math.min((b.maxX - cx) / Math.max(1e-9, Math.abs(dx)), (b.maxY - cy) / Math.max(1e-9, Math.abs(dy)));
			return { x: cx + dx * (out + reach), y: cy + dy * (out + reach), ex: cx + dx * out, ey: cy + dy * out, turn };
		};
		const off = (p: { x: number; y: number }) => p.y < top + 1 || p.y > bottom - 1 || p.x < 1 || p.x > PAGE_W - 1;
		const arm = at(sel.turned);
		if (!off(arm)) return arm;
		const other = at(sel.turned + Math.PI);
		return off(other) ? arm : other;
	}

	/** What a pointer landing here, mm, takes hold of: the selection to move it, its corner to resize it, its arm to turn it, or nothing. */
	private gripAt(x: number, y: number): 'move' | 'resize' | 'rotate' | null {
		const sel = this.sel;
		if (!sel) return null;
		const b = sel.box;
		// The handles are a comfortable target whatever the zoom.
		if (Math.hypot(x - b.maxX, y - b.maxY) <= 16 / this.layout.sx) return 'resize';
		const arm = this.armAt(sel);
		if (arm && Math.hypot(x - arm.x, y - arm.y) <= 16 / this.layout.sx) return 'rotate';
		if (x >= b.minX - 1 && x <= b.maxX + 1 && y >= b.minY - 1 && y <= b.maxY + 1) return 'move';
		return null;
	}

	/** Is this place in the window on what the lasso holds? A finger there moves it instead of scrolling. */
	private overSelection(clientX: number, clientY: number): boolean {
		if (!this.sel || this.host.tools.tool !== 'select') return false;
		const c = this.column.getBoundingClientRect();
		const y = this.layout.toDoc(clientY - c.top, this.sel.page);
		return y !== null && this.gripAt((clientX - c.left) / this.layout.sx, y) !== null;
	}

	/**
	 * A selection held near the top or bottom of the view pulls the page along, faster the
	 * nearer the edge, so it can be carried further than one screen.
	 */
	private readonly carry = (now: number): void => {
		this.carrying = 0;
		const g = this.gesture;
		const aux = g?.aux;
		if (!g || !aux || aux.kind !== 'move' || !aux.push) return;
		const dt = Math.min(50, now - this.carried || 16);
		this.carried = now;
		const was = this.scroller.scrollTop;
		this.scroller.scrollTop = was + aux.push * dt;
		if (this.scroller.scrollTop !== was) {
			this.measure(g);
			this.dragTo(g, aux);
		}
		this.carrying = this.win.requestAnimationFrame(this.carry);
	};

	/** Slide the selection to where the pointer last was. */
	private dragTo(g: Gesture, aux: Aux): void {
		const sel = this.sel;
		if (!sel) return;
		const p = this.where(g, { clientX: aux.cx, clientY: aux.cy });
		[aux.dx, aux.dy] = this.heldIn(sel, p.x - aux.x0, p.y - aux.y0);
		this.layoutSelection(aux.dx, aux.dy, 1);
	}

	private auxMove(g: Gesture, aux: Aux, e: PointerEvent): void {
		const p = this.where(g, e);
		const sel = this.sel;
		if (!aux.far && Math.hypot(p.x - aux.x0, p.y - aux.y0) * this.layout.sx > TAP_SLOP) aux.far = true;
		switch (aux.kind) {
			case 'lasso': {
				const n = aux.loop.length;
				if (n && Math.hypot(p.x - (aux.loop[n - 2] as number), p.y - (aux.loop[n - 1] as number)) < 0.3) return;
				aux.loop.push(p.x, p.y);
				aux.trail += `${n ? 'L' : 'M'}${(e.clientX - aux.left).toFixed(1)} ${(e.clientY - aux.top).toFixed(1)}`;
				this.lasso.setAttribute('d', aux.trail);
				break;
			}
			case 'move': {
				if (!sel) return;
				aux.cx = e.clientX;
				aux.cy = e.clientY;
				this.dragTo(g, aux);
				// Within a finger's width of the top or bottom of the view: up to about a screen a second.
				const view = this.scroller.getBoundingClientRect();
				const past = Math.min(0, e.clientY - (view.top + EDGE)) + Math.max(0, e.clientY - (view.bottom - EDGE));
				aux.push = clamp(past / EDGE, -1.5, 1.5) * 0.8;
				if (aux.push && !this.carrying) {
					this.carried = 0;
					this.carrying = this.win.requestAnimationFrame(this.carry);
				}
				break;
			}
			case 'resize': {
				if (!sel) return;
				const b = sel.box;
				const w = Math.max(1, b.maxX - b.minX);
				const h = Math.max(1, b.maxY - b.minY);
				const floor = sel.page !== undefined ? (sel.page + 1) * PAGE_H : Infinity;
				const most = Math.min(8, (PAGE_W - b.minX) / w, (floor - b.minY) / h);
				aux.scale = clamp(Math.max((p.x - b.minX) / w, (p.y - b.minY) / h), Math.min(1, 3 / Math.max(w, h)), Math.max(1, most));
				this.layoutSelection(0, 0, aux.scale);
				break;
			}
			case 'rotate': {
				if (!sel) return;
				const b = sel.box;
				const cx = (b.minX + b.maxX) / 2;
				const cy = (b.minY + b.maxY) / 2;
				// It turns freely and settles nowhere. A pen that has not left the arm has not turned it: that is a tap.
				aux.turn = aux.far ? Math.atan2(p.y - cy, p.x - cx) - Math.atan2(aux.y0 - cy, aux.x0 - cx) : 0;
				this.layoutSelection(0, 0, 1, aux.turn);
				break;
			}
			case 'space': {
				// On ruled paper space comes in whole lines, so writing below stays on its lines.
				const page = this.notebook.page;
				const unit = page.ruling === 'blank' ? 0.01 : page.spacing;
				let dy = Math.round((p.y - aux.y0) / unit) * unit;
				// Asked to close further than it can: say why, by marking what would meet.
				const stopped = -dy > aux.room + 1e-6;
				if (dy < 0) dy = -Math.floor(Math.min(-dy, aux.room) / unit + 1e-6) * unit;
				aux.dy = Math.round(dy * Q) / Q;
				this.showBand(aux, stopped, unit);
				break;
			}
		}
	}

	private auxEnd(g: Gesture, aux: Aux, finish: boolean): void {
		aux.push = 0;
		if (this.carrying) this.win.cancelAnimationFrame(this.carrying);
		this.carrying = 0;
		this.lasso.removeAttribute('d');
		this.band.classList.remove('is-visible');
		for (const stop of this.stops) stop.classList.remove('is-visible');
		switch (aux.kind) {
			case 'lasso': {
				if (!finish) return;
				const loop = aux.loop;
				const box = polyBox(loop);
				const nb = this.notebook;
				if (loop.length < 6 || Math.max(box.maxX - box.minX, box.maxY - box.minY) < 1.5) {
					// A tap: take the one thing under it.
					const card = this.cards.hit(nb.cards, aux.x0, aux.y0);
					if (card) {
						this.select([], [card], g.page);
						return;
					}
					for (let i = nb.strokes.length - 1; i >= 0; i--) {
						const s = nb.strokes[i] as Stroke;
						const b = s.box;
						if (aux.x0 < b.minX - 1.5 || aux.x0 > b.maxX + 1.5 || aux.y0 < b.minY - 1.5 || aux.y0 > b.maxY + 1.5) continue;
						if (touches(s.pts, aux.x0 * Q, aux.y0 * Q, 1.5 * Q)) {
							this.select([s], [], g.page);
							return;
						}
					}
					return;
				}
				// An open bracket takes the lines it stands beside: everything level with it, out to the edge of the page.
				const side = bracketSide(loop, box);
				if (side) {
					const level = (top: number, bottom: number, left: number, right: number): boolean => {
						const y = (top + bottom) / 2;
						return y >= box.minY && y <= box.maxY && (side > 0 ? (left + right) / 2 >= box.minX : (left + right) / 2 <= box.maxX);
					};
					this.select(
						nb.strokes.filter((s) => level(s.box.minY, s.box.maxY, s.box.minX, s.box.maxX)),
						nb.cards.filter((c) => level(c.y, c.y + cardHeight(c), c.x, c.x + c.w)),
						g.page,
					);
					return;
				}
				const strokes = nb.strokes.filter((s) => lassoed(s, loop, box));
				const cards = nb.cards.filter((c) => inside(loop, c.x + c.w / 2, c.y + cardHeight(c) / 2));
				this.select(strokes, cards, g.page);
				return;
			}
			case 'move':
				if (finish) this.moveSelection(aux.dx, aux.dy);
				else this.layoutSelection();
				return;
			case 'resize':
				if (finish) this.scaleSelection(aux.scale);
				else this.layoutSelection();
				return;
			case 'rotate': {
				if (!finish || !aux.far) this.layoutSelection();
				else this.rotateSelection(aux.turn);
				// Two taps on the arm put the ink back the way it was written.
				const now = performance.now();
				const twice = finish && !aux.far && now - this.armTap < DOUBLE_TAP;
				this.armTap = finish && !aux.far && !twice ? now : -1e9;
				if (twice) this.uprightSelection();
				return;
			}
			case 'space': {
				const dy = Math.round(aux.dy * Q);
				if (finish && dy && (aux.strokes.length || aux.cards.length || aux.marks.length)) {
					this.commit([{ kind: 'move', strokes: aux.strokes, cards: aux.cards, marks: aux.marks, dx: 0, dy }]);
				}
			}
		}
	}

	/**
	 * The strip of page a space drag is about to open (or close), and by how much.
	 * `stopped`: the pen is asking for more closing than there is room for. The two things
	 * that would meet are ringed, and the label says so, so it is plain why nothing more happens.
	 */
	private showBand(aux: Aux, stopped: boolean, unit: number): void {
		const L = this.layout;
		const band = this.band;
		const from = Math.min(aux.y0, aux.y0 + aux.dy);
		band.style.top = `${L.toCss(from)}px`;
		band.style.height = `${Math.max(2, Math.abs(aux.dy) * L.sy)}px`;
		band.classList.toggle('is-closing', aux.dy < 0);
		band.classList.add('is-visible');
		const label = band.firstElementChild;
		const by = aux.dy ? `${aux.dy > 0 ? '+' : '−'}${Number(Math.abs(aux.dy).toFixed(1))} mm` : '';
		const moving = aux.strokes.length + aux.cards.length > 0;
		// On ruled paper there may be room, only not a whole line of it.
		const short = unit > 1 && aux.room >= 1 && aux.room < unit;
		const why = !moving
			? 'Nothing below here to bring up'
			: aux.stops.length < 2
				? 'No closer: this is the top of the page'
				: short
					? 'No closer: there is less than a line of room between the ringed writing'
					: 'No closer: the ringed writing would meet';
		if (label) label.textContent = stopped ? (by ? `${by} · ${why}` : why) : by;
		this.stops.forEach((stop, i) => {
			const b = aux.stops[i];
			stop.classList.toggle('is-visible', stopped && !!b);
			if (!stopped || !b) return;
			// What is below is ringed where it will be once the gap has closed as far as it can.
			const lift = i === aux.stops.length - 1 && b.minY >= aux.y0 ? aux.dy : 0;
			stop.style.left = `${(b.minX - 1) * L.sx}px`;
			stop.style.top = `${L.toCss(b.minY + lift) - L.sy}px`;
			stop.style.width = `${(b.maxX - b.minX + 2) * L.sx}px`;
			stop.style.height = `${(b.maxY - b.minY + 2) * L.sy}px`;
		});
	}

	/** Take hold of strokes and cards. The strokes come off the page into a floating layer until they are let go. */
	private select(strokes: Stroke[], cards: Card[], page: number | undefined): void {
		this.deselect();
		if (!strokes.length && !cards.length) return;
		this.sel = { strokes, cards, box: emptyBox(), ink: emptyBox(), page, turned: 0, home: null };
		for (const s of strokes) this.floating.add(s);
		for (const c of cards) this.cards.mark(c, true);
		this.measureSelection();
		this.repaint(this.sel.ink);
		this.refloat();
		this.showActions();
	}

	/** Let go: the strokes go back onto the page where they now are. */
	deselect(): void {
		const sel = this.sel;
		if (!sel) return;
		const ink = sel.ink;
		this.dropSelection();
		this.repaint(ink);
	}

	private dropSelection(): void {
		const sel = this.sel;
		this.sel = null;
		this.floating.clear();
		this.float?.remove();
		this.float = null;
		this.frame.classList.remove('is-visible');
		if (sel) for (const c of sel.cards) this.cards.mark(c, false);
		this.showActions();
	}

	private measureSelection(): void {
		const sel = this.sel;
		if (!sel) return;
		const ink = emptyBox();
		for (const s of sel.strokes) joinBox(ink, s.box);
		const box = { ...ink };
		for (const c of sel.cards) {
			box.minX = Math.min(box.minX, c.x);
			box.minY = Math.min(box.minY, c.y);
			box.maxX = Math.max(box.maxX, c.x + c.w);
			box.maxY = Math.max(box.maxY, c.y + cardHeight(c));
		}
		sel.ink = ink;
		sel.box = box;
	}

	/** Draw the held strokes into their floating layer, at the current zoom. */
	private refloat(): void {
		this.float?.remove();
		this.float = null;
		const sel = this.sel;
		if (!sel) return;
		this.measureSelection();
		const ink = sel.ink;
		if (!boxIsEmpty(ink)) {
			const L = this.layout;
			const w = ink.maxX - ink.minX + FLOAT_PAD * 2;
			const h = ink.maxY - ink.minY + FLOAT_PAD * 2;
			const cssW = w * L.sx;
			const cssH = h * L.sy;
			const canvas = el(this.column, 'canvas', 'foolscap-float');
			// A very large selection is lifted at lower resolution; it sharpens again when let go.
			sizeCanvas(canvas, cssW, cssH, Math.min(this.dpr, Math.sqrt(8_000_000 / Math.max(1, cssW * cssH))));
			canvas.style.width = `${cssW}px`;
			canvas.style.height = `${cssH}px`;
			const ctx = canvas.getContext('2d');
			if (ctx) {
				const kx = canvas.width / w;
				const ky = canvas.height / h;
				ctx.setTransform(kx, 0, 0, ky, -(ink.minX - FLOAT_PAD) * kx, -(ink.minY - FLOAT_PAD) * ky);
				for (const s of sel.strokes) {
					ctx.globalAlpha = s.hl ? 0.5 : 1;
					ctx.fillStyle = inkColor(s.color, this.look.dark);
					ctx.fill(this.pathOf(s));
				}
			}
			this.float = canvas;
		}
		this.layoutSelection();
	}

	/** Put the frame, the lifted ink and the held cards where they are, plus a move, a scale or a turn in progress. */
	private layoutSelection(dx = 0, dy = 0, k = 1, turn = 0): void {
		const sel = this.sel;
		if (!sel) return;
		const L = this.layout;
		const b = sel.box;
		const left = b.minX * L.sx;
		const top = L.toCss(b.minY);
		const f = this.frame;
		f.style.left = `${left + dx * L.sx}px`;
		f.style.top = `${top + dy * L.sy}px`;
		f.style.width = `${(b.maxX - b.minX) * L.sx * k}px`;
		f.style.height = `${(b.maxY - b.minY) * L.sy * k}px`;
		// The frame turns about its middle, and its handles with it.
		f.style.transform = turn ? `rotate(${turn}rad)` : '';
		f.classList.add('is-visible');
		const arm = this.armAt(sel);
		this.arm.hidden = !arm;
		if (arm) {
			this.arm.style.left = `${(arm.ex - b.minX) * L.sx * k}px`;
			this.arm.style.top = `${(arm.ey - b.minY) * L.sy * k}px`;
			this.arm.style.transform = `rotate(${arm.turn}rad)`;
		}
		const midX = (b.minX + b.maxX) / 2;
		const midY = (b.minY + b.maxY) / 2;
		if (this.float) {
			const fl = (sel.ink.minX - FLOAT_PAD) * L.sx;
			const ft = L.toCss(sel.ink.minY) - FLOAT_PAD * L.sy;
			const s = this.float.style;
			s.left = `${fl}px`;
			s.top = `${ft}px`;
			if (turn) {
				s.transformOrigin = `${midX * L.sx - fl}px ${top + (midY - b.minY) * L.sy - ft}px`;
				s.transform = `rotate(${turn}rad)`;
			} else {
				// Scaled about the frame's top-left corner, the one that stays put.
				s.transformOrigin = `${left - fl}px ${top - ft}px`;
				s.transform = `translate(${dx * L.sx}px, ${dy * L.sy}px) scale(${k})`;
			}
		}
		for (const c of sel.cards) {
			if (turn) {
				// A card stays upright; its middle goes round with the rest.
				const [x, y] = turned(c, midX, midY, turn);
				this.cards.place(c, x, y, c.w);
			} else this.cards.place(c, b.minX + (c.x - b.minX) * k + dx, b.minY + (c.y - b.minY) * k + dy, c.w * k);
		}
		this.placeActions();
	}

	/** A slide, held so the selection stays on the page (and on its sheet, in pages). */
	private heldIn(sel: Selection, dx: number, dy: number): [number, number] {
		const b = sel.box;
		const top = sel.page !== undefined ? sel.page * PAGE_H : 0;
		const bottom = sel.page !== undefined ? top + PAGE_H : Infinity;
		dx = clamp(dx, Math.min(0, -b.minX), Math.max(0, PAGE_W - b.maxX));
		dy = clamp(dy, Math.min(0, top - b.minY), Math.max(0, bottom - b.maxY));
		return [Math.round(dx * Q) / Q, Math.round(dy * Q) / Q];
	}

	private moveSelection(dx: number, dy: number): void {
		const sel = this.sel;
		if (!sel) return;
		const qx = Math.round(dx * Q);
		const qy = Math.round(dy * Q);
		if (qx || qy) this.commit([{ kind: 'move', strokes: sel.strokes, cards: sel.cards, dx: qx, dy: qy }]);
		if (sel.home) sel.home = { x: sel.home.x + qx / Q, y: sel.home.y + qy / Q };
		this.measureSelection();
		this.layoutSelection();
	}

	private scaleSelection(k: number): void {
		const sel = this.sel;
		if (!sel || Math.abs(k - 1) < 0.005) {
			this.layoutSelection();
			return;
		}
		const b = sel.box;
		const strokes = this.notebook.strokes;
		const steps: Step[] = [];
		const next: Stroke[] = [];
		for (const s of sel.strokes) {
			const scaled = scaleStroke(s, b.minX, b.minY, k);
			const index = strokes.indexOf(s);
			if (index < 0) continue;
			this.perform(steps, { kind: 'stroke', add: false, stroke: s, index });
			this.perform(steps, { kind: 'stroke', add: true, stroke: scaled, index });
			next.push(scaled);
		}
		for (const c of sel.cards) {
			const to: CardShape = {
				x: Math.round((b.minX + (c.x - b.minX) * k) * Q) / Q,
				y: Math.round((b.minY + (c.y - b.minY) * k) * Q) / Q,
				w: clamp(Math.round(c.w * k * Q) / Q, CARD_MIN_W, PAGE_W),
				md: c.md,
			};
			// Its height follows its new width once it has been laid out again.
			c.h = c.h ? c.h * k : undefined;
			this.perform(steps, { kind: 'edit', card: c, from: cardData(c), to });
		}
		this.floating.clear();
		for (const s of next) this.floating.add(s);
		sel.strokes = next;
		if (sel.home) sel.home = { x: b.minX + (sel.home.x - b.minX) * k, y: b.minY + (sel.home.y - b.minY) * k };
		this.record(steps);
		this.refloat();
	}

	/** Turn back whatever turning the ink has had since the lasso took it, and put it where it would have been. */
	private uprightSelection(): void {
		const sel = this.sel;
		if (!sel || !sel.home || Math.abs(Math.sin(sel.turned / 2)) < 0.002) return;
		this.rotateSelection(-sel.turned, sel.home);
		if (this.sel === sel) {
			sel.turned = 0;
			sel.home = null;
		}
		this.toast('Upright');
	}

	/**
	 * Turn what is held about its middle. Ink turns; a card keeps upright and is carried round.
	 * @param to where the middle of the turned ink is to be put, mm; left out, it is wherever the turn leaves it
	 */
	private rotateSelection(turn: number, to?: { x: number; y: number }): void {
		const sel = this.sel;
		// No turn at all, or all the way round.
		if (!sel || Math.abs(Math.sin(turn / 2)) < 0.002) {
			this.layoutSelection();
			return;
		}
		const b = sel.box;
		const cx = (b.minX + b.maxX) / 2;
		const cy = (b.minY + b.maxY) / 2;
		sel.home ??= { x: cx, y: cy };
		sel.turned += turn;
		const held = sel.strokes.filter((s) => this.notebook.strokes.includes(s));
		const next = held.map((s) => rotateStroke(s, cx, cy, turn));
		const spots = sel.cards.map((c) => turned(c, cx, cy, turn));
		// Turned, it may reach past the edge of the page (or of its sheet): slide it back on.
		const box = emptyBox();
		for (const s of next) joinBox(box, s.box);
		sel.cards.forEach((c, i) => {
			const [x, y] = spots[i] as [number, number];
			joinBox(box, { minX: x, minY: y, maxX: x + c.w, maxY: y + cardHeight(c) });
		});
		const top = sel.page !== undefined ? sel.page * PAGE_H : 0;
		const bottom = sel.page !== undefined ? top + PAGE_H : Infinity;
		const back = (lo: number, hi: number, min: number, max: number) => (lo < min ? min - lo : hi > max ? Math.max(max - hi, min - lo) : 0);
		const sx = to ? to.x - (box.minX + box.maxX) / 2 : 0;
		const sy = to ? to.y - (box.minY + box.maxY) / 2 : 0;
		const dx = Math.round((sx + back(box.minX + sx, box.maxX + sx, 0, PAGE_W)) * Q);
		const dy = Math.round((sy + back(box.minY + sy, box.maxY + sy, top, bottom)) * Q);
		// Slid back onto the page, it is no longer where turning alone would have left it; where upright is goes with it.
		const hx = dx / Q - sx;
		const hy = dy / Q - sy;
		if (hx || hy) sel.home = { x: sel.home.x + hx, y: sel.home.y + hy };
		const steps: Step[] = [];
		held.forEach((s, i) => {
			const to = next[i] as Stroke;
			if (dx || dy) shiftStroke(to, dx, dy);
			const index = this.notebook.strokes.indexOf(s);
			this.perform(steps, { kind: 'stroke', add: false, stroke: s, index });
			this.perform(steps, { kind: 'stroke', add: true, stroke: to, index });
		});
		sel.cards.forEach((c, i) => {
			const [x, y] = spots[i] as [number, number];
			const to: CardShape = {
				x: clamp(Math.round(x * Q + dx) / Q, 0, Math.max(0, PAGE_W - c.w)),
				y: Math.max(0, Math.round(y * Q + dy) / Q),
				w: c.w,
				md: c.md,
			};
			this.perform(steps, { kind: 'edit', card: c, from: cardData(c), to });
		});
		this.floating.clear();
		for (const s of next) this.floating.add(s);
		sel.strokes = next;
		this.record(steps);
		this.refloat();
	}

	/** A card's content settled at a new height: the frame around it follows. */
	private cardResized(card: Card): void {
		this.syncPictures();
		if (!this.sel?.cards.includes(card) || this.gesture) return;
		this.measureSelection();
		this.layoutSelection();
	}

	get hasSelection(): boolean {
		return this.sel !== null;
	}

	get canPaste(): boolean {
		const clip = this.host.clip;
		return !!clip && clip.strokes.length + clip.cards.length > 0;
	}

	/** Delete what the lasso holds. */
	removeSelection(): void {
		const sel = this.sel;
		if (!sel) return;
		this.dropSelection();
		const steps: Step[] = [];
		for (const s of sel.strokes) {
			const index = this.notebook.strokes.indexOf(s);
			if (index >= 0) this.perform(steps, { kind: 'stroke', add: false, stroke: s, index });
		}
		for (const c of sel.cards) {
			const index = this.notebook.cards.indexOf(c);
			if (index >= 0) this.perform(steps, { kind: 'card', add: false, card: c, index });
		}
		this.record(steps);
	}

	/**
	 * Move the ink the lasso holds into a notebook of its own, and leave that notebook showing
	 * here in its place. For a big drawing: it looks the same on the page, but its thousands
	 * of points are in another file, and this one is that much smaller.
	 */
	async extractSelection(): Promise<void> {
		const sel = this.sel;
		if (!sel || !this.host.extract || !sel.strokes.length || sel.cards.length) return;
		const strokes = sel.strokes.slice();
		const ink = emptyBox();
		for (const s of strokes) joinBox(ink, s.box);
		// The drawing is shown from a little above its ink, the full width of the page, so it lands where it was.
		const top = Math.max(0, Math.floor((ink.minY - EMBED_PAD) * Q) / Q);
		const notebook: Notebook = {
			page: { ...this.notebook.page, layout: 'scroll' },
			strokes: strokes.map((s) => copyStroke(s, 0, -Math.round(top * Q))),
			cards: [],
			bookmarks: [],
			marked: 0,
			text: {},
		};
		const md = await this.host.extract(notebook);
		if (this.destroyed || this.sel !== sel) return;
		if (!md) {
			this.toast('Could not make the notebook');
			return;
		}
		this.dropSelection();
		const steps: Step[] = [];
		for (const s of strokes) {
			const index = this.notebook.strokes.indexOf(s);
			if (index >= 0) this.perform(steps, { kind: 'stroke', add: false, stroke: s, index });
		}
		const card: Card = { x: 0, y: top, w: PAGE_W, md, h: ink.maxY + EMBED_PAD - top };
		this.perform(steps, { kind: 'card', add: true, card, index: this.notebook.cards.length });
		this.record(steps);
		this.toast('Moved to its own notebook');
	}

	/** Copy what the lasso holds, to paste here or in any other notebook. */
	copySelection(): void {
		const sel = this.sel;
		if (!sel) return;
		this.host.clip = { strokes: sel.strokes.map((s) => copyStroke(s)), cards: sel.cards.map((c) => copyCard(c)) };
		this.toast('Copied');
	}

	/** A second copy, a little down and to the right, held ready to drag. */
	duplicateSelection(): void {
		const sel = this.sel;
		if (!sel) return;
		const [dx, dy] = this.heldIn(sel, 4, 4);
		this.addHeld(
			sel.strokes.map((s) => copyStroke(s, Math.round(dx * Q), Math.round(dy * Q))),
			sel.cards.map((c) => copyCard(c, dx, dy)),
			sel.page,
		);
	}

	/** Paste what was last copied into the middle of the view. */
	paste(): void {
		const clip = this.host.clip;
		if (!clip || !this.canPaste) return;
		const box = emptyBox();
		for (const s of clip.strokes) joinBox(box, s.box);
		for (const c of clip.cards) joinBox(box, { minX: c.x, minY: c.y, maxX: c.x + c.w, maxY: c.y + cardHeight(c) });
		const [cx, cy] = this.viewCentre();
		const page = this.layout.paged ? Math.floor(cy / PAGE_H) : undefined;
		const [dx, dy] = this.heldIn({ strokes: [], cards: [], box, ink: box, page, turned: 0, home: null }, cx - (box.minX + box.maxX) / 2, cy - (box.minY + box.maxY) / 2);
		if (this.host.tools.tool !== 'select') this.setTool('select');
		this.addHeld(
			clip.strokes.map((s) => copyStroke(s, Math.round(dx * Q), Math.round(dy * Q))),
			clip.cards.map((c) => copyCard(c, dx, dy)),
			page,
		);
	}

	/** Add strokes and cards to the notebook and leave them selected. */
	private addHeld(strokes: Stroke[], cards: Card[], page: number | undefined, hold = true): void {
		this.deselect();
		const nb = this.notebook;
		const steps: Step[] = [];
		for (const s of strokes) this.perform(steps, { kind: 'stroke', add: true, stroke: s, index: nb.strokes.length });
		for (const c of cards) this.perform(steps, { kind: 'card', add: true, card: c, index: nb.cards.length });
		this.record(steps);
		if (hold) this.select(strokes, cards, page);
	}

	/** The point of the page in the middle of the view (a little above middle: where the eye is), mm. */
	private viewCentre(): [number, number] {
		const L = this.layout;
		const sc = this.scroller;
		const side = Math.max(0, (sc.clientWidth - L.width) / 2);
		const x = clamp((sc.scrollLeft + sc.clientWidth / 2 - side) / L.sx, 0, PAGE_W);
		return [x, L.toDocNear(sc.scrollTop + sc.clientHeight * 0.4)];
	}

	// ---------------------------------------------------------------- bookmarks and dimming

	/** Put a bookmark at the left edge of the page, level with the middle of the view. */
	addBookmark(): void {
		this.toolbar.closePopover();
		const marks = this.notebook.bookmarks;
		if (marks.length >= MAX_BOOKMARKS) {
			this.toast('No room for another bookmark');
			return;
		}
		const y = Math.round(this.viewCentre()[1] * Q) / Q;
		// The number stays given out even if the bookmark is removed or the adding undone: no later one takes its name.
		const mark: Bookmark = { y, id: nextBookmarkId(marks, this.notebook.marked), color: this.host.tools.bookmark };
		this.notebook.marked = bookmarkCount([mark], this.notebook.marked);
		this.commit([{ kind: 'mark', add: true, mark, index: marks.length }]);
		this.toast('Bookmark added');
	}

	/** Bring a bookmark into view, by the name a link gives it. Says whether there is one of that name. */
	showBookmark(id: string): boolean {
		// As with the blocks of a note, capitals make no difference.
		const mark = this.notebook.bookmarks.find((m) => m.id.toLowerCase() === id.toLowerCase());
		if (!mark) return false;
		const tall = this.paneWidth ? this.scroller.clientHeight / this.layout.sy : 200;
		this.scrollY = Math.max(0, mark.y - tall * 0.3);
		this.marks.flash(mark);
		return true;
	}

	/** Give a bookmark the name the writer typed. Links are made with it from then on. Says whether the name could be taken. */
	private renameBookmark(mark: Bookmark, raw: string): boolean {
		if (this.destroyed || !this.notebook.bookmarks.includes(mark)) return true;
		const name = bookmarkName(raw);
		if (name === mark.id) return true;
		if (!name) {
			this.toast('A name needs letters or digits');
			return false;
		}
		if (this.notebook.bookmarks.some((m) => m !== mark && m.id.toLowerCase() === name.toLowerCase())) {
			this.toast('Another bookmark has that name');
			return false;
		}
		// A name of the numbered kind counts as given out, like any other.
		this.notebook.marked = bookmarkCount([{ ...mark, id: name }], this.notebook.marked);
		this.commit([{ kind: 'name', mark, from: mark.id, to: name }]);
		return true;
	}

	/**
	 * Move the page so a bookmark lies between two heights in the window, css px: it is being
	 * named, and a keyboard on the screen has taken the rest. Left alone if it is there already.
	 */
	private revealBookmark(mark: Bookmark, top: number, bottom: number): void {
		if (!this.paneWidth || bottom <= top) return;
		const at = this.column.getBoundingClientRect().top + this.layout.toCss(mark.y);
		if (at >= top && at <= bottom) return;
		this.scroller.scrollTop += at - (top + (bottom - top) * 0.35);
	}

	/** Put a link to a bookmark where it can be pasted into a note. */
	private copyBookmarkLink(mark: Bookmark): void {
		const text = this.host.bookmarkLink?.(mark.id);
		const clipboard = this.win.navigator.clipboard as Clipboard | undefined;
		if (!text || !clipboard) {
			this.toast('Could not copy the link');
			return;
		}
		clipboard.writeText(text).then(
			() => this.toast('Link copied'),
			() => this.toast('Could not copy the link'),
		);
	}

	/**
	 * May this pointer take hold of a bookmark? A fingertip or a mouse always; the pen only with
	 * the lasso in hand, so that writing is never caught on one; a resting hand never.
	 */
	private grabsBookmark(e: PointerEvent): boolean {
		if (this.gesture || this.live) return false;
		if (e.pointerType === 'pen') return this.host.tools.tool === 'select';
		if (e.pointerType === 'touch') return e.isPrimary && Math.max(e.width, e.height) < PALM_RADIUS * 2 && performance.now() - this.lastPen > 400;
		return e.button === 0;
	}

	/**
	 * A toolbar floating at the left lies over the edge of the page, where the bookmarks are.
	 * Their tabs are made long enough to show past it, so one under the bar can still be seen and taken hold of.
	 */
	private clearTabs(): void {
		const side = Math.max(0, (this.scroller.clientWidth - this.layout.width) / 2);
		const over = this.paneWidth ? this.toolbar.leftReach - side : 0;
		if (over > 0) this.column.style.setProperty('--foolscap-bookmark', `${Math.round(over + 26)}px`);
		else this.column.style.removeProperty('--foolscap-bookmark');
	}

	/** A finger has tapped the page. Is it the last of the two or three quick taps in one place that dim the screen, where the settings ask for that? */
	private thirdTap(x: number, y: number): boolean {
		const now = performance.now();
		const t = this.taps;
		const next = now - t.t < TAP_GAP && Math.hypot(x - t.x, y - t.y) < TAP_REACH ? t.n + 1 : 1;
		this.taps = { n: next, x, y, t: now };
		const want = this.host.tapDim?.() ?? 'off';
		if (want === 'off' || next < (want === 'double' ? 2 : 3)) return false;
		this.taps.n = 0;
		return true;
	}

	/** Cover the whole window, so nothing on it can be read, until it is touched again. */
	dim(): void {
		if (this.dimmer) return;
		this.endGesture('finish');
		this.toolbar.closePopover();
		const cover = el(this.root.ownerDocument.body, 'div', 'foolscap-dim');
		el(cover, 'span', undefined, 'Tap to show the page');
		this.dimmer = cover;
		// Nothing under the cover hears the touch that lifts it.
		const swallow = (e: Event): void => {
			if (e.cancelable) e.preventDefault();
			e.stopPropagation();
		};
		for (const type of ['pointerdown', 'pointermove', 'touchstart', 'touchmove', 'wheel', 'contextmenu'] as const) {
			cover.addEventListener(type, swallow, { passive: false });
		}
		// Lifted by a touch that began on it, not by one that was already down when the screen went dark.
		let pressed = false;
		cover.addEventListener('pointerdown', () => (pressed = true));
		cover.addEventListener('pointerup', (e) => {
			swallow(e);
			if (pressed) this.undim();
		});
	}

	undim(): void {
		this.dimmer?.remove();
		this.dimmer = null;
	}

	get dimmed(): boolean {
		return this.dimmer !== null;
	}

	// ---------------------------------------------------------------- cards

	/** Ask the host for something to insert, and put it on the page as a card. */
	async insert(kind: InsertKind): Promise<void> {
		this.toolbar.closePopover();
		const md = await this.host.insert(kind);
		if (!md || this.destroyed) return;
		if (typeof md !== 'string') {
			this.addSheets(md);
			return;
		}
		if (!md.trim()) return;
		this.addCard(md.trim(), kind === 'link' ? 60 : kind === 'text' ? 80 : kind === 'embed' ? 110 : 90);
	}

	/**
	 * Lay several cards down the page, one under another from the top of the view: the pages
	 * of a document, to be written on. In the pages layout each starts a sheet of its own if
	 * it fits on one.
	 */
	private addSheets(items: Inserted[]): void {
		if (!items.length) return;
		const L = this.layout;
		const top = L.toDocNear(this.scroller.scrollTop + 8);
		const cards: Card[] = [];
		let y = top;
		let sheet = Math.floor(top / PAGE_H);
		// Start on the sheet in view if its top is in view, else on the next.
		if (L.paged && top - sheet * PAGE_H > 20) sheet++;
		for (const item of items) {
			const w = clamp(item.w, 10, PAGE_W);
			const h = item.h * (w / item.w);
			const whole = L.paged && h <= PAGE_H + 0.5;
			if (whole) y = sheet++ * PAGE_H;
			cards.push({ x: Math.round(((PAGE_W - w) / 2) * Q) / Q, y: Math.round(Math.max(0, y) * Q) / Q, w, md: item.md, h });
			if (!whole) y += h + 3;
		}
		if (cards.length === 1 && this.host.tools.tool !== 'select') this.setTool('select');
		// One page is left in hand to be placed. Several stay where they are put: a lasso holds one sheet's worth.
		this.addHeld([], cards, L.paged ? Math.floor((cards[0] as Card).y / PAGE_H) : undefined, cards.length === 1);
		this.scrollY = Math.max(0, (cards[0] as Card).y - 2);
	}

	/** Put a card in the middle of the view, selected so it can be dragged into place. */
	addCard(md: string, w: number): void {
		const [cx, cy] = this.viewCentre();
		const card: Card = { x: Math.round(clamp(cx - w / 2, 0, PAGE_W - w) * Q) / Q, y: Math.round(Math.max(0, cy - 8) * Q) / Q, w, md };
		if (this.host.tools.tool !== 'select') this.setTool('select');
		this.addHeld([], [card], this.layout.paged ? Math.floor(card.y / PAGE_H) : undefined);
	}

	/** Edit the one card the lasso holds. Emptying it removes it. */
	async editSelection(): Promise<void> {
		const card = this.sel?.cards.length === 1 && !this.sel.strokes.length ? this.sel.cards[0] : undefined;
		if (!card) return;
		const md = await this.host.editCard(card.md);
		if (md === null || md === card.md || this.destroyed || !this.notebook.cards.includes(card)) return;
		if (!md.trim()) {
			if (this.sel?.cards.includes(card)) this.removeSelection();
			return;
		}
		card.h = undefined;
		this.commit([{ kind: 'edit', card, from: cardData(card), to: { ...cardData(card), md: md.trim() } }]);
	}

	/** Follow whatever link is under a window position. Returns whether there was one. */
	private follow(clientX: number, clientY: number, newTab: boolean): boolean {
		if (!this.notebook.cards.length) return false;
		const c = this.column.getBoundingClientRect();
		const y = this.layout.toDoc(clientY - c.top);
		if (y === null) return false;
		const card = this.cards.hit(this.notebook.cards, (clientX - c.left) / this.layout.sx, y);
		const href = card ? this.cards.linkAt(card, clientX, clientY) : null;
		if (!href) return false;
		this.host.openLink(href, newTab);
		return true;
	}

	/** Bring a sheet (0 is the first) to the top of the view. */
	showSheet(sheet: number): void {
		this.scrollY = Math.max(0, sheet) * PAGE_H;
	}

	/** Bring the end of what is written to the lower part of the view: where the next line would go. */
	showEnd(): void {
		const bottom = contentBottom(this.notebook);
		const tall = this.paneWidth ? this.scroller.clientHeight / this.layout.sy : 200;
		this.scrollY = Math.max(0, bottom - tall * 0.6);
	}

	/** Bring a card into view and take hold of it, so it is easy to spot. */
	showCard(index: number): void {
		const card = this.notebook.cards[index];
		if (!card) return;
		this.scrollY = Math.max(0, card.y - 30);
		if (this.host.tools.tool === 'select') this.select([], [card], this.layout.paged ? Math.floor(card.y / PAGE_H) : undefined);
	}

	// ---------------------------------------------------------------- actions and toast

	/** The buttons that go with the lasso: what can be done with what it holds, or Paste when it holds nothing. */
	private showActions(): void {
		const bar = this.actions;
		bar.replaceChildren();
		const sel = this.sel;
		const add = (icon: string, label: string, run: () => void) => {
			const b = button(bar, 'foolscap-action', label, run);
			this.host.icon(b, icon);
			return b;
		};
		if (sel) {
			if (sel.cards.length === 1 && !sel.strokes.length) add('pencil', 'Edit', () => void this.editSelection());
			add('copy', 'Copy', () => this.copySelection());
			add('files', 'Duplicate', () => this.duplicateSelection());
			if (this.host.extract && sel.strokes.length && !sel.cards.length) add('file-output', 'Move to a notebook of its own', () => void this.extractSelection());
			add('trash-2', 'Delete', () => this.removeSelection());
			add('x', 'Let go', () => this.deselect());
		} else if (this.host.tools.tool === 'select' && this.canPaste) {
			el(add('clipboard-paste', 'Paste', () => this.paste()), 'span', undefined, 'Paste');
		}
		bar.classList.toggle('is-visible', bar.childElementCount > 0);
		this.placeActions();
	}

	/** Above the selection, or below it when there is no room; top centre when there is nothing selected. */
	private placeActions(): void {
		const bar = this.actions;
		if (!bar.childElementCount) return;
		const root = this.root.getBoundingClientRect();
		const w = bar.offsetWidth;
		const h = bar.offsetHeight;
		let x = (root.width - w) / 2;
		let y = this.root.dataset.toolbar === 'top' ? 70 : 10;
		if (this.sel) {
			const f = this.frame.getBoundingClientRect();
			x = f.left - root.left + (f.width - w) / 2;
			// Clear of the handle that turns the selection, whichever side it is on.
			const arm = this.armAt(this.sel);
			const above = !!arm && arm.y < this.sel.box.minY;
			const below = !!arm && arm.y > this.sel.box.maxY;
			y = f.top - root.top - h - 12 - (above ? ARM + 10 : 0);
			if (y < 8) y = Math.min(root.height - h - 8, f.bottom - root.top + 12 + (below ? ARM + 10 : 0));
			if (y < 8) y = 8;
		}
		bar.style.transform = `translate(${Math.round(clamp(x, 8, Math.max(8, root.width - w - 8)))}px, ${Math.round(y)}px)`;
	}

	/** A word in the middle of the view for a moment. */
	toast(text: string): void {
		const t = this.toastEl;
		t.textContent = text;
		t.classList.add('is-visible');
		this.win.clearTimeout(this.toastTimer);
		this.toastTimer = this.win.setTimeout(() => t.classList.remove('is-visible'), 900);
	}

	// ---------------------------------------------------------------- cursors

	/** Is the highlighter in hand, and set to take highlighting off? */
	private get unhighlighting(): boolean {
		const t = this.host.tools;
		return t.tool === 'highlighter' && t.highlighter.erase;
	}

	private showCursor(clientX: number, clientY: number): void {
		const r = this.root.getBoundingClientRect();
		const d = (this.unhighlighting ? this.host.tools.highlighter.size : this.host.tools.eraser * 2) * this.layout.sx;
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
	/**
	 * Take note of how the pencil is being held. Its bearing shifts a little from sample to
	 * sample, so it is steadied over about a seventh of a second; held nearly upright it
	 * has no bearing worth the name, and the last good one stands.
	 */
	private leaning(e: PointerEvent): void {
		if (e.pointerType !== 'pen') return;
		const p = e as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
		let up = p.altitudeAngle;
		let round = p.azimuthAngle;
		if (typeof up !== 'number' || typeof round !== 'number') {
			// An older browser: the same thing said as two tilts.
			if (!e.tiltX && !e.tiltY) return;
			const tx = Math.tan((e.tiltX * Math.PI) / 180);
			const ty = Math.tan((e.tiltY * Math.PI) / 180);
			round = Math.atan2(ty, tx);
			up = Math.atan(1 / Math.hypot(tx, ty));
		}
		if (!Number.isFinite(up) || !Number.isFinite(round) || up > 1.4) return;
		const now = e.timeStamp;
		const x = Math.cos(round);
		const y = Math.sin(round);
		const was = this.lean;
		if (!was || now - was.at > 2000 || now < was.at) {
			this.lean = { x, y, at: now };
			return;
		}
		const k = 1 - Math.exp(-(now - was.at) / 150);
		was.x += k * (x - was.x);
		was.y += k * (y - was.y);
		was.at = now;
	}

	/** The angle this pen's nib sits at just now: its own, or, if it turns with the pencil, the one the hold gives it. */
	private nibAngle(pen: PenDef): number {
		const lean = this.lean;
		if (!this.host.tools.nibTurns || pen.aspect > 0.995 || !lean || Math.hypot(lean.x, lean.y) < 0.2) return pen.angle;
		return nibAngleHeld(pen, Math.atan2(lean.y, lean.x));
	}

	/**
	 * A pencil hovering over the page is about to write there. Whatever the first stroke
	 * would otherwise have to wait for is done now: stored ink not yet drawn into the tiles
	 * under it, and the small canvases a stroke keeps the page's old pixels in.
	 */
	private ready(e: PointerEvent): void {
		const now = performance.now();
		if (now - this.readiedAt < 120) return;
		this.readiedAt = now;
		const L = this.layout;
		const c = this.column.getBoundingClientRect();
		const x = (e.clientX - c.left) / L.sx;
		const y = L.toDoc(e.clientY - c.top);
		if (y === null) return;
		// A word's worth of room around the nib.
		const near = 12;
		let drawn = 0;
		for (const t of this.tiles.values()) {
			if (!t.pending || x < t.x0 - near || x > t.x0 + L.tw + near || y < t.y0 - near || y > t.y0 + L.th + near) continue;
			this.inkTile(t);
			drawn++;
		}
		// The squares the nib would land in, copied as they stand: a stroke's first act is otherwise to make these copies.
		const reach = 2.5;
		const box: Box = { minX: x - reach, minY: y - reach, maxX: x + reach, maxY: y + reach };
		let copied = 0;
		for (const t of this.tiles.values()) {
			const r = this.clip(t, box, 1);
			if (!r) continue;
			for (let cy = Math.floor(r[1] / CELL); cy * CELL < r[3]; cy++) {
				for (let cx = Math.floor(r[0] / CELL); cx * CELL < r[2]; cx++) {
					const key = (t.key * 64 + cy) * 64 + cx;
					const had = this.kept.get(key);
					if (had && had.tile === t && had.rev === t.rev) continue;
					const cell = had?.cell ?? this.spare.pop() ?? this.root.ownerDocument.createElement('canvas');
					if (cell.width !== CELL) cell.width = cell.height = CELL;
					cell.getContext('2d', { alpha: false })?.drawImage(t.canvas, cx * CELL, cy * CELL, CELL, CELL, 0, 0, CELL, CELL);
					this.kept.delete(key);
					this.kept.set(key, { tile: t, rev: t.rev, cell });
					copied++;
				}
			}
		}
		// Only the neighbourhood of the nib is worth keeping; older copies give their canvases back.
		while (this.kept.size > 8) {
			const [key, k] = this.kept.entries().next().value as [number, Kept];
			this.kept.delete(key);
			if (this.spare.length < 48) this.spare.push(k.cell);
		}
		while (this.spare.length < 4) {
			const cell = this.root.ownerDocument.createElement('canvas');
			cell.width = cell.height = CELL;
			cell.getContext('2d', { alpha: false });
			this.spare.push(cell);
		}
		if (drawn || copied) this.hud?.readied(drawn, copied);
	}

	private hover(e: PointerEvent): void {
		const tools = this.host.tools;
		this.leaning(e);
		const turning = e.pointerType === 'pen' && tools.tool === 'pen' && tools.nibTurns && PENS[tools.pen].aspect <= 0.995;
		this.hud?.sample(e, turning ? this.nibAngle(PENS[tools.pen]) : undefined);
		if (e.pointerType === 'pen' && e.target !== this.scroller) this.ready(e);
		// The dot and the eraser's circle go where the line or the rubbing would: moved as they are, by the hold of the stroke before.
		const [ox, oy] = this.tipShift(e);
		if (tools.tool === 'eraser' || this.unhighlighting) {
			this.showCursor(e.clientX + ox, e.clientY + oy);
			return;
		}
		if (e.pointerType !== 'pen' && !(e.pointerType === 'mouse' && this.tagsStylus)) return;
		const dot = this.dot;
		if (e.target === this.scroller || tools.tool === 'select' || tools.tool === 'space') {
			dot.classList.remove('is-visible');
			return;
		}
		// The dot is the nib: its size, its shape and the angle it is held at.
		const marking = tools.tool === 'highlighter';
		const state = tools.pens[tools.pen];
		const nib = marking ? HIGHLIGHTER : PENS[tools.pen];
		const opacity = marking ? DOT_OPACITY : state.dotOpacity;
		if (opacity <= 0) {
			dot.classList.remove('is-visible');
			return;
		}
		const long = clamp((marking ? tools.highlighter.size : state.size * state.dotSize) * this.layout.sx, 3, 90);
		const short = Math.max(2, long * nib.aspect);
		const r = this.root.getBoundingClientRect();
		dot.style.width = `${long}px`;
		dot.style.height = `${short}px`;
		dot.style.opacity = String(opacity);
		dot.style.background = inkColor(marking ? tools.highlighter.color : tools.color, marking ? false : this.look.dark);
		const angle = marking ? nib.angle : this.nibAngle(PENS[tools.pen]);
		dot.style.transform = `translate(${e.clientX + ox - r.left - long / 2}px, ${e.clientY + oy - r.top - short / 2}px) rotate(${-angle}deg)`;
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
		this.place = Math.max(0, mm);
		this.syncTiles();
		this.inkVisible();
		this.overview?.sync();
	}
}

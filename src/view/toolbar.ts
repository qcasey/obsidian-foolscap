// The toolbar and the popovers that open from it. The bar stands at an edge of the view,
// joined to it like the tab of a folder, or sits in the app's own title bar, out of the
// way of the margins. At an edge, a press held still picks it up to be slid along that edge.

import { button, el, setDisabled, svgIcon } from './dom';
import { Palette, Ring } from './favorites';
import type { BarSide, Tool, ToolbarPlace } from './host';
import { edgeFor, edgePlace } from './layout';
import { PEN_ICONS } from './icons';
import {
	buildEraserPopover,
	buildHighlighterPopover,
	buildInsertPopover,
	buildPagePopover,
	buildPenPopover,
	buildSelectPopover,
	buildSpacePopover,
} from './popovers';
import type { Surface } from './surface';

type PopoverKind = Tool | 'page' | 'insert';

/** How long a press on the bar must be held still before it picks the bar up, ms */
const HOLD = 350;
/** How far a press may wander and still count as held still, css px */
const SLOP = 8;
/** How long the bar is left alone before it goes faint, where the settings ask for that, ms */
const IDLE = 4000;
/** Kept clear at each end of the edge for the curve that runs the bar into it, css px (`--foolscap-flare` in styles.css) */
const FLARE = 12;

const BUILD: Record<PopoverKind, (node: HTMLElement, surface: Surface) => () => void> = {
	pen: buildPenPopover,
	highlighter: buildHighlighterPopover,
	eraser: buildEraserPopover,
	select: buildSelectPopover,
	space: buildSpacePopover,
	page: buildPagePopover,
	insert: buildInsertPopover,
};

export class Toolbar {
	/** What holds the bar to an edge of the view and draws the curves that run it into the edge */
	private readonly dock: HTMLElement;
	private readonly bar: HTMLElement;
	/** A press on the bar that may become, or has become, a slide along the edge */
	private press: { id: number; x: number; y: number; grab: number; timer: number; held: boolean; at: number; from: BarSide } | null = null;
	/** The press that has just ended had picked the bar up: the click that follows it is not a press of a button. */
	private slid = false;
	private readonly win: Window;
	private readonly sizes: ResizeObserver;
	private idleTimer = 0;
	/** How much of the bar shows when it has been left alone, 0.1 to 1; at 1 it never goes faint */
	private fades = 1;
	private readonly toolBtns = {} as Record<Tool, HTMLElement>;
	private readonly undoBtn: HTMLElement;
	private readonly redoBtn: HTMLElement;
	private readonly insertBtn: HTMLElement;
	private readonly pageBtn: HTMLElement;
	private readonly overviewBtn: HTMLElement;
	private readonly zoomBtn: HTMLElement;
	private shownAlways: boolean | null = null;
	private readonly fullBtn: HTMLElement | null = null;
	private readonly leaveFull: HTMLElement | null = null;
	private shownFull: boolean | null = null;
	private readonly favBtn: HTMLElement;
	private readonly dimBtn: HTMLElement;
	private readonly alertBtn: HTMLElement;
	private popover: { kind: PopoverKind; node: HTMLElement; anchor: HTMLElement; refresh: () => void } | null = null;
	private shownPen = '';
	private place: ToolbarPlace = 'left';
	/** The favourite pens floating over the page, when they are asked for */
	private readonly palette: Palette;
	private readonly ring: Ring;

	constructor(
		private readonly root: HTMLElement,
		private readonly surface: Surface,
	) {
		const host = surface.host;
		const tools = () => host.tools;
		this.win = root.ownerDocument.defaultView ?? window;
		this.dock = el(root, 'div', 'foolscap-dock');
		// The left is where the bar is until it is told otherwise.
		this.dock.dataset.side = this.place;
		this.bar = el(this.dock, 'div', 'foolscap-toolbar');
		this.dock.addEventListener('pointerdown', this.onDown);
		this.dock.addEventListener('pointermove', this.onMoved);
		this.dock.addEventListener('pointerup', this.onUp);
		this.dock.addEventListener('pointercancel', this.onUp);
		this.dock.addEventListener('touchmove', this.onTouchMove, { passive: false });
		this.dock.addEventListener('click', this.onClick, true);
		this.dock.addEventListener('contextmenu', this.onMenu);
		// A touch on the bar, or the pencil or mouse coming over it, brings a faint bar back.
		this.dock.addEventListener('pointerdown', this.wake, true);
		this.dock.addEventListener('pointerenter', this.wake);
		this.dock.addEventListener('pointermove', this.wake);
		this.sizes = new ResizeObserver(() => this.fit());
		this.sizes.observe(root);

		// A tool's button selects it; pressed again, it opens that tool's settings.
		const tool = (kind: Tool, label: string, icon?: string): void => {
			const b: HTMLElement = this.button(label, () => {
				if (tools().tool !== kind) surface.setTool(kind);
				else this.toggle(kind, b);
			});
			if (icon) host.icon(b, icon);
			this.toolBtns[kind] = b;
		};
		tool('pen', 'Pen');
		tool('highlighter', 'Highlighter', 'highlighter');
		tool('eraser', 'Eraser', 'eraser');
		tool('select', 'Lasso', 'lasso');
		tool('space', 'Add or remove space', 'move-vertical');
		this.insertBtn = this.button('Insert', () => this.toggle('insert', this.insertBtn));
		host.icon(this.insertBtn, 'plus');

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		this.undoBtn = this.button('Undo', () => surface.undo());
		host.icon(this.undoBtn, 'undo-2');
		this.redoBtn = this.button('Redo', () => surface.redo());
		host.icon(this.redoBtn, 'redo-2');

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		this.pageBtn = this.button('Page', () => this.toggle('page', this.pageBtn));
		host.icon(this.pageBtn, 'notepad-text');
		this.overviewBtn = this.button('Overview', () => {
			tools().overview = !tools().overview;
			host.toolsChanged();
		});
		host.icon(this.overviewBtn, 'map');
		// Where two fingers always zoom there is nothing to allow: the button brings the whole width back.
		this.zoomBtn = this.button('Pinch to zoom', () => (surface.zooms.pinch ? surface.fitWidth() : surface.setPinch(!surface.pinch)));
		const full = host.full;
		if (full) {
			this.fullBtn = this.button('Full screen', () => full.set(!full.on()));
			// The way back, in the corner, for when the bar is out of reach.
			this.leaveFull = button(root, 'foolscap-leave-full', 'Leave full screen', () => full.set(false));
			host.icon(this.leaveFull, 'minimize');
		}

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		// The pens kept over the page: there or not, as the overview is.
		this.favBtn = this.button('Pens over the page', () => {
			tools().palette = !tools().palette;
			host.toolsChanged();
		});
		host.icon(this.favBtn, 'palette');

		// Only there when the settings ask for it.
		this.dimBtn = this.button('Dim the screen', () => surface.dim());
		host.icon(this.dimBtn, 'eye-off');

		// Only there when the host has something to say about this notebook.
		this.alertBtn = this.button('Warning', () => host.alert?.()?.open());
		this.alertBtn.classList.add('foolscap-alert');
		host.icon(this.alertBtn, 'alert-triangle');

		this.palette = new Palette(root, host);
		this.ring = new Ring(root, host);

		// A tap anywhere that is not the toolbar or its popover puts the popover away.
		root.addEventListener('pointerdown', this.onRootDown, true);
		this.refresh();
	}

	private button(label: string, onPress: () => void): HTMLElement {
		return button(this.bar, 'foolscap-tool', label, onPress);
	}

	private readonly onRootDown = (e: PointerEvent): void => {
		if (!this.popover || !(e.target instanceof Node)) return;
		if (this.popover.node.contains(e.target) || this.bar.contains(e.target)) return;
		// A sheet opened from the popover sits outside it; leave the popover be underneath.
		if ((e.target.nodeType === 1 ? (e.target as Element) : e.target.parentElement)?.closest('.foolscap-sheet-wrap')) return;
		this.closePopover();
	};

	/** Put the bar where the settings say: at a side of the page, or in the title bar the host offers. */
	private settle(): void {
		const want = this.surface.host.toolbar();
		const place: ToolbarPlace = want.place === 'header' && !want.slot ? 'left' : want.place;
		const home = place === 'header' && want.slot ? want.slot : this.dock;
		// While it is held it is where the hand has it, whatever the settings say; they are told when it is let go.
		if (this.press?.held) return;
		if (place !== 'header') this.dock.style.setProperty('--foolscap-dock-at', String(this.surface.host.tools.barAt[place] ?? 0.5));
		if (place === this.place && this.bar.parentElement === home) return;
		this.drop(false);
		this.closePopover();
		home.appendChild(this.bar);
		this.stand(place);
	}

	/** Show the bar as standing at this place. */
	private stand(place: ToolbarPlace): void {
		this.place = place;
		this.dock.hidden = place === 'header';
		this.dock.dataset.side = place;
		this.bar.classList.toggle('is-header', place === 'header');
		this.bar.classList.toggle('is-right', place === 'right');
		this.bar.classList.toggle('is-top', place === 'top');
		this.bar.classList.toggle('is-bottom', place === 'bottom');
		this.root.dataset.toolbar = place;
		this.fit();
	}

	/**
	 * The bar was touched, or is wanted: it shows in full, and goes faint again once it has been left
	 * alone a while, where the settings ask for that. It stays in full while a popover is open from
	 * it or it is held. Changing tools from elsewhere (a squeeze, a favourite) does not bring it back.
	 */
	private readonly wake = (): void => {
		this.win.clearTimeout(this.idleTimer);
		this.dock.classList.remove('is-idle');
		if (this.fades >= 1) return;
		this.idleTimer = this.win.setTimeout(() => {
			if (this.popover || this.press) this.wake();
			else this.dock.classList.add('is-idle');
		}, IDLE);
	};

	/** Does the whole bar fit along its edge? Then a finger on it has nothing to scroll, and is left to the bar. */
	private fit(): void {
		const b = this.bar;
		this.dock.classList.toggle('is-whole', b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1);
	}

	// ---------------------------------------------------------------- sliding the bar along its edge

	private get upright(): boolean {
		return this.place === 'left' || this.place === 'right';
	}

	/** How long the edge is that the bar stands at, and where it begins, window px */
	private edge(): { from: number; span: number } {
		const r = this.root.getBoundingClientRect();
		if (this.upright) return { from: r.top, span: r.height };
		// Along the top or bottom the overview, when it is there, has the right-hand end.
		const over = this.root.querySelector('.foolscap-overview')?.getBoundingClientRect();
		return { from: r.left, span: r.width - (over?.width ?? 0) };
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (this.press || this.place === 'header' || (e.pointerType === 'mouse' && e.button !== 0)) return;
		const d = this.dock.getBoundingClientRect();
		const at = this.surface.host.tools.barAt[this.place] ?? 0.5;
		this.press = {
			id: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			grab: this.upright ? e.clientY - d.top : e.clientX - d.left,
			timer: this.win.setTimeout(this.lift, HOLD),
			held: false,
			at,
			from: this.place,
		};
	};

	private readonly lift = (): void => {
		const p = this.press;
		if (!p) return;
		p.held = true;
		this.closePopover();
		this.dock.classList.add('is-held');
		try {
			this.dock.setPointerCapture(p.id);
		} catch {
			// Not a live pointer; the slide still works while the pointer stays over the bar.
		}
	};

	private readonly onMoved = (e: PointerEvent): void => {
		const p = this.press;
		if (!p || e.pointerId !== p.id) return;
		if (!p.held) {
			// It moved before it was picked up: a scroll of the bar or a slip, not a slide.
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) this.drop(false);
			return;
		}
		e.preventDefault();
		// Carried well clear of its edge and nearer another, it goes to stand at that one, if the host can keep it there.
		if (this.surface.host.moveToolbar && this.place !== 'header') {
			const r = this.root.getBoundingClientRect();
			const over = this.root.querySelector('.foolscap-overview')?.getBoundingClientRect();
			const side = edgeFor(e.clientX - r.left, e.clientY - r.top, r.width - (over?.width ?? 0), r.height, this.place);
			if (side !== this.place) {
				this.stand(side);
				// It is held by its middle from here on: where it was taken hold of means nothing on an edge that runs the other way.
				const now = this.dock.getBoundingClientRect();
				p.grab = (this.upright ? now.height : now.width) / 2;
			}
		}
		const d = this.dock.getBoundingClientRect();
		const { from, span } = this.edge();
		const lead = (this.upright ? e.clientY : e.clientX) - p.grab - from;
		p.at = edgePlace(lead, this.upright ? d.height : d.width, span, FLARE);
		this.dock.style.setProperty('--foolscap-dock-at', String(p.at));
	};

	private readonly onUp = (e: PointerEvent): void => {
		if (this.press && e.pointerId === this.press.id) this.drop(e.type === 'pointerup');
	};

	/** The press is over. One that had picked the bar up leaves it where it was taken, or puts it back if it was called off. */
	private drop(keep: boolean): void {
		const p = this.press;
		if (!p) return;
		this.press = null;
		this.win.clearTimeout(p.timer);
		if (!p.held) return;
		this.dock.classList.remove('is-held');
		this.slid = true;
		// The click, if one is coming, comes before this.
		this.win.setTimeout(() => (this.slid = false), 0);
		const host = this.surface.host;
		const tools = host.tools;
		// Called off, it goes back to the edge it was picked up from.
		if (!keep && this.place !== p.from) this.stand(p.from);
		const side = this.place as BarSide;
		const was = tools.barAt[side] ?? 0.5;
		if (keep && side !== p.from) host.moveToolbar?.(side);
		if (keep && (p.at !== was || side !== p.from)) {
			tools.barAt = { ...tools.barAt, [side]: p.at };
			host.toolsChanged();
		} else this.dock.style.setProperty('--foolscap-dock-at', String(was));
	}

	// A finger that has picked the bar up must not scroll it as well.
	private readonly onTouchMove = (e: TouchEvent): void => {
		if (this.press?.held && e.cancelable) e.preventDefault();
	};

	private readonly onClick = (e: MouseEvent): void => {
		if (!this.slid) return;
		this.slid = false;
		e.stopPropagation();
		e.preventDefault();
	};

	// A held finger asks the system for a menu; the hold is for picking the bar up.
	private readonly onMenu = (e: Event): void => {
		if (this.press) e.preventDefault();
	};

	/** Bring every control in line with the current tool state. */
	refresh(): void {
		this.settle();
		const t = this.surface.host.tools;
		if (this.shownPen !== t.pen) {
			this.toolBtns.pen.replaceChildren();
			svgIcon(this.toolBtns.pen, PEN_ICONS[t.pen], 'foolscap-pen-icon');
			this.shownPen = t.pen;
		}
		for (const kind of Object.keys(this.toolBtns) as Tool[]) this.toolBtns[kind].classList.toggle('is-active', t.tool === kind);
		this.overviewBtn.classList.toggle('is-on', t.overview);
		const always = this.surface.zooms.pinch;
		if (always !== this.shownAlways) {
			this.shownAlways = always;
			this.zoomBtn.replaceChildren();
			this.surface.host.icon(this.zoomBtn, always ? 'zoom-out' : 'zoom-in');
			this.zoomBtn.setAttribute('aria-label', always ? 'Whole page width' : 'Pinch to zoom');
		}
		this.zoomBtn.classList.toggle('is-on', always ? this.surface.zoomLevel > 1 : this.surface.pinch);
		const full = this.surface.host.full?.on() ?? false;
		if (this.fullBtn && full !== this.shownFull) {
			this.shownFull = full;
			this.fullBtn.replaceChildren();
			this.surface.host.icon(this.fullBtn, full ? 'minimize' : 'maximize');
			this.fullBtn.classList.toggle('is-on', full);
			this.fullBtn.setAttribute('aria-label', full ? 'Leave full screen' : 'Full screen');
			this.leaveFull?.classList.toggle('is-visible', full);
		}
		setDisabled(this.undoBtn, !this.surface.canUndo);
		setDisabled(this.redoBtn, !this.surface.canRedo);
		this.favBtn.classList.toggle('is-on', t.palette);
		this.dimBtn.hidden = !this.surface.host.dim?.();
		// The setting may have changed: a bar that should not be faint is not, and one that may be starts its wait.
		const fades = Math.min(1, Math.max(0.1, this.surface.host.fade?.() ?? 1));
		if (fades !== this.fades) {
			this.fades = fades;
			this.dock.style.setProperty('--foolscap-dock-faint', String(fades));
			this.wake();
		}
		this.palette.refresh();
		this.ring.refresh();
		const alert = this.surface.host.alert?.() ?? null;
		this.alertBtn.hidden = !alert;
		if (alert) this.alertBtn.setAttribute('aria-label', alert.label);
		if (this.popover) {
			// A tool's popover belongs to that tool; if the tool changed elsewhere, it no longer applies.
			const kind = this.popover.kind;
			if (kind !== 'page' && kind !== 'insert' && kind !== t.tool) this.closePopover();
			else this.popover.refresh();
		}
	}

	private toggle(kind: PopoverKind, anchor: HTMLElement): void {
		if (this.popover?.kind === kind) {
			this.closePopover();
			return;
		}
		this.closePopover();
		const node = el(this.root, 'div', 'foolscap-popover');
		this.popover = { kind, node, anchor, refresh: BUILD[kind](node, this.surface) };
		anchor.classList.add('is-open');
		this.position();
	}

	/** Beside the bar and level with the button that opened it, or under it in the title bar; always inside the view. */
	private position(): void {
		const p = this.popover;
		if (!p) return;
		const node = p.node;
		const root = this.root.getBoundingClientRect();
		const bar = this.bar.getBoundingClientRect();
		const a = p.anchor.getBoundingClientRect();
		node.style.maxHeight = `${Math.max(120, root.height - 16)}px`;
		const w = node.offsetWidth;
		const h = node.offsetHeight;
		let left: number;
		let top = Math.max(8, Math.min(a.top - root.top - 12, root.height - h - 8));
		if (this.place === 'header') {
			left = a.left - root.left + a.width / 2 - w / 2;
			top = 8;
		} else if (this.place === 'top' || this.place === 'bottom') {
			// Under a bar along the top, over one along the bottom, centred on the button.
			left = a.left - root.left + a.width / 2 - w / 2;
			top = this.place === 'top' ? bar.bottom - root.top + 10 : bar.top - root.top - h - 10;
			top = Math.max(8, Math.min(top, root.height - h - 8));
		} else if (this.place === 'right') {
			left = bar.left - root.left - w - 10;
		} else {
			left = bar.right - root.left + 10;
		}
		node.style.left = `${Math.max(8, Math.min(left, root.width - w - 8))}px`;
		node.style.top = `${top}px`;
	}

	/** How far in from the left of the view the bar reaches, css px, when it stands there; 0 when it is anywhere else. */
	get leftReach(): number {
		if (this.place !== 'left') return 0;
		return this.bar.getBoundingClientRect().right - this.root.getBoundingClientRect().left;
	}

	closePopover(): void {
		if (!this.popover) return;
		this.popover.node.remove();
		this.popover.anchor.classList.remove('is-open');
		this.popover = null;
	}

	destroy(): void {
		this.root.removeEventListener('pointerdown', this.onRootDown, true);
		this.drop(false);
		this.win.clearTimeout(this.idleTimer);
		this.sizes.disconnect();
		this.closePopover();
		this.palette.destroy();
		this.ring.destroy();
		this.bar.remove();
		this.dock.remove();
	}
}

// The toolbar and the popovers that open from it. The bar floats at either side of the
// page, or sits in the app's own title bar, out of the way of the margins.

import { button, el, setDisabled, svgIcon } from './dom';
import { Palette, Ring } from './favorites';
import type { Tool, ToolbarPlace } from './host';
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
	private readonly bar: HTMLElement;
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
		this.bar = el(root, 'div', 'foolscap-toolbar');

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
		// The favourite pens, floating over the page: there or not, as the overview is.
		this.favBtn = this.button('Favorite pens', () => {
			tools().palette = !tools().palette;
			host.toolsChanged();
		});
		host.icon(this.favBtn, 'star');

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
		const home = place === 'header' && want.slot ? want.slot : this.root;
		if (place === this.place && this.bar.parentElement === home) return;
		this.closePopover();
		this.place = place;
		home.appendChild(this.bar);
		this.bar.classList.toggle('is-header', place === 'header');
		this.bar.classList.toggle('is-right', place === 'right');
		this.bar.classList.toggle('is-top', place === 'top');
		this.bar.classList.toggle('is-bottom', place === 'bottom');
		this.root.dataset.toolbar = place;
	}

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

	/** How far in from the left of the view the bar reaches, css px, when it floats there; 0 when it is anywhere else. */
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
		this.closePopover();
		this.palette.destroy();
		this.ring.destroy();
		this.bar.remove();
	}
}

// The floating toolbar and the popovers that open from it.

import { inkColor } from '../ink/colors';
import { button, el, setDisabled, svgIcon } from './dom';
import { PEN_ICONS } from './icons';
import { buildEraserPopover, buildHighlighterPopover, buildPagePopover, buildPenPopover } from './popovers';
import type { Surface } from './surface';

type PopoverKind = 'pen' | 'highlighter' | 'eraser' | 'page';

export class Toolbar {
	private readonly bar: HTMLElement;
	private readonly penBtn: HTMLElement;
	private readonly highlightBtn: HTMLElement;
	private readonly eraserBtn: HTMLElement;
	private readonly undoBtn: HTMLElement;
	private readonly redoBtn: HTMLElement;
	private readonly pageBtn: HTMLElement;
	private readonly overviewBtn: HTMLElement;
	private readonly zoomBtn: HTMLElement;
	private readonly inkDot: HTMLElement;
	private popover: { kind: PopoverKind; node: HTMLElement; refresh: () => void } | null = null;
	private shownPen = '';

	constructor(
		private readonly root: HTMLElement,
		private readonly surface: Surface,
	) {
		const host = surface.host;
		const tools = () => host.tools;
		this.bar = el(root, 'div', 'foolscap-toolbar');

		// A tool's button selects it; pressed again, it opens that tool's settings.
		const tool = (kind: 'pen' | 'highlighter' | 'eraser', label: string): HTMLElement => {
			const b: HTMLElement = this.button(label, () => {
				if (tools().tool !== kind) surface.setTool(kind);
				else this.toggle(kind, b);
			});
			return b;
		};
		this.penBtn = tool('pen', 'Pen');
		this.highlightBtn = tool('highlighter', 'Highlighter');
		host.icon(this.highlightBtn, 'highlighter');
		this.eraserBtn = tool('eraser', 'Eraser');
		host.icon(this.eraserBtn, 'eraser');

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
		this.zoomBtn = this.button('Pinch to zoom', () => surface.setPinch(!surface.pinch));
		host.icon(this.zoomBtn, 'zoom-in');

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		const ink = this.button('Ink', () => {
			// The colour of whichever writing tool is, or was last, in hand.
			const kind = tools().tool === 'eraser' ? tools().last : (tools().tool as 'pen' | 'highlighter');
			if (tools().tool !== kind) surface.setTool(kind);
			if (this.popover?.kind !== kind) this.toggle(kind, kind === 'pen' ? this.penBtn : this.highlightBtn);
		});
		this.inkDot = el(ink, 'span', 'foolscap-ink-dot');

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

	/** Bring every control in line with the current tool state. */
	refresh(): void {
		const t = this.surface.host.tools;
		if (this.shownPen !== t.pen) {
			this.penBtn.replaceChildren();
			svgIcon(this.penBtn, PEN_ICONS[t.pen], 'foolscap-pen-icon');
			this.shownPen = t.pen;
		}
		this.penBtn.classList.toggle('is-active', t.tool === 'pen');
		this.highlightBtn.classList.toggle('is-active', t.tool === 'highlighter');
		this.eraserBtn.classList.toggle('is-active', t.tool === 'eraser');
		this.overviewBtn.classList.toggle('is-on', t.overview);
		this.zoomBtn.classList.toggle('is-on', this.surface.pinch);
		setDisabled(this.undoBtn, !this.surface.canUndo);
		setDisabled(this.redoBtn, !this.surface.canRedo);
		const marker = t.tool === 'eraser' ? t.last : t.tool;
		this.inkDot.style.background =
			marker === 'highlighter' ? inkColor(t.highlighter.color, false) : inkColor(t.color, this.root.classList.contains('is-dark-paper'));
		if (this.popover) {
			// A tool's popover belongs to that tool; if the tool changed elsewhere, it no longer applies.
			if (this.popover.kind !== 'page' && this.popover.kind !== t.tool) this.closePopover();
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
		const build = { pen: buildPenPopover, highlighter: buildHighlighterPopover, eraser: buildEraserPopover, page: buildPagePopover }[kind];
		this.popover = { kind, node, refresh: build(node, this.surface) };
		this.pageBtn.classList.toggle('is-open', kind === 'page');
		this.place(node, anchor);
	}

	/** Beside the toolbar, level with the button that opened it, kept inside the view. */
	private place(node: HTMLElement, anchor: HTMLElement): void {
		const root = this.root.getBoundingClientRect();
		const bar = this.bar.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		node.style.maxHeight = `${Math.max(120, root.height - 16)}px`;
		const h = node.offsetHeight;
		const top = Math.max(8, Math.min(a.top - root.top - 12, root.height - h - 8));
		node.style.left = `${bar.right - root.left + 10}px`;
		node.style.top = `${top}px`;
	}

	closePopover(): void {
		if (!this.popover) return;
		this.popover.node.remove();
		this.popover = null;
		this.pageBtn.classList.remove('is-open');
	}

	destroy(): void {
		this.root.removeEventListener('pointerdown', this.onRootDown, true);
		this.closePopover();
		this.bar.remove();
	}
}

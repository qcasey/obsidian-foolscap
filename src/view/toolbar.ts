// The floating toolbar and the popovers that open from it.

import { inkColor } from '../ink/colors';
import { el, svgIcon } from './dom';
import { PEN_ICONS } from './icons';
import { buildEraserPopover, buildPagePopover, buildPenPopover } from './popovers';
import type { Surface } from './surface';

type PopoverKind = 'pen' | 'eraser' | 'page';

export class Toolbar {
	private readonly bar: HTMLElement;
	private readonly penBtn: HTMLButtonElement;
	private readonly eraserBtn: HTMLButtonElement;
	private readonly undoBtn: HTMLButtonElement;
	private readonly redoBtn: HTMLButtonElement;
	private readonly pageBtn: HTMLButtonElement;
	private readonly inkBtn: HTMLButtonElement;
	private readonly inkDot: HTMLElement;
	private popover: { kind: PopoverKind; node: HTMLElement; refresh: () => void } | null = null;
	private shownPen = '';

	constructor(
		private readonly root: HTMLElement,
		private readonly surface: Surface,
	) {
		const host = surface.host;
		this.bar = el(root, 'div', 'foolscap-toolbar');

		this.penBtn = this.button('Pen', () => {
			if (host.tools.tool !== 'pen') surface.setTool('pen');
			else this.toggle('pen', this.penBtn);
		});
		this.eraserBtn = this.button('Eraser', () => {
			if (host.tools.tool !== 'eraser') surface.setTool('eraser');
			else this.toggle('eraser', this.eraserBtn);
		});
		host.icon(this.eraserBtn, 'eraser');

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		this.undoBtn = this.button('Undo', () => surface.undo());
		host.icon(this.undoBtn, 'undo-2');
		this.redoBtn = this.button('Redo', () => surface.redo());
		host.icon(this.redoBtn, 'redo-2');

		el(this.bar, 'div', 'foolscap-toolbar-sep');
		this.pageBtn = this.button('Page', () => this.toggle('page', this.pageBtn));
		host.icon(this.pageBtn, 'notepad-text');
		this.inkBtn = this.button('Ink', () => {
			if (host.tools.tool !== 'pen') surface.setTool('pen');
			this.toggle('pen', this.penBtn);
		});
		this.inkDot = el(this.inkBtn, 'span', 'foolscap-ink-dot');

		// A tap anywhere that is not the toolbar or its popover puts the popover away.
		root.addEventListener('pointerdown', this.onRootDown, true);
		this.refresh();
	}

	private button(label: string, onClick: () => void): HTMLButtonElement {
		const b = el(this.bar, 'button', 'foolscap-tool clickable-icon');
		b.type = 'button';
		b.setAttribute('aria-label', label);
		b.addEventListener('click', onClick);
		return b;
	}

	private readonly onRootDown = (e: PointerEvent): void => {
		if (!this.popover || !(e.target instanceof Node)) return;
		if (this.popover.node.contains(e.target) || this.bar.contains(e.target)) return;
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
		this.eraserBtn.classList.toggle('is-active', t.tool === 'eraser');
		this.undoBtn.disabled = !this.surface.canUndo;
		this.redoBtn.disabled = !this.surface.canRedo;
		this.inkDot.style.background = inkColor(t.color, this.root.classList.contains('is-dark-paper'));
		if (this.popover) {
			// The popover belongs to a tool; if the tool changed elsewhere, it no longer applies.
			if ((this.popover.kind === 'pen' && t.tool !== 'pen') || (this.popover.kind === 'eraser' && t.tool !== 'eraser')) {
				this.closePopover();
			} else {
				this.popover.refresh();
			}
		}
	}

	private toggle(kind: PopoverKind, anchor: HTMLElement): void {
		if (this.popover?.kind === kind) {
			this.closePopover();
			return;
		}
		this.closePopover();
		const node = el(this.root, 'div', 'foolscap-popover');
		const refresh =
			kind === 'pen'
				? buildPenPopover(node, this.surface)
				: kind === 'eraser'
					? buildEraserPopover(node, this.surface)
					: buildPagePopover(node, this.surface);
		this.popover = { kind, node, refresh };
		this.pageBtn.classList.toggle('is-open', kind === 'page');
		this.place(node, anchor);
	}

	/** Beside the toolbar, level with the button that opened it, kept inside the view. */
	private place(node: HTMLElement, anchor: HTMLElement): void {
		const root = this.root.getBoundingClientRect();
		const bar = this.bar.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		const h = node.offsetHeight;
		const top = Math.max(8, Math.min(a.top - root.top - 12, root.height - h - 8));
		node.style.left = `${bar.right - root.left + 10}px`;
		node.style.top = `${top}px`;
		node.style.maxHeight = `${Math.max(120, root.height - 16)}px`;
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

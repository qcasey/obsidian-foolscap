// Bookmarks: tabs at the left edge of the page, each keeping a place. A finger or a mouse
// drags one up or down the page, and so does the pen while the lasso is in hand. With any
// other tool the pen writes straight over them, as it does over cards. A tap on one opens
// its buttons: a colour, a link to it for another note, and Remove.

import { BOOKMARK_COLORS, type Bookmark, type BookmarkColor } from '../model/notebook';
import { button, el } from './dom';

export interface BookmarkHost {
	icon(el: HTMLElement, name: string): void;
	/** mm down the notebook to css px down the column, and back, held to the paper */
	toCss(y: number): number;
	toDoc(css: number): number;
	/** May this pointer take hold of a bookmark just now? */
	grabs(e: PointerEvent): boolean;
	/** A bookmark was dragged to a new place, mm */
	moved(mark: Bookmark, y: number): void;
	tint(mark: Bookmark, color: BookmarkColor): void;
	/** Ask for a new name for the bookmark. Absent where there is no way to ask. */
	rename?(mark: Bookmark): void;
	/** Copy a link to the bookmark. Absent where a link would lead nowhere. */
	link?(mark: Bookmark): void;
	remove(mark: Bookmark): void;
}

/** How far a pointer travels, css px, before a press is a drag and not a tap */
const SLOP = 5;

interface Drag {
	id: number;
	mark: Bookmark;
	node: HTMLElement;
	/** Where the pointer went down in the window, and how far that was below the bookmark's own line */
	from: number;
	grab: number;
	/** Where the drag has brought it, mm; null until it has moved */
	y: number | null;
}

export class BookmarkLayer {
	private readonly nodes = new Map<Bookmark, HTMLElement>();
	private drag: Drag | null = null;
	/** The bookmark showing its buttons */
	private open: Bookmark | null = null;
	private flashTimer = 0;

	constructor(
		private readonly root: HTMLElement,
		private readonly column: HTMLElement,
		private readonly host: BookmarkHost,
	) {
		root.addEventListener('pointerdown', this.onRootDown, true);
	}

	/** Bring the tabs in line with the notebook's bookmarks, at the current zoom. */
	sync(marks: readonly Bookmark[]): void {
		for (const [mark, node] of this.nodes) {
			if (marks.includes(mark)) continue;
			node.remove();
			this.nodes.delete(mark);
			if (this.open === mark) this.open = null;
			if (this.drag?.mark === mark) this.drag = null;
		}
		for (const mark of marks) {
			let node = this.nodes.get(mark);
			if (!node) {
				node = this.make(mark);
				this.nodes.set(mark, node);
			}
			if (this.drag?.mark !== mark) node.style.top = `${this.host.toCss(mark.y)}px`;
			// The tab, and the line it draws while dragged, take the colour from here.
			node.style.color = BOOKMARK_COLORS[mark.color];
			const name = node.querySelector('.foolscap-bookmark-name span');
			if (name && name.textContent !== `^${mark.id}`) name.textContent = `^${mark.id}`;
			for (const dot of Array.from(node.querySelectorAll<HTMLElement>('.foolscap-bookmark-color'))) {
				dot.classList.toggle('is-active', dot.dataset.color === mark.color);
			}
		}
	}

	/** Draw the eye to a bookmark for a moment: the one a link has just led to. */
	flash(mark: Bookmark): void {
		const node = this.nodes.get(mark);
		if (!node) return;
		const win = node.ownerDocument.defaultView ?? window;
		win.clearTimeout(this.flashTimer);
		for (const n of this.nodes.values()) n.classList.remove('is-found');
		// Read back, so that taking the class off and putting it on again starts the animation over.
		void node.offsetWidth;
		node.classList.add('is-found');
		this.flashTimer = win.setTimeout(() => node.classList.remove('is-found'), 1600);
	}

	destroy(): void {
		this.root.removeEventListener('pointerdown', this.onRootDown, true);
		(this.root.ownerDocument.defaultView ?? window).clearTimeout(this.flashTimer);
		for (const node of this.nodes.values()) node.remove();
		this.nodes.clear();
	}

	private make(mark: Bookmark): HTMLElement {
		const node = el(this.column, 'div', 'foolscap-bookmark');
		node.setAttribute('aria-label', 'Bookmark');
		el(node, 'div', 'foolscap-bookmark-tab');
		const menu = el(node, 'div', 'foolscap-bookmark-menu');
		for (const color of Object.keys(BOOKMARK_COLORS) as BookmarkColor[]) {
			const dot = button(menu, 'foolscap-bookmark-color', color[0]?.toUpperCase() + color.slice(1), () => this.host.tint(mark, color));
			dot.dataset.color = color;
			dot.style.background = BOOKMARK_COLORS[color];
		}
		// Its name, as a link would end: pressed, it asks for another.
		const name = this.host.rename
			? button(menu, 'foolscap-bookmark-name', 'Rename this bookmark', () => this.host.rename?.(mark))
			: el(menu, 'div', 'foolscap-bookmark-name');
		el(name, 'span');
		if (this.host.rename) this.host.icon(name, 'pencil');
		if (this.host.link) {
			const link = button(menu, 'foolscap-bookmark-button', 'Copy a link to this bookmark', () => this.host.link?.(mark));
			this.host.icon(link, 'link-2');
		}
		const remove = button(menu, 'foolscap-bookmark-button', 'Remove bookmark', () => this.host.remove(mark));
		this.host.icon(remove, 'trash-2');
		node.addEventListener('pointerdown', (e) => this.onDown(e, mark, node));
		node.addEventListener('pointermove', this.onMove);
		node.addEventListener('pointerup', this.onUp);
		node.addEventListener('pointercancel', this.onUp);
		// A finger that has hold of a bookmark is not scrolling the page.
		node.addEventListener(
			'touchstart',
			(e) => {
				if (e.cancelable && !(e.target instanceof Element && e.target.closest('.foolscap-bookmark-menu'))) e.preventDefault();
			},
			{ passive: false },
		);
		return node;
	}

	private setOpen(mark: Bookmark | null): void {
		if (this.open) this.nodes.get(this.open)?.classList.remove('is-open');
		this.open = mark;
		if (mark) this.nodes.get(mark)?.classList.add('is-open');
	}

	/** A press anywhere but on the open bookmark puts its buttons away. */
	private readonly onRootDown = (e: PointerEvent): void => {
		if (!this.open || !(e.target instanceof Node)) return;
		if (!this.nodes.get(this.open)?.contains(e.target)) this.setOpen(null);
	};

	private onDown(e: PointerEvent, mark: Bookmark, node: HTMLElement): void {
		// Its buttons look after themselves, whatever is pressing them; the page must not take the press for ink.
		if (e.target instanceof Element && e.target.closest('.foolscap-bookmark-menu')) {
			e.stopPropagation();
			return;
		}
		// Not for this pointer: the press goes on to the page, and the pen writes.
		if (this.drag || !this.host.grabs(e)) return;
		e.stopPropagation();
		e.preventDefault();
		const line = this.column.getBoundingClientRect().top + this.host.toCss(mark.y);
		this.drag = { id: e.pointerId, mark, node, from: e.clientY, grab: e.clientY - line, y: null };
		try {
			node.setPointerCapture(e.pointerId);
		} catch {
			// A synthetic pointer; dragging still works while it stays over the tab.
		}
	}

	private readonly onMove = (e: PointerEvent): void => {
		const d = this.drag;
		if (!d || e.pointerId !== d.id) return;
		e.stopPropagation();
		if (d.y === null && Math.abs(e.clientY - d.from) < SLOP) return;
		if (d.y === null) {
			this.setOpen(null);
			d.node.classList.add('is-dragging');
		}
		d.y = this.host.toDoc(e.clientY - d.grab - this.column.getBoundingClientRect().top);
		d.node.style.top = `${this.host.toCss(d.y)}px`;
	};

	private readonly onUp = (e: PointerEvent): void => {
		const d = this.drag;
		if (!d || e.pointerId !== d.id) return;
		e.stopPropagation();
		this.drag = null;
		d.node.classList.remove('is-dragging');
		try {
			d.node.releasePointerCapture(e.pointerId);
		} catch {
			// Never captured.
		}
		if (e.type === 'pointercancel') {
			d.node.style.top = `${this.host.toCss(d.mark.y)}px`;
		} else if (d.y === null) {
			this.setOpen(this.open === d.mark ? null : d.mark);
		} else {
			this.host.moved(d.mark, d.y);
		}
	};
}

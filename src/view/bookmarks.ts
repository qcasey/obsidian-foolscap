// Bookmarks: tabs at the left edge of the page, each keeping a place. A finger or a mouse
// drags one up or down the page, and so does the pen while the lasso is in hand. With any
// other tool the pen writes straight over them, as it does over cards. A tap on one opens
// its buttons: a colour, its name, a link to it for another note, and Remove.
//
// A name the writer gave is written on the tab. Naming is done in a bar at the top of the
// page, where the keyboard on the screen cannot cover it; the page is moved if the bookmark
// itself would be under the keyboard.

import { BOOKMARK_COLORS, bookmarkName, type Bookmark, type BookmarkColor } from '../model/notebook';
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
	/** A name was typed for the bookmark. Says whether it was taken; if not, the bar stays for another try. */
	rename(mark: Bookmark, raw: string): boolean;
	/** The bookmark is being named: have it where it can be seen, between these two heights in the window, css px. */
	reveal(mark: Bookmark, top: number, bottom: number): void;
	/** Copy a link to the bookmark. Absent where a link would lead nowhere. */
	link?(mark: Bookmark): void;
	remove(mark: Bookmark): void;
}

/** How far a pointer travels, css px, before a press is a drag and not a tap */
const SLOP = 5;

/**
 * What is written on a bookmark's tab: the name the writer gave it, with spaces for its
 * hyphens. The names bookmarks are given to begin with (mark-3) say nothing, and are left off.
 */
export function bookmarkLabel(id: string): string {
	return /^mark-\d+$/i.test(id) ? '' : id.replace(/-/g, ' ');
}

const NAME_HELP =
	'The name is written on the bookmark, and is what a link to it ends in. Letters, digits and hyphens; a space becomes a hyphen. A link made with the old name will no longer find it.';

interface Naming {
	mark: Bookmark;
	bar: HTMLElement;
	input: HTMLInputElement;
}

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
	/** The bookmark being named, and the bar it is named in */
	private naming: Naming | null = null;
	private readonly win: Window;

	constructor(
		private readonly root: HTMLElement,
		private readonly column: HTMLElement,
		private readonly host: BookmarkHost,
	) {
		this.win = root.ownerDocument.defaultView ?? window;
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
			if (this.naming?.mark === mark) this.endNaming();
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
			// While it is being named the tab shows what is being typed.
			if (this.naming?.mark !== mark) this.label(node, bookmarkLabel(mark.id));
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
		this.endNaming();
		for (const node of this.nodes.values()) node.remove();
		this.nodes.clear();
	}

	/** Write a name on a tab, or none. */
	private label(node: HTMLElement, text: string): void {
		const label = node.querySelector('.foolscap-bookmark-label');
		if (label && label.textContent !== text) label.textContent = text;
		node.classList.toggle('is-named', text !== '');
	}

	/** Open the bar a bookmark is named in, at the top of the page. */
	private startNaming(mark: Bookmark): void {
		this.endNaming();
		this.setOpen(null);
		const bar = el(this.root, 'div', 'foolscap-naming');
		// The page must not take a press in the bar for ink, nor for a press elsewhere.
		bar.addEventListener('pointerdown', (e) => e.stopPropagation());
		const row = el(bar, 'div', 'foolscap-naming-row');
		const input = el(row, 'input', 'foolscap-naming-input');
		input.type = 'text';
		input.maxLength = 60;
		input.placeholder = 'Name this bookmark';
		input.setAttribute('aria-label', 'Name of this bookmark');
		input.setAttribute('autocapitalize', 'words');
		input.setAttribute('autocorrect', 'off');
		input.setAttribute('enterkeyhint', 'done');
		input.spellcheck = false;
		input.value = bookmarkLabel(mark.id);
		const help = el(bar, 'div', 'foolscap-naming-help', NAME_HELP);
		help.hidden = true;
		const info = button(row, 'foolscap-naming-button', 'More about bookmark names', () => {
			help.hidden = !help.hidden;
			info.classList.toggle('is-active', !help.hidden);
		});
		this.host.icon(info, 'info');
		const cancel = button(row, 'foolscap-naming-button', 'Cancel', () => this.endNaming());
		this.host.icon(cancel, 'x');
		const save = button(row, 'foolscap-naming-button is-save', 'Save', () => this.saveNaming());
		this.host.icon(save, 'check');
		input.addEventListener('input', () => {
			const node = this.nodes.get(mark);
			if (node) this.label(node, bookmarkLabel(bookmarkName(input.value)));
		});
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Enter' && !e.isComposing) this.saveNaming();
			else if (e.key === 'Escape') this.endNaming();
		});
		this.naming = { mark, bar, input };
		const view = this.win.visualViewport;
		view?.addEventListener('resize', this.placeNaming);
		view?.addEventListener('scroll', this.placeNaming);
		this.placeNaming();
		// Focused in the press that asked for it: the keyboard on an iPad comes up only for that.
		input.focus({ preventScroll: true });
		input.select();
	}

	private saveNaming(): void {
		const n = this.naming;
		if (!n) return;
		// Nothing typed, or the name it has: left as it is.
		const typed = bookmarkName(n.input.value);
		if (!typed || typed === n.mark.id || this.host.rename(n.mark, n.input.value)) this.endNaming();
		else n.input.focus({ preventScroll: true });
	}

	private endNaming(): void {
		const n = this.naming;
		if (!n) return;
		this.naming = null;
		const view = this.win.visualViewport;
		view?.removeEventListener('resize', this.placeNaming);
		view?.removeEventListener('scroll', this.placeNaming);
		n.bar.remove();
		const node = this.nodes.get(n.mark);
		if (node) this.label(node, bookmarkLabel(n.mark.id));
	}

	/**
	 * Keep the bar and the bookmark in the part of the window that can be seen. A keyboard on
	 * the screen takes the lower part of it, and may slide the whole window up to do so.
	 */
	private readonly placeNaming = (): void => {
		const n = this.naming;
		if (!n) return;
		const view = this.win.visualViewport;
		const root = this.root.getBoundingClientRect();
		const top = Math.max(root.top, view ? view.offsetTop : 0);
		const bottom = Math.min(root.bottom, view ? view.offsetTop + view.height : this.win.innerHeight);
		n.bar.style.top = `${Math.round(top - root.top + 10)}px`;
		this.host.reveal(n.mark, top + n.bar.offsetHeight + 28, bottom - 28);
	};

	private make(mark: Bookmark): HTMLElement {
		const node = el(this.column, 'div', 'foolscap-bookmark');
		node.setAttribute('aria-label', 'Bookmark');
		const tab = el(node, 'div', 'foolscap-bookmark-tab');
		el(tab, 'span', 'foolscap-bookmark-label');
		const menu = el(node, 'div', 'foolscap-bookmark-menu');
		for (const color of Object.keys(BOOKMARK_COLORS) as BookmarkColor[]) {
			const dot = button(menu, 'foolscap-bookmark-color', color[0]?.toUpperCase() + color.slice(1), () => this.host.tint(mark, color));
			dot.dataset.color = color;
			dot.style.background = BOOKMARK_COLORS[color];
		}
		// Its name, as a link would end: pressed, it asks for another.
		const name = button(menu, 'foolscap-bookmark-name', 'Rename this bookmark', () => this.startNaming(mark));
		el(name, 'span');
		this.host.icon(name, 'pencil');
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
		// A press on the page while a bookmark is being named leaves the name as it was.
		if (this.naming && e.target instanceof Node && !this.naming.bar.contains(e.target)) this.endNaming();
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

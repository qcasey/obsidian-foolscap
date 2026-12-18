// Favourite pens away from the pen's popover: a row of large buttons that floats over
// the page, for changing pens in one tap. A button in the toolbar shows and hides it.
// It can be dragged anywhere in the view, and stays where it is put. Taken to the left
// or right side it stands there as a column. Or, instead of the row, a ring: the pens
// and the highlighter in a circle round a grey dot, which opens and shuts it and is the
// only part that drags it.

import { inkColor } from '../ink/colors';
import { PENS } from '../ink/pens';
import { button, clamp, el, svgIcon } from './dom';
import { sameFavorite, selectTool, useFavorite, type Favorite, type PalettePlace, type SurfaceHost } from './host';
import { PEN_ICONS } from './icons';

/** What a favourite is called where there is no room to draw it: its own name, or the pen and its size. */
export function favoriteLabel(f: Favorite): string {
	return f.name || `${PENS[f.pen].name}, ${Number(f.state.size.toFixed(2))} mm`;
}

/** The few characters that tell one favourite from another under its picture: its name, or its tip size. */
export function favoriteCaption(f: Favorite): string {
	return f.name || `${Number(f.state.size.toFixed(2))}`;
}

/** The kind of pen a favourite is, drawn in its own ink. */
export function favoriteIcon(parent: HTMLElement, f: Favorite, dark: boolean): void {
	svgIcon(parent, PEN_ICONS[f.pen], 'foolscap-pen-icon foolscap-fav-icon').style.color = inkColor(f.color, dark);
}

/** A large button for a favourite: the pen in its ink, and its name or size under it. */
function bigButton(parent: HTMLElement, f: Favorite, dark: boolean, onPress: () => void): HTMLElement {
	const b = button(parent, 'foolscap-fav-big', favoriteLabel(f), onPress);
	favoriteIcon(b, f, dark);
	el(b, 'span', 'foolscap-fav-caption', favoriteCaption(f));
	return b;
}

/** How far a press on the row may travel and still be a tap, css px */
const SLOP = 6;
/** How long a press on the row is held still before the button that hides it comes up, ms */
const HOLD = 500;
/** Kept between the row and the edges of the view, css px */
const GAP = 8;
/**
 * A pen dragging the row this near a side of the view stands it up as a column there, and it
 * lies down again once the pen is that far away, css px. The two differ so that it does not
 * flicker between them.
 */
const SIDE_IN = 56;
const SIDE_OUT = 110;

/** The favourites in a row over the page. */
export class Palette {
	private readonly bar: HTMLElement;
	private readonly row: HTMLElement;
	private readonly win: Window;
	private shown = '';
	private placed = '';
	private press: {
		id: number;
		/** Where the press began in the window, and where in the row it took hold */
		x: number;
		y: number;
		gx: number;
		gy: number;
		timer: number;
		dragged: boolean;
		held: boolean;
		/** Where the drag has brought the row */
		at: PalettePlace | null;
	} | null = null;
	/** The press that has just ended was a drag or a hold: the click that follows it picks nothing. */
	private spent = false;

	constructor(
		private readonly root: HTMLElement,
		private readonly host: SurfaceHost,
	) {
		this.win = root.ownerDocument.defaultView ?? window;
		this.bar = el(root, 'div', 'foolscap-palette');
		this.row = el(this.bar, 'div', 'foolscap-palette-row');
		// Only there once the row has been held.
		const close = button(this.bar, 'foolscap-palette-close', 'Hide the favorites', () => {
			this.bar.classList.remove('has-close');
			this.host.tools.palette = false;
			this.host.toolsChanged();
		});
		host.icon(close, 'x');
		this.bar.addEventListener('pointerdown', this.onDown);
		this.bar.addEventListener('pointermove', this.onMove);
		this.bar.addEventListener('pointerup', this.onUp);
		this.bar.addEventListener('pointercancel', this.onUp);
		this.bar.addEventListener('click', this.onClick, true);
		root.addEventListener('pointerdown', this.onRootDown, true);
	}

	refresh(): void {
		const t = this.host.tools;
		const on = t.palette && t.paletteShape === 'row';
		this.bar.classList.toggle('is-visible', on);
		if (!on) {
			this.bar.classList.remove('has-close');
			if (this.shown) this.row.replaceChildren();
			this.shown = '';
			return;
		}
		if (!this.press?.dragged) this.place(t.paletteAt);
		// The buttons lie on the app's own background, not on paper: the ink is shown as it would be on that.
		const dark = this.host.dark();
		// Drawn again only when a favourite or the theme has changed, not at every change of tool.
		const sig = JSON.stringify([t.favorites, dark]);
		if (sig !== this.shown) {
			this.shown = sig;
			this.row.replaceChildren();
			for (const f of t.favorites) {
				bigButton(this.row, f, dark, () => {
					useFavorite(t, f);
					this.host.toolsChanged();
				});
			}
			if (!t.favorites.length) el(this.row, 'span', 'foolscap-palette-none', 'No favorite pens yet. The star in the pen\u2019s settings keeps the pen in hand.');
		}
		const at = t.tool === 'pen' ? t.favorites.findIndex((f) => sameFavorite(f, t)) : -1;
		Array.from(this.row.children).forEach((c, i) => c.classList.toggle('is-active', i === at));
	}

	/** Put the row where it was dragged to, or, if it never was, leave it to the style sheet: the middle of the top. */
	private place(at: PalettePlace | null): void {
		const sig = at ? `${at.x} ${at.y} ${at.col}` : '';
		if (sig === this.placed) return;
		this.placed = sig;
		this.bar.classList.toggle('is-placed', !!at);
		this.bar.classList.toggle('is-column', !!at?.col);
		if (!at) return;
		this.bar.style.setProperty('--foolscap-palette-x', String(at.x));
		this.bar.style.setProperty('--foolscap-palette-y', String(at.y));
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (this.press || (e.pointerType === 'mouse' && e.button !== 0)) return;
		if (e.target instanceof Element && e.target.closest('.foolscap-palette-close')) return;
		const r = this.bar.getBoundingClientRect();
		const press = {
			id: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			gx: e.clientX - r.left,
			gy: e.clientY - r.top,
			// Held still, it offers to go away.
			timer: this.win.setTimeout(() => {
				press.held = true;
				this.bar.classList.add('has-close');
			}, HOLD),
			dragged: false,
			held: false,
			at: null as PalettePlace | null,
		};
		this.press = press;
	};

	private readonly onMove = (e: PointerEvent): void => {
		const p = this.press;
		if (!p || e.pointerId !== p.id) return;
		if (!p.dragged) {
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLOP) return;
			p.dragged = true;
			this.win.clearTimeout(p.timer);
			this.bar.classList.add('is-dragging');
			try {
				this.bar.setPointerCapture(p.id);
			} catch {
				// Not a live pointer; the drag still works while the pointer stays over the row.
			}
		}
		e.preventDefault();
		const root = this.root.getBoundingClientRect();
		// Near a side it stands up as a column against that side; well away from both it lies down as a row.
		const fromSide = Math.min(e.clientX - root.left, root.right - e.clientX);
		const col = fromSide < SIDE_IN || (!!(p.at ?? this.host.tools.paletteAt)?.col && fromSide < SIDE_OUT);
		this.bar.classList.toggle('is-column', col);
		// How far across and down the room there is for it, so that it keeps its place when the view changes shape.
		// It has just changed shape, perhaps: the pen keeps hold of it wherever in it the pen now is.
		const w = this.bar.offsetWidth;
		const h = this.bar.offsetHeight;
		const roomX = root.width - 2 * GAP - w;
		const roomY = root.height - 2 * GAP - h;
		const left = e.clientX - Math.min(p.gx, w - 12) - root.left - GAP;
		const top = e.clientY - Math.min(p.gy, h - 12) - root.top - GAP;
		p.at = {
			x: col ? (e.clientX - root.left < root.width / 2 ? 0 : 1) : roomX > 0 ? clamp(left / roomX, 0, 1) : 0.5,
			y: roomY > 0 ? clamp(top / roomY, 0, 1) : 0,
			col,
		};
		this.place(p.at);
	};

	private readonly onUp = (e: PointerEvent): void => {
		const p = this.press;
		if (!p || e.pointerId !== p.id) return;
		this.press = null;
		this.win.clearTimeout(p.timer);
		this.bar.classList.remove('is-dragging');
		if (!p.dragged && !p.held) return;
		this.spent = true;
		// The click, if one is coming, comes before this.
		this.win.setTimeout(() => (this.spent = false), 0);
		if (p.at) {
			this.host.tools.paletteAt = { x: Number(p.at.x.toFixed(4)), y: Number(p.at.y.toFixed(4)), col: p.at.col };
			this.host.toolsChanged();
		}
	};

	private readonly onClick = (e: MouseEvent): void => {
		if (!this.spent) return;
		this.spent = false;
		e.stopPropagation();
		e.preventDefault();
	};

	/** A press anywhere else puts the button that hides the row away again. */
	private readonly onRootDown = (e: PointerEvent): void => {
		if (e.target instanceof Node && !this.bar.contains(e.target)) this.bar.classList.remove('has-close');
	};

	destroy(): void {
		if (this.press) this.win.clearTimeout(this.press.timer);
		this.root.removeEventListener('pointerdown', this.onRootDown, true);
		this.bar.remove();
	}
}

/** Side of a pen in the ring, and the least the ring's radius is (to the middle of its pens), css px. The style sheet says the same. */
const RING_ITEM = 46;
const RING_MIN = 58;
/** Kept between the dot and the edges of the view when the ring is shut, css px: the gap and half the dot. The style sheet says the same. */
const RING_REACH = 26;

/**
 * The favourites in a ring: a grey dot with the pens standing round it, the first at
 * twelve o'clock and the rest clockwise, the highlighter last. A tap on the dot shuts the
 * ring down to the dot alone, and opens it again. Only the dot drags it. Near an edge of
 * the view the open ring moves in far enough to be whole, and goes back when it is shut.
 */
export class Ring {
	private readonly box: HTMLElement;
	private readonly items: HTMLElement;
	private readonly hub: HTMLElement;
	private shown = '';
	private press: { id: number; x: number; y: number; gx: number; gy: number; dragged: boolean; at: { x: number; y: number } | null } | null = null;

	constructor(
		private readonly root: HTMLElement,
		private readonly host: SurfaceHost,
	) {
		this.box = el(root, 'div', 'foolscap-ring');
		el(this.box, 'div', 'foolscap-ring-disc');
		this.items = el(this.box, 'div', 'foolscap-ring-items');
		this.hub = el(this.box, 'div', 'foolscap-ring-hub');
		this.hub.setAttribute('role', 'button');
		this.hub.tabIndex = 0;
		this.hub.addEventListener('pointerdown', this.onDown);
		this.hub.addEventListener('pointermove', this.onMove);
		this.hub.addEventListener('pointerup', this.onUp);
		this.hub.addEventListener('pointercancel', this.onUp);
		this.hub.addEventListener('keydown', (e) => {
			if (e.key !== 'Enter' && e.key !== ' ') return;
			e.preventDefault();
			this.toggle();
		});
		// A finger on the dot drags it; the page under it does not scroll.
		this.hub.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
	}

	refresh(): void {
		const t = this.host.tools;
		const on = t.palette && t.paletteShape === 'ring';
		this.box.classList.toggle('is-visible', on);
		if (!on) {
			if (this.shown) this.items.replaceChildren();
			this.shown = '';
			return;
		}
		this.box.classList.toggle('is-open', t.ringOpen);
		this.hub.setAttribute('aria-label', t.ringOpen ? 'Put the favorite pens away' : 'Show the favorite pens');
		this.hub.setAttribute('aria-expanded', String(t.ringOpen));
		if (!this.press?.dragged) this.place(t.ringAt);
		const dark = this.host.dark();
		// With no favourites yet there is still the pen in hand to go back to from the highlighter.
		const pens: Favorite[] = t.favorites.length ? t.favorites : [{ pen: t.pen, color: t.color, state: t.pens[t.pen] }];
		const sig = JSON.stringify([pens, t.highlighter.color, dark]);
		if (sig !== this.shown) {
			this.shown = sig;
			this.items.replaceChildren();
			const n = pens.length + 1;
			// Far enough out that the pens do not touch, and never so close in that they crowd the dot.
			const r = Math.max(RING_MIN, Math.ceil((n * (RING_ITEM + 6)) / (2 * Math.PI)));
			this.box.style.setProperty('--foolscap-ring-r', `${r}px`);
			const stand = (b: HTMLElement, i: number) => b.style.setProperty('--foolscap-ring-turn', `${(360 * i) / n}deg`);
			pens.forEach((f, i) => {
				const b = button(this.items, 'foolscap-ring-item', favoriteLabel(f), () => {
					useFavorite(t, f);
					this.host.toolsChanged();
				});
				favoriteIcon(b, f, dark);
				stand(b, i);
			});
			const hl = button(this.items, 'foolscap-ring-item foolscap-ring-hl', 'Highlighter', () => {
				selectTool(t, 'highlighter');
				this.host.toolsChanged();
			});
			hl.style.setProperty('--foolscap-ring-ink', inkColor(t.highlighter.color, dark));
			this.host.icon(hl, 'highlighter');
			stand(hl, n - 1);
		}
		const at = t.tool === 'highlighter' ? pens.length : t.tool === 'pen' ? pens.findIndex((f) => sameFavorite(f, t)) : -1;
		Array.from(this.items.children).forEach((c, i) => {
			c.classList.toggle('is-active', i === at);
			// Shut, the pens are not there to be tabbed to.
			(c as HTMLElement).tabIndex = t.ringOpen ? 0 : -1;
		});
	}

	/** Where the dot was dragged to, or, if it never was, where the style sheet has it: half-way down the right-hand side. */
	private place(at: { x: number; y: number } | null): void {
		this.box.classList.toggle('is-placed', !!at);
		if (!at) return;
		this.box.style.setProperty('--foolscap-ring-x', String(at.x));
		this.box.style.setProperty('--foolscap-ring-y', String(at.y));
	}

	private toggle(): void {
		const t = this.host.tools;
		t.ringOpen = !t.ringOpen;
		this.host.toolsChanged();
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (this.press || (e.pointerType === 'mouse' && e.button !== 0)) return;
		e.preventDefault();
		e.stopPropagation();
		const r = this.hub.getBoundingClientRect();
		this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, gx: e.clientX - (r.left + r.width / 2), gy: e.clientY - (r.top + r.height / 2), dragged: false, at: null };
		try {
			this.hub.setPointerCapture(e.pointerId);
		} catch {
			// Not a live pointer; it still works while the pointer stays over the dot.
		}
	};

	private readonly onMove = (e: PointerEvent): void => {
		const p = this.press;
		if (!p || e.pointerId !== p.id) return;
		if (!p.dragged) {
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLOP) return;
			p.dragged = true;
			this.box.classList.add('is-dragging');
		}
		e.preventDefault();
		// How far across and down the dot is, of as far as it can go.
		const root = this.root.getBoundingClientRect();
		const across = root.width - 2 * RING_REACH;
		const down = root.height - 2 * RING_REACH;
		p.at = {
			x: across > 0 ? clamp((e.clientX - p.gx - root.left - RING_REACH) / across, 0, 1) : 0.5,
			y: down > 0 ? clamp((e.clientY - p.gy - root.top - RING_REACH) / down, 0, 1) : 0.5,
		};
		this.place(p.at);
	};

	private readonly onUp = (e: PointerEvent): void => {
		const p = this.press;
		if (!p || e.pointerId !== p.id) return;
		this.press = null;
		this.box.classList.remove('is-dragging');
		if (p.dragged) {
			if (p.at) {
				this.host.tools.ringAt = { x: Number(p.at.x.toFixed(4)), y: Number(p.at.y.toFixed(4)) };
				this.host.toolsChanged();
			}
		} else if (e.type === 'pointerup') this.toggle();
	};

	destroy(): void {
		this.box.remove();
	}
}

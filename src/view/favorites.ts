// Pens and highlighters within reach over the page: a row of large buttons that floats
// over it, for changing pens in one tap. A button in the toolbar shows and hides it.
// It can be dragged anywhere in the view, and stays where it is put. Taken to the left
// or right side it stands there as a column. Or, instead of the row, a ring: the same
// in a circle round a grey dot, which opens and shuts it and is the only part that drags it.
//
// Both start with nothing in them but a faint plus, which adds the pen or highlighter in
// hand as it is now. Held, they show a cross on each; a tap on one then takes it away.

import { inkColor } from '../ink/colors';
import { PENS } from '../ink/pens';
import { button, clamp, el, svgIcon } from './dom';
import { RING_ARC_MIN, addQuick, canAddQuick, quickAt, quickInHand, useQuick, type Favorite, type PalettePlace, type Quick, type SurfaceHost, type ToolState } from './host';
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

/** What a highlighter over the page is called: its size, since its colour is seen. */
function quickLabel(q: Quick): string {
	return q.kind === 'pen' ? favoriteLabel(q) : `Highlighter, ${Number(q.size.toFixed(1))} mm`;
}

/** What the plus would add, said aloud. */
function addLabel(t: ToolState): string {
	const hand = quickInHand(t);
	const what = hand.kind === 'pen' ? 'pen' : 'highlighter';
	return canAddQuick(t) ? `Add the ${what} in hand` : `The ${what} in hand is here already`;
}

/** Take away the one at `i` of those over the page. */
function dropQuick(host: SurfaceHost, i: number): void {
	host.tools.quick = host.tools.quick.filter((_, k) => k !== i);
	host.toolsChanged();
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
	/** The faint plus at the end of the row */
	private add: HTMLElement | null = null;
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
		const close = button(this.bar, 'foolscap-palette-close', 'Hide the pens', () => {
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
		const sig = JSON.stringify([t.quick, dark]);
		if (sig !== this.shown) {
			this.shown = sig;
			this.row.replaceChildren();
			t.quick.forEach((q, i) => {
				// Held, the row shows a cross on each: a tap then takes that one away.
				const press = () => {
					if (this.bar.classList.contains('has-close')) dropQuick(this.host, i);
					else {
						useQuick(t, q);
						this.host.toolsChanged();
					}
				};
				if (q.kind === 'pen') bigButton(this.row, q, dark, press);
				else {
					const b = button(this.row, 'foolscap-fav-big foolscap-fav-hl', quickLabel(q), press);
					el(b, 'span', 'foolscap-fav-spot').style.setProperty('--foolscap-ring-ink', inkColor(q.color, dark));
					this.host.icon(b.lastElementChild as HTMLElement, 'highlighter');
					el(b, 'span', 'foolscap-fav-caption', `${Number(q.size.toFixed(1))}`);
				}
			});
			this.add = button(this.row, 'foolscap-fav-big foolscap-quick-add', null, () => {
				if (addQuick(t)) this.host.toolsChanged();
			});
			this.host.icon(this.add, 'plus');
		}
		if (this.add) {
			this.add.setAttribute('aria-label', addLabel(t));
			this.add.classList.toggle('is-off', !canAddQuick(t));
		}
		const at = quickAt(t);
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
 * Where each of `n` things stands in the ring, degrees clockwise from twelve o'clock, and how
 * far out, css px (to their middles). A whole circle starts at twelve and goes clockwise. Less
 * than a whole one is a fan that opens into the page, away from the side of the view the dot
 * is nearer (`left`: it opens to the left), and reads from its top end down either way; at a
 * half circle the first is at twelve still. The radius is whatever keeps them from touching.
 */
export function ringPlaces(n: number, arc: number, left: boolean): { turns: number[]; r: number } {
	const pitch = RING_ITEM + 6;
	if (arc >= 360) {
		return { turns: Array.from({ length: n }, (_, i) => (360 * i) / n), r: Math.max(RING_MIN, Math.ceil((n * pitch) / (2 * Math.PI))) };
	}
	const a = Math.max(RING_ARC_MIN, arc);
	const step = n > 1 ? a / (n - 1) : 0;
	const turns = Array.from({ length: n }, (_, i) => (left ? 270 + a / 2 - i * step : 90 - a / 2 + i * step));
	return { turns, r: Math.max(RING_MIN, Math.ceil(((n - 1) * pitch) / ((a * Math.PI) / 180))) };
}

/**
 * The pens and highlighters over the page in a ring: a grey dot with them standing round it,
 * the first at twelve o'clock and the rest clockwise, a faint plus last. A tap on the dot shuts the
 * ring down to the dot alone, and opens it again. Only the dot drags it. Near an edge of
 * the view the open ring moves in far enough to be whole, and goes back when it is shut.
 */
export class Ring {
	private readonly box: HTMLElement;
	private readonly items: HTMLElement;
	private readonly hub: HTMLElement;
	private shown = '';
	private press: { id: number; x: number; y: number; gx: number; gy: number; dragged: boolean; at: { x: number; y: number } | null } | null = null;
	private readonly win: Window;
	/** The faint plus, last in the ring */
	private add: HTMLElement | null = null;
	/** A press on one of the pens, timed: held still, the ring shows its crosses. */
	private hold: { id: number; x: number; y: number; timer: number } | null = null;
	/** The press that has just ended was a hold: the click that follows it picks nothing. */
	private spent = false;

	constructor(
		private readonly root: HTMLElement,
		private readonly host: SurfaceHost,
	) {
		this.win = root.ownerDocument.defaultView ?? window;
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
		this.items.addEventListener('pointerdown', this.onItemDown);
		this.items.addEventListener('pointermove', this.onItemMove);
		this.items.addEventListener('pointerup', this.onItemUp);
		this.items.addEventListener('pointercancel', this.onItemUp);
		this.items.addEventListener('click', this.onItemClick, true);
		root.addEventListener('pointerdown', this.onRootDown, true);
	}

	// Held still on a pen, the ring shows a cross on each; a tap on one then takes it away.
	private readonly onItemDown = (e: PointerEvent): void => {
		this.endHold();
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		const hold = {
			id: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			timer: this.win.setTimeout(() => {
				this.hold = null;
				this.spent = true;
				this.box.classList.add('is-editing');
			}, HOLD),
		};
		this.hold = hold;
	};

	private readonly onItemMove = (e: PointerEvent): void => {
		const h = this.hold;
		if (h && e.pointerId === h.id && Math.hypot(e.clientX - h.x, e.clientY - h.y) > SLOP) this.endHold();
	};

	private readonly onItemUp = (e: PointerEvent): void => {
		if (this.hold?.id === e.pointerId) this.endHold();
		// The click, if one is coming, comes before this.
		if (this.spent) this.win.setTimeout(() => (this.spent = false), 0);
	};

	private readonly onItemClick = (e: MouseEvent): void => {
		if (!this.spent) return;
		this.spent = false;
		e.stopPropagation();
		e.preventDefault();
	};

	private endHold(): void {
		if (this.hold) this.win.clearTimeout(this.hold.timer);
		this.hold = null;
	}

	/** A press anywhere else puts the crosses away again. */
	private readonly onRootDown = (e: PointerEvent): void => {
		if (e.target instanceof Node && !this.items.contains(e.target)) this.box.classList.remove('is-editing');
	};

	refresh(): void {
		const t = this.host.tools;
		const on = t.palette && t.paletteShape === 'ring';
		this.box.classList.toggle('is-visible', on);
		if (!on) {
			if (this.shown) this.items.replaceChildren();
			this.shown = '';
			this.box.classList.remove('is-editing');
			return;
		}
		this.box.classList.toggle('is-open', t.ringOpen);
		if (!t.ringOpen) this.box.classList.remove('is-editing');
		this.hub.setAttribute('aria-label', t.ringOpen ? 'Put the pens away' : 'Show the pens');
		this.hub.setAttribute('aria-expanded', String(t.ringOpen));
		if (!this.press?.dragged) this.place(t.ringAt);
		const dark = this.host.dark();
		// A fan opens away from the side the dot is nearer. Until it is moved, the dot is at the right.
		const left = (t.ringAt?.x ?? 1) > 0.5;
		const n = t.quick.length + 1;
		const { turns, r } = ringPlaces(n, t.ringArc, left);
		this.reach(t.ringOpen ? turns : [], r);
		const sig = JSON.stringify([t.quick, dark, t.ringArc, left]);
		if (sig !== this.shown) {
			this.shown = sig;
			this.items.replaceChildren();
			this.box.style.setProperty('--foolscap-ring-r', `${r}px`);
			this.band(turns, r, t.ringArc);
			const stand = (b: HTMLElement, i: number) => b.style.setProperty('--foolscap-ring-turn', `${turns[i] ?? 0}deg`);
			t.quick.forEach((q, i) => {
				const b = button(this.items, q.kind === 'pen' ? 'foolscap-ring-item' : 'foolscap-ring-item foolscap-ring-hl', quickLabel(q), () => {
					if (this.box.classList.contains('is-editing')) dropQuick(this.host, i);
					else {
						useQuick(t, q);
						this.host.toolsChanged();
					}
				});
				if (q.kind === 'pen') favoriteIcon(b, q, dark);
				else {
					b.style.setProperty('--foolscap-ring-ink', inkColor(q.color, dark));
					this.host.icon(b, 'highlighter');
				}
				stand(b, i);
			});
			this.add = button(this.items, 'foolscap-ring-item foolscap-quick-add', null, () => {
				if (addQuick(t)) this.host.toolsChanged();
			});
			this.host.icon(this.add, 'plus');
			stand(this.add, n - 1);
		}
		if (this.add) {
			this.add.setAttribute('aria-label', addLabel(t));
			this.add.classList.toggle('is-off', !canAddQuick(t));
		}
		const at = quickAt(t);
		Array.from(this.items.children).forEach((c, i) => {
			c.classList.toggle('is-active', i === at);
			// Shut, the pens are not there to be tabbed to.
			(c as HTMLElement).tabIndex = t.ringOpen ? 0 : -1;
		});
	}

	/**
	 * How far the open ring reaches each way from the dot, for keeping it whole inside the view:
	 * a fan needs no room behind it. With no places given (the ring is shut) the style sheet's own stand.
	 */
	private reach(turns: number[], r: number): void {
		const sides = { l: 0, r: 0, t: 0, b: 0 };
		for (const turn of turns) {
			const x = r * Math.sin((turn * Math.PI) / 180);
			const y = -r * Math.cos((turn * Math.PI) / 180);
			sides.l = Math.max(sides.l, -x);
			sides.r = Math.max(sides.r, x);
			sides.t = Math.max(sides.t, -y);
			sides.b = Math.max(sides.b, y);
		}
		for (const [side, far] of Object.entries(sides)) {
			if (turns.length) this.box.style.setProperty(`--foolscap-ring-reach-${side}`, `${Math.max(RING_REACH, Math.ceil(far) + RING_ITEM / 2 + 8)}px`);
			else this.box.style.removeProperty(`--foolscap-ring-reach-${side}`);
		}
	}

	/** The band the pens lie on goes only as far round as they do, and half a pen past each end. */
	private band(turns: number[], r: number, arc: number): void {
		const pad = (Math.asin(Math.min(1, (RING_ITEM / 2 + 4) / r)) * 180) / Math.PI;
		const sweep = arc + 2 * pad;
		if (arc >= 360 || sweep >= 360 || !turns.length) {
			this.box.style.removeProperty('--foolscap-ring-mask');
			return;
		}
		const from = Math.min(...turns) - pad;
		this.box.style.setProperty('--foolscap-ring-mask', `conic-gradient(from ${from.toFixed(2)}deg, #000 ${sweep.toFixed(2)}deg, transparent ${sweep.toFixed(2)}deg)`);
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
		this.endHold();
		this.root.removeEventListener('pointerdown', this.onRootDown, true);
		this.box.remove();
	}
}

// Favourite pens away from the pen's popover: a row of large buttons along the top of
// the page, and a fan of the same buttons round a pen that is held still. Both are
// off until asked for (the pen's popover has the switches).

import { inkColor } from '../ink/colors';
import { PENS } from '../ink/pens';
import { button, clamp, el, svgIcon } from './dom';
import { sameFavorite, useFavorite, type Favorite, type SurfaceHost } from './host';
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

/** The favourites along the top of the page, for changing pens in one tap. */
export class Palette {
	private readonly bar: HTMLElement;
	private shown = '';

	constructor(
		private readonly root: HTMLElement,
		private readonly host: SurfaceHost,
	) {
		this.bar = el(root, 'div', 'foolscap-palette');
	}

	refresh(): void {
		const t = this.host.tools;
		const on = t.palette && t.favorites.length > 0;
		this.bar.classList.toggle('is-visible', on);
		if (!on) {
			if (this.shown) this.bar.replaceChildren();
			this.shown = '';
			return;
		}
		const dark = this.root.classList.contains('is-dark-paper');
		// Drawn again only when a favourite or the paper has changed, not at every change of tool.
		const sig = JSON.stringify([t.favorites, dark]);
		if (sig !== this.shown) {
			this.shown = sig;
			this.bar.replaceChildren();
			for (const f of t.favorites) {
				bigButton(this.bar, f, dark, () => {
					useFavorite(t, f);
					this.host.toolsChanged();
				});
			}
		}
		const at = t.tool === 'pen' ? t.favorites.findIndex((f) => sameFavorite(f, t)) : -1;
		Array.from(this.bar.children).forEach((c, i) => c.classList.toggle('is-active', i === at));
	}

	destroy(): void {
		this.bar.remove();
	}
}

/**
 * Where the fan begins and how far round it goes, in degrees clockwise from straight up:
 * from a little north of west, over the top, to a little south of east. The half below
 * the pen is left empty, since that is where the hand is.
 */
const FAN_START = 290;
const FAN_SWEEP = 180;
/** How near the pen must be to a button's middle to be on it, css px */
const FAN_REACH = 32;

/**
 * The favourites in a fan round the pen. It comes up under a pen that is still down:
 * slide to one and lift to take it. Lifted anywhere else, the fan stays for a tap.
 */
export class Fan {
	private readonly node: HTMLElement;
	private readonly spots: { x: number; y: number; b: HTMLElement; f: Favorite }[] = [];
	private at = -1;
	/** The corner of the view in the window, px */
	private readonly left: number;
	private readonly top: number;

	/**
	 * @param x,y where the pen is, css px from the corner of `root`
	 * @param onPick a favourite was taken
	 * @param onClose the fan was put away without one
	 */
	constructor(
		root: HTMLElement,
		favorites: readonly Favorite[],
		x: number,
		y: number,
		private readonly onPick: (f: Favorite) => void,
		onClose: () => void,
	) {
		const dark = root.classList.contains('is-dark-paper');
		this.node = el(root, 'div', 'foolscap-fan');
		// A tap that is on no button puts the fan away, and does nothing else.
		this.node.addEventListener('pointerdown', (e) => {
			if (e.target !== this.node) return;
			e.preventDefault();
			e.stopPropagation();
			onClose();
		});
		const n = favorites.length;
		// Wide enough that the buttons do not crowd each other.
		const radius = Math.max(84, (n * 56) / Math.PI);
		const at = favorites.map((_, i) => {
			const a = ((FAN_START + (FAN_SWEEP * (i + 0.5)) / n) * Math.PI) / 180;
			return { x: radius * Math.sin(a), y: -radius * Math.cos(a) };
		});
		// Near an edge of the view the whole fan is moved in, so no button is out of reach.
		const half = 30;
		const w = root.clientWidth;
		const h = root.clientHeight;
		const xs = at.map((p) => p.x);
		const ys = at.map((p) => p.y);
		const cx = clamp(x, half + 8 - Math.min(...xs), Math.max(half + 8 - Math.min(...xs), w - half - 8 - Math.max(...xs)));
		const cy = clamp(y, half + 8 - Math.min(...ys), Math.max(half + 8 - Math.min(...ys), h - half - 8 - Math.max(...ys)));
		favorites.forEach((f, i) => {
			const p = at[i] as { x: number; y: number };
			const b = bigButton(this.node, f, dark, () => onPick(f));
			b.style.left = `${cx + p.x}px`;
			b.style.top = `${cy + p.y}px`;
			this.spots.push({ x: cx + p.x, y: cy + p.y, b, f });
		});
		const r = root.getBoundingClientRect();
		this.left = r.left;
		this.top = r.top;
	}

	/** The pen, still down, is here now (window px): light the button it is on. */
	move(clientX: number, clientY: number): void {
		const x = clientX - this.left;
		const y = clientY - this.top;
		let best = -1;
		let near = FAN_REACH;
		this.spots.forEach((s, i) => {
			const d = Math.hypot(s.x - x, s.y - y);
			if (d < near) {
				near = d;
				best = i;
			}
		});
		if (best === this.at) return;
		this.at = best;
		this.spots.forEach((s, i) => s.b.classList.toggle('is-active', i === best));
	}

	/** The pen lifted. On a button, that favourite is taken; anywhere else the fan waits for a tap. */
	lift(): void {
		const s = this.spots[this.at];
		if (s) this.onPick(s.f);
	}

	destroy(): void {
		this.node.remove();
	}
}

// Cards: the small blocks of Markdown that sit on the page. Each is an ordinary
// element laid over the paper and rendered by the host (Obsidian's own renderer in the
// app), so a link in a card is a real link and an embed a real embed.
//
// Only the cards near the view are in the page at any time. A notebook made from a long
// document has a picture on every sheet, and a tablet cannot hold hundreds of those at
// once. A card that is away keeps its place and its size, which is why its height is saved.
//
// Cards never take the pen. They ignore every pointer, so writing goes straight
// through to the page; the surface works out for itself when a tap lands on one.

import { cardHeight, pdfPageOf, type Card } from '../model/notebook';
import { el } from './dom';

/** A card is laid out at this many px per mm and then scaled to the page, so it looks the same at any zoom. */
export const CARD_PX = 4;

/**
 * A page of a PDF is the exception: it is laid out at the size it is seen, with no scaling.
 * It is one picture and has no words to wrap, so it looks the same either way; and a
 * picture that is scaled up may be drawn by the browser at its smaller, laid-out size and
 * stretched, which is soft. That is a guess at why a page blurred on the iPad while the
 * pencil hovered over it; laid out at its real size there is nothing to stretch.
 */
export const laidFlat = (md: string): boolean => pdfPageOf(md) !== null;

interface Mounted {
	node: HTMLElement;
	md: string;
	dispose: () => void;
	/** Where its pictures are, as last measured: to tell when that changes */
	pictures: string;
}

/**
 * How far outside the view, mm, a card stays in the page: a little over a sheet either way,
 * so an ordinary scroll finds it there. Not further: a page of a PDF drawn sharp enough for
 * the screen is tens of megabytes, and a tablet allows a web page only so much of that.
 */
const KEEP = 350;

/** A card that is one picture and nothing else. Until the picture has arrived its element is only a sliver. */
const pictureOnly = (md: string): boolean => /^!\[\[[^\]\n]+\]\]$/.test(md.trim());

/** A card that is one link and nothing else: it is as wide as the link's words, not as wide as a card. */
const linkOnly = (md: string): boolean => /^(\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^)\n]+\))$/.test(md.trim());

export class CardLayer {
	private readonly mounted = new Map<Card, Mounted>();
	private readonly observer: ResizeObserver | null;
	private readonly byNode = new WeakMap<Element, Card>();
	private sx = 1;
	private top: (y: number) => number = (y) => y;
	private cards: readonly Card[] = [];
	/** The stretch of the notebook in view, mm. Everything, until someone says. */
	private from = -Infinity;
	private to = Infinity;
	/** Cards the lasso holds: they stay in the page wherever the view goes. */
	private readonly held = new Set<Card>();
	/** Where each card's pictures were when last seen, kept while the card is away */
	private readonly seen = new WeakMap<Card, string>();

	constructor(
		private readonly parent: HTMLElement,
		private readonly render: (el: HTMLElement, md: string) => () => void,
		/** A card's content changed height (an image arrived, text wrapped) */
		private readonly resized: (card: Card) => void,
	) {
		const RO = (parent.ownerDocument.defaultView ?? window).ResizeObserver;
		this.observer = RO
			? new RO((entries) => {
					for (const e of entries) {
						const card = this.byNode.get(e.target);
						if (!card) continue;
						const node = e.target as HTMLElement;
						const unit = this.unit(card);
						// A card laid out at its real size is measured to a fraction of a pixel, or its height would shift with every change of zoom.
						const h = (unit === CARD_PX ? node.offsetHeight : (e.borderBoxSize?.[0]?.blockSize ?? node.offsetHeight)) / unit;
						let changed = false;
						// A picture that has been here before and is on its way back: the sliver it is for now is not its size.
						const arriving =
							h < (card.h ?? 0) &&
							pictureOnly(card.md) &&
							!node.querySelector('.foolscap-pdf-page[data-ready]') &&
							!Array.from(node.querySelectorAll('img')).some((img) => img.complete && img.naturalHeight > 0);
						if (h > 0 && !arriving && Math.abs(h - (card.h ?? 0)) > 0.05) {
							card.h = h;
							changed = true;
						}
						// A link takes the width of its words. The card's own width is only the most it may take before wrapping.
						if (node.classList.contains('is-link')) {
							// A whisker over what was measured: a width rounded down by a fraction of a pixel would wrap the last word.
							const w = Math.ceil((node.getBoundingClientRect().width / (this.sx || 1)) * 100) / 100 + 0.3;
							if (w > 0.3 && w < card.w - 0.2) {
								card.w = w;
								changed = true;
							}
						}
						const m = this.mounted.get(card);
						const pictures = JSON.stringify(this.pictureRects(node, unit));
						if (m && m.pictures !== pictures && !(arriving && pictures === '[]')) {
							m.pictures = pictures;
							this.seen.set(card, pictures);
							changed = true;
						}
						if (changed) this.resized(card);
					}
				})
			: null;
	}

	/**
	 * Bring the elements in line with the cards there are, at the current page scale.
	 * `from` and `to` are the stretch of the notebook in view, mm; left out, it is as it was.
	 */
	sync(cards: readonly Card[], sx: number, top: (y: number) => number, from = this.from, to = this.to): void {
		this.sx = sx;
		this.top = top;
		this.cards = cards;
		this.from = from;
		this.to = to;
		const live = new Set(cards);
		for (const card of Array.from(this.held)) if (!live.has(card)) this.held.delete(card);
		for (const [card, m] of this.mounted) {
			if (!live.has(card) || !this.near(card)) this.unmount(card, m);
		}
		for (const card of cards) {
			let m = this.mounted.get(card);
			if (m && m.md !== card.md) {
				this.unmount(card, m);
				m = undefined;
			}
			if (!m) {
				if (!this.near(card)) continue;
				const node = el(this.parent, 'div', 'foolscap-card markdown-rendered');
				node.classList.toggle('is-link', linkOnly(card.md));
				node.classList.toggle('is-selected', this.held.has(card));
				m = { node, md: card.md, dispose: this.render(node, card.md), pictures: this.seen.get(card) ?? '[]' };
				this.mounted.set(card, m);
				this.byNode.set(node, card);
				this.observer?.observe(node);
			}
			this.place(card, card.x, card.y, card.w);
		}
	}

	/** The view moved: this stretch of the notebook, mm, is what can be seen now. */
	view(from: number, to: number): void {
		if (from === this.from && to === this.to) return;
		this.from = from;
		this.to = to;
		// Most of the time nothing comes or goes, and there is nothing to do.
		if (this.cards.some((c) => this.mounted.has(c) !== this.near(c))) this.sync(this.cards, this.sx, this.top);
	}

	/** Should this card be in the page? One whose height is not known has to be, to be measured. */
	private near(card: Card): boolean {
		if (!card.h || this.held.has(card)) return true;
		return card.y + card.h >= this.from - KEEP && card.y <= this.to + KEEP;
	}

	private unmount(card: Card, m: Mounted): void {
		this.observer?.unobserve(m.node);
		m.dispose();
		m.node.remove();
		this.mounted.delete(card);
	}

	/** How many px a millimetre of this card is laid out at, before any scaling. */
	private unit(card: Card): number {
		return laidFlat(card.md) ? this.sx || 1 : CARD_PX;
	}

	/** Show a card somewhere, at some width, without changing it: a move or resize in progress. */
	place(card: Card, x: number, y: number, w: number): void {
		const node = this.mounted.get(card)?.node;
		if (!node) return;
		const unit = this.unit(card);
		node.style.left = `${x * this.sx}px`;
		node.style.top = `${this.top(y)}px`;
		if (node.classList.contains('is-link')) {
			// As wide as its words (see the style sheet), up to the card's width.
			node.style.removeProperty('width');
			node.style.maxWidth = `${w * unit}px`;
		} else {
			node.style.width = `${w * unit}px`;
		}
		node.style.transform = unit === CARD_PX ? `scale(${this.sx / CARD_PX})` : '';
	}

	/** Where the pictures in a card's element are, mm from the card's corner: x, y, width, height each. */
	private pictureRects(node: HTMLElement, unit: number): number[][] {
		const out: number[][] = [];
		const box = node.getBoundingClientRect();
		// However the card is scaled just now, this many px of screen are a millimetre of page.
		const k = node.offsetWidth ? (box.width / node.offsetWidth) * unit : 0;
		if (!k) return out;
		// A page of a PDF is a picture too, whether or not it has been drawn yet.
		for (const img of Array.from(node.querySelectorAll('img, .foolscap-pdf-page'))) {
			const r = img.getBoundingClientRect();
			if (r.width < k || r.height < k) continue;
			out.push([(r.left - box.left) / k, (r.top - box.top) / k, r.width / k, r.height / k].map((v) => Math.round(v * 20) / 20));
		}
		return out;
	}

	/**
	 * The parts of the page a card's pictures cover, mm. A picture lets the page show
	 * through it so that ink can be written on it; the page's ruling should not show
	 * through too, so the surface leaves the ruling out there.
	 */
	pictures(card: Card): { minX: number; minY: number; maxX: number; maxY: number }[] {
		const pictures = this.mounted.get(card)?.pictures ?? this.seen.get(card) ?? '[]';
		if (pictures === '[]') return [];
		return (JSON.parse(pictures) as number[][]).map(([x = 0, y = 0, w = 0, h = 0]) => ({ minX: card.x + x, minY: card.y + y, maxX: card.x + x + w, maxY: card.y + y + h }));
	}

	mark(card: Card, selected: boolean): void {
		if (selected) this.held.add(card);
		else this.held.delete(card);
		this.mounted.get(card)?.node.classList.toggle('is-selected', selected);
	}

	/** The topmost card under a point on the page, mm. */
	hit(cards: readonly Card[], x: number, y: number): Card | null {
		for (let i = cards.length - 1; i >= 0; i--) {
			const c = cards[i] as Card;
			if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + cardHeight(c)) return c;
		}
		return null;
	}

	/** What a tap at a window position would follow: a link's target, or the note or file an embed shows. */
	linkAt(card: Card, clientX: number, clientY: number): string | null {
		const node = this.mounted.get(card)?.node;
		if (!node) return null;
		const within = (e: Element) => {
			const r = e.getBoundingClientRect();
			return clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 4 && clientY <= r.bottom + 4;
		};
		for (const a of Array.from(node.querySelectorAll('a'))) {
			if (within(a)) return a.getAttribute('data-href') ?? a.getAttribute('href');
		}
		for (const e of Array.from(node.querySelectorAll('.internal-embed[src]'))) {
			if (within(e)) return e.getAttribute('src');
		}
		return null;
	}

	destroy(): void {
		this.observer?.disconnect();
		for (const [card, m] of Array.from(this.mounted)) this.unmount(card, m);
	}
}

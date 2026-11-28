// Cards: the small blocks of Markdown that sit on the page. Each is an ordinary
// element laid over the paper and rendered by the host (Obsidian's own renderer in the
// app), so a link in a card is a real link and an embed a real embed.
//
// Cards never take the pen. They ignore every pointer, so writing goes straight
// through to the page; the surface works out for itself when a tap lands on one.

import { cardHeight, type Card } from '../model/notebook';
import { el } from './dom';

/** A card is laid out at this many px per mm and then scaled to the page, so it looks the same at any zoom. */
export const CARD_PX = 4;

interface Mounted {
	node: HTMLElement;
	md: string;
	dispose: () => void;
	/** Where its pictures are, as last measured: to tell when that changes */
	pictures: string;
}

/** A card that is one link and nothing else: it is as wide as the link's words, not as wide as a card. */
const linkOnly = (md: string): boolean => /^(\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^)\n]+\))$/.test(md.trim());

export class CardLayer {
	private readonly mounted = new Map<Card, Mounted>();
	private readonly observer: ResizeObserver | null;
	private readonly byNode = new WeakMap<Element, Card>();
	private sx = 1;
	private top: (y: number) => number = (y) => y;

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
						const h = node.offsetHeight / CARD_PX;
						let changed = false;
						if (h > 0 && Math.abs(h - (card.h ?? 0)) > 0.05) {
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
						const pictures = JSON.stringify(this.pictureRects(node));
						if (m && m.pictures !== pictures) {
							m.pictures = pictures;
							changed = true;
						}
						if (changed) this.resized(card);
					}
				})
			: null;
	}

	/** Bring the elements in line with the cards there are, at the current page scale. */
	sync(cards: readonly Card[], sx: number, top: (y: number) => number): void {
		this.sx = sx;
		this.top = top;
		const live = new Set(cards);
		for (const [card, m] of this.mounted) {
			if (!live.has(card)) {
				this.unmount(card, m);
			}
		}
		for (const card of cards) {
			let m = this.mounted.get(card);
			if (m && m.md !== card.md) {
				this.unmount(card, m);
				m = undefined;
			}
			if (!m) {
				const node = el(this.parent, 'div', 'foolscap-card markdown-rendered');
				node.classList.toggle('is-link', linkOnly(card.md));
				m = { node, md: card.md, dispose: this.render(node, card.md), pictures: '[]' };
				this.mounted.set(card, m);
				this.byNode.set(node, card);
				this.observer?.observe(node);
			}
			this.place(card, card.x, card.y, card.w);
		}
	}

	private unmount(card: Card, m: Mounted): void {
		this.observer?.unobserve(m.node);
		m.dispose();
		m.node.remove();
		this.mounted.delete(card);
	}

	/** Show a card somewhere, at some width, without changing it: a move or resize in progress. */
	place(card: Card, x: number, y: number, w: number): void {
		const node = this.mounted.get(card)?.node;
		if (!node) return;
		node.style.left = `${x * this.sx}px`;
		node.style.top = `${this.top(y)}px`;
		if (node.classList.contains('is-link')) {
			// As wide as its words (see the style sheet), up to the card's width.
			node.style.removeProperty('width');
			node.style.maxWidth = `${w * CARD_PX}px`;
		} else {
			node.style.width = `${w * CARD_PX}px`;
		}
		node.style.transform = `scale(${this.sx / CARD_PX})`;
	}

	/** Where the pictures in a card's element are, mm from the card's corner: x, y, width, height each. */
	private pictureRects(node: HTMLElement): number[][] {
		const out: number[][] = [];
		const box = node.getBoundingClientRect();
		// However the card is scaled just now, this many px of screen are a millimetre of page.
		const k = node.offsetWidth ? (box.width / node.offsetWidth) * CARD_PX : 0;
		if (!k) return out;
		for (const img of Array.from(node.querySelectorAll('img'))) {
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
		const m = this.mounted.get(card);
		if (!m || m.pictures === '[]') return [];
		return (JSON.parse(m.pictures) as number[][]).map(([x = 0, y = 0, w = 0, h = 0]) => ({ minX: card.x + x, minY: card.y + y, maxX: card.x + x + w, maxY: card.y + y + h }));
	}

	mark(card: Card, selected: boolean): void {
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

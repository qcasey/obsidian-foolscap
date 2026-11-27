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
}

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
						const h = (e.target as HTMLElement).offsetHeight / CARD_PX;
						if (h > 0 && Math.abs(h - (card.h ?? 0)) > 0.05) {
							card.h = h;
							this.resized(card);
						}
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
				m = { node, md: card.md, dispose: this.render(node, card.md) };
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
		node.style.width = `${w * CARD_PX}px`;
		node.style.transform = `scale(${this.sx / CARD_PX})`;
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

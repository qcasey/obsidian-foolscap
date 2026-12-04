// Drawing a notebook that nobody is writing in: for an embed in another note, for
// export, and for the picture a page of handwriting is read from. Same points, same
// painter as the live surface.

import { inkColor } from '../ink/colors';
import { strokePath } from '../ink/painter';
import { Q } from '../ink/shaper';
import { cardHeight, contentBottom, PAGE_H, PAGE_W, pdfPageOf, type Card, type Notebook, type Stroke } from '../model/notebook';
import { paintPaper, type PaperLook } from '../paper/paper';
import { CARD_PX, laidFlat } from './cards';
import { el } from './dom';
import { BAND_H } from './layout';

/** A rectangle of the page, mm */
export interface Region {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface PaintOptions {
	/** Draw the ruling and margin, or leave the paper plain */
	ruling: boolean;
	/** Where the ruling restarts: the top of the sheet this region is on, mm */
	sheetTop: number;
	/** Strokes to leave out */
	skip?: ReadonlySet<Stroke>;
}

/** Paint paper and ink for a region into a canvas whose top-left pixel is the region's corner. `k` is px per mm. */
export function paintRegion(ctx: CanvasRenderingContext2D, nb: Notebook, r: Region, k: number, look: PaperLook, o: PaintOptions): void {
	const wPx = Math.ceil(r.w * k);
	const hPx = Math.ceil(r.h * k);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	const page = o.ruling ? nb.page : { ...nb.page, ruling: 'blank' as const, margin: false };
	paintPaper(ctx, wPx, hPx, r.x, r.y - o.sheetTop, k, k, page, look);
	paintInk(ctx, nb.strokes, r, k, look.dark, true, o.skip);
}

/**
 * Fill strokes into a canvas whose top-left pixel is the region's corner.
 * `blend` tints highlights into what is under them (needs paper beneath); without it they are drawn translucent.
 */
export function paintInk(
	ctx: CanvasRenderingContext2D,
	strokes: Iterable<Stroke>,
	r: Region,
	k: number,
	dark: boolean,
	blend: boolean,
	skip?: ReadonlySet<Stroke>,
): void {
	const step = 1.5 / k;
	ctx.setTransform(k, 0, 0, k, -r.x * k, -r.y * k);
	for (const s of strokes) {
		const b = s.box;
		if (b.maxY < r.y || b.minY > r.y + r.h || b.maxX < r.x || b.minX > r.x + r.w || skip?.has(s)) continue;
		if (s.hl && blend) ctx.globalCompositeOperation = dark ? 'screen' : 'multiply';
		else if (s.hl) ctx.globalAlpha = 0.5;
		ctx.fillStyle = inkColor(s.color, dark);
		// The live surface keeps a path per stroke for its own zoom; this one is used once.
		ctx.fill(s.path && s.pathStep !== undefined && s.pathStep <= step ? s.path : strokePath(s.pts, s, step, 1 / Q));
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
	}
	ctx.setTransform(1, 0, 0, 1, 0, 0);
}

const IMAGE = /^!\[\[([^\]|#]+\.(?:png|jpe?g|gif|webp|bmp|avif|svg))(?:\|[^\]]*)?\]\]$/i;
/** What a card shows, if the card is nothing but one embedded image or one page of a PDF: the file, with `#page=n` after a PDF. */
export function imageOf(card: Card): string | null {
	const page = pdfPageOf(card.md);
	return IMAGE.exec(card.md.trim())?.[1] ?? (page ? `${page.link}#page=${page.page}` : null);
}

/** A card's Markdown as the plain words a reader would see. */
export function plainText(md: string): string {
	return md
		.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
		.replace(/!?\[\[([^\]]+)\]\]/g, (_, target: string) => target.replace(/^.*\//, '').replace(/\.md$/i, ''))
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/(\*\*|__|\*|_|`|~~|==)/g, '');
}

/**
 * Draw cards onto a canvas, for export. A picture is drawn as itself; anything else as
 * its words, since only the app can lay out Markdown.
 */
export function paintCards(
	ctx: CanvasRenderingContext2D,
	cards: readonly Card[],
	r: Region,
	k: number,
	look: PaperLook,
	images: ReadonlyMap<Card, CanvasImageSource & { width: number; height: number }>,
): void {
	ctx.setTransform(k, 0, 0, k, -r.x * k, -r.y * k);
	const size = 15 / CARD_PX;
	const lead = size * 1.45;
	ctx.font = `${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;
	ctx.textBaseline = 'top';
	for (const c of cards) {
		if (c.y > r.y + r.h || c.y + cardHeight(c) < r.y) continue;
		const img = images.get(c);
		if (img && img.width > 0) {
			ctx.drawImage(img, c.x, c.y, c.w, (c.w * img.height) / img.width);
			continue;
		}
		// A page that could not be had is left out; its two words of a label would only be clutter.
		if (pdfPageOf(c.md)) continue;
		ctx.fillStyle = look.dark ? '#dcdcd6' : '#26262a';
		let y = c.y + 1;
		for (const para of plainText(c.md).split('\n')) {
			let line = '';
			for (const word of para.split(/\s+/)) {
				const next = line ? `${line} ${word}` : word;
				if (line && ctx.measureText(next).width > c.w - 2) {
					ctx.fillText(line, c.x + 1, y);
					y += lead;
					line = word;
				} else {
					line = next;
				}
			}
			ctx.fillText(line, c.x + 1, y);
			y += lead;
		}
	}
	ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export interface StaticHost {
	look: PaperLook;
	renderCard(el: HTMLElement, md: string): () => void;
	/** Ink only, on nothing: for a notebook shown on the page of another, whose paper is already there. */
	bare?: boolean;
}

/** Paper shown above and below the ink of an embedded notebook, mm */
export const EMBED_PAD = 6;

/**
 * Show a notebook's ink in an element, cropped to what is written. Used where a
 * notebook is embedded in another note. Returns what removes it.
 */
export function renderStatic(parent: HTMLElement, nb: Notebook, host: StaticHost): () => void {
	const doc = parent.ownerDocument;
	const win = doc.defaultView ?? window;
	const wrap = el(parent, 'div', 'foolscap-embed');
	const disposers: (() => void)[] = [];

	let top = Infinity;
	for (const s of nb.strokes) top = Math.min(top, s.box.minY);
	for (const c of nb.cards) top = Math.min(top, c.y);
	const bottom = contentBottom(nb);
	if (!(bottom > 0) || top === Infinity) {
		wrap.classList.add('is-empty');
		wrap.textContent = 'Empty notebook';
		return () => wrap.remove();
	}
	// A little paper around the ink, and whole lines of ruling at the edges.
	const y0 = Math.max(0, top - EMBED_PAD);
	const y1 = bottom + EMBED_PAD;
	const inner = el(wrap, 'div', 'foolscap-embed-page');
	wrap.style.setProperty('--foolscap-paper', host.look.fill);
	wrap.classList.toggle('is-dark-paper', host.look.dark);
	wrap.classList.toggle('is-bare', !!host.bare);

	const bands: { node: HTMLCanvasElement; index: number; done: boolean }[] = [];
	const paged = nb.page.layout === 'pages';
	let width = 0;

	const paint = (b: (typeof bands)[number]): void => {
		if (b.done || !width) return;
		b.done = true;
		const dpr = Math.min(win.devicePixelRatio || 1, 2);
		// Inside a card the whole embed is scaled up or down to the page. Draw for the size it is seen at, or the ink is soft.
		const seen = b.node.offsetWidth ? b.node.getBoundingClientRect().width / b.node.offsetWidth : 1;
		const k = (width / PAGE_W) * dpr * Math.min(4, Math.max(1, seen || 1));
		b.node.width = Math.round(PAGE_W * k);
		b.node.height = Math.round(BAND_H * k);
		const ctx = b.node.getContext('2d', { alpha: !!host.bare });
		if (!ctx) return;
		const y = b.index * BAND_H;
		const region = { x: 0, y, w: PAGE_W, h: BAND_H };
		if (host.bare) {
			paintInk(ctx, nb.strokes, region, b.node.width / PAGE_W, host.look.dark, false);
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			return;
		}
		paintRegion(ctx, nb, region, b.node.width / PAGE_W, host.look, {
			ruling: true,
			sheetTop: paged ? Math.floor(y / PAGE_H) * PAGE_H : 0,
		});
	};

	const io = 'IntersectionObserver' in win
		? new IntersectionObserver(
				(entries) => {
					for (const e of entries) {
						const b = bands.find((x) => x.node === e.target);
						if (b && e.isIntersecting) paint(b);
					}
				},
				{ rootMargin: '600px' },
			)
		: null;

	const first = Math.floor(y0 / BAND_H);
	const last = Math.floor((y1 - 0.001) / BAND_H);
	for (let i = first; i <= last; i++) {
		const node = el(inner, 'canvas', 'foolscap-embed-band');
		bands.push({ node, index: i, done: false });
	}
	const cardEls: { card: Card; node: HTMLElement }[] = [];
	for (const card of nb.cards) {
		const node = el(inner, 'div', 'foolscap-card markdown-rendered');
		disposers.push(host.renderCard(node, card.md));
		cardEls.push({ card, node });
	}

	const layout = (): void => {
		const w = wrap.clientWidth;
		if (!w || w === width) return;
		width = w;
		const s = w / PAGE_W;
		wrap.style.height = `${(y1 - y0) * s}px`;
		inner.style.top = `${-(y0 - first * BAND_H) * s}px`;
		for (const b of bands) {
			b.node.style.top = `${(b.index - first) * BAND_H * s}px`;
			b.node.style.height = `${BAND_H * s}px`;
			b.done = false;
			if (io) {
				io.unobserve(b.node);
				io.observe(b.node);
			} else {
				paint(b);
			}
		}
		for (const { card, node } of cardEls) {
			node.style.left = `${card.x * s}px`;
			node.style.top = `${(card.y - first * BAND_H) * s}px`;
			// A page of a PDF is laid out at the size it is seen (see cards.ts); everything else is scaled.
			const flat = laidFlat(card.md);
			node.style.width = `${card.w * (flat ? s : CARD_PX)}px`;
			node.style.transform = flat ? '' : `scale(${s / CARD_PX})`;
		}
	};
	const ro = new ResizeObserver(layout);
	ro.observe(wrap);
	layout();

	return () => {
		ro.disconnect();
		io?.disconnect();
		for (const d of disposers) d();
		wrap.remove();
	};
}

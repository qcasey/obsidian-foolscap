// A PDF made into a notebook to write on. The notebook does not copy the document: each of
// its sheets carries a card that names a page of the PDF, and the page is drawn from the
// PDF itself whenever it comes into view. So the PDF stays the one file there is, the
// vault gains no pictures, and the notebook holds only the ink and the words of each page
// (for search).

import { loadPdfJs, type App, type TFile } from 'obsidian';
import { PDF_ALT } from '../model/notebook';

/** Width a page is drawn at when nothing says how big it will be seen, px: A4 at 200 dots to the inch. */
const PAGE_PX = 1654;
/** Most pixels one drawn page may have: an upright A4 page at the full width of a large tablet screen, and no more. */
const MOST_PX = 8_500_000;
/** Most characters kept of one page's words. */
const MAX_PAGE_TEXT = 20_000;
/** How long an opened PDF is kept after the last page of it has gone from view, ms. */
const LINGER = 20_000;
/** A page is drawn again when it is seen this much wider than it was drawn for, or this much narrower. */
const TOO_COARSE = 1.1;
const TOO_FINE = 0.6;
/** How long a page's size has to hold still before it is drawn again for that size, ms: a screen being turned passes through many. */
const SETTLE = 250;

interface PdfViewport {
	width: number;
	height: number;
}
interface PdfPage {
	getViewport(o: { scale: number }): PdfViewport;
	render(o: { canvasContext: CanvasRenderingContext2D; canvas: HTMLCanvasElement; viewport: PdfViewport }): { promise: Promise<void> };
	getTextContent?(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
	cleanup(): void;
}
interface PdfDocument {
	numPages: number;
	getPage(n: number): Promise<PdfPage>;
}
interface PdfLib {
	getDocument(o: { data: Uint8Array } & Record<string, unknown>): { promise: Promise<PdfDocument>; destroy?: () => Promise<void> | void };
}

/**
 * Where the app keeps the parts of PDF.js that are not in its main file: the decoders for
 * scanned pages (JPEG 2000 and JBIG2, which is most scanned books), the fonts a PDF may
 * leave out, and the tables for East Asian text. These are the places the app's own PDF
 * viewer gives; without them a scanned page comes out blank and no error is raised.
 */
const PARTS = {
	wasmUrl: '/lib/pdfjs/wasm/',
	cMapUrl: '/lib/pdfjs/cmaps/',
	cMapPacked: true,
	standardFontDataUrl: '/lib/pdfjs/standard_fonts/',
	iccUrl: '/lib/pdfjs/iccs/',
};

/** What a notebook needs to know of a page before anyone has looked at it. */
export interface PdfPageFacts {
	/** Height over width */
	aspect: number;
	/** The words on the page, if it has any that can be read off it (a scan has none) */
	text: string;
}

/** The words of a page as PDF.js hands them over, run together into lines. */
async function wordsOf(page: PdfPage): Promise<string> {
	try {
		const content = await page.getTextContent?.();
		if (!content) return '';
		let out = '';
		for (const item of content.items) {
			if (typeof item.str === 'string') out += item.str;
			if (item.hasEOL) out += '\n';
		}
		return out
			.replace(/[ \t]+/g, ' ')
			.replace(/ ?\n ?/g, '\n')
			.replace(/\n{3,}/g, '\n\n')
			.trim()
			.slice(0, MAX_PAGE_TEXT);
	} catch {
		// The page itself is what matters; one whose words cannot be had is still a page.
		return '';
	}
}

interface Opened {
	/** The file as it was when opened: a PDF saved again since is opened afresh */
	stamp: number;
	doc: Promise<PdfDocument>;
	close: () => void;
	users: number;
	timer: number;
}

/**
 * The PDFs that notebooks are showing pages of. Each is opened once however many of its
 * pages are in view, drawn one page at a time so the pen is never kept waiting for long,
 * and closed a little while after its last page has gone.
 */
export class PdfPages {
	private readonly open = new Map<string, Opened>();
	/** Pages are drawn one after another, in the order they were asked for. */
	private line: Promise<unknown> = Promise.resolve();

	constructor(private readonly app: App) {}

	private take(file: TFile): Opened {
		let o = this.open.get(file.path);
		if (o && o.stamp !== file.stat.mtime) {
			this.shut(file.path, o);
			o = undefined;
		}
		if (!o) {
			let close = (): void => undefined;
			const doc = (async () => {
				const lib = (await loadPdfJs()) as PdfLib;
				const task = lib.getDocument({ data: new Uint8Array(await this.app.vault.readBinary(file)), ...PARTS });
				close = () => void task.destroy?.();
				return task.promise;
			})();
			o = { stamp: file.stat.mtime, doc, close: () => close(), users: 0, timer: 0 };
			// A PDF that will not open is forgotten, so the next asking tries again.
			doc.catch(() => {
				if (this.open.get(file.path)?.doc === doc) this.open.delete(file.path);
			});
			this.open.set(file.path, o);
		}
		window.clearTimeout(o.timer);
		o.users++;
		return o;
	}

	private release(path: string, o: Opened): void {
		o.users--;
		if (o.users > 0) return;
		window.clearTimeout(o.timer);
		o.timer = window.setTimeout(() => {
			if (o.users <= 0 && this.open.get(path) === o) this.shut(path, o);
		}, LINGER);
	}

	private shut(path: string, o: Opened): void {
		window.clearTimeout(o.timer);
		if (this.open.get(path) === o) this.open.delete(path);
		o.close();
	}

	/** Close everything. For when the plugin is switched off. */
	destroy(): void {
		for (const [path, o] of Array.from(this.open)) this.shut(path, o);
	}

	private queued<T>(job: () => Promise<T>): Promise<T> {
		const next = this.line.then(job, job);
		this.line = next.catch(() => undefined);
		return next;
	}

	private async paint(page: PdfPage, canvas: HTMLCanvasElement, width: number): Promise<void> {
		const natural = page.getViewport({ scale: 1 });
		const viewport = page.getViewport({ scale: width / natural.width });
		canvas.width = Math.round(viewport.width);
		canvas.height = Math.round(viewport.height);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('no canvas to draw the page on');
		// A PDF page has no paper of its own.
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		// Older versions of PDF.js ask for the context and newer ones for the canvas; given both, each takes its own.
		await page.render({ canvasContext: ctx, canvas, viewport }).promise;
		page.cleanup();
	}

	/**
	 * Show one page of a PDF in an element, as wide as the element. The page is drawn when
	 * it is wanted: at once, or, if `lazy`, when the element comes into view, and then let
	 * go again when it leaves (a notebook shown inside a note may have hundreds of pages
	 * and nobody looking at most of them).
	 * @returns what takes it away again
	 */
	show(el: HTMLElement, file: TFile, n: number, lazy: boolean): () => void {
		const box = el.createDiv({ cls: 'foolscap-pdf-page', attr: { alt: PDF_ALT } });
		const opened = this.take(file);
		let gone = false;
		let page: PdfPage | null = null;
		let canvas: HTMLCanvasElement | null = null;
		let wanted = !lazy;
		let drawing = false;
		/** How wide the page on show was drawn, px; and that drawing it failed, so it is not tried over and over */
		let drawn = 0;
		let failed = false;
		let settle = 0;
		const win = el.win ?? window;

		const say = (text: string): void => {
			box.empty();
			box.addClass('is-missing');
			box.setText(text);
			box.setAttr('data-ready', '');
		};
		const drop = (): void => {
			if (!canvas) return;
			// Hand the memory back now rather than when the collector gets round to it.
			canvas.width = canvas.height = 0;
			canvas.remove();
			canvas = null;
			drawn = 0;
		};
		// As many pixels as the screen will show it with, so print is as sharp as in the PDF.
		// The element's size on screen takes in the scale of the page it sits on.
		const fit = (p: PdfPage): number => {
			const shape = p.getViewport({ scale: 1 });
			const seen = box.getBoundingClientRect().width * (win.devicePixelRatio || 1);
			const most = Math.sqrt((MOST_PX * shape.width) / shape.height);
			return Math.round(Math.min(most, seen > 200 ? Math.max(seen, 800) : PAGE_PX));
		};
		/** Is the page on show the wrong size for where it is now: the screen was turned, the pane widened, the notebook zoomed? */
		const stale = (p: PdfPage): boolean => {
			const width = fit(p);
			return width > drawn * TOO_COARSE || width < drawn * TOO_FINE;
		};
		const draw = (): void => {
			if (gone || !page || !wanted || drawing || failed || (canvas && !stale(page))) return;
			drawing = true;
			const fresh = createEl('canvas');
			const p = page;
			let width = 0;
			void this.queued(async () => {
				if (gone || !wanted || (canvas && !stale(p))) return;
				width = fit(p);
				await this.paint(p, fresh, width);
				if (gone || !wanted) {
					fresh.width = fresh.height = 0;
					return;
				}
				// The page drawn before stays on show until this one is ready to take its place.
				drop();
				canvas = fresh;
				drawn = width;
				box.appendChild(fresh);
			})
				.catch(() => {
					failed = true;
					fresh.width = fresh.height = 0;
					// A page already on show stays; it is only not as sharp as it might be.
					if (!canvas) say(`Page ${n} of ${file.name} could not be drawn.`);
				})
				.finally(() => {
					drawing = false;
					// Asked for again, or its size changed again, while this was being drawn.
					draw();
				});
		};

		opened.doc
			.then(async (doc) => {
				if (gone) return;
				if (n < 1 || n > doc.numPages) {
					say(`${file.name} has no page ${n}.`);
					return;
				}
				page = await doc.getPage(n);
				if (gone) return;
				const v = page.getViewport({ scale: 1 });
				// The page's shape is known before it is drawn, so the card has its size from the start.
				box.style.aspectRatio = `${v.width} / ${v.height}`;
				box.setAttr('data-ready', '');
				draw();
			})
			.catch(() => {
				if (!gone) say(`${file.name} could not be opened.`);
			});

		const IO = lazy ? (el.win as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver : undefined;
		const watcher = IO
			? new IO(
					(entries: IntersectionObserverEntry[]) => {
						wanted = entries.some((e) => e.isIntersecting);
						if (wanted) draw();
						else drop();
					},
					{ rootMargin: '600px' },
				)
			: null;
		if (lazy && !watcher) wanted = true;
		watcher?.observe(box);

		// A page drawn for one width and then shown at another (the screen turned on its side) is soft.
		const RO = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
		const sizes = RO
			? new RO(() => {
					win.clearTimeout(settle);
					settle = win.setTimeout(draw, SETTLE);
				})
			: null;
		sizes?.observe(box);

		return () => {
			gone = true;
			watcher?.disconnect();
			sizes?.disconnect();
			win.clearTimeout(settle);
			drop();
			box.remove();
			this.release(file.path, opened);
		};
	}

	/** One page as a picture `width` px wide, for an export. Null if the PDF has no such page. */
	async picture(file: TFile, n: number, width: number): Promise<HTMLCanvasElement | null> {
		const opened = this.take(file);
		try {
			const doc = await opened.doc;
			if (n < 1 || n > doc.numPages) return null;
			const page = await doc.getPage(n);
			const canvas = createEl('canvas');
			await this.queued(() => this.paint(page, canvas, width));
			return canvas;
		} finally {
			this.release(file.path, opened);
		}
	}

	/**
	 * The shape and the words of every page, without drawing any.
	 * @param progress called before each page with its number and how many there are
	 */
	async facts(file: TFile, progress?: (page: number, of: number) => void): Promise<PdfPageFacts[]> {
		const opened = this.take(file);
		try {
			const doc = await opened.doc;
			const out: PdfPageFacts[] = [];
			for (let i = 1; i <= doc.numPages; i++) {
				progress?.(i, doc.numPages);
				const page = await doc.getPage(i);
				const v = page.getViewport({ scale: 1 });
				out.push({ aspect: v.height / v.width, text: await wordsOf(page) });
				page.cleanup();
			}
			return out;
		} finally {
			this.release(file.path, opened);
		}
	}
}

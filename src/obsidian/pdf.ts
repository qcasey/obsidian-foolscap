// A PDF made into a notebook: each page becomes a picture in the vault, and each picture
// a card to write on. The words on a page are taken down too, so the notebook can be searched. Pictures, because a card is drawn by Obsidian and a picture card lets
// the ink under it show through; a live PDF viewer would sit on top of the writing.

import { loadPdfJs, type App, type TFile } from 'obsidian';

/** Width a page is drawn at, px: about the width of a notebook page on a tablet screen. */
const PAGE_PX = 2000;
/** A PNG over this many bytes is worth trying as a JPEG. */
const BIG_PNG = 700_000;
/**
 * Most pages taken from one PDF. Every page is a picture kept in the vault, so this is a
 * backstop against a book being turned into a thousand files by a slip of the finger; the
 * notebook itself only ever holds the few pages near the view.
 */
export const MAX_PDF_PAGES = 500;
/** Most characters kept of one page's words. */
const MAX_PAGE_TEXT = 20_000;

/** How a card says its picture is a page of a document: paper to be written on, not a photograph. */
export const PDF_ALT = 'pdf page';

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
	getDocument(o: { data: Uint8Array }): { promise: Promise<PdfDocument>; destroy?: () => Promise<void> | void };
}

export interface PdfPicture {
	file: TFile;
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
		// The picture is what matters; a page whose words cannot be had is still a page.
		return '';
	}
}

export interface PdfPictures {
	pages: PdfPicture[];
	/** Pages the PDF has, which may be more than were taken */
	total: number;
}

/**
 * Draw the pages of a PDF and keep each as a picture beside the notebook's other attachments.
 * If it cannot be finished, the pictures made so far are taken away again and it throws.
 * @param progress called before each page with its number and how many there will be
 */
export async function pdfToPictures(app: App, data: ArrayBuffer, name: string, source: string, progress?: (page: number, of: number) => void): Promise<PdfPictures> {
	const lib = (await loadPdfJs()) as PdfLib;
	const task = lib.getDocument({ data: new Uint8Array(data) });
	const pdf = await task.promise;
	const pages: PdfPicture[] = [];
	const base = name.replace(/\.pdf$/i, '') || 'PDF';
	try {
		const count = Math.min(pdf.numPages, MAX_PDF_PAGES);
		for (let i = 1; i <= count; i++) {
			progress?.(i, count);
			const page = await pdf.getPage(i);
			const natural = page.getViewport({ scale: 1 });
			const viewport = page.getViewport({ scale: PAGE_PX / natural.width });
			const canvas = createEl('canvas');
			canvas.width = Math.round(viewport.width);
			canvas.height = Math.round(viewport.height);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('no canvas to draw the page on');
			// A PDF page has no paper of its own.
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			// Older versions of PDF.js ask for the context and newer ones for the canvas; given both, each takes its own.
			await page.render({ canvasContext: ctx, canvas, viewport }).promise;
			const as = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
			// Exact for a page of print or a puzzle, which is small either way. A page that is mostly
			// photograph is several megabytes that way, so it is kept as a JPEG when that is much smaller.
			let blob = await as('image/png');
			let ext = 'png';
			if (blob && blob.size > BIG_PNG) {
				const jpeg = await as('image/jpeg', 0.88);
				if (jpeg && jpeg.size < blob.size * 0.6) {
					blob = jpeg;
					ext = 'jpg';
				}
			}
			if (!blob) throw new Error(`page ${i} could not be saved as a picture`);
			const path = await app.fileManager.getAvailablePathForAttachment(`${base} p${i}.${ext}`, source);
			pages.push({ file: await app.vault.createBinary(path, await blob.arrayBuffer()), aspect: canvas.height / canvas.width, text: await wordsOf(page) });
			page.cleanup();
			// Hand the memory back now; a long PDF would otherwise hold every page until collected.
			canvas.width = canvas.height = 0;
		}
		return { pages, total: pdf.numPages };
	} catch (e) {
		await removePictures(app, pages);
		throw e;
	} finally {
		void task.destroy?.();
	}
}

/** Take away pictures made for a notebook that was never finished: to the trash, the way the app is set to remove files. */
export async function removePictures(app: App, pages: readonly PdfPicture[]): Promise<void> {
	for (const p of pages) {
		try {
			await app.fileManager.trashFile(p.file);
		} catch {
			// Already gone, or not ours to remove: leave it.
		}
	}
}

// Export: a notebook as pictures. PNG is the page as one image (or one per sheet when
// it is long); PDF is A4 sheets, each a picture of the page with the text read from the
// handwriting laid invisibly over it so the PDF can be searched.
//
// The PDF's pages are images, not vector outlines: a stroke here is the union of
// thousands of nib shapes, which makes for enormous, slow vector files.

import { cardHeight, contentBottom, PAGE_H, PAGE_W, type Card, type Notebook } from '../model/notebook';
import { lookOf, paperLook, type PaperLook } from '../paper/paper';
import { imageOf, paintCards, paintRegion, type Region } from '../view/static';

export type Picture = CanvasImageSource & { width: number; height: number };

export interface ExportHost {
	doc: Document;
	/**
	 * Load the image a card embeds, by the link text in the card. For a page of a PDF the
	 * link ends `#page=n`, and the page is wanted about `width` px wide.
	 */
	image(link: string, width: number): Promise<Picture | null>;
}

const MM_PER_INCH = 25.4;

/** Exports use day paper: a page that is black at night should not print black. */
export function exportLook(nb: Notebook): PaperLook {
	return paperLook(nb.page, false);
}

export function sheetCount(nb: Notebook): number {
	return Math.max(1, Math.ceil((contentBottom(nb) - 0.01) / PAGE_H));
}

/**
 * The pictures on one stretch of the notebook, at `k` px to the mm. One stretch at a time:
 * a notebook made from a long document has a picture on every sheet, and they would not
 * all fit in memory together.
 */
async function loadImages(nb: Notebook, host: ExportHost, r: Region, k: number): Promise<Map<Card, Picture>> {
	const out = new Map<Card, Picture>();
	for (const card of nb.cards) {
		const link = imageOf(card);
		if (!link || card.y > r.y + r.h || card.y + cardHeight(card) < r.y) continue;
		try {
			const img = await host.image(link, Math.round(card.w * k));
			if (img) out.set(card, img);
		} catch {
			// A picture that will not load is drawn as its link text instead.
		}
	}
	return out;
}

function draw(doc: Document, nb: Notebook, r: Region, k: number, look: PaperLook, images: ReadonlyMap<Card, Picture>, ruling: boolean, sheetTop: number): HTMLCanvasElement {
	const canvas = doc.createElement('canvas');
	canvas.width = Math.round(r.w * k);
	canvas.height = Math.round(r.h * k);
	const ctx = canvas.getContext('2d', { alpha: false });
	if (!ctx) throw new Error('This device could not make a canvas that size');
	paintRegion(ctx, nb, r, k, look, { ruling, sheetTop });
	paintCards(ctx, nb.cards, r, k, look, images);
	return canvas;
}

function toBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => {
				if (!blob) reject(new Error('The picture could not be encoded'));
				else void blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
			},
			type,
			quality,
		);
	});
}

/** The notebook as PNG files: one tall image when it fits in one, otherwise one per sheet. */
export async function exportPng(nb: Notebook, host: ExportHost, dpi = 150): Promise<Uint8Array[]> {
	const look = exportLook(nb);
	const k = dpi / MM_PER_INCH;
	const paged = nb.page.layout === 'pages';
	const bottom = Math.max(40, contentBottom(nb) + 10);
	if (!paged && bottom * k <= 12000) {
		const all = { x: 0, y: 0, w: PAGE_W, h: bottom };
		return [await toBytes(draw(host.doc, nb, all, k, look, await loadImages(nb, host, all, k), true, 0), 'image/png')];
	}
	const out: Uint8Array[] = [];
	for (let i = 0; i < sheetCount(nb); i++) {
		const r = { x: 0, y: i * PAGE_H, w: PAGE_W, h: PAGE_H };
		out.push(await toBytes(draw(host.doc, nb, r, k, look, await loadImages(nb, host, r, k), true, paged ? r.y : 0), 'image/png'));
	}
	return out;
}

/**
 * One sheet as a JPEG for a model to read: dark ink on plain white, whatever the paper.
 * Returns base64, or null for a sheet with nothing written on it.
 */
export function sheetForReading(doc: Document, nb: Notebook, sheet: number): string | null {
	const r = { x: 0, y: sheet * PAGE_H, w: PAGE_W, h: PAGE_H };
	if (!nb.strokes.some((s) => !s.hl && s.box.maxY >= r.y && s.box.minY <= r.y + r.h)) return null;
	const canvas = draw(doc, nb, r, 1120 / PAGE_W, lookOf('white'), new Map(), false, r.y);
	return canvas.toDataURL('image/jpeg', 0.85).split(',')[1] ?? null;
}

// ------------------------------------------------------------------ PDF

const PT_PER_MM = 72 / MM_PER_INCH;

class PdfWriter {
	private readonly chunks: Uint8Array[] = [];
	private readonly offsets: number[] = [];
	private size = 0;

	constructor() {
		this.text('%PDF-1.4\n%\xff\xff\xff\xff\n');
	}

	private bytes(b: Uint8Array): void {
		this.chunks.push(b);
		this.size += b.length;
	}

	private text(s: string): void {
		const b = new Uint8Array(s.length);
		for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
		this.bytes(b);
	}

	/** Reserve an object number to refer to before it is written. */
	reserve(): number {
		this.offsets.push(-1);
		return this.offsets.length;
	}

	object(id: number, dict: string, stream?: Uint8Array): void {
		this.offsets[id - 1] = this.size;
		if (stream) {
			this.text(`${id} 0 obj\n<< ${dict} /Length ${stream.length} >>\nstream\n`);
			this.bytes(stream);
			this.text('\nendstream\nendobj\n');
		} else {
			this.text(`${id} 0 obj\n<< ${dict} >>\nendobj\n`);
		}
	}

	finish(root: number): Uint8Array {
		const at = this.size;
		const n = this.offsets.length + 1;
		let xref = `xref\n0 ${n}\n0000000000 65535 f \n`;
		for (const o of this.offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
		this.text(`${xref}trailer\n<< /Size ${n} /Root ${root} 0 R >>\nstartxref\n${at}\n%%EOF\n`);
		const out = new Uint8Array(this.size);
		let p = 0;
		for (const c of this.chunks) {
			out.set(c, p);
			p += c.length;
		}
		return out;
	}
}

/** Common typographic marks, at their places in the PDF Latin encoding. */
const WIN_ANSI: Record<string, number> = { '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '…': 0x85, '€': 0x80 };

/** A string as PDF text in the standard Latin encoding; anything outside it becomes a question mark. */
function pdfString(s: string): string {
	let out = '';
	for (const ch of s) {
		const c = WIN_ANSI[ch] ?? ch.charCodeAt(0);
		if (ch === '\\' || ch === '(' || ch === ')') out += `\\${ch}`;
		else if (c >= 32 && c <= 126) out += ch;
		else if (c >= 128 && c <= 255 && ch.length === 1) out += `\\${c.toString(8)}`;
		else out += '?';
	}
	return out;
}

function latin(s: string): Uint8Array {
	const b = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
	return b;
}

/** The notebook as an A4 PDF. */
export async function exportPdf(nb: Notebook, host: ExportHost, dpi = 200): Promise<Uint8Array> {
	const look = exportLook(nb);
	const k = dpi / MM_PER_INCH;
	const paged = nb.page.layout === 'pages';
	const W = (PAGE_W * PT_PER_MM).toFixed(2);
	const H = (PAGE_H * PT_PER_MM).toFixed(2);

	const pdf = new PdfWriter();
	const catalog = pdf.reserve();
	const pages = pdf.reserve();
	const font = pdf.reserve();
	pdf.object(font, '/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding');
	const kids: number[] = [];
	const count = sheetCount(nb);
	for (let i = 0; i < count; i++) {
		const r = { x: 0, y: i * PAGE_H, w: PAGE_W, h: PAGE_H };
		const canvas = draw(host.doc, nb, r, k, look, await loadImages(nb, host, r, k), true, paged ? r.y : 0);
		const jpeg = await toBytes(canvas, 'image/jpeg', 0.9);
		const image = pdf.reserve();
		pdf.object(image, `/Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
		// Let go of the canvas memory before making the next sheet.
		canvas.width = canvas.height = 0;

		let content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q\n`;
		// What was read from the handwriting, and the words of any printed page on this sheet.
		const print = nb.cards.filter((c) => c.text && c.y >= r.y - 0.5 && c.y < r.y + PAGE_H - 0.5).map((c) => c.text ?? '');
		const lines = [nb.text[i]?.text ?? '', ...print].join('\n').split('\n').filter((l) => l.trim());
		if (lines.length) {
			// Text mode 3 is invisible: there to be found by a search, not seen.
			content += `BT /F1 9 Tf 3 Tr 14 TL 40 ${(PAGE_H * PT_PER_MM - 50).toFixed(2)} Td\n`;
			for (const line of lines) content += `(${pdfString(line)}) Tj T*\n`;
			content += 'ET\n';
		}
		const stream = pdf.reserve();
		pdf.object(stream, '', latin(content));
		const page = pdf.reserve();
		pdf.object(page, `/Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${image} 0 R >> /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R`);
		kids.push(page);
	}
	pdf.object(pages, `/Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length}`);
	pdf.object(catalog, `/Type /Catalog /Pages ${pages} 0 R`);
	return pdf.finish(catalog);
}

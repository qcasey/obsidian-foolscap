// A notebook as a Markdown note.
//
// Obsidian searches Markdown and builds backlinks from Markdown and nothing else, so a
// notebook that wants either has to be a note. The file has three parts:
//
//   1. Whatever the note starts with: its properties (`foolscap: true` is what tells the
//      plugin to open it as a notebook) and anything else you put there. Kept as it is.
//   2. A `foolscap` code block holding the ink (see codec.ts). Embedding the note in
//      another shows this block, drawn.
//   3. A comment, hidden wherever the note is shown, holding the text of the cards, the
//      words of any printed pages among them, and the text read from the handwriting.
//      Search finds a notebook through it, and the links in it are the notebook's links:
//      they appear as backlinks on their targets.
//
// The comment is rewritten from the cards on every save. The printed words and the
// handwriting text in it are the one copy there is, so a misread word can be corrected by
// editing it there.

import { packLine, packText, unpackLine, unpackText } from './codec';
import {
	bookmarkCount,
	bookmarkData,
	cardData,
	DEFAULT_PAGE,
	emptyNotebook,
	normalizeBookmarks,
	normalizeCard,
	normalizePage,
	pdfPageCard,
	pdfPageOf,
	type Card,
	type Notebook,
	type PageSettings,
	type PageText,
	type Stroke,
} from './notebook';

export const PROPERTY = 'foolscap';
const OPEN = '```foolscap';
const CLOSE = '```';
/** Starts the handwriting text, and each sheet of it. Marks only, so no search lands on them. */
const TEXT_START = '::::';
/** Starts the words of printed pages, card by card (numbered as the cards are, from 1). */
const PRINT_START = ':::';
const SHEET_MARK = /^:: (\d+) ::$/;

/**
 * The ink block's first line. Versions before 0.4 began it with `<` and do not know the
 * packed strokes that follow this one. Not finding their header, they say the notebook
 * cannot be read and leave the file alone, where otherwise they would open it empty and
 * save it empty.
 */
const HEAD_MARK = '^';
const FORMAT = 3;

export const NEW_HEAD = `---\n${PROPERTY}: true\n---\n\n`;

/** Card or handwriting text made safe to sit inside the comment. */
function hidden(text: string): string {
	return text
		.replace(/%%/g, '% %')
		.replace(/```/g, "'''")
		.replace(/^(::+( \d+ ::)?)$/gm, ' $1')
		.trim();
}

function blockLines(nb: Notebook): string[] {
	const hashes: Record<number, string> = {};
	for (const [sheet, t] of Object.entries(nb.text)) hashes[Number(sheet)] = t.hash;
	const marks = { ...(nb.bookmarks.length ? { marks: bookmarkData(nb.bookmarks) } : {}), ...(nb.marked > 0 ? { marked: nb.marked } : {}) };
	const lines = [`${HEAD_MARK}${packText(JSON.stringify({ v: FORMAT, page: nb.page, read: hashes, ...marks }))}`];
	let prev: Stroke | undefined;
	for (const s of nb.strokes) {
		lines.push(packLine(s, prev));
		prev = s;
	}
	for (const c of nb.cards) lines.push(`>${packText(JSON.stringify(c.h ? { ...cardData(c), h: Math.round(c.h * 100) / 100 } : cardData(c)))}`);
	return lines;
}

/** The whole note for a notebook. `head` is everything the note had above the ink. */
export function writeMarkdown(nb: Notebook, head: string): string {
	let out = head;
	if (out && !out.endsWith('\n')) out += '\n';
	out += `${OPEN}\n${blockLines(nb).join('\n')}\n${CLOSE}\n`;

	const cards = nb.cards.map((c) => hidden(c.md)).filter(Boolean);
	const sheets = Object.entries(nb.text)
		.map(([sheet, t]) => ({ sheet: Number(sheet), text: hidden(t.text) }))
		.filter((t) => t.text)
		.sort((a, b) => a.sheet - b.sheet);
	const print = nb.cards.map((c, i) => ({ card: i, text: hidden(c.text ?? '') })).filter((t) => t.text);
	if (!cards.length && !sheets.length && !print.length) return out;
	out += '\n%%\n';
	if (cards.length) out += `${cards.join('\n\n')}\n`;
	if (print.length) {
		out += `${PRINT_START}\n`;
		for (const t of print) out += `:: ${t.card + 1} ::\n${t.text}\n`;
	}
	if (sheets.length) {
		out += `${TEXT_START}\n`;
		for (const t of sheets) out += `:: ${t.sheet + 1} ::\n${t.text}\n`;
	}
	return `${out}%%\n`;
}

interface Parts {
	head: string;
	block: string[];
	/** Offset in the text where the part after the block starts */
	tailAt: number;
	tail: string;
}

function split(text: string): Parts | null {
	const m = /^```foolscap[ \t]*\r?$/m.exec(text);
	if (!m) return null;
	const start = m.index + m[0].length + 1;
	const end = /^```[ \t]*\r?$/m.exec(text.slice(start));
	const body = end ? text.slice(start, start + end.index) : text.slice(start);
	const tailAt = end ? start + end.index + end[0].length : text.length;
	return { head: text.slice(0, m.index), block: body.split(/\r?\n/), tailAt, tail: text.slice(tailAt) };
}

export function hasBlock(text: string): boolean {
	return /^```foolscap[ \t]*\r?$/m.test(text);
}

/** A numbered section of the comment: the handwriting text by sheet, or the printed words by card. */
function readSection(tail: string, mark: string): Map<number, string> {
	const out = new Map<number, string>();
	const lines = tail.split(/\r?\n/);
	const start = lines.lastIndexOf(mark);
	if (start < 0) return out;
	let sheet = -1;
	let buf: string[] = [];
	const flush = () => {
		if (sheet >= 0) out.set(sheet, buf.join('\n').trim());
		buf = [];
	};
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i] as string;
		if (line.trim() === '%%' || line === TEXT_START) break;
		const numbered = SHEET_MARK.exec(line);
		if (numbered) {
			flush();
			sheet = Number(numbered[1]) - 1;
		} else {
			buf.push(line);
		}
	}
	flush();
	return out;
}

/** The lines of a `foolscap` code block. Lines that cannot be read are skipped. */
export function readBlock(lines: readonly string[], defaults: PageSettings): { notebook: Notebook; hashes: Record<string, unknown> } {
	const nb = emptyNotebook(defaults);
	let hashes: Record<string, unknown> = {};
	let sawHead = false;
	const strokes: Stroke[] = [];
	const cards: Card[] = [];
	for (const raw of lines) {
		const line = raw.trim();
		if (!line) continue;
		const kind = line[0];
		if (kind === '|' || kind === '=') {
			const s = unpackLine(line, strokes[strokes.length - 1]);
			if (s) strokes.push(s);
		} else if (kind === '<' || kind === HEAD_MARK || kind === '>') {
			const text = unpackText(line, 1);
			if (text === null) continue;
			let data: unknown;
			try {
				data = JSON.parse(text);
			} catch {
				continue;
			}
			if (kind === '>') {
				const card = normalizeCard(data);
				if (card) cards.push(card);
			} else if (data && typeof data === 'object') {
				const d = data as { v?: unknown; page?: unknown; read?: unknown; marks?: unknown; marked?: unknown };
				// Better to say so than to open what can be read of it and save the rest away.
				if (typeof d.v === 'number' && d.v > FORMAT) throw new Error('it was written by a newer version of Foolscap; update the plugin on this device');
				nb.page = normalizePage(d.page, defaults);
				if (d.read && typeof d.read === 'object') hashes = d.read as Record<string, unknown>;
				nb.bookmarks = normalizeBookmarks(d.marks);
				nb.marked = bookmarkCount(nb.bookmarks, d.marked as number);
				sawHead = true;
			}
		}
	}
	if (!sawHead && lines.some((l) => l.trim())) throw new Error('the ink block has no header');
	nb.strokes = strokes;
	nb.cards = cards;
	return { notebook: nb, hashes };
}

/**
 * A PDF that is renamed or moved: the app rewrites every link to it in the note, which here
 * means the copies of the cards in the comment. The cards themselves are in the ink block,
 * where the app does not look. So the pages named in the comment, in order, are taken as
 * the names to use, provided they are the same pages in the same order as the cards have.
 */
function followRenames(cards: readonly Card[], tail: string): void {
	const mine = cards.filter((c) => pdfPageOf(c.md));
	if (!mine.length) return;
	const named: { link: string; page: number }[] = [];
	for (const line of tail.split(/\r?\n/)) {
		if (line === PRINT_START || line === TEXT_START) break;
		const at = line.startsWith('!') ? pdfPageOf(line) : null;
		if (at) named.push(at);
	}
	if (named.length !== mine.length) return;
	if (!mine.every((c, i) => pdfPageOf(c.md)?.page === named[i]?.page)) return;
	mine.forEach((c, i) => (c.md = pdfPageCard((named[i] as { link: string }).link, (named[i] as { page: number }).page)));
}

/**
 * Read a notebook note. A note with no ink block yet is a new notebook, and all of its
 * text is kept as the head.
 */
export function readMarkdown(text: string, defaults: PageSettings): { notebook: Notebook; head: string } {
	const parts = split(text);
	if (!parts) return { notebook: emptyNotebook(defaults), head: text.trim() ? `${text.trimEnd()}\n\n` : NEW_HEAD };
	const { notebook, hashes } = readBlock(parts.block, defaults);
	followRenames(notebook.cards, parts.tail);
	const sheets = readSection(parts.tail, TEXT_START);
	for (const [card, text] of readSection(parts.tail, PRINT_START)) {
		const c = notebook.cards[card];
		if (c && text) c.text = text;
	}
	const read: Record<number, PageText> = {};
	for (const [k, hash] of Object.entries(hashes)) {
		const sheet = Number(k);
		if (Number.isInteger(sheet) && sheet >= 0 && typeof hash === 'string') read[sheet] = { hash, text: sheets.get(sheet) ?? '' };
	}
	notebook.text = read;
	return { notebook, head: parts.head };
}

/**
 * Where a position in the note's text points on the page: which sheet's handwriting
 * text, or which card. Search hands the view a position; this is how it finds the ink.
 */
export function locate(text: string, offset: number): { sheet?: number; card?: number } {
	const parts = split(text);
	if (!parts || offset < parts.tailAt) return {};
	const before = text.slice(parts.tailAt, offset).split(/\r?\n/);
	const start = before.lastIndexOf(TEXT_START);
	if (start >= 0) {
		for (let i = before.length - 1; i > start; i--) {
			const mark = SHEET_MARK.exec(before[i] as string);
			if (mark) return { sheet: Number(mark[1]) - 1 };
		}
		return {};
	}
	// In the words of a printed page: the card it is a picture of.
	const print = before.lastIndexOf(PRINT_START);
	if (print >= 0) {
		for (let i = before.length - 1; i > print; i--) {
			const mark = SHEET_MARK.exec(before[i] as string);
			if (mark) return { card: Number(mark[1]) - 1 };
		}
		return {};
	}
	// In the cards: they are written in order with a blank line between.
	const open = before.indexOf('%%');
	if (open < 0) return {};
	const upTo = before.slice(open + 1).join('\n');
	const { notebook } = readBlock(parts.block, DEFAULT_PAGE);
	let at = 0;
	let n = 0;
	for (let i = 0; i < notebook.cards.length; i++) {
		const t = hidden((notebook.cards[i] as Card).md);
		if (!t) continue;
		at += t.length + (n++ ? 2 : 0);
		if (upTo.length <= at) return { card: i };
	}
	return {};
}

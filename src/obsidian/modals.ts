// The few dialogs a notebook needs from the app: pick a note or an image, edit a
// card's Markdown, and look at the text read from the handwriting.

import { type App, FuzzySuggestModal, Modal, Notice, prepareFuzzySearch, Setting, stripHeadingForLink, SuggestModal, type TFile } from 'obsidian';
import type { ImportReport } from '../import/noteful';
import type { Notebook } from '../model/notebook';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'];

export const isImage = (file: TFile): boolean => IMAGE_EXTENSIONS.includes(file.extension.toLowerCase());

export const isPdf = (file: { extension?: string; name: string }): boolean => (file.extension ?? file.name.split('.').pop() ?? '').toLowerCase() === 'pdf';

class FilePicker extends FuzzySuggestModal<TFile> {
	private picked = false;

	constructor(
		app: App,
		private readonly files: TFile[],
		placeholder: string,
		private readonly done: (file: TFile | null) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): TFile[] {
		return this.files;
	}

	getItemText(file: TFile): string {
		return file.extension === 'md' ? file.path.slice(0, -3) : file.path;
	}

	onChooseItem(file: TFile): void {
		this.picked = true;
		this.done(file);
	}

	onClose(): void {
		// Choosing closes the modal before onChooseItem runs, so wait a tick before calling it a cancel.
		window.setTimeout(() => {
			if (!this.picked) this.done(null);
		}, 0);
	}
}

/** Ask for a file: any note, or any image or PDF. Most recently edited first. */
export function pickFile(app: App, kind: 'note' | 'image'): Promise<TFile | null> {
	const files = (kind === 'note' ? app.vault.getMarkdownFiles() : app.vault.getFiles().filter((f) => isImage(f))).sort((a, b) => b.stat.mtime - a.stat.mtime);
	return new Promise((resolve) => new FilePicker(app, files, kind === 'note' ? 'Choose a note' : 'Choose an image', resolve).open());
}

/** Somewhere a link can point: a note, a heading in it, or one block of it. */
interface Place {
	file: TFile;
	/** What to show */
	title: string;
	note: string;
	/** A heading, as it goes after the # in a link */
	heading?: string;
	/** A block: where it ends in the file, what it says, and its id if it has one */
	block?: { end: number; start: number; id?: string; alone: boolean };
}

/** Kinds of block that can be linked to as a block. */
const BLOCKS = new Set(['paragraph', 'list', 'blockquote', 'callout', 'table', 'code', 'math']);

/**
 * Choose what to link to or embed, the way the app's own link completion works: type a
 * note's name for the whole note, then # for one of its headings or ^ for one of its blocks.
 */
class PlacePicker extends SuggestModal<Place> {
	private chosen = false;

	constructor(
		app: App,
		private readonly files: TFile[],
		private readonly done: (place: Place | null) => void,
	) {
		super(app);
		this.setPlaceholder('Note name, then # for a heading or ^ for a block');
		this.setInstructions([
			{ command: '#', purpose: 'headings of the first note listed' },
			{ command: '^', purpose: 'its blocks of text' },
		]);
		this.limit = 60;
	}

	private notes(query: string): TFile[] {
		const q = query.trim();
		if (!q) return this.files.slice(0, 60);
		const match = prepareFuzzySearch(q);
		const scored: { file: TFile; score: number }[] = [];
		for (const file of this.files) {
			const r = match(file.basename) ?? match(file.path);
			if (r) scored.push({ file, score: r.score });
		}
		return scored.sort((a, b) => b.score - a.score).map((s) => s.file);
	}

	async getSuggestions(query: string): Promise<Place[]> {
		const cut = /[#^]/.exec(query);
		if (!cut) return this.notes(query).map((file) => ({ file, title: file.basename, note: file.parent && file.parent.path !== '/' ? file.parent.path : '' }));
		const file = this.notes(query.slice(0, cut.index))[0];
		if (!file) return [];
		const rest = query.slice(cut.index + 1).replace(/^\^/, '');
		const blocks = cut[0] === '^' || query[cut.index + 1] === '^';
		const match = rest.trim() ? prepareFuzzySearch(rest.trim()) : null;
		const cache = this.app.metadataCache.getFileCache(file);
		const out: { place: Place; score: number }[] = [];
		if (!blocks) {
			for (const h of cache?.headings ?? []) {
				const r = match ? match(h.heading) : { score: 0 };
				if (r) out.push({ place: { file, title: `${'#'.repeat(h.level)} ${h.heading}`, note: file.basename, heading: stripHeadingForLink(h.heading) }, score: r.score });
			}
		} else {
			const text = await this.app.vault.cachedRead(file);
			for (const s of cache?.sections ?? []) {
				if (!BLOCKS.has(s.type)) continue;
				const start = s.position.start.offset;
				const end = s.position.end.offset;
				const said = text.slice(start, end).replace(/\s*\^[\w-]+\s*$/, '');
				const r = match ? match(said) : { score: 0 };
				if (r) out.push({ place: { file, title: said.replace(/\s+/g, ' ').slice(0, 160), note: `${file.basename} · ${s.type}`, block: { start, end, id: s.id, alone: s.type !== 'paragraph' } }, score: r.score });
			}
		}
		return (match ? out.sort((a, b) => b.score - a.score) : out).map((o) => o.place);
	}

	renderSuggestion(place: Place, el: HTMLElement): void {
		el.createDiv({ text: place.title });
		if (place.note) el.createEl('small', { text: place.note, cls: 'foolscap-place-note' });
	}

	selectSuggestion(place: Place, evt: MouseEvent | KeyboardEvent): void {
		// Chosen first: the modal closes on the way through, and closing unchosen means cancelled.
		this.chosen = true;
		super.selectSuggestion(place, evt);
	}

	onChooseSuggestion(place: Place): void {
		this.done(place);
	}

	onClose(): void {
		super.onClose();
		if (!this.chosen) this.done(null);
	}
}

/**
 * Ask what to link to or embed: a note, a heading, or a block. Resolves to what goes
 * between the brackets of a link written in `source`, or null. A block that has no id yet
 * is given one, written at its end in its own note, which is what the app itself does
 * when a link to a block is made.
 */
export async function pickLink(app: App, source: string): Promise<string | null> {
	const files = app.vault.getMarkdownFiles().sort((a, b) => b.stat.mtime - a.stat.mtime);
	const place = await new Promise<Place | null>((resolve) => new PlacePicker(app, files, resolve).open());
	if (!place) return null;
	const name = app.metadataCache.fileToLinktext(place.file, source);
	if (place.heading !== undefined) return `${name}#${place.heading}`;
	const block = place.block;
	if (!block) return name;
	if (block.id) return `${name}#^${block.id}`;
	const id = Math.random().toString(36).slice(2, 8);
	let written = false;
	const was = await app.vault.cachedRead(place.file);
	const said = was.slice(block.start, block.end);
	await app.vault.process(place.file, (data) => {
		// Only if the block is still where it was and says what it said.
		if (data.slice(block.start, block.end) !== said) return data;
		written = true;
		return `${data.slice(0, block.end)}${block.alone ? `\n\n^${id}` : ` ^${id}`}${data.slice(block.end)}`;
	});
	if (!written) {
		new Notice('That note changed just now. Try again.');
		return null;
	}
	return `${name}#^${id}`;
}

/** Ask the system for a picture (the photo library, camera and Files, on an iPad). */
export function pickPhoto(doc: Document): Promise<File | null> {
	return new Promise((resolve) => {
		// In the page, hidden: some browsers only report a cancelled dialog for an input that is attached.
		const input = doc.body.createEl('input', { type: 'file', attr: { accept: 'image/*' } });
		input.hide();
		const done = (file: File | null) => {
			input.remove();
			resolve(file);
		};
		input.addEventListener('change', () => done(input.files?.[0] ?? null));
		input.addEventListener('cancel', () => done(null));
		input.click();
	});
}

class CardEditor extends Modal {
	private result: string | null = null;

	constructor(
		app: App,
		private readonly initial: string,
		private readonly done: (md: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.initial ? 'Edit card' : 'New text card');
		this.contentEl.addClass('foolscap-card-editor');
		this.contentEl.createEl('p', {
			cls: 'foolscap-card-editor-hint',
			text: 'Markdown. A [[link]] here is a real link from this notebook, and ![[a note or image]] embeds it. Leave it empty to remove the card.',
		});
		const area = this.contentEl.createEl('textarea');
		area.value = this.initial;
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText('Save')
					.setCta()
					.onClick(() => {
						this.result = area.value;
						this.close();
					}),
			);
		window.setTimeout(() => area.focus(), 50);
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.result);
	}
}

export function editMarkdown(app: App, initial: string): Promise<string | null> {
	return new Promise((resolve) => new CardEditor(app, initial, resolve).open());
}

/** Ask the system for files of any kind (a file's type is checked by what is in it, not its name). */
export function pickFiles(doc: Document): Promise<File[]> {
	return new Promise((resolve) => {
		const input = doc.body.createEl('input', { type: 'file', attr: { multiple: '' } });
		input.hide();
		const done = (files: File[]) => {
			input.remove();
			resolve(files);
		};
		input.addEventListener('change', () => done(Array.from(input.files ?? [])));
		input.addEventListener('cancel', () => done([]));
		input.click();
	});
}

/** What an import did, notebook by notebook, including anything it had to leave behind. */
export class ImportModal extends Modal {
	constructor(
		app: App,
		private readonly results: { name: string; report: ImportReport | null; error?: string; path?: string }[],
		private readonly show: (path: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Imported from Noteful');
		const el = this.contentEl.createDiv({ cls: 'foolscap-import' });
		for (const r of this.results) {
			const row = el.createDiv({ cls: 'foolscap-import-row' });
			const path = r.path;
			if (path) {
				const link = row.createEl('a', { text: r.name, cls: 'foolscap-import-name' });
				link.addEventListener('click', () => {
					this.close();
					this.show(path);
				});
			} else {
				row.createDiv({ text: r.name, cls: 'foolscap-import-name' });
			}
			if (!r.report) {
				row.createDiv({ text: `Not imported: ${r.error ?? 'unknown problem'}`, cls: 'foolscap-import-problem' });
				continue;
			}
			const n = r.report;
			const bits = [`${n.pages} page${n.pages === 1 ? '' : 's'}`, `${n.strokes.toLocaleString()} strokes`];
			if (n.highlights) bits.push(`${n.highlights} highlights`);
			if (n.erased) bits.push(`${n.erased} partly erased strokes kept as erased`);
			row.createDiv({ text: bits.join(' · '), cls: 'foolscap-import-detail' });
			for (const s of n.skipped) row.createDiv({ text: `Left out: ${s}.`, cls: 'foolscap-import-problem' });
		}
		el.createEl('p', { text: 'Nothing was changed in Noteful. Keep the originals until you have looked these over.', cls: 'foolscap-import-detail' });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Before a PDF is made into a notebook: what will happen, and whether the PDF is to be kept. Resolves to null if called off. */
export function askConvertPdf(app: App, name: string, most: number): Promise<{ discard: boolean } | null> {
	return new Promise((resolve) => new ConvertPdfModal(app, name, most, resolve).open());
}

class ConvertPdfModal extends Modal {
	private discard = false;
	private answered = false;

	constructor(
		app: App,
		private readonly name: string,
		private readonly most: number,
		private readonly done: (choice: { discard: boolean } | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Convert into a notebook');
		const el = this.contentEl;
		el.createEl('p', {
			text: `A notebook is made beside ${this.name}, with each page of it as a sheet to write and highlight on. The pages are kept as pictures with your attachments, up to ${this.most} of them. What you write is kept in the notebook; nothing is written into the PDF.`,
		});
		new Setting(el)
			.setName('Move the PDF to the trash afterwards')
			.setDesc('Only once the notebook has been made, and only if every page came across.')
			.addToggle((t) => t.setValue(this.discard).onChange((v) => (this.discard = v)));
		new Setting(el)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText('Convert')
					.setCta()
					.onClick(() => {
						this.answered = true;
						this.close();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.answered ? { discard: this.discard } : null);
	}
}

/** Why the warning sign is showing, what can be done, and a way to put it off. */
export class SizeModal extends Modal {
	constructor(
		app: App,
		private readonly megabytes: number,
		private readonly strokes: number,
		private readonly snooze: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('This notebook is getting large');
		const el = this.contentEl;
		el.createEl('p', {
			text: `It is ${this.megabytes.toFixed(1)} MB, holding ${this.strokes.toLocaleString()} strokes. Sync services limit how big one file can be: Obsidian Sync takes files up to 5 MB on its Standard plan (200 MB on Plus), and a file over the limit stays on this device and is not synced.`,
		});
		el.createEl('p', { text: 'Two things keep a notebook under it:' });
		const list = el.createEl('ul');
		list.createEl('li', { text: 'Start a new notebook for new writing. This one stays as it is.' });
		list.createEl('li', {
			text: 'Move a large drawing into a notebook of its own: circle it with the lasso and choose "Move to a notebook of its own". It still shows here, in place, but its ink is kept in the other file.',
		});
		new Setting(el)
			.addButton((b) =>
				b.setButtonText("Don't remind me for 7 days").onClick(() => {
					this.snooze();
					this.close();
				}),
			)
			.addButton((b) => b.setButtonText('Close').setCta().onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** What has been read from a notebook's handwriting, sheet by sheet. To look at, and to copy from. */
export class TextModal extends Modal {
	constructor(
		app: App,
		private readonly notebook: Notebook,
		private readonly note: string,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Handwriting text');
		const el = this.contentEl.createDiv({ cls: 'foolscap-text-view' });
		const sheets = Object.entries(this.notebook.text)
			.map(([sheet, t]) => ({ sheet: Number(sheet), text: t.text.trim() }))
			.filter((t) => t.text)
			.sort((a, b) => a.sheet - b.sheet);
		if (!sheets.length) {
			el.createEl('p', { text: this.note });
			return;
		}
		for (const t of sheets) {
			el.createEl('h6', { text: `Page ${t.sheet + 1}` });
			el.createDiv({ text: t.text });
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

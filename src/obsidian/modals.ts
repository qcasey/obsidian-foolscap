// The few dialogs a notebook needs from the app: pick a note or an image, edit a
// card's Markdown, and look at the text read from the handwriting.

import { type App, FuzzySuggestModal, Modal, Setting, type TFile } from 'obsidian';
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
	const files = (kind === 'note' ? app.vault.getMarkdownFiles() : app.vault.getFiles().filter((f) => isImage(f) || isPdf(f))).sort((a, b) => b.stat.mtime - a.stat.mtime);
	return new Promise((resolve) => new FilePicker(app, files, kind === 'note' ? 'Choose a note' : 'Choose an image or a PDF', resolve).open());
}

/** Ask the system for a picture or a PDF (the photo library, camera and Files, on an iPad). */
export function pickPhoto(doc: Document): Promise<File | null> {
	return new Promise((resolve) => {
		// In the page, hidden: some browsers only report a cancelled dialog for an input that is attached.
		const input = doc.body.createEl('input', { type: 'file', attr: { accept: 'image/*,application/pdf' } });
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

// The Obsidian view for a notebook file: load, save, and hand the pane to the surface.
// A notebook is a Markdown note with an ink block (model/markdown.ts), or an older
// `.foolscap` file of plain JSON; this view reads and writes both.

import { type Menu, TextFileView, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import { SIZE_WARNING } from '../settings';
import { FILE_EXT, VIEW_TYPE } from '../constants';
import { locate, NEW_HEAD, readMarkdown, writeMarkdown } from '../model/markdown';
import { blockOf, comparePages, emptyNotebook, parse, serialize, type Notebook } from '../model/notebook';
import { packPoints } from '../model/codec';
import { timed } from '../view/stalls';
import { Surface } from '../view/surface';
import type FoolscapPlugin from '../main';

/** Quiet time after the last edit before the file is written, ms */
const SAVE_DELAY = 1200;

interface Arrival {
	scroll?: unknown;
	subpath?: unknown;
	line?: unknown;
	match?: { matches?: unknown };
}

export class NotebookView extends TextFileView {
	surface: Surface | null = null;
	/** Raw text of a file that could not be read. While set, nothing is ever written over it. */
	private unreadable: string | null = null;
	private errorEl: HTMLElement | null = null;
	private saveTimer: number | null = null;
	private dirty = false;
	/** For a Markdown notebook, everything in the note above the ink. Kept as it was. */
	private head = NEW_HEAD;
	private slot: HTMLElement | null = null;
	/** About how big the file is, bytes: its length as last read or written */
	bytes = 0;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: FoolscapPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? 'Notebook';
	}

	getIcon(): string {
		return 'notebook-pen';
	}

	canAcceptExtension(extension: string): boolean {
		return extension === 'md' || extension === FILE_EXT;
	}

	/** Is this notebook a Markdown note (as opposed to an older .foolscap file)? */
	get isMarkdown(): boolean {
		return this.file?.extension !== FILE_EXT;
	}

	async onOpen(): Promise<void> {
		await super.onOpen();
		this.surface = new Surface(this.contentEl, this.plugin.hostFor(this));
	}

	async onClose(): Promise<void> {
		this.cancelSave();
		this.plugin.reading.forget(this);
		this.surface?.destroy();
		this.surface = null;
		this.slot?.remove();
		this.slot = null;
		await super.onClose();
	}

	/** A place for the toolbar in this pane's title bar, between the title and the menu. */
	headerSlot(): HTMLElement | null {
		if (this.slot?.isConnected) return this.slot;
		const header = this.containerEl.querySelector('.view-header');
		if (!header) return null;
		this.slot = createDiv({ cls: 'foolscap-header-slot' });
		header.insertBefore(this.slot, header.querySelector('.view-actions'));
		return this.slot;
	}

	getViewData(): string {
		if (this.unreadable !== null || !this.surface) return this.unreadable ?? this.data;
		const nb = this.surface.notebook;
		const text = timed('saving', () => (this.isMarkdown ? writeMarkdown(nb, this.head) : serialize(nb)));
		this.sized(text.length);
		return text;
	}

	/**
	 * A notebook written before 0.4 is packed afresh the first time it is saved, which for a
	 * long one takes a moment. Do it now, a little at a time while the pen is away, so that
	 * the first save does not have to.
	 */
	private prepack(nb: Notebook): void {
		let i = 0;
		const step = (): void => {
			const surface = this.surface;
			if (!surface || surface.notebook !== nb) return;
			if (surface.penNear) {
				window.setTimeout(step, 1500);
				return;
			}
			const until = performance.now() + 6;
			while (i < nb.strokes.length && performance.now() < until) {
				const s = nb.strokes[i++] as Notebook['strokes'][number];
				s.packed ??= packPoints(s.pts) ?? undefined;
			}
			if (i < nb.strokes.length) window.setTimeout(step, 40);
		};
		window.setTimeout(step, 2000);
	}

	/** Note the file's size, and bring the toolbar up to date if that changes what it should show. */
	private sized(bytes: number): void {
		const was = this.bytes;
		this.bytes = bytes;
		if (was >= SIZE_WARNING !== bytes >= SIZE_WARNING) window.setTimeout(() => this.surface?.refreshTools(), 0);
	}

	/** Where the view is in the notebook is part of the workspace, so the app puts it back after a restart. */
	getState(): Record<string, unknown> {
		return { ...super.getState(), scroll: Math.round(this.surface?.scrollY ?? 0) };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		const scroll = (state as { scroll?: unknown } | null)?.scroll;
		if (typeof scroll === 'number' && scroll > 0 && this.surface) this.surface.scrollY = scroll;
	}

	setViewData(data: string, clear: boolean): void {
		const surface = this.surface;
		if (!surface) return;
		this.errorEl?.remove();
		this.errorEl = null;
		this.unreadable = null;
		const keep = clear ? 0 : surface.scrollY;
		this.sized(data.length);
		const defaults = this.plugin.settings.page;
		try {
			let notebook: Notebook;
			if (this.isMarkdown) {
				const read = timed(clear ? 'opening the notebook' : 'the file changed underneath: reading it again', () => readMarkdown(data, defaults));
				this.head = read.head;
				notebook = read.notebook;
			} else {
				notebook = parse(data, defaults);
			}
			// The file changed on disk but the page is the same: another device read the handwriting,
			// or a property was edited. Take what changed and leave the page, and the pen, alone.
			// The file changed on disk under an open notebook. Usually that is another device having
			// read the handwriting, or a property edited: the page itself is as it is here, or is this
			// page from a moment ago with the latest strokes not yet in it. Then take the text that
			// came and leave the page, and the pen, alone. Drawing it all again would hold up the
			// ink, and going back to the older page would lose what was written since.
			const held = clear || !surface.root.isShown() ? 'different' : comparePages(notebook, surface.notebook);
			if (held !== 'different') {
				surface.notebook.text = notebook.text;
				if (held === 'behind') this.requestSave();
				return;
			}
			timed(clear ? 'opening the notebook' : 'the file changed underneath: drawing it again', () => surface.load(notebook));
			if (keep > 0) surface.scrollY = keep;
			surface.root.show();
			this.prepack(notebook);
			// Just opened: read it soon. Changed underneath while open: someone is writing, so wait for quiet.
			this.plugin.reading.touch(this, clear);
		} catch (e) {
			// Leave the file alone: show why, and write nothing back.
			this.unreadable = data;
			surface.load(emptyNotebook(defaults));
			surface.root.hide();
			this.errorEl = this.contentEl.createDiv({
				cls: 'foolscap-error',
				text: `This notebook could not be read (${e instanceof Error ? e.message : String(e)}). The file has not been changed.`,
			});
		}
	}

	clear(): void {
		this.cancelSave();
		this.dirty = false;
	}

	async onUnloadFile(file: Parameters<TextFileView['onUnloadFile']>[0]): Promise<void> {
		this.cancelSave();
		this.plugin.reading.forget(this);
		if (this.dirty) await this.save();
		await super.onUnloadFile(file);
	}

	async save(clear?: boolean): Promise<void> {
		this.dirty = false;
		await super.save(clear);
	}

	/**
	 * The notebook changed. Write it once the pen has been quiet for a moment, and never
	 * while it is on the page: a file write must not land in the middle of a stroke.
	 */
	scheduleSave(): void {
		this.dirty = true;
		this.cancelSave();
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			if (this.surface?.busy) this.scheduleSave();
			else void this.save();
		}, SAVE_DELAY);
	}

	private cancelSave(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = null;
	}

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		this.plugin.notebookMenu(menu, this);
	}

	getEphemeralState(): Record<string, unknown> {
		return { ...super.getEphemeralState(), scroll: this.surface?.scrollY ?? 0 };
	}

	/**
	 * Where to be in the notebook on arriving. A search result or a backlink points at a
	 * place in the hidden text; that is turned into the sheet or card it belongs to. A link
	 * such as [[Notebook#Page 3]] names its sheet outright, and [[Notebook#^mark-3]] a bookmark.
	 */
	setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const surface = this.surface;
		const s = state as Arrival | null;
		if (!surface || !s) return;
		const mark = blockOf(s.subpath);
		if (mark && surface.showBookmark(mark)) return;
		const page = typeof s.subpath === 'string' ? /page\s*(\d+)/i.exec(s.subpath) : null;
		if (page) {
			surface.showSheet(Number(page[1]) - 1);
			return;
		}
		let offset: number | null = null;
		const first: unknown = Array.isArray(s.match?.matches) ? (s.match.matches as unknown[])[0] : null;
		if (Array.isArray(first) && typeof first[0] === 'number') offset = first[0];
		else if (typeof s.line === 'number') offset = this.data.split('\n').slice(0, s.line).join('\n').length + 1;
		if (offset !== null && this.isMarkdown) {
			const at = locate(this.data, offset);
			if (at.sheet !== undefined) surface.showSheet(at.sheet);
			else if (at.card !== undefined) surface.showCard(at.card);
			return;
		}
		if (typeof s.scroll === 'number' && s.scroll > 0) surface.scrollY = s.scroll;
	}
}

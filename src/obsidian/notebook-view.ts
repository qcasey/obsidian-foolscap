// The Obsidian view for a notebook file: load, save, and hand the pane to the surface.

import { TextFileView, type WorkspaceLeaf } from 'obsidian';
import { VIEW_TYPE } from '../constants';
import { emptyNotebook, parse, serialize } from '../model/notebook';
import { Surface } from '../view/surface';
import type FoolscapPlugin from '../main';

/** Quiet time after the last edit before the file is written, ms */
const SAVE_DELAY = 1200;

export class NotebookView extends TextFileView {
	surface: Surface | null = null;
	/** Raw text of a file that could not be read. While set, nothing is ever written over it. */
	private unreadable: string | null = null;
	private errorEl: HTMLElement | null = null;
	private saveTimer: number | null = null;
	private dirty = false;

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

	async onOpen(): Promise<void> {
		await super.onOpen();
		this.surface = new Surface(this.contentEl, this.plugin.hostFor(this));
	}

	async onClose(): Promise<void> {
		this.cancelSave();
		this.surface?.destroy();
		this.surface = null;
		await super.onClose();
	}

	getViewData(): string {
		if (this.unreadable !== null || !this.surface) return this.unreadable ?? this.data;
		return serialize(this.surface.notebook);
	}

	setViewData(data: string, clear: boolean): void {
		const surface = this.surface;
		if (!surface) return;
		this.errorEl?.remove();
		this.errorEl = null;
		this.unreadable = null;
		const keep = clear ? 0 : surface.scrollY;
		try {
			surface.load(parse(data, this.plugin.settings.page));
			if (keep > 0) surface.scrollY = keep;
			surface.root.show();
		} catch (e) {
			// Leave the file alone: show why, and write nothing back.
			this.unreadable = data;
			surface.load(emptyNotebook(this.plugin.settings.page));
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

	getEphemeralState(): Record<string, unknown> {
		return { ...super.getEphemeralState(), scroll: this.surface?.scrollY ?? 0 };
	}

	setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const scroll = (state as { scroll?: unknown } | null)?.scroll;
		if (this.surface && typeof scroll === 'number' && scroll > 0) this.surface.scrollY = scroll;
	}
}

// Plugin entry point: lifecycle wiring only. The pen lives in src/ink, the page in src/view.

import { around } from 'monkey-around';
import {
	Component,
	debounce,
	MarkdownRenderChild,
	MarkdownRenderer,
	MarkdownView,
	type Menu,
	Modal,
	moment,
	normalizePath,
	type OpenViewState,
	Notice,
	Platform,
	Plugin,
	setIcon,
	SuggestModal,
	TFile,
	TFolder,
	type ViewState,
	WorkspaceLeaf,
} from 'obsidian';
import { FILE_EXT, PROTOCOL_ACTION, VIEW_TYPE } from './constants';
import { exportPdf, exportPng, type ExportHost } from './export/export';
import { importNoteful, type ImportReport } from './import/noteful';
import { hasBlock, NEW_HEAD, PROPERTY, readBlock, readMarkdown, writeMarkdown } from './model/markdown';
import { emptyNotebook, parse, pdfPageCard, pdfPageOf, sheetCards, type Notebook } from './model/notebook';
import { editMarkdown, ImportModal, isPdf, pickFile, pickFiles, pickLink, pickPhoto, SizeModal, TextModal } from './obsidian/modals';
import { PdfPages } from './obsidian/pdf';
import { NotebookView } from './obsidian/notebook-view';
import { Reading } from './obsidian/reading';
import { paperLook } from './paper/paper';
import { FoolscapSettingTab, normalizeSettings, SIZE_WARNING, type FoolscapSettings } from './settings';
import { selectTool, TOOLS, type Clip, type Inserted, type InsertKind, type SurfaceHost, type Tool } from './view/host';
import { stallReport } from './view/stalls';
import { renderStatic } from './view/static';

/** Where in its local storage the app keeps this device's place in each notebook. */
const PLACES = 'foolscap-places';
const WIDTHS = 'foolscap-widths';

/** A notebook drawn inside another note, from its ink block. */
class Embed extends MarkdownRenderChild {
	private dispose: (() => void) | null = null;

	constructor(
		el: HTMLElement,
		private readonly plugin: FoolscapPlugin,
		private readonly source: string,
		private readonly sourcePath: string,
	) {
		super(el);
	}

	onload(): void {
		this.plugin.embeds.add(this);
		this.draw();
	}

	onunload(): void {
		this.plugin.embeds.delete(this);
		this.dispose?.();
		this.dispose = null;
	}

	draw(): void {
		this.dispose?.();
		this.dispose = null;
		const el = this.containerEl;
		el.empty();
		let notebook: Notebook;
		try {
			notebook = readBlock(this.source.split('\n'), this.plugin.settings.page).notebook;
		} catch (e) {
			el.createDiv({ cls: 'foolscap-error', text: `This ink could not be read (${e instanceof Error ? e.message : String(e)}).` });
			return;
		}
		this.dispose = renderStatic(el, notebook, {
			look: paperLook(notebook.page, el.doc.body.classList.contains('theme-dark')),
			// Notes embedded in a card are shown as links here: an embed inside an embed could go round for ever.
			renderCard: (node, md) => this.plugin.renderMarkdown(node, md.replace(/!(\[\[[^\]]+\]\])/g, (all: string, link: string) => (/\.(png|jpe?g|gif|webp|bmp|avif|svg)(\||\]\])/i.test(all) ? all : link)), this.sourcePath, this),
		});
	}
}

export default class FoolscapPlugin extends Plugin {
	settings: FoolscapSettings = normalizeSettings(null);
	reading: Reading = new Reading(this);
	/** The PDFs that notebooks are showing pages of */
	readonly pdfs = new PdfPages(this.app);
	readonly embeds = new Set<Embed>();
	/** What was last copied in any notebook */
	private clip: Clip | null = null;
	/** The notebook the pen was last used in: the target for commands and the squeeze link. */
	private lastView: NotebookView | null = null;
	/** Leaves where a notebook was deliberately opened as plain Markdown, and which file that was */
	private readonly asMarkdown = new WeakMap<WorkspaceLeaf, string>();

	private readonly persistSoon = debounce(() => void this.saveSettings(), 800, true);

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());

		this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new NotebookView(leaf, this));
		this.registerExtensions([FILE_EXT], VIEW_TYPE);
		this.openNotesAsNotebooks();
		this.markNotebooksInSwitcher();
		this.markNotebooksInFiles();
		this.registerMarkdownCodeBlockProcessor(PROPERTY, (source, el, ctx) => {
			ctx.addChild(new Embed(el, this, source, ctx.sourcePath));
		});

		this.addRibbonIcon('notebook-pen', 'New notebook', () => void this.createNotebook());
		this.addCommand({ id: 'new-notebook', name: 'New notebook', callback: () => void this.createNotebook() });
		this.addCommand({ id: 'toggle-tool', name: 'Switch between eraser and last tool', callback: () => this.setTool('toggle') });
		this.addCommand({ id: 'use-pen', name: 'Use pen', callback: () => this.setTool('pen') });
		this.addCommand({ id: 'use-highlighter', name: 'Use highlighter', callback: () => this.setTool('highlighter') });
		this.addCommand({ id: 'use-eraser', name: 'Use eraser', callback: () => this.setTool('eraser') });
		this.addCommand({ id: 'use-lasso', name: 'Use lasso', callback: () => this.setTool('select') });
		this.addCommand({ id: 'use-space', name: 'Use add or remove space', callback: () => this.setTool('space') });
		this.addCommand({
			id: 'toggle-overview',
			name: 'Toggle overview strip',
			callback: () => {
				this.settings.tools.overview = !this.settings.tools.overview;
				this.refreshViews();
				this.persistSoon();
			},
		});
		const onNotebook = (id: string, name: string, run: (view: NotebookView) => void, when: (view: NotebookView) => boolean = () => true) =>
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = this.currentView();
					if (!view?.surface || !when(view)) return false;
					if (!checking) run(view);
					return true;
				},
			});
		onNotebook('undo', 'Undo', (v) => v.surface?.undo(), (v) => !!v.surface?.canUndo);
		onNotebook('redo', 'Redo', (v) => v.surface?.redo(), (v) => !!v.surface?.canRedo);
		onNotebook('paste', 'Paste copied ink', (v) => v.surface?.paste(), (v) => !!v.surface?.canPaste);
		onNotebook('export-pdf', 'Export as PDF', (v) => void this.export(v, 'pdf'));
		onNotebook('export-png', 'Export as PNG', (v) => void this.export(v, 'png'));
		onNotebook('read-handwriting', 'Read handwriting now', (v) => void this.reading.run(v, true));
		onNotebook('show-text', 'Show handwriting text', (v) => this.showText(v));
		onNotebook('copy-diagnostics', 'Copy diagnostics', (v) => void this.copyDiagnostics(v));
		onNotebook('report-lag', 'Report lag', (v) => void this.reportLag(v));
		onNotebook('full-screen', 'Full screen on or off', () => this.setFull(!this.full));
		onNotebook('open-as-markdown', 'Open as Markdown', (v) => this.openAsMarkdown(v), (v) => v.isMarkdown);
		onNotebook('convert', 'Convert to a Markdown notebook', (v) => void this.convert(v.file), (v) => !v.isMarkdown);
		this.addCommand({
			id: 'open-as-notebook',
			name: 'Open as notebook',
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file || !this.isNotebook(view.file.path)) return false;
				if (!checking) this.openAsNotebook(view.leaf, view.file);
				return true;
			},
		});
		this.addCommand({
			id: 'convert-pdf',
			name: 'Convert this PDF into a notebook',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !isPdf(file)) return false;
				if (!checking) void this.convertPdf(file);
				return true;
			},
		});
		this.addCommand({ id: 'import-noteful', name: 'Import notebooks from Noteful', callback: () => void this.importFromNoteful() });
		this.addCommand({ id: 'convert-all', name: 'Convert all old-format notebooks to Markdown notebooks', callback: () => void this.convertAll() });
		this.addCommand({
			id: 'toggle-diagnostics',
			name: 'Toggle pen diagnostics',
			callback: () => {
				this.settings.diagnostics = !this.settings.diagnostics;
				void this.saveSettings();
				this.refreshViews();
			},
		});

		// obsidian://foolscap?tool=toggle — what an Apple Pencil squeeze can reach, by way of a shortcut.
		// With no notebook to be seen, there is nothing to switch tools on: the link goes to the
		// notebook last used instead, and leaves the tool as it was.
		// With a sudoku in front (the Pencil Sudoku plugin) the squeeze is not meant for a notebook: nothing happens.
		this.registerObsidianProtocolHandler(PROTOCOL_ACTION, (params) => {
			if (this.sudokuInFront()) {
				if (this.settings.diagnostics) new Notice('Squeeze link: a sudoku is in front, nothing done');
				return;
			}
			const shown = this.shownView();
			if (this.settings.diagnostics) new Notice(shown ? 'Squeeze link: tool switched' : 'Squeeze link: no notebook in front, going to the last one');
			if (!shown) {
				void this.openLast();
				return;
			}
			const tool = params.tool === 'lasso' ? 'select' : params.tool;
			this.setTool(TOOLS.includes(tool as Tool) ? (tool as Tool) : 'toggle');
		});

		// On an iPad or iPhone the app scrolls whatever is in front to its top when the clock at
		// the top of the screen is tapped. In a notebook that is a long way to be thrown by a
		// stray touch, so the tap is kept from the app while a notebook is in front.
		this.registerDomEvent(
			window,
			'statusTap' as keyof WindowEventMap,
			(e: Event) => {
				if (activeDocument.querySelector('.modal-container')) return;
				if (this.app.workspace.getActiveViewOfType(NotebookView)) e.stopImmediatePropagation();
			},
			{ capture: true },
		);

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
				if (file instanceof TFolder) {
					menu.addItem((item) =>
						item
							.setTitle('New notebook')
							.setIcon('notebook-pen')
							.onClick(() => void this.createNotebook(file.path)),
					);
				} else if (file instanceof TFile && isPdf(file)) {
					menu.addItem((item) =>
						item
							.setTitle('Convert into a notebook')
							.setIcon('notebook-pen')
							.onClick(() => void this.convertPdf(file)),
					);
				} else if (file instanceof TFile && leaf?.view instanceof MarkdownView && this.isNotebook(file.path)) {
					menu.addItem((item) =>
						item
							.setTitle('Open as notebook')
							.setIcon('notebook-pen')
							.onClick(() => this.openAsNotebook(leaf, file)),
					);
				}
			}),
		);
		// Day and night paper follow the theme.
		this.registerEvent(
			this.app.workspace.on('css-change', () => {
				this.eachView((v) => v.surface?.themeChanged());
				for (const e of Array.from(this.embeds)) e.draw();
			}),
		);
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf?.view instanceof NotebookView) this.used(leaf.view);
				// Full screen hides the app's tabs and title bar; anything but a notebook needs them back.
				else if (this.full) this.setFull(false);
			}),
		);

		this.addSettingTab(new FoolscapSettingTab(this.app, this));
	}

	onunload(): void {
		this.pdfs.destroy();
		activeDocument.body.classList.remove('foolscap-full');
		// A notebook note left open would be a dead tab once this view type is gone: hand it back as Markdown.
		this.eachView((v) => {
			if (v.isMarkdown && v.file) void v.leaf.setViewState({ type: 'markdown', state: { file: v.file.path } });
		});
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	// ---------------------------------------------------------------- notes that are notebooks

	/** Is this note marked as a notebook in its properties? */
	isNotebook(path: string): boolean {
		const fm = this.app.metadataCache.getCache(path)?.frontmatter;
		return !!fm?.[PROPERTY];
	}

	/**
	 * A notebook is a Markdown note, so the app would open it as text. This steps in where
	 * a pane is told what to show and asks for the notebook view instead; the same thing the
	 * Excalidraw and Kanban plugins do for their notes.
	 */
	private openNotesAsNotebooks(): void {
		const workspace = this.app.workspace;
		const wants = (leaf: WorkspaceLeaf, state: ViewState): boolean => {
			const path = (state.state as { file?: unknown } | undefined)?.file;
			return state.type === 'markdown' && typeof path === 'string' && this.asMarkdown.get(leaf) !== path && this.isNotebook(path);
		};
		this.register(
			around(WorkspaceLeaf.prototype, {
				setViewState(next) {
					return function (this: WorkspaceLeaf, state: ViewState, eState?: unknown) {
						return next.call(this, wants(this, state) ? { ...state, type: VIEW_TYPE } : state, eState);
					};
				},
				// A tab holding a notebook keeps it: any other file asked for there (a search result,
				// today's daily note, a file tapped in the list) opens in a tab of its own beside it.
				openFile(next) {
					return function (this: WorkspaceLeaf, file: TFile, openState?: OpenViewState) {
						const here = this.view instanceof NotebookView ? this.view.file : null;
						const leaf = here && file instanceof TFile && here.path !== file.path ? workspace.getLeaf('tab') : this;
						return next.call(leaf, file, openState);
					};
				},
			}),
		);
		// Notes already open as text when the plugin starts (it was off, or has just been updated).
		this.app.workspace.onLayoutReady(() => {
			for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
				const file = leaf.view instanceof MarkdownView ? leaf.view.file : null;
				if (file && this.asMarkdown.get(leaf) !== file.path && this.isNotebook(file.path)) this.openAsNotebook(leaf, file);
			}
		});
	}

	/**
	 * A notebook's row in the quick switcher carries the notebook's icon beside its name, so
	 * it can be told from a note. A plugin is given no way into the switcher, and other
	 * switchers (Quick Switcher++) draw their rows themselves, so this goes in underneath all
	 * of them: when any list of suggestions is opened, its drawing of a row is wrapped, and a
	 * row that stands for a notebook is marked after it has been drawn. If the app changes
	 * underneath, the icon is lost and nothing else.
	 */
	private markNotebooksInSwitcher(): void {
		type Drawn = (this: unknown, row: unknown, el: HTMLElement) => unknown;
		const seen = new WeakSet<object>();
		let on = true;
		this.register(() => (on = false));
		// The note a row stands for: the row itself, its `file`, or its `item` (a list of files to pick from).
		const fileOf = (row: unknown): TFile | null => {
			if (row instanceof TFile) return row;
			if (!row || typeof row !== 'object') return null;
			const r = row as { file?: unknown; item?: unknown };
			if (r.file instanceof TFile) return r.file;
			if (r.item instanceof TFile) return r.item;
			return null;
		};
		const mark = (row: unknown, el: HTMLElement): void => {
			const file = fileOf(row);
			if (!file || file.extension !== 'md' || !this.isNotebook(file.path)) return;
			if (el.querySelector('.foolscap-switcher-mark')) return;
			// Beside the name where the row has one; otherwise at the end of whatever it has.
			const at = el.querySelector('.suggestion-title') ?? el.querySelector('.suggestion-content') ?? el;
			const span = at.createSpan({ cls: 'foolscap-switcher-mark' });
			setIcon(span, 'notebook-pen');
			span.setAttribute('aria-label', 'Notebook');
		};
		const wrap = (modal: object): void => {
			if (seen.has(modal)) return;
			seen.add(modal);
			const m = modal as { renderSuggestion?: unknown };
			const draw = m.renderSuggestion;
			if (typeof draw !== 'function') return;
			m.renderSuggestion = function (this: unknown, row: unknown, el: HTMLElement) {
				const out = (draw as Drawn).call(this, row, el);
				try {
					if (on) mark(row, el);
				} catch {
					// The row is drawn; it only goes without its mark.
				}
				return out;
			};
		};
		try {
			this.register(
				around(Modal.prototype, {
					open(next) {
						return function (this: Modal) {
							try {
								if (this instanceof SuggestModal) wrap(this);
							} catch {
								// The list opens; its notebooks only go unmarked.
							}
							return next.call(this);
						};
					},
				}),
			);
		} catch {
			// No way in: nothing is marked.
		}
	}

	/**
	 * A notebook's row in the file list carries the notebook icon: in place of the row's own
	 * file icon where it has one, and before the name where it has none. The list is not ours
	 * and says nothing about how it is built, so the rows are found by their `data-path` and
	 * gone over again whenever the list or the notes change. If the app changes underneath,
	 * the icon is lost and nothing else.
	 */
	private markNotebooksInFiles(): void {
		const MARK = 'foolscap-file-mark';
		const TAG = 'foolscap-file-tag';
		// What a row's own icon held before ours went in, to put back.
		const was = new WeakMap<Element, Node[]>();
		const unmark = (el: Element): void => {
			const old = was.get(el);
			if (old) {
				el.replaceChildren(...old);
				was.delete(el);
				el.classList.remove(MARK);
			} else el.remove();
		};
		const row = (title: HTMLElement): void => {
			const path = title.dataset.path;
			if (!path) return;
			const file = this.app.vault.getAbstractFileByPath(path);
			const is = file instanceof TFile && (file.extension === FILE_EXT || (file.extension === 'md' && this.isNotebook(path)));
			// The word the list puts after a canvas or a base, for a notebook: only where the row has no such word already.
			const word = title.querySelector(`.${TAG}`);
			if (is && !word && !title.querySelector('.nav-file-tag')) title.createDiv({ cls: `nav-file-tag ${TAG}`, text: 'notebook' });
			else if (!is && word) word.remove();
			const have = title.querySelector(`.${MARK}`);
			if (is === !!have) return;
			if (have) {
				unmark(have);
				return;
			}
			// The row's own icon: something with a drawing in it that stands before the name.
			const name = title.querySelector('.nav-file-title-content, .tree-item-inner');
			const own = Array.from(title.children).find((c) => c !== name && !!c.querySelector('svg') && (!name || !!(c.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)));
			if (own instanceof HTMLElement) {
				was.set(own, Array.from(own.childNodes));
				own.classList.add(MARK);
				setIcon(own, 'notebook-pen');
			} else {
				const span = createSpan({ cls: `${MARK} is-added` });
				setIcon(span, 'notebook-pen');
				title.insertBefore(span, name ?? title.firstChild);
			}
		};
		const lists = (): HTMLElement[] => this.app.workspace.getLeavesOfType('file-explorer').map((l) => l.view.containerEl);
		let due = 0;
		const go = (): void => {
			due = 0;
			try {
				// A list that is put away costs nothing: it is gone over when it comes back into sight.
				for (const list of lists()) if (list.isShown()) list.querySelectorAll<HTMLElement>('.nav-file-title[data-path]').forEach(row);
			} catch {
				// The list is as the app drew it.
			}
		};
		const soon = (): void => {
			if (!due) due = window.setTimeout(go, 150);
		};
		// Rows are drawn as they scroll into sight and as folders open.
		const watch = new MutationObserver(soon);
		const sight = new IntersectionObserver((seen) => {
			if (seen.some((s) => s.isIntersecting)) soon();
		});
		const watched = new WeakSet<HTMLElement>();
		const look = (): void => {
			for (const list of lists()) {
				if (watched.has(list)) continue;
				watched.add(list);
				watch.observe(list, { childList: true, subtree: true });
				sight.observe(list);
			}
			soon();
		};
		this.app.workspace.onLayoutReady(look);
		this.registerEvent(this.app.workspace.on('layout-change', look));
		this.registerEvent(this.app.metadataCache.on('changed', soon));
		this.registerEvent(this.app.vault.on('rename', soon));
		this.register(() => {
			watch.disconnect();
			sight.disconnect();
			window.clearTimeout(due);
			for (const list of lists()) {
				list.querySelectorAll(`.${MARK}`).forEach(unmark);
				list.querySelectorAll(`.${TAG}`).forEach((el) => el.remove());
			}
		});
	}

	private openAsNotebook(leaf: WorkspaceLeaf, file: TFile): void {
		this.asMarkdown.delete(leaf);
		void leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path }, active: true });
	}

	private openAsMarkdown(view: NotebookView): void {
		const file = view.file;
		if (!file) return;
		this.asMarkdown.set(view.leaf, file.path);
		void view.leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'source' }, active: true });
	}

	/**
	 * This device's place in each notebook, mm down the page, kept in this device's storage
	 * under the vault's name: not in the notebook, and not synced. (The app's own
	 * loadLocalStorage would do this, but needs a newer app than the plugin asks for.)
	 */
	private places(): Record<string, number> {
		try {
			const data: unknown = JSON.parse(window.localStorage.getItem(this.placesKey()) ?? '{}');
			return data && typeof data === 'object' ? (data as Record<string, number>) : {};
		} catch {
			return {};
		}
	}

	private placesKey(): string {
		return `${PLACES}:${this.app.vault.getName()}`;
	}

	placeOf(path: string): number {
		const mm = this.places()[path];
		return typeof mm === 'number' && mm > 0 ? mm : 0;
	}

	keepPlace(path: string, mm: number): void {
		const places = this.places();
		delete places[path];
		places[path] = Math.round(mm);
		// The most recent last; the oldest go once there are more than enough.
		const paths = Object.keys(places);
		for (const old of paths.slice(0, Math.max(0, paths.length - 200))) delete places[old];
		try {
			window.localStorage.setItem(this.placesKey(), JSON.stringify(places));
		} catch {
			// Storage full or refused: the workspace still keeps the place of open panes.
		}
	}

	/**
	 * How wide the page last stood whole on this device, css px, for each way up the screen
	 * has been. Kept in this device's storage, like the places: an iPad and a desktop differ.
	 */
	private wholeWidth(turn: string): number {
		try {
			const data = JSON.parse(window.localStorage.getItem(WIDTHS) ?? '{}') as Record<string, unknown> | null;
			const px = data?.[turn];
			return typeof px === 'number' && px > 0 ? px : 0;
		} catch {
			return 0;
		}
	}

	private setWholeWidth(turn: string, px: number): void {
		try {
			const data = (JSON.parse(window.localStorage.getItem(WIDTHS) ?? '{}') ?? {}) as Record<string, unknown>;
			data[turn] = px;
			window.localStorage.setItem(WIDTHS, JSON.stringify(data));
		} catch {
			// Storage full or refused: a notebook opened in a narrow pane starts at the whole width.
		}
	}

	/** Extra entries for a notebook's own menu. */
	notebookMenu(menu: Menu, view: NotebookView): void {
		menu.addItem((i) => i.setTitle('Export as PDF').setIcon('file-down').setSection('action').onClick(() => void this.export(view, 'pdf')));
		menu.addItem((i) => i.setTitle('Export as PNG').setIcon('image-down').setSection('action').onClick(() => void this.export(view, 'png')));
		menu.addItem((i) => i.setTitle('Show handwriting text').setIcon('text').setSection('action').onClick(() => this.showText(view)));
		if (this.reading.reader.enabled) {
			menu.addItem((i) => i.setTitle('Read handwriting now').setIcon('scan-text').setSection('action').onClick(() => void this.reading.run(view, true)));
		}
		if (view.isMarkdown) {
			menu.addItem((i) => i.setTitle('Open as Markdown').setIcon('file-code').setSection('pane').onClick(() => this.openAsMarkdown(view)));
		} else {
			menu.addItem((i) => i.setTitle('Convert to a Markdown notebook').setIcon('file-up').setSection('action').onClick(() => void this.convert(view.file)));
		}
	}

	private showText(view: NotebookView): void {
		const nb = view.surface?.notebook;
		if (!nb) return;
		const note = this.reading.reader.enabled
			? 'Nothing has been read yet. Pages are read about a minute after you stop writing, or at once with "Read handwriting now".'
			: 'No handwriting reader is set up. Choose one in the plugin settings to make notebooks searchable.';
		const failed = this.reading.lastError ? ` The last try did not work: ${this.reading.lastError}` : '';
		new TextModal(this.app, nb, note + failed).open();
	}

	// ---------------------------------------------------------------- the surface's host

	/**
	 * A card that is a page of a PDF, drawn from the PDF. Null if the card is anything else.
	 * @param lazy draw the page only while it is in view: for a notebook shown inside a note, which may be long
	 */
	private renderPdfPage(el: HTMLElement, md: string, sourcePath: string, lazy: boolean): (() => void) | null {
		const at = pdfPageOf(md);
		if (!at) return null;
		const file = this.app.metadataCache.getFirstLinkpathDest(at.link, sourcePath);
		if (file) return this.pdfs.show(el, file, at.page, lazy);
		const gone = el.createDiv({ cls: 'foolscap-pdf-page is-missing', text: `This sheet is page ${at.page} of ${at.link}, which is no longer in the vault.` });
		return () => gone.remove();
	}

	/** Render Markdown the app's way into an element. Returns what undoes it. */
	renderMarkdown(el: HTMLElement, md: string, sourcePath: string, owner: Component): () => void {
		const page = this.renderPdfPage(el, md, sourcePath, true);
		if (page) return page;
		const child = new Component();
		owner.addChild(child);
		void MarkdownRenderer.render(this.app, md, el, sourcePath, child);
		return () => {
			owner.removeChild(child);
			el.empty();
		};
	}

	/** What a notebook surface needs from the app. */
	hostFor(view: NotebookView): SurfaceHost {
		// Getters, not copies: every notebook shares the one toolbar state and clipboard.
		const settings = () => this.settings;
		const clip = {
			get: () => this.clip,
			set: (c: Clip | null) => {
				this.clip = c;
				this.refreshViews();
			},
		};
		const sourcePath = () => view.file?.path ?? '';
		return {
			get tools() {
				return settings().tools;
			},
			toolsChanged: () => {
				this.used(view);
				this.refreshViews();
				this.persistSoon();
			},
			changed: () => {
				this.used(view);
				view.scheduleSave();
				this.reading.touch(view);
			},
			icon: (el, name) => setIcon(el, name),
			dark: () => view.containerEl.doc.body.classList.contains('theme-dark'),
			diagnostics: () => this.settings.diagnostics,
			saveDefaultPage: (page) => {
				this.settings.page = page;
				void this.saveSettings();
			},
			renderCard: (el, md) => this.renderCard(el, md, sourcePath(), view),
			openLink: (href, newTab) => {
				if (/^[a-z][a-z0-9+.-]*:/i.test(href)) window.open(href);
				else void this.app.workspace.openLinkText(href, sourcePath(), newTab);
			},
			insert: (kind) => this.insert(kind, view),
			editCard: (md) => editMarkdown(this.app, md),
			get clip() {
				return clip.get();
			},
			set clip(c) {
				clip.set(c);
			},
			// At an edge the bar stays at that edge in full screen too. In the title bar, which full screen hides, it has a second place for then.
			toolbar: () => {
				const place = this.full && this.settings.toolbar === 'header' ? this.settings.toolbarFull : this.settings.toolbar;
				return { place, slot: place === 'header' ? view.headerSlot() : null };
			},
			// Dragged to another edge: that is its place from now on.
			moveToolbar: (side) => {
				if (this.settings.toolbar === 'header') this.settings.toolbarFull = side;
				else this.settings.toolbar = side;
				void this.saveSettings();
				this.refreshViews();
			},
			full: { on: () => this.full, set: (on) => this.setFull(on) },
			dim: () => this.settings.dimButton,
			fade: () => this.settings.toolbarFade / 100,
			tapDim: () => this.settings.tapDim,
			zoom: () => ({ pinch: this.settings.pinchAlways, keep: this.settings.keepSize }),
			wholeWidth: { get: (turn) => this.wholeWidth(turn), set: (turn, px) => this.setWholeWidth(turn, px) },
			// Every iPad without a home button has corners of about this radius; the app cannot ask. One with a button has square corners and gets a slightly rounded mark.
			corner: () => (Platform.isIosApp && Platform.isTablet ? 18 : 0),
			bookmarkLink: (id) => (view.file ? this.app.fileManager.generateMarkdownLink(view.file, '', `#^${id}`) : null),
			alert: () => {
				const path = sourcePath();
				if (!this.settings.sizeWarning || view.bytes < SIZE_WARNING || (this.settings.snoozed[path] ?? 0) > Date.now()) return null;
				return {
					label: 'This notebook is getting large',
					open: () =>
						new SizeModal(this.app, view.bytes / 1e6, view.surface?.notebook.strokes.length ?? 0, () => {
							this.settings.snoozed[path] = Date.now() + 7 * 24 * 3600 * 1000;
							void this.saveSettings();
							this.refreshViews();
						}).open(),
				};
			},
			extract: (notebook) => this.extract(notebook, view),
			scrolled: () => {
				view.rememberPlace();
				this.app.workspace.requestSaveLayout();
			},
		};
	}

	/**
	 * A card's Markdown, drawn. A card that is nothing but an embedded notebook is drawn here
	 * as its ink alone, straight onto the page it sits on. The app would put it in a framed,
	 * scrolling box with its own paper; this way a drawing kept in a notebook of its own
	 * looks as if it had never left.
	 */
	private renderCard(el: HTMLElement, md: string, sourcePath: string, owner: Component): () => void {
		// On the notebook's own page only the cards near the view exist at all, so a page is drawn as soon as it does.
		const page = this.renderPdfPage(el, md, sourcePath, false);
		if (page) return page;
		const link = /^!\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]$/.exec(md.trim())?.[1];
		const file = link ? this.app.metadataCache.getFirstLinkpathDest(link, sourcePath) : null;
		if (!link || !file || file.extension !== 'md') return this.renderMarkdown(el, md, sourcePath, owner);
		let gone = false;
		let dispose = (): void => undefined;
		void this.app.vault.cachedRead(file).then((text) => {
			if (gone) return;
			try {
				if (hasBlock(text)) {
					const { notebook } = readMarkdown(text, this.settings.page);
					// Marked the way the app marks an embed, so a tap on it opens the notebook it shows.
					const box = el.createDiv({ cls: 'internal-embed foolscap-drawing', attr: { src: link } });
					dispose = renderStatic(box, notebook, {
						look: paperLook(notebook.page, el.doc.body.classList.contains('theme-dark')),
						bare: true,
						renderCard: (node, inner) => this.renderMarkdown(node, inner.replace(/!(\[\[[^\]]+\]\])/g, (all: string, target: string) => (/\.(png|jpe?g|gif|webp|bmp|avif|svg)(\||\]\])/i.test(all) ? all : target)), file.path, owner),
					});
					return;
				}
			} catch {
				// Not ink that can be read: show it the app's way, which says what it is.
			}
			dispose = this.renderMarkdown(el, md, sourcePath, owner);
		});
		return () => {
			gone = true;
			dispose();
			el.empty();
		};
	}

	/** What a report of trouble needs: the version, the notebook's size, what is switched on, and any late ink. */
	private diagnosticsText(view: NotebookView): string {
		const s = this.settings;
		const nb = view.surface?.notebook;
		return [
			`Foolscap ${this.manifest.version}`,
			`notebook: ${nb?.strokes.length ?? 0} strokes, ${nb?.cards.length ?? 0} cards, ${(view.bytes / 1e6).toFixed(2)} MB`,
			`reader: ${this.reading.reader.enabled ? s.aiProvider : 'off'}${s.autoRead ? ', reads on its own' : ', on command'}${this.reading.lastError ? `, last error: ${this.reading.lastError}` : ''}`,
			`lead ${s.tools.lead} ms, toolbar ${s.toolbar}, pen ${s.tools.pen}`,
			stallReport(),
		].join('\n');
	}

	/**
	 * The pen just lagged: write down everything that might say why, in a note of its own,
	 * while it is fresh. The late-ink record is kept whether or not diagnostics is showing.
	 */
	private async reportLag(view: NotebookView): Promise<void> {
		const t = this.settings.tools;
		const pen = t.pens[t.pen];
		const win = view.containerEl.win;
		const readout = view.surface?.root.querySelector('.foolscap-hud')?.textContent;
		const text = [
			`Written ${moment().format('YYYY-MM-DD HH:mm:ss')}, in [[${view.file?.path ?? ''}]].`,
			'',
			'```',
			this.diagnosticsText(view),
			`pen settings: size ${pen.size}, pressure ${pen.pressure}, min width ${pen.minWidth}, width smoothing ${pen.widthSmoothing}, motion smoothing ${pen.motionSmoothing}`,
			`steadying: ${t.adaptive ? 'eases off with speed, ' : ''}${t.settle ? `without trailing, ${t.tail} tail` : 'plain'}; lead from ${t.leadFrom}; nib turns ${t.nibTurns ? 'on' : 'off'}`,
			`window: ${win.innerWidth} x ${win.innerHeight} at ${win.devicePixelRatio}x, zoom ${view.surface?.zoomLevel.toFixed(2) ?? '?'}, ${this.app.workspace.getLeavesOfType(VIEW_TYPE).length} notebook tabs open`,
			`device: ${win.navigator.userAgent}`,
			'```',
			'',
			readout ? 'The readout as it stood:' : 'The readout was not showing. Turn on "Toggle pen diagnostics" to have it in the next report.',
			...(readout ? ['', '```', readout.trim(), '```'] : []),
			'',
			'What I was doing when it lagged: ',
			'',
		].join('\n');
		try {
			const dir = this.app.fileManager.getNewFileParent(view.file?.path ?? '').path;
			const path = this.freePath(dir === '/' ? '' : dir, `Foolscap lag ${moment().format('YYYY-MM-DD HHmmss')}`, 'md');
			const file = await this.app.vault.create(path, text);
			await this.app.workspace.getLeaf('tab').openFile(file);
		} catch (e) {
			new Notice(`Could not write the report: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async copyDiagnostics(view: NotebookView): Promise<void> {
		const s = this.settings;
		const text = this.diagnosticsText(view);
		try {
			await navigator.clipboard.writeText(text);
			new Notice('Diagnostics copied.');
		} catch {
			new TextModal(this.app, { page: s.page, strokes: [], cards: [], bookmarks: [], marked: 0, text: {} }, text).open();
		}
	}

	/** Write ink out as a notebook beside the one it came from, and say how to show it. */
	private async extract(notebook: Notebook, view: NotebookView): Promise<string | null> {
		const from = view.file;
		if (!from) return null;
		try {
			const dir = from.parent && from.parent.path !== '/' ? `${from.parent.path}/` : '';
			let path = '';
			for (let n = 1; n < 1000; n++) {
				path = normalizePath(`${dir}${from.basename} drawing ${n}.md`);
				if (!this.app.vault.getAbstractFileByPath(path)) break;
			}
			const made = await this.app.vault.create(path, writeMarkdown(notebook, NEW_HEAD));
			return `![[${this.app.metadataCache.fileToLinktext(made, from.path)}]]`;
		} catch (e) {
			new Notice(`Could not make the notebook: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
	}

	/** Ask for the thing to insert and turn it into a card's Markdown. */
	private async insert(kind: InsertKind, view: NotebookView): Promise<string | Inserted[] | null> {
		const source = view.file?.path ?? '';
		const link = (file: TFile) => `[[${this.app.metadataCache.fileToLinktext(file, source)}]]`;
		try {
			if (kind === 'text') return await editMarkdown(this.app, '');
			if (kind === 'photo') {
				const picked = await pickPhoto(view.containerEl.doc);
				if (!picked) return null;
				const path = await this.app.fileManager.getAvailablePathForAttachment(picked.name || 'Photo.jpg', source);
				return `!${link(await this.app.vault.createBinary(path, await picked.arrayBuffer()))}`;
			}
			if (kind === 'link' || kind === 'embed') {
				// A note, or a heading or block within one.
				const to = await pickLink(this.app, source);
				if (!to) return null;
				return kind === 'link' ? `[[${to}]]` : `![[${to}]]`;
			}
			const file = await pickFile(this.app, 'image');
			if (!file) return null;
			return `!${link(file)}`;
		} catch (e) {
			new Notice(`Could not insert that: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
	}

	refreshViews(): void {
		this.eachView((v) => v.surface?.refreshTools());
	}

	private eachView(fn: (v: NotebookView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof NotebookView) fn(leaf.view);
		}
	}

	/** The notebook a command should act on: the active one, else the one last written in. */
	private currentView(): NotebookView | null {
		const active = this.app.workspace.getActiveViewOfType(NotebookView);
		if (active) return active;
		let found: NotebookView | null = null;
		this.eachView((v) => {
			if (v === this.lastView || !found) found = v;
		});
		return found;
	}

	/**
	 * A notebook that can be seen, for the squeeze link: the one the app counts as active, else
	 * the one last written in if its page is on the screen. The app counts a sidebar, a search
	 * box or another pane as active once it has been touched, while the notebook is still in
	 * front and under the pencil; a squeeze then is still meant for the notebook.
	 */
	private shownView(): NotebookView | null {
		const active = this.app.workspace.getActiveViewOfType(NotebookView);
		if (active) return active;
		let found: NotebookView | null = null;
		this.eachView((v) => {
			if (!v.surface?.root.isShown()) return;
			if (v === this.lastView || !found) found = v;
		});
		return found;
	}

	/** Is a puzzle of the Pencil Sudoku plugin on the screen, with no notebook the app counts as active? */
	private sudokuInFront(): boolean {
		const { workspace } = this.app;
		if (workspace.getActiveViewOfType(NotebookView)) return false;
		return workspace.getLeavesOfType('pencil-sudoku').some((leaf) => leaf.view.containerEl.isShown());
	}

	/** Is the notebook being given the whole window? Not kept between sessions. */
	private full = false;

	private setFull(on: boolean): void {
		if (on === this.full) return;
		this.full = on;
		activeDocument.body.classList.toggle('foolscap-full', on);
		this.refreshViews();
	}

	/** A notebook was written in or brought to the front: commands and the squeeze link mean this one. */
	private used(view: NotebookView): void {
		this.lastView = view;
		const path = view.file?.path;
		if (path && path !== this.settings.lastNotebook) {
			this.settings.lastNotebook = path;
			this.persistSoon();
		}
	}

	/**
	 * Bring the notebook last used to the front. If it is open in a tab it is shown as it was
	 * left. If not, it is opened in a new tab at the end of what is written, since nothing
	 * remembers where it was.
	 */
	private async openLast(): Promise<void> {
		const { workspace, vault } = this.app;
		let open: WorkspaceLeaf | null = null;
		const path = this.settings.lastNotebook;
		// A tab the app has not drawn yet has no view of ours to ask, only the state it was saved with.
		for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) {
			const there = (leaf.getViewState().state as { file?: unknown } | undefined)?.file;
			if (there === path || (!open && (leaf.view === this.lastView || !path))) open = leaf;
		}
		if (open) {
			workspace.setActiveLeaf(open, { focus: true });
			await workspace.revealLeaf(open);
			return;
		}
		const file = path ? vault.getAbstractFileByPath(path) : null;
		if (!(file instanceof TFile)) {
			new Notice('There is no last notebook to open yet.');
			return;
		}
		const leaf = workspace.getLeaf('tab');
		await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path }, active: true });
		if (leaf.view instanceof NotebookView) leaf.view.surface?.showEnd();
	}

	private setTool(tool: Tool | 'toggle'): void {
		selectTool(this.settings.tools, tool);
		this.refreshViews();
		this.persistSoon();
	}

	// ---------------------------------------------------------------- files

	/**
	 * A PDF made into a notebook to write on. The notebook goes beside the PDF under the same
	 * name and does not copy it: each sheet names a page of the PDF, which is drawn from the
	 * PDF when it comes into view. The words of each page are kept in the notebook for search.
	 */
	private async convertPdf(file: TFile): Promise<void> {
		const notice = new Notice(`Making a notebook of ${file.name}…`, 0);
		try {
			const dir = file.parent?.path ?? '';
			const path = this.freePath(dir === '/' ? '' : dir, file.basename, 'md');
			const facts = await this.pdfs.facts(file, (page, of) => notice.setMessage(`Making a notebook of ${file.name}: page ${page} of ${of}…`));
			if (!facts.length) throw new Error('it has no pages');
			const link = this.app.metadataCache.fileToLinktext(file, path);
			// One long plain page: the document brings its own lines and margins, and its pages are whatever size they are.
			// White paper, as the pages are, so that nothing shows between them or beside them. By night it is still
			// whatever night paper is chosen, and the pages are turned to match.
			const own = this.settings.page;
			const notebook = emptyNotebook({ ...own, layout: 'scroll', ruling: 'blank', margin: false, paper: own.paper === 'dynamic' ? 'dynamic' : 'white', day: 'white' });
			notebook.cards = sheetCards(facts.map((f, i) => ({ md: pdfPageCard(link, i + 1), aspect: f.aspect, text: f.text })));
			const made = await this.app.vault.create(path, writeMarkdown(notebook, NEW_HEAD));
			await this.app.workspace.getLeaf('tab').setViewState({ type: VIEW_TYPE, state: { file: made.path }, active: true });
		} catch (e) {
			new Notice(`Could not make a notebook of ${file.name}: ${e instanceof Error ? e.message : String(e)}`, 10000);
		} finally {
			notice.hide();
		}
	}

	private async createNotebook(folder?: string): Promise<void> {
		try {
			const dir = folder ?? (this.settings.folder || this.app.fileManager.getNewFileParent('').path);
			if (dir && dir !== '/' && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
			const path = this.freePath(dir, `Notebook ${moment().format('YYYY-MM-DD HHmm')}`, 'md');
			const file = await this.app.vault.create(path, writeMarkdown(emptyNotebook(this.settings.page), NEW_HEAD));
			// Asked for by name: the note's properties have not been indexed yet, so the usual hand-over would miss it.
			await this.app.workspace.getLeaf(true).setViewState({ type: VIEW_TYPE, state: { file: file.path }, active: true });
		} catch (e) {
			new Notice(`Could not create a notebook: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/** A path in `dir` that nothing has yet: "name.ext", then "name 2.ext" and so on. */
	private freePath(dir: string, name: string, ext: string): string {
		let path = normalizePath(`${dir}/${name}.${ext}`);
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${dir}/${name} ${n}.${ext}`);
		return path;
	}

	/** Turn an older .foolscap file into a Markdown notebook beside it. The old file goes to the trash. */
	private async convert(file: TFile | null, quiet = false): Promise<TFile | null> {
		if (!file || file.extension !== FILE_EXT) return null;
		try {
			// Whatever is on screen is saved first, so nothing written a moment ago is left behind.
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof NotebookView && leaf.view.file === file) await leaf.view.save();
			}
			const notebook = parse(await this.app.vault.read(file), this.settings.page);
			const path = this.freePath(file.parent?.path ?? '', file.basename, 'md');
			const made = await this.app.vault.create(path, writeMarkdown(notebook, NEW_HEAD));
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof NotebookView && leaf.view.file === file) {
					await leaf.setViewState({ type: VIEW_TYPE, state: { file: made.path }, active: true });
				}
			}
			await this.app.fileManager.trashFile(file);
			if (!quiet) new Notice(`Converted to ${made.name}. The old file is in the trash.`);
			return made;
		} catch (e) {
			new Notice(`Could not convert ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
	}

	/**
	 * Pick exported `.noteful` files and make a notebook from each. Done once, so it lives
	 * in the command palette and the settings tab rather than on the toolbar.
	 */
	async importFromNoteful(): Promise<void> {
		const files = await pickFiles(activeDocument);
		if (!files.length) return;
		const notice = new Notice(`Importing ${files.length} file${files.length === 1 ? '' : 's'}…`, 0);
		const results: { name: string; report: ImportReport | null; error?: string; path?: string }[] = [];
		const dir = this.settings.folder || this.app.fileManager.getNewFileParent('').path;
		try {
			if (dir && dir !== '/' && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
		} catch {
			// Created meanwhile, or not creatable: the write below will say which.
		}
		for (const file of files) {
			// Named for the file, which Noteful has already made safe to be a file name.
			const name = file.name.replace(/\.noteful$/i, '').replace(/[\\/:*?"<>|#^[\]]/g, '-').trim() || 'Noteful notebook';
			try {
				const { notebook, report } = importNoteful(new Uint8Array(await file.arrayBuffer()), this.settings.page);
				const made = await this.app.vault.create(this.freePath(dir, name, 'md'), writeMarkdown(notebook, NEW_HEAD));
				results.push({ name: made.basename, report, path: made.path });
			} catch (e) {
				results.push({ name, report: null, error: e instanceof Error ? e.message : String(e) });
			}
		}
		notice.hide();
		new ImportModal(this.app, results, (path) => void this.app.workspace.getLeaf(true).setViewState({ type: VIEW_TYPE, state: { file: path }, active: true })).open();
	}

	private async convertAll(): Promise<void> {
		const files = this.app.vault.getFiles().filter((f) => f.extension === FILE_EXT);
		let done = 0;
		for (const f of files) if (await this.convert(f, true)) done++;
		new Notice(files.length ? `Converted ${done} of ${files.length} notebooks. The old files are in the trash.` : 'There are no .foolscap notebooks to convert.');
	}

	private async export(view: NotebookView, kind: 'pdf' | 'png'): Promise<void> {
		const file = view.file;
		const notebook = view.surface?.notebook;
		if (!file || !notebook) return;
		const notice = new Notice(`Exporting ${kind.toUpperCase()}…`, 0);
		try {
			const host: ExportHost = {
				doc: view.containerEl.doc,
				// Read from the vault and decoded here, so the picture can be drawn into the export.
				image: async (link, width) => {
					const page = /^(.*\.pdf)#page=(\d+)$/i.exec(link);
					const target = this.app.metadataCache.getFirstLinkpathDest(page?.[1] ?? link, file.path);
					if (!target) return null;
					if (page) return this.pdfs.picture(target, Number(page[2]), width);
					return await createImageBitmap(new Blob([await this.app.vault.readBinary(target)]));
				},
			};
			const dir = file.parent?.path ?? '';
			const write = async (name: string, bytes: Uint8Array): Promise<TFile> => {
				const path = normalizePath(`${dir}/${name}`);
				const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
				const existing = this.app.vault.getAbstractFileByPath(path);
				// Exporting again replaces the last export rather than piling up copies.
				if (existing instanceof TFile) {
					await this.app.vault.modifyBinary(existing, data);
					return existing;
				}
				return this.app.vault.createBinary(path, data);
			};
			let first: TFile | null = null;
			let count = 1;
			if (kind === 'pdf') {
				first = await write(`${file.basename}.pdf`, await exportPdf(notebook, host));
			} else {
				const images = await exportPng(notebook, host);
				count = images.length;
				for (let i = 0; i < images.length; i++) {
					const made = await write(images.length === 1 ? `${file.basename}.png` : `${file.basename} ${i + 1}.png`, images[i] as Uint8Array);
					first ??= made;
				}
			}
			notice.hide();
			if (!first) return;
			new Notice(count > 1 ? `Exported ${count} images beside the notebook.` : `Exported ${first.name}.`);
			await this.app.workspace.getLeaf('tab').openFile(first);
		} catch (e) {
			notice.hide();
			new Notice(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

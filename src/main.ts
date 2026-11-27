// Plugin entry point: lifecycle wiring only. The pen lives in src/ink, the page in src/view.

import { debounce, moment, normalizePath, Notice, Plugin, setIcon, TFolder, type WorkspaceLeaf } from 'obsidian';
import { FILE_EXT, PROTOCOL_ACTION, VIEW_TYPE } from './constants';
import { emptyNotebook, serialize } from './model/notebook';
import { NotebookView } from './obsidian/notebook-view';
import { FoolscapSettingTab, normalizeSettings, type FoolscapSettings } from './settings';
import { selectTool, type SurfaceHost, type Tool } from './view/host';

export default class FoolscapPlugin extends Plugin {
	settings: FoolscapSettings = normalizeSettings(null);
	/** The notebook the pen was last used in: the target for commands and the squeeze link. */
	private lastView: NotebookView | null = null;

	private readonly persistSoon = debounce(() => void this.saveSettings(), 800, true);

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());

		this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new NotebookView(leaf, this));
		this.registerExtensions([FILE_EXT], VIEW_TYPE);

		this.addRibbonIcon('notebook-pen', 'New notebook', () => void this.createNotebook());
		this.addCommand({ id: 'new-notebook', name: 'New notebook', callback: () => void this.createNotebook() });
		this.addCommand({ id: 'toggle-tool', name: 'Switch between eraser and last tool', callback: () => this.setTool('toggle') });
		this.addCommand({ id: 'use-pen', name: 'Use pen', callback: () => this.setTool('pen') });
		this.addCommand({ id: 'use-highlighter', name: 'Use highlighter', callback: () => this.setTool('highlighter') });
		this.addCommand({
			id: 'toggle-overview',
			name: 'Toggle overview strip',
			callback: () => {
				this.settings.tools.overview = !this.settings.tools.overview;
				this.refreshViews();
				this.persistSoon();
			},
		});
		this.addCommand({ id: 'use-eraser', name: 'Use eraser', callback: () => this.setTool('eraser') });
		this.addCommand({
			id: 'undo',
			name: 'Undo stroke',
			checkCallback: (checking) => {
				const s = this.currentView()?.surface;
				if (!s?.canUndo) return false;
				if (!checking) s.undo();
				return true;
			},
		});
		this.addCommand({
			id: 'redo',
			name: 'Redo stroke',
			checkCallback: (checking) => {
				const s = this.currentView()?.surface;
				if (!s?.canRedo) return false;
				if (!checking) s.redo();
				return true;
			},
		});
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
		this.registerObsidianProtocolHandler(PROTOCOL_ACTION, (params) => {
			const tool = params.tool;
			this.setTool(tool === 'pen' || tool === 'eraser' || tool === 'highlighter' ? tool : 'toggle');
		});

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				if (!(file instanceof TFolder)) return;
				menu.addItem((item) =>
					item
						.setTitle('New notebook')
						.setIcon('notebook-pen')
						.onClick(() => void this.createNotebook(file.path)),
				);
			}),
		);
		// Day and night paper follow the theme.
		this.registerEvent(this.app.workspace.on('css-change', () => this.eachView((v) => v.surface?.themeChanged())));
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf?.view instanceof NotebookView) this.lastView = leaf.view;
			}),
		);

		this.addSettingTab(new FoolscapSettingTab(this.app, this));
	}

	onunload(): void {
		// Views, events and handlers are cleaned up by the register* helpers.
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** What a notebook surface needs from the app. */
	hostFor(view: NotebookView): SurfaceHost {
		// A getter, not a copy: every notebook shares the one toolbar state.
		const settings = () => this.settings;
		return {
			get tools() {
				return settings().tools;
			},
			toolsChanged: () => {
				this.lastView = view;
				this.refreshViews();
				this.persistSoon();
			},
			changed: () => {
				this.lastView = view;
				view.scheduleSave();
			},
			icon: (el, name) => setIcon(el, name),
			dark: () => view.containerEl.doc.body.classList.contains('theme-dark'),
			diagnostics: () => this.settings.diagnostics,
			saveDefaultPage: (page) => {
				this.settings.page = page;
				void this.saveSettings();
			},
		};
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

	private setTool(tool: Tool | 'toggle'): void {
		selectTool(this.settings.tools, tool);
		this.refreshViews();
		this.persistSoon();
	}

	private async createNotebook(folder?: string): Promise<void> {
		try {
			const dir = folder ?? (this.settings.folder || this.app.fileManager.getNewFileParent('').path);
			if (dir && dir !== '/' && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
			const base = `Notebook ${moment().format('YYYY-MM-DD HHmm')}`;
			let path = normalizePath(`${dir}/${base}.${FILE_EXT}`);
			for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) {
				path = normalizePath(`${dir}/${base} ${n}.${FILE_EXT}`);
			}
			const file = await this.app.vault.create(path, serialize(emptyNotebook(this.settings.page)));
			await this.app.workspace.getLeaf(true).openFile(file);
		} catch (e) {
			new Notice(`Could not create a notebook: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

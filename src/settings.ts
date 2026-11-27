// Plugin settings and the settings tab.

import { type App, PluginSettingTab, Setting } from 'obsidian';
import { PROTOCOL_ACTION } from './constants';
import {
	DEFAULT_PAGE,
	LINE_WIDTH_MAX,
	LINE_WIDTH_MIN,
	normalizePage,
	SPACING_MAX,
	SPACING_MIN,
	type PageSettings,
} from './model/notebook';
import { defaultTools, normalizeTools, type ToolState } from './view/host';
import type FoolscapPlugin from './main';

export interface FoolscapSettings {
	/** Toolbar state: tool, pen, sizes, tuning */
	tools: ToolState;
	/** Page settings a new notebook starts with */
	page: PageSettings;
	/** Folder for new notebooks. Empty uses Obsidian's own new-note location. */
	folder: string;
	/** Show the pen diagnostics readout */
	diagnostics: boolean;
}

export function normalizeSettings(raw: unknown): FoolscapSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FoolscapSettings>;
	return {
		tools: r.tools ? normalizeTools(r.tools) : defaultTools(),
		page: normalizePage(r.page, DEFAULT_PAGE),
		folder: typeof r.folder === 'string' ? r.folder : '',
		diagnostics: r.diagnostics === true,
	};
}

export const SQUEEZE_URL = `obsidian://${PROTOCOL_ACTION}?tool=toggle`;

export class FoolscapSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: FoolscapPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		const save = () => void this.plugin.saveSettings();
		const savePage = () => {
			save();
			this.display();
		};
		containerEl.empty();

		new Setting(containerEl)
			.setName('New notebook folder')
			.setDesc('Where new notebooks are created. Leave empty to use the default location for new notes.')
			.addText((t) =>
				t
					.setPlaceholder('Notebooks')
					.setValue(s.folder)
					.onChange((v) => {
						s.folder = v.trim().replace(/^\/+|\/+$/g, '');
						save();
					}),
			);

		new Setting(containerEl).setName('Paper for new notebooks').setHeading();

		new Setting(containerEl)
			.setName('Layout')
			.setDesc('Endless scroll is one long sheet. Pages adds a new sheet as you reach the foot of the last.')
			.addDropdown((d) =>
				d
					.addOptions({ scroll: 'Endless scroll', pages: 'Pages' })
					.setValue(s.page.layout)
					.onChange((v) => {
						s.page.layout = v === 'pages' ? 'pages' : 'scroll';
						save();
					}),
			);

		new Setting(containerEl)
			.setName('Paper color')
			.setDesc('Auto shows one paper on a light theme and another on a dark theme.')
			.addDropdown((d) =>
				d
					.addOptions({ dynamic: 'Auto (day and night)', white: 'White', yellow: 'Yellow', gray: 'Gray', black: 'Black' })
					.setValue(s.page.paper)
					.onChange((v) => {
						s.page = normalizePage({ ...s.page, paper: v });
						savePage();
					}),
			);

		if (s.page.paper === 'dynamic') {
			new Setting(containerEl).setName('Paper by day').addDropdown((d) =>
				d
					.addOptions({ white: 'White', yellow: 'Yellow' })
					.setValue(s.page.day)
					.onChange((v) => {
						s.page = normalizePage({ ...s.page, day: v });
						save();
					}),
			);
			new Setting(containerEl)
				.setName('Paper at night')
				.setDesc('Black is true black, which switches those pixels off on screens that can.')
				.addDropdown((d) =>
					d
						.addOptions({ black: 'Black', gray: 'Gray' })
						.setValue(s.page.night)
						.onChange((v) => {
							s.page = normalizePage({ ...s.page, night: v });
							save();
						}),
				);
		}

		new Setting(containerEl).setName('Ruling').addDropdown((d) =>
			d
				.addOptions({ blank: 'Blank', ruled: 'Ruled', grid: 'Grid', dots: 'Dots' })
				.setValue(s.page.ruling)
				.onChange((v) => {
					s.page = normalizePage({ ...s.page, ruling: v });
					save();
				}),
		);

		new Setting(containerEl)
			.setName('Line height')
			.setDesc('Distance between lines, in millimetres on a page 210 mm wide.')
			.addSlider((sl) =>
				sl
					.setLimits(SPACING_MIN, SPACING_MAX, 0.5)
					.setValue(s.page.spacing)
					.onChange((v) => {
						s.page.spacing = v;
						save();
					}),
			);

		new Setting(containerEl).setName('Line thickness').addSlider((sl) =>
			sl
				.setLimits(LINE_WIDTH_MIN, LINE_WIDTH_MAX, 0.05)
				.setValue(s.page.lineWidth)
				.onChange((v) => {
					s.page.lineWidth = v;
					save();
				}),
		);

		new Setting(containerEl).setName('Margin line').addToggle((t) =>
			t.setValue(s.page.margin).onChange((v) => {
				s.page.margin = v;
				save();
			}),
		);

		new Setting(containerEl).setName('Pencil').setHeading();

		const squeeze = new Setting(containerEl)
			.setName('Squeeze to switch to the eraser and back')
			.addButton((b) =>
				b.setButtonText('Copy link').onClick(() => {
					void navigator.clipboard.writeText(SQUEEZE_URL);
					b.setButtonText('Copied');
				}),
			);
		squeeze.descEl.appendText(
			'iPadOS does not pass a squeeze to plugins. It can run a shortcut instead: make a shortcut with one "Open URLs" action for the link below, then choose it under Settings → Apple Pencil → Squeeze → Shortcut. ',
		);
		squeeze.descEl.createEl('code', { text: SQUEEZE_URL, cls: 'foolscap-squeeze-url' });

		new Setting(containerEl)
			.setName('Pen diagnostics')
			.setDesc('Show a readout of pen samples, frame rate and time spent per stroke update in the corner of each notebook.')
			.addToggle((t) =>
				t.setValue(s.diagnostics).onChange((v) => {
					s.diagnostics = v;
					save();
					this.plugin.refreshViews();
				}),
			);
	}
}

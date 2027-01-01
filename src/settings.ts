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
	TAP_DIMS,
	type TapDim,
} from './model/notebook';
import { DEFAULT_CLAUDE_MODEL, DEFAULT_OLLAMA_MODEL, type ReaderSettings } from './ai/reader';
import { defaultTools, fadeTo, FLOATING, normalizeTools, type ToolbarPlace, type ToolState } from './view/host';
import type FoolscapPlugin from './main';

export interface FoolscapSettings extends ReaderSettings {
	/** Toolbar state: tool, pen, sizes, tuning */
	tools: ToolState;
	/** Page settings a new notebook starts with */
	page: PageSettings;
	/** Folder for new notebooks. Empty uses Obsidian's own new-note location. */
	folder: string;
	/** Show the pen diagnostics readout */
	diagnostics: boolean;
	/** Where the toolbar goes */
	toolbar: ToolbarPlace;
	/** Where it goes in full screen, where there is no title bar */
	toolbarFull: ToolbarPlace;
	/** Put a button in the toolbar that dims the screen */
	dimButton: boolean;
	/** Quick taps of a finger on the page that dim the screen: two, three, or never. Each notebook kept its own until 0.4.36. */
	tapDim: TapDim;
	/** How much of the toolbar at an edge of the page shows once it has not been touched for a few seconds, percent: 10 to 100 in tens. At 100 it never goes faint. */
	toolbarFade: number;
	/** Two fingers always zoom the page, with no button to allow it first */
	pinchAlways: boolean;
	/** A pane made narrower keeps the writing its size and shows part of the page */
	keepSize: boolean;
	/** Read changed pages on their own once the pen has rested, rather than only on command */
	autoRead: boolean;
	/** Show a warning sign in the toolbar of a notebook that is nearing the size a sync service will take */
	sizeWarning: boolean;
	/** Notebooks whose size warning has been put off, by path, and until when (ms since 1970) */
	snoozed: Record<string, number>;
	/** Path of the notebook last written in or looked at: where the squeeze link goes when no notebook is in front */
	lastNotebook: string;
}

/** A notebook this big, in bytes, gets the warning. Obsidian Sync's Standard plan takes files up to 5 MB. */
export const SIZE_WARNING = 4.5 * 1000 * 1000;

function normalizeSnoozed(raw: unknown): Record<string, number> {
	const out: Record<string, number> = {};
	if (!raw || typeof raw !== 'object') return out;
	const now = Date.now();
	for (const [path, until] of Object.entries(raw as Record<string, unknown>)) if (typeof until === 'number' && until > now) out[path] = until;
	return out;
}

export function normalizeSettings(raw: unknown): FoolscapSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FoolscapSettings>;
	const tools = r.tools ? normalizeTools(r.tools) : defaultTools();
	// The edge of the page was a setting of its own in 0.4.24 and one of the tools in 0.4.25. It is each notebook's own now;
	// what was chosen then becomes the choice for new notebooks, and for old ones that do not say.
	const edge = (r.tools as { edge?: unknown } | undefined)?.edge ?? (r as { edge?: unknown }).edge;
	const oldTaps = (r.page as { tapDim?: unknown } | undefined)?.tapDim;
	return {
		tools,
		page: normalizePage({ edge, ...r.page }, DEFAULT_PAGE),
		folder: typeof r.folder === 'string' ? r.folder : '',
		diagnostics: r.diagnostics === true,
		toolbar: r.toolbar === 'header' || FLOATING.includes(r.toolbar as ToolbarPlace) ? (r.toolbar as ToolbarPlace) : 'left',
		// Until one is chosen, full screen keeps the bar at the edge it has already, or at the left if it lives in the title bar.
		toolbarFull: FLOATING.includes(r.toolbarFull as ToolbarPlace) ? (r.toolbarFull as ToolbarPlace) : FLOATING.includes(r.toolbar as ToolbarPlace) ? (r.toolbar as ToolbarPlace) : 'left',
		dimButton: r.dimButton === true,
		// 0.4.36 had a switch, on unless switched off, that went to about 30%.
		toolbarFade: fadeTo(r.toolbarFade, (r as { fadeToolbar?: unknown }).fadeToolbar === false ? 100 : 30),
		// Until one is chosen here, what new notebooks were given counts; 0.4.26 kept a yes or no there, and yes was three taps.
		tapDim: TAP_DIMS.includes(r.tapDim as TapDim) ? (r.tapDim as TapDim) : oldTaps === true ? 'triple' : TAP_DIMS.includes(oldTaps as TapDim) ? (oldTaps as TapDim) : 'off',
		pinchAlways: r.pinchAlways !== false,
		keepSize: r.keepSize !== false,
		autoRead: r.autoRead !== false,
		sizeWarning: r.sizeWarning === true,
		snoozed: normalizeSnoozed(r.snoozed),
		lastNotebook: typeof r.lastNotebook === 'string' ? r.lastNotebook : '',
		aiProvider: r.aiProvider === 'claude' || r.aiProvider === 'openai' ? r.aiProvider : 'ollama',
		ollamaUrl: typeof r.ollamaUrl === 'string' ? r.ollamaUrl : '',
		ollamaVisionModel: typeof r.ollamaVisionModel === 'string' && r.ollamaVisionModel ? r.ollamaVisionModel : DEFAULT_OLLAMA_MODEL,
		anthropicApiKey: typeof r.anthropicApiKey === 'string' ? r.anthropicApiKey : '',
		anthropicModel: typeof r.anthropicModel === 'string' && r.anthropicModel ? r.anthropicModel : DEFAULT_CLAUDE_MODEL,
		openaiUrl: typeof r.openaiUrl === 'string' ? r.openaiUrl : '',
		openaiApiKey: typeof r.openaiApiKey === 'string' ? r.openaiApiKey : '',
		openaiModel: typeof r.openaiModel === 'string' ? r.openaiModel : '',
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

		new Setting(containerEl)
			.setName('Toolbar')
			.setDesc('At an edge of the page, or in the title bar of the pane, which leaves the whole page free to write on. At an edge, hold a finger on the bar and slide it along the edge, or carry it to another edge.')
			.addDropdown((d) =>
				d
					.addOptions({ left: 'Left edge', right: 'Right edge', top: 'Top edge', bottom: 'Bottom edge', header: 'In the title bar' })
					.setValue(s.toolbar)
					.onChange((v) => {
						s.toolbar = v === 'header' || FLOATING.includes(v as ToolbarPlace) ? (v as ToolbarPlace) : 'left';
						save();
						this.plugin.refreshViews();
					}),
			);

		new Setting(containerEl)
			.setName('Toolbar in full screen')
			.setDesc('Full screen hides the title bar, so the toolbar stands at an edge. It can be a different edge from the rest of the time.')
			.addDropdown((d) =>
				d
					.addOptions({ left: 'Left edge', right: 'Right edge', top: 'Top edge', bottom: 'Bottom edge' })
					.setValue(s.toolbarFull)
					.onChange((v) => {
						s.toolbarFull = FLOATING.includes(v as ToolbarPlace) ? (v as ToolbarPlace) : 'left';
						save();
						this.plugin.refreshViews();
					}),
			);

		new Setting(containerEl)
			.setName('Toolbar when it is left alone')
			.setDesc('How much of the toolbar at an edge of the page shows a few seconds after it was last touched, in percent. Less lets more of the page show through; at 100 it never goes faint. It comes back at a touch or when the pencil or mouse is over it, and works as usual while faint. Not for a toolbar in the title bar.')
			.addSlider((t) =>
				t
					.setLimits(10, 100, 10)
					.setValue(s.toolbarFade)
					.onChange((v) => {
						s.toolbarFade = fadeTo(v, 30);
						save();
						this.plugin.refreshViews();
					}),
			);

		new Setting(containerEl)
			.setName('Dim button')
			.setDesc('Adds a button to the toolbar that darkens the whole window, so nothing on it can be read, until the screen is tapped again.')
			.addToggle((t) =>
				t.setValue(s.dimButton).onChange((v) => {
					s.dimButton = v;
					save();
					this.plugin.refreshViews();
				}),
			);

		new Setting(containerEl)
			.setName('A finger dims the screen')
			.setDesc('Two or three quick taps of a finger in one place on the page darken the whole window, until it is tapped again. The pencil never does this. For every notebook.')
			.addDropdown((d) =>
				d
					.addOptions({ off: 'Off', double: 'Double tap', triple: 'Triple tap' })
					.setValue(s.tapDim)
					.onChange((v) => {
						s.tapDim = TAP_DIMS.includes(v as TapDim) ? (v as TapDim) : 'off';
						save();
					}),
			);

		new Setting(containerEl).setName('Zoom').setHeading();

		new Setting(containerEl)
			.setName('Two fingers always zoom')
			.setDesc('Spread or pinch two fingers to zoom the page, and slide them together to move it. The zoom button in the toolbar brings back the whole width. Off: two fingers zoom only while that button is on.')
			.addToggle((t) =>
				t.setValue(s.pinchAlways).onChange((v) => {
					s.pinchAlways = v;
					save();
					this.plugin.refreshViews();
				}),
			);

		new Setting(containerEl)
			.setName('Keep the size of the writing in a narrower pane')
			.setDesc('When a notebook is given less room (another app beside it, a sidebar opened) the writing stays the size it was and part of the page is shown, to be slid across with a finger. Off: the whole width is always fitted to the pane. Turning the screen keeps the zoom, not the size, either way.')
			.addToggle((t) =>
				t.setValue(s.keepSize).onChange((v) => {
					s.keepSize = v;
					save();
					this.plugin.refreshViews();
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

		new Setting(containerEl).setName('Handwriting text').setHeading();
		const about = containerEl.createDiv({ cls: 'setting-item-description' });
		about.createEl('p', {
			text: 'A text copy of what you write can be kept inside each notebook, hidden, so search finds your handwriting. The ink itself is never changed or replaced. To make the copy, a picture of each page you have written on is sent to the reader chosen here; with no reader set up, nothing is sent anywhere.',
		});
		new Setting(containerEl)
			.setName('Reader')
			.setDesc('Ollama runs on your own server. Claude sends the page pictures to Anthropic. OpenAI-compatible is OpenAI itself or any server that speaks the same way, such as a LiteLLM or OpenRouter gateway or LM Studio; the pictures go wherever its address points.')
			.addDropdown((d) =>
				d
					.addOption('ollama', 'Ollama (local)')
					.addOption('claude', 'Claude (Anthropic API)')
					.addOption('openai', 'OpenAI-compatible')
					.setValue(s.aiProvider)
					.onChange((v) => {
						s.aiProvider = v === 'claude' || v === 'openai' ? v : 'ollama';
						save();
						this.display();
					}),
			);
		if (s.aiProvider === 'claude') {
			new Setting(containerEl)
				.setName('Anthropic API key')
				.setDesc("From console.anthropic.com. Stored unencrypted in this plugin's data.json inside your vault, so it syncs wherever the vault does. Leave empty to turn reading off.")
				.addText((t) => {
					t.inputEl.type = 'password';
					t.setPlaceholder('sk-ant-…')
						.setValue(s.anthropicApiKey)
						.onChange((v) => {
							s.anthropicApiKey = v.trim();
							save();
						});
				});
			new Setting(containerEl)
				.setName('Model')
				.setDesc(`Claude model ID. Default ${DEFAULT_CLAUDE_MODEL}; claude-haiku-5-5 is faster and much cheaper.`)
				.addText((t) =>
					t
						.setPlaceholder(DEFAULT_CLAUDE_MODEL)
						.setValue(s.anthropicModel)
						.onChange((v) => {
							s.anthropicModel = v.trim();
							save();
						}),
				);
		} else if (s.aiProvider === 'openai') {
			new Setting(containerEl)
				.setName('Server address')
				.setDesc('The base URL, usually ending in /v1: https://api.openai.com/v1 for OpenAI, or the address of your own gateway. Page pictures are sent there. Leave empty to turn reading off.')
				.addText((t) =>
					t
						.setPlaceholder('https://api.openai.com/v1')
						.setValue(s.openaiUrl)
						.onChange((v) => {
							s.openaiUrl = v.trim().replace(/\/+$/, '');
							save();
						}),
				);
			new Setting(containerEl)
				.setName('API key')
				.setDesc("Leave empty if the server does not ask for one. Stored unencrypted in this plugin's data.json inside your vault, so it syncs wherever the vault does.")
				.addText((t) => {
					t.inputEl.type = 'password';
					t.setValue(s.openaiApiKey).onChange((v) => {
						s.openaiApiKey = v.trim();
						save();
					});
				});
			new Setting(containerEl)
				.setName('Model')
				.setDesc('The name the server knows a model by; it must be one that can read images. There is no default. Reading stays off until this is filled in.')
				.addText((t) =>
					t.setValue(s.openaiModel).onChange((v) => {
						s.openaiModel = v.trim();
						save();
					}),
				);
		} else {
			new Setting(containerEl)
				.setName('Ollama URL')
				.setDesc('Page pictures are sent to this server only. Leave empty to turn reading off.')
				.addText((t) =>
					t
						.setPlaceholder('http://host:11434')
						.setValue(s.ollamaUrl)
						.onChange((v) => {
							s.ollamaUrl = v.trim().replace(/\/+$/, '');
							save();
						}),
				);
			new Setting(containerEl)
				.setName('Vision model')
				.setDesc('A model that can read images.')
				.addText((t) =>
					t
						.setPlaceholder(DEFAULT_OLLAMA_MODEL)
						.setValue(s.ollamaVisionModel)
						.onChange((v) => {
							s.ollamaVisionModel = v.trim();
							save();
						}),
				);
		}
		new Setting(containerEl)
			.setName('Read as you go')
			.setDesc('Read a page again about a minute after you stop writing on it. Unread pages are caught up the next time you write in that notebook. Off, pages are read only when you run the command to read handwriting now. Each read is one request per changed page.')
			.addToggle((t) =>
				t.setValue(s.autoRead).onChange((v) => {
					s.autoRead = v;
					save();
				}),
			);

		new Setting(containerEl).setName('Size').setHeading();
		new Setting(containerEl)
			.setName('Warn when a notebook gets large')
			.setDesc('Show a warning sign in the toolbar of a notebook that has passed 4.5 MB. Obsidian Sync takes files up to 5 MB on its Standard plan; a notebook over that is not synced. Pressing the sign says what can be done, and can put it off for a week.')
			.addToggle((t) =>
				t.setValue(s.sizeWarning).onChange((v) => {
					s.sizeWarning = v;
					save();
					this.plugin.refreshViews();
				}),
			);

		new Setting(containerEl).setName('Import').setHeading();
		new Setting(containerEl)
			.setName('Import from Noteful')
			.setDesc('Choose notebooks exported from Noteful (its own .noteful format) and a notebook is made from each, with its pages in order down one sheet. Nothing is changed in Noteful.')
			.addButton((b) => b.setButtonText('Choose files').onClick(() => void this.plugin.importFromNoteful()));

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

// The popovers: pen, highlighter, eraser and page. Each builder fills a container and
// returns a function that redraws whatever depends on state that can change from outside.

import { HIGHLIGHTS, INKS, inkColor } from '../ink/colors';
import {
	HIGHLIGHT_MAX,
	HIGHLIGHT_MIN,
	HIGHLIGHT_SIZES,
	PEN_IDS,
	PENS,
	SIZE_MAX,
	SIZE_MIN,
	SIZE_PRESETS,
	type PenId,
	type PenTuning,
} from '../ink/pens';
import { samplePath } from '../ink/sample';
import {
	LINE_WIDTH_MAX,
	LINE_WIDTH_MIN,
	SPACING_MAX,
	SPACING_MIN,
	type Layout,
	type PaperColor,
	type PaperMode,
	type Ruling,
} from '../model/notebook';
import { lookOf } from '../paper/paper';
import { heading, segmented, slider, type SliderHandle } from './controls';
import { button, el, sizeCanvas, svgIcon } from './dom';
import { PEN_ICONS } from './icons';
import type { InfoKey } from './info';
import type { Surface } from './surface';

const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

const onDarkPaper = (node: HTMLElement) => node.closest('.foolscap-root')?.classList.contains('is-dark-paper') ?? false;

/** A row of round colour swatches. */
function swatches(
	parent: HTMLElement,
	inks: readonly { id: string; name: string }[],
	current: string,
	color: (id: string) => string,
	onPick: (id: string) => void,
): void {
	const row = el(parent, 'div', 'foolscap-inks');
	for (const ink of inks) {
		const b = button(row, 'foolscap-ink', ink.name, () => {
			Array.from(row.children).forEach((c) => c.classList.toggle('is-active', c === b));
			onPick(ink.id);
		});
		b.style.background = color(ink.id);
		b.classList.toggle('is-active', ink.id === current);
	}
}

/** A row of preset tip sizes, each shown as a dot. */
function sizeRow(parent: HTMLElement, presets: readonly number[], dotScale: number, current: () => number, onPick: (s: number) => void): () => void {
	const row = el(parent, 'div', 'foolscap-sizes');
	const mark = () => Array.from(row.children).forEach((c, i) => c.classList.toggle('is-active', presets[i] === current()));
	for (const s of presets) {
		const b = button(row, 'foolscap-size', `${s} mm`, () => {
			onPick(s);
			mark();
		});
		const dot = el(el(b, 'span', 'foolscap-size-dot-box'), 'span', 'foolscap-size-dot');
		const d = Math.max(2.5, Math.min(20, s * dotScale));
		dot.style.width = dot.style.height = `${d}px`;
		el(b, 'span', 'foolscap-size-label', `${s}mm`);
	}
	mark();
	return mark;
}

export function buildPenPopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;
	const tools = host.tools;
	const changed = () => host.toolsChanged();
	const win = node.ownerDocument.defaultView ?? window;
	let tab: 'pen' | 'tune' = 'pen';
	let preview: HTMLCanvasElement | null = null;
	let shownPen = tools.pen;

	const drawPreview = () => {
		if (!preview) return;
		const dpr = win.devicePixelRatio || 1;
		const w = preview.clientWidth || 264;
		const h = preview.clientHeight || 68;
		sizeCanvas(preview, w, h, dpr);
		const ctx = preview.getContext('2d');
		if (!ctx) return;
		const state = tools.pens[tools.pen];
		// Magnified, but never so much that a broad nib outgrows the box.
		const scale = Math.min(14, (h * 0.5) / state.size);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = inkColor(tools.color, onDarkPaper(node));
		ctx.fill(samplePath(tools.pen, state, state.size, w, h, scale));
	};

	const render = () => {
		node.replaceChildren();
		const state = tools.pens[tools.pen];
		shownPen = tools.pen;
		el(node, 'div', 'foolscap-popover-title', tab === 'pen' ? PENS[tools.pen].name : `${PENS[tools.pen].name} settings`);
		preview = el(node, 'canvas', 'foolscap-preview');

		if (tab === 'pen') {
			heading(node, 'Pen');
			const pens = el(node, 'div', 'foolscap-pens');
			for (const id of PEN_IDS) {
				const b = button(pens, 'foolscap-pen', PENS[id].name, () => pickPen(id));
				b.classList.toggle('is-active', id === tools.pen);
				svgIcon(b, PEN_ICONS[id], 'foolscap-pen-icon');
			}

			heading(node, 'Size');
			let sizeSlider: SliderHandle | null = null;
			const setSize = (s: number) => {
				tools.pens[tools.pen].size = s;
				drawPreview();
				changed();
			};
			const markSizes = sizeRow(node, SIZE_PRESETS, 5.2, () => tools.pens[tools.pen].size, (s) => {
				sizeSlider?.set(s);
				setSize(s);
			});
			sizeSlider = slider(node, {
				label: '',
				min: SIZE_MIN,
				max: SIZE_MAX,
				step: 0.05,
				value: state.size,
				format: mm,
				onInput: (v) => {
					setSize(v);
					markSizes();
				},
			});

			heading(node, 'Ink');
			const dark = onDarkPaper(node);
			swatches(node, INKS, tools.color, (id) => inkColor(id, dark), (id) => {
				tools.color = id;
				drawPreview();
				changed();
			});
		} else {
			const info = (key: InfoKey) => ({ icon: (b: HTMLElement) => host.icon(b, 'info'), open: () => surface.showInfo(key) });
			const tune = (key: keyof PenTuning, label: string, min: number, max: number, step: number, format: (v: number) => string) =>
				slider(node, {
					label,
					min,
					max,
					step,
					value: state[key],
					format,
					info: info(key),
					onInput: (v) => {
						tools.pens[tools.pen][key] = v;
						drawPreview();
						changed();
					},
				});
			tune('pressure', 'Writing pressure', 1, 10, 1, String);
			tune('minWidth', 'Min width', 0, 1, 0.05, pct);
			tune('widthSmoothing', 'Width smoothing', 0, 1, 0.05, pct);
			tune('motionSmoothing', 'Motion smoothing', 0, 10, 1, String);
			slider(node, {
				label: 'Lead the pen',
				min: 0,
				max: 30,
				step: 2,
				value: tools.lead,
				format: (v) => (v > 0 ? `${v} ms` : 'Off'),
				info: info('lead'),
				onInput: (v) => {
					tools.lead = v;
					changed();
				},
			});
			const reset = button(node, 'foolscap-link', null, () => {
				Object.assign(tools.pens[tools.pen], PENS[tools.pen].tuning);
				tools.lead = 0;
				changed();
				render();
			});
			reset.textContent = 'Reset settings';
		}

		const tabs = el(node, 'div', 'foolscap-tabs');
		const mk = (id: 'pen' | 'tune', icon: string, label: string) => {
			const b = button(tabs, 'foolscap-tab', label, () => {
				if (tab === id) return;
				tab = id;
				render();
			});
			host.icon(b, icon);
			b.classList.toggle('is-active', tab === id);
		};
		mk('pen', 'pencil', 'Pen');
		mk('tune', 'sliders-horizontal', 'Settings');
		drawPreview();
	};

	const pickPen = (id: PenId) => {
		tools.pen = id;
		changed();
		render();
	};

	render();
	// The preview needs its laid-out size; one more pass once the popover is in the page.
	win.requestAnimationFrame(drawPreview);
	return () => {
		// Changes made here have already been drawn. Rebuild only when the pen was switched
		// from somewhere else (another notebook, a command), never under a slider mid-drag.
		if (tools.pen !== shownPen) render();
		else drawPreview();
	};
}

export function buildHighlighterPopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;
	const h = host.tools.highlighter;
	const changed = () => host.toolsChanged();
	el(node, 'div', 'foolscap-popover-title', 'Highlighter');

	heading(node, 'Size');
	let handle: SliderHandle | null = null;
	const mark = sizeRow(node, HIGHLIGHT_SIZES, 2.2, () => h.size, (s) => {
		h.size = s;
		handle?.set(s);
		changed();
	});
	handle = slider(node, {
		label: '',
		min: HIGHLIGHT_MIN,
		max: HIGHLIGHT_MAX,
		step: 0.5,
		value: h.size,
		format: mm,
		onInput: (v) => {
			h.size = v;
			mark();
			changed();
		},
	});

	heading(node, 'Color');
	swatches(node, HIGHLIGHTS, h.color, (id) => inkColor(id, false), (id) => {
		h.color = id;
		changed();
	});
	el(node, 'div', 'foolscap-note', 'Tints the page without covering what is written on it.');
	return () => undefined;
}

export function buildEraserPopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;
	el(node, 'div', 'foolscap-popover-title', 'Eraser');
	heading(node, 'Erases');
	segmented(
		node,
		[
			{ id: 'precise', label: 'Under the eraser' },
			{ id: 'stroke', label: 'Whole strokes' },
		],
		host.tools.eraserMode,
		(mode) => {
			host.tools.eraserMode = mode;
			host.toolsChanged();
		},
	);
	const handle = slider(node, {
		label: 'Size',
		min: 1,
		max: 12,
		step: 0.5,
		value: host.tools.eraser * 2,
		format: mm,
		onInput: (v) => {
			host.tools.eraser = v / 2;
			host.toolsChanged();
		},
	});
	return () => handle.set(host.tools.eraser * 2);
}

const PAPER_NAMES: Record<PaperColor, string> = { white: 'White', yellow: 'Yellow', gray: 'Gray', black: 'Black' };

export function buildPagePopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;

	const render = () => {
		const page = surface.notebook.page;
		node.replaceChildren();
		el(node, 'div', 'foolscap-popover-title', 'Page');

		heading(node, 'Layout');
		segmented<Layout>(
			node,
			[
				{ id: 'scroll', label: 'Endless scroll' },
				{ id: 'pages', label: 'Pages' },
			],
			page.layout,
			(layout) => surface.setPage({ layout }),
		);

		heading(node, 'Paper');
		const papers = el(node, 'div', 'foolscap-papers');
		const chip = (label: string, active: boolean, fill: string, onPick: () => void) => {
			const b = button(papers, 'foolscap-paper', label, onPick);
			b.classList.toggle('is-active', active);
			el(b, 'span', 'foolscap-paper-swatch').style.background = fill;
			el(b, 'span', 'foolscap-paper-label', label);
		};
		const pickPaper = (paper: PaperMode) => () => {
			surface.setPage({ paper });
			render();
		};
		const split = (a: PaperColor, b: PaperColor) => `linear-gradient(135deg, ${lookOf(a).fill} 50%, ${lookOf(b).fill} 50%)`;
		chip('Auto', page.paper === 'dynamic', split(page.day, page.night), pickPaper('dynamic'));
		for (const c of ['white', 'yellow', 'gray', 'black'] as const) {
			chip(PAPER_NAMES[c], page.paper === c, lookOf(c).fill, pickPaper(c));
		}
		if (page.paper === 'dynamic') {
			const auto = el(node, 'div', 'foolscap-auto');
			const row = (label: string, options: readonly PaperColor[], value: PaperColor, set: (c: PaperColor) => void) => {
				const r = el(auto, 'div', 'foolscap-auto-row');
				el(r, 'span', 'foolscap-auto-label', label);
				segmented(
					r,
					options.map((id) => ({ id, label: PAPER_NAMES[id] })),
					value,
					(id) => {
						set(id);
						render();
					},
				);
			};
			row('By day', ['white', 'yellow'], page.day, (c) => surface.setPage({ day: c as 'white' | 'yellow' }));
			row('At night', ['black', 'gray'], page.night, (c) => surface.setPage({ night: c as 'black' | 'gray' }));
			el(auto, 'div', 'foolscap-note', 'Follows the light or dark theme.');
		}

		heading(node, 'Ruling');
		segmented<Ruling>(
			node,
			[
				{ id: 'blank', label: 'Blank' },
				{ id: 'ruled', label: 'Ruled' },
				{ id: 'grid', label: 'Grid' },
				{ id: 'dots', label: 'Dots' },
			],
			page.ruling,
			(ruling) => {
				surface.setPage({ ruling });
				render();
			},
		);

		if (page.ruling !== 'blank') {
			slider(node, {
				label: 'Line height',
				min: SPACING_MIN,
				max: SPACING_MAX,
				step: 0.5,
				value: page.spacing,
				format: mm,
				onInput: (spacing) => surface.setPage({ spacing }),
			});
			slider(node, {
				label: 'Line thickness',
				min: LINE_WIDTH_MIN,
				max: LINE_WIDTH_MAX,
				step: 0.05,
				value: page.lineWidth,
				format: mm,
				onInput: (lineWidth) => surface.setPage({ lineWidth }),
			});
		}
		if (page.ruling === 'ruled' || page.ruling === 'blank') {
			const row = el(node, 'label', 'foolscap-check');
			const box = el(row, 'input');
			box.type = 'checkbox';
			box.checked = page.margin;
			el(row, 'span', undefined, 'Margin line');
			box.addEventListener('change', () => surface.setPage({ margin: box.checked }));
		}

		const keep = button(node, 'foolscap-link', null, () => {
			host.saveDefaultPage({ ...surface.notebook.page });
			keep.textContent = 'Saved as the default';
		});
		keep.textContent = 'Use for new notebooks';
	};

	render();
	return () => undefined;
}

// The three popovers: pen, eraser and page. Each builder fills a container and returns
// a function that redraws whatever depends on state that can change from outside.

import { INKS, inkColor } from '../ink/colors';
import { PEN_IDS, PENS, SIZE_MAX, SIZE_MIN, SIZE_PRESETS, type PenId } from '../ink/pens';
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
import { el, sizeCanvas, svgIcon } from './dom';
import { PEN_ICONS } from './icons';
import type { Surface } from './surface';

const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function buildPenPopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;
	const tools = host.tools;
	const changed = () => host.toolsChanged();
	let tab: 'pen' | 'tune' = 'pen';
	let preview: HTMLCanvasElement | null = null;
	let sizeSlider: SliderHandle | null = null;
	let shown = { pen: tools.pen, size: 0, color: '' };
	const win = node.ownerDocument.defaultView ?? window;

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
		ctx.fillStyle = inkColor(tools.color, node.closest('.foolscap-root')?.classList.contains('is-dark-paper') ?? false);
		ctx.fill(samplePath(tools.pen, state, state.size, w, h, scale));
	};

	const render = () => {
		node.replaceChildren();
		const state = tools.pens[tools.pen];
		shown = { pen: tools.pen, size: state.size, color: tools.color };
		el(node, 'div', 'foolscap-popover-title', tab === 'pen' ? PENS[tools.pen].name : `${PENS[tools.pen].name} settings`);

		preview = el(node, 'canvas', 'foolscap-preview');

		if (tab === 'pen') {
			heading(node, 'Pen');
			const pens = el(node, 'div', 'foolscap-pens');
			for (const id of PEN_IDS) {
				const b = el(pens, 'button', 'foolscap-pen');
				b.type = 'button';
				b.setAttribute('aria-label', PENS[id].name);
				b.classList.toggle('is-active', id === tools.pen);
				svgIcon(b, PEN_ICONS[id], 'foolscap-pen-icon');
				b.addEventListener('click', () => pickPen(id));
			}

			heading(node, 'Size');
			const sizes = el(node, 'div', 'foolscap-sizes');
			const markSizes = () => {
				const cur = tools.pens[tools.pen].size;
				Array.from(sizes.children).forEach((c, i) => c.classList.toggle('is-active', SIZE_PRESETS[i] === cur));
			};
			for (const s of SIZE_PRESETS) {
				const b = el(sizes, 'button', 'foolscap-size');
				b.type = 'button';
				const dot = el(el(b, 'span', 'foolscap-size-dot-box'), 'span', 'foolscap-size-dot');
				const d = Math.max(2.5, Math.min(20, s * 5.2));
				dot.style.width = dot.style.height = `${d}px`;
				el(b, 'span', 'foolscap-size-label', `${s}mm`);
				b.addEventListener('click', () => {
					tools.pens[tools.pen].size = s;
					sizeSlider?.set(s);
					markSizes();
					drawPreview();
					changed();
				});
			}
			markSizes();
			sizeSlider = slider(node, {
				label: '',
				min: SIZE_MIN,
				max: SIZE_MAX,
				step: 0.05,
				value: state.size,
				format: mm,
				onInput: (v) => {
					tools.pens[tools.pen].size = v;
					markSizes();
					drawPreview();
					changed();
				},
			});

			heading(node, 'Ink');
			const inks = el(node, 'div', 'foolscap-inks');
			const dark = node.closest('.foolscap-root')?.classList.contains('is-dark-paper') ?? false;
			for (const ink of INKS) {
				const b = el(inks, 'button', 'foolscap-ink');
				b.type = 'button';
				b.setAttribute('aria-label', ink.name);
				b.style.background = inkColor(ink.id, dark);
				b.classList.toggle('is-active', ink.id === tools.color);
				b.addEventListener('click', () => {
					tools.color = ink.id;
					Array.from(inks.children).forEach((c) => c.classList.toggle('is-active', c === b));
					drawPreview();
					changed();
				});
			}
		} else {
			const tune = <K extends 'pressure' | 'minWidth' | 'widthSmoothing' | 'motionSmoothing'>(
				key: K,
				label: string,
				min: number,
				max: number,
				step: number,
				format: (v: number) => string,
			) =>
				slider(node, {
					label,
					min,
					max,
					step,
					value: state[key],
					format,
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
				onInput: (v) => {
					tools.lead = v;
					changed();
				},
			});
			el(node, 'div', 'foolscap-note', 'Draws the tip slightly ahead of the pen to hide screen delay. Off shows only real ink.');
			const reset = el(node, 'button', 'foolscap-link', 'Reset settings');
			reset.type = 'button';
			reset.addEventListener('click', () => {
				Object.assign(tools.pens[tools.pen], PENS[tools.pen].tuning);
				tools.lead = 0;
				changed();
				render();
			});
		}

		const tabs = el(node, 'div', 'foolscap-tabs');
		const mk = (id: 'pen' | 'tune', icon: string, label: string) => {
			const b = el(tabs, 'button', 'foolscap-tab');
			b.type = 'button';
			b.setAttribute('aria-label', label);
			host.icon(b, icon);
			b.classList.toggle('is-active', tab === id);
			b.addEventListener('click', () => {
				if (tab === id) return;
				tab = id;
				render();
			});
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
		if (tools.pen !== shown.pen) render();
		else drawPreview();
	};
}

export function buildEraserPopover(node: HTMLElement, surface: Surface): () => void {
	const host = surface.host;
	el(node, 'div', 'foolscap-popover-title', 'Eraser');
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
	el(node, 'div', 'foolscap-note', 'Erases whole strokes.');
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
		const chip = (parent: HTMLElement, label: string, active: boolean, fill: string, onPick: () => void) => {
			const b = el(parent, 'button', 'foolscap-paper');
			b.type = 'button';
			b.classList.toggle('is-active', active);
			const sw = el(b, 'span', 'foolscap-paper-swatch');
			sw.style.background = fill;
			el(b, 'span', 'foolscap-paper-label', label);
			b.addEventListener('click', onPick);
		};
		const pickPaper = (paper: PaperMode) => () => {
			surface.setPage({ paper });
			render();
		};
		const split = (a: PaperColor, b: PaperColor) => `linear-gradient(135deg, ${lookOf(a).fill} 50%, ${lookOf(b).fill} 50%)`;
		chip(papers, 'Auto', page.paper === 'dynamic', split(page.day, page.night), pickPaper('dynamic'));
		for (const c of ['white', 'yellow', 'gray', 'black'] as const) {
			chip(papers, PAPER_NAMES[c], page.paper === c, lookOf(c).fill, pickPaper(c));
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

		const keep = el(node, 'button', 'foolscap-link', 'Use for new notebooks');
		keep.type = 'button';
		keep.addEventListener('click', () => {
			host.saveDefaultPage({ ...surface.notebook.page });
			keep.textContent = 'Saved as the default';
			keep.disabled = true;
		});
	};

	render();
	return () => undefined;
}

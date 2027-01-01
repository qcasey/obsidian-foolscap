// The popovers: one for each tool, plus insert and page. Each builder fills a container and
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
	type Edge,
	type Layout,
	type PaperColor,
	type PaperMode,
	type Ruling,
} from '../model/notebook';
import { lookOf } from '../paper/paper';
import { heading, segmented, slider, type SliderHandle } from './controls';
import { button, el, sizeCanvas, svgIcon } from './dom';
import { favoriteCaption, favoriteIcon, favoriteLabel } from './favorites';
import {
	DOT_OPACITY,
	DOT_SIZE,
	favoriteName,
	MAX_CUSTOM_INKS,
	MAX_FAVORITE_NAME,
	MAX_FAVORITES,
	moved,
	orderedInks,
	sameFavorite,
	useFavorite,
	type Favorite,
	type InsertKind,
	RING_ARC_MIN,
	RING_ARC_STEP,
} from './host';
import { PEN_ICONS } from './icons';
import type { InfoKey } from './info';
import { reorderable } from './reorder';
import { tryingNow, tryVariant, variantBase, variantsOf } from './variants';
import type { Surface } from './surface';

const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

const onDarkPaper = (node: HTMLElement) => node.closest('.foolscap-root')?.classList.contains('is-dark-paper') ?? false;

/** A row of round colour swatches. `onAdd` puts a + at the end that opens the system colour picker. Returns the row. */
function swatches(
	parent: HTMLElement,
	inks: readonly { id: string; name: string }[],
	current: string,
	color: (id: string) => string,
	onPick: (id: string) => void,
	onAdd?: (hex: string) => void,
): HTMLElement {
	const row = el(parent, 'div', 'foolscap-inks');
	for (const ink of inks) {
		const b = button(row, 'foolscap-ink', ink.name, () => {
			Array.from(row.children).forEach((c) => c.classList.toggle('is-active', c === b));
			onPick(ink.id);
		});
		b.style.background = color(ink.id);
		b.classList.toggle('is-active', ink.id === current);
	}
	if (!onAdd) return row;
	// The real colour input lies invisibly over the +, so a tap on it opens the picker on every platform.
	const add = el(row, 'label', 'foolscap-ink foolscap-ink-add');
	add.setAttribute('aria-label', 'Add a color');
	el(add, 'span', undefined, '+');
	const input = el(add, 'input');
	input.type = 'color';
	input.value = current.startsWith('#') ? current : '#3366cc';
	input.addEventListener('change', () => onAdd(input.value.toLowerCase()));
	return row;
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
	let shownCustom = tools.color.startsWith('#');
	let shownFavs = tools.favorites.length;
	let favRow: HTMLElement | null = null;
	let tryRow: HTMLElement | null = null;
	/** The dice beside the pens: puts a variant of the favourite in hand */
	let rollBtn: HTMLElement | null = null;

	let menu: HTMLElement | null = null;
	const closeMenu = () => {
		menu?.remove();
		menu = null;
	};

	/** What can be done with a favourite that was held and let go where it was: give it a name, or forget it. */
	const openMenu = (f: Favorite, item: HTMLElement) => {
		closeMenu();
		const m = el(node, 'div', 'foolscap-fav-menu');
		menu = m;
		const input = el(m, 'input', 'foolscap-fav-name');
		input.type = 'text';
		input.maxLength = MAX_FAVORITE_NAME;
		input.placeholder = 'Name this favorite';
		input.setAttribute('aria-label', 'Name of this favorite');
		input.value = f.name ?? '';
		input.addEventListener('input', () => {
			const name = favoriteName(input.value);
			if (name) f.name = name;
			else delete f.name;
			changed();
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') closeMenu();
		});
		// The pen in hand, as it is now, takes this favourite's place and keeps its name: for one that has been adjusted since it was kept.
		if (!sameFavorite(f, tools)) {
			const update = button(m, 'foolscap-fav-update', 'Update to the pen in hand', () => {
				closeMenu();
				f.pen = tools.pen;
				f.color = tools.color;
				f.state = { ...tools.pens[tools.pen] };
				changed();
				drawFavs();
			});
			host.icon(update, 'refresh-cw');
			el(update, 'span', undefined, 'Update');
		}
		const remove = button(m, 'foolscap-fav-remove', 'Remove from favorites', () => {
			closeMenu();
			tools.favorites = tools.favorites.filter((x) => x !== f);
			changed();
			drawFavs();
		});
		host.icon(remove, 'trash-2');
		// Under the favourite it belongs to, and inside the popover.
		const box = node.getBoundingClientRect();
		const r = item.getBoundingClientRect();
		m.style.top = `${r.bottom - box.top + node.scrollTop + 6}px`;
		m.style.left = `${Math.max(8, Math.min(r.left - box.left, node.clientWidth - m.offsetWidth - 8))}px`;
	};
	// A press anywhere else puts it away.
	node.addEventListener(
		'pointerdown',
		(e) => {
			if (menu && e.target instanceof Node && !menu.contains(e.target)) closeMenu();
		},
		true,
	);

	/**
	 * For a favourite in hand: the dice beside the pens puts a variant of it in hand, a few of its
	 * settings changed, and pressed again, another. With a variant in hand the row under the
	 * favourites says which, and offers the way back. The favourite itself is not touched; the
	 * star keeps a variant that is liked.
	 */
	const drawTry = () => {
		const row = tryRow;
		if (!row?.isConnected) return;
		row.replaceChildren();
		const trying = tryingNow(tools);
		const base = variantBase(tools);
		const none = !base || !variantsOf(base, tools.favorites).length;
		if (rollBtn) {
			rollBtn.hidden = none;
			rollBtn.setAttribute('aria-label', trying ? 'Try another variant' : 'Try a variant of this favorite');
			rollBtn.classList.toggle('is-on', !!trying);
		}
		row.hidden = none || !trying;
		if (!base || !trying) return;
		el(row, 'span', 'foolscap-try-name', trying.name);
		const back = button(row, 'foolscap-link foolscap-try-back', `Back to ${favoriteLabel(base)}`, () => {
			useFavorite(tools, base);
			tools.trying = null;
			changed();
			render();
		});
		back.textContent = 'Back';
	};

	/** Saved pens, each with the kind of pen it is, in its ink, beside the line it makes, over its name or its size; the star keeps the pen in hand. Held, one offers its name and its removal. */
	const drawFavs = () => {
		const row = favRow;
		if (!row?.isConnected) return;
		drawTry();
		row.replaceChildren();
		shownFavs = tools.favorites.length;
		// They lie on the popover, not on paper: the ink is shown as it would be on that.
		const dark = host.dark();
		const dpr = win.devicePixelRatio || 1;
		const at = tools.favorites.findIndex((f) => sameFavorite(f, tools));
		tools.favorites.forEach((f, i) => {
			const b = button(row, 'foolscap-fav foolscap-fav-pen', favoriteLabel(f), () => {
				useFavorite(tools, f);
				changed();
				render();
			});
			b.classList.toggle('is-active', i === at);
			const face = el(b, 'span', 'foolscap-fav-face');
			favoriteIcon(face, f, dark);
			const c = el(face, 'canvas');
			sizeCanvas(c, 38, 22, dpr);
			const ctx = c.getContext('2d');
			if (ctx) {
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctx.fillStyle = inkColor(f.color, dark);
				ctx.fill(samplePath(f.pen, f.state, f.state.size, 38, 22, Math.min(7.5, 10.5 / f.state.size)));
			}
			// Its name, or its size: every one has a line under it, so they are all of a height.
			el(b, 'span', 'foolscap-fav-caption', favoriteCaption(f));
		});
		// The star keeps the pen in hand. It is not there for a pen that is kept already (held, a favourite offers its removal), or when there is no room for another.
		if (at >= 0 || tools.favorites.length >= MAX_FAVORITES) return;
		const star = button(row, 'foolscap-fav foolscap-fav-star', 'Keep this pen as a favorite', () => {
			tools.favorites = [...tools.favorites, { pen: tools.pen, color: tools.color, state: { ...tools.pens[tools.pen] } }];
			changed();
			drawFavs();
		});
		host.icon(star, 'star');
		if (!tools.favorites.length) {
			star.classList.add('is-alone');
			el(star, 'span', undefined, 'Keep this pen');
		}
	};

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
		menu = null;
		const state = tools.pens[tools.pen];
		shownPen = tools.pen;
		el(node, 'div', 'foolscap-popover-title', tab === 'pen' ? PENS[tools.pen].name : `${PENS[tools.pen].name} settings`);
		preview = el(node, 'canvas', 'foolscap-preview');

		if (tab === 'pen') {
			favRow = el(node, 'div', 'foolscap-favs');
			tryRow = el(node, 'div', 'foolscap-try');
			// Held and dragged, a favourite goes to another place in the row. Held and let go, it shows what can be done with it.
			reorderable(
				favRow,
				'.foolscap-fav-pen',
				(from, to) => {
					tools.favorites = moved(tools.favorites, from, to);
					changed();
					drawFavs();
				},
				(at, item) => {
					const f = tools.favorites[at];
					if (f) openMenu(f, item);
				},
			);
			heading(node, 'Pen');
			const pens = el(node, 'div', 'foolscap-pens');
			for (const id of PEN_IDS) {
				const b = button(pens, 'foolscap-pen', PENS[id].name, () => pickPen(id));
				b.classList.toggle('is-active', id === tools.pen);
				svgIcon(b, PEN_ICONS[id], 'foolscap-pen-icon');
			}
			rollBtn = button(pens, 'foolscap-pen foolscap-try-roll', 'Try a variant of this favorite', () => {
				if (!tryVariant(tools)) return;
				changed();
				render();
			});
			host.icon(rollBtn, 'dices');
			drawFavs();

			heading(node, 'Size');
			let sizeSlider: SliderHandle | null = null;
			const setSize = (s: number) => {
				tools.pens[tools.pen].size = s;
				drawPreview();
				drawFavs();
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
			const order = orderedInks(tools);
			const inkRow = swatches(
				node,
				order.map((id) => INKS.find((i) => i.id === id) ?? { id, name: id }),
				tools.color,
				(id) => inkColor(id, dark),
				(id) => {
					const wasCustom = shownCustom;
					tools.color = id;
					changed();
					// The "remove" link comes and goes with a colour of your own.
					if (wasCustom !== id.startsWith('#')) render();
					else {
						drawPreview();
						drawFavs();
					}
				},
				(hex) => {
					if (!tools.customInks.includes(hex)) tools.customInks = [...tools.customInks, hex].slice(-MAX_CUSTOM_INKS);
					tools.color = hex;
					changed();
					render();
				},
			);
			// Held and dragged, an ink goes to another place among the inks.
			reorderable(inkRow, '.foolscap-ink:not(.foolscap-ink-add)', (from, to) => {
				tools.inkOrder = moved(order, from, to);
				changed();
				render();
			});
			shownCustom = tools.color.startsWith('#');
			if (tools.customInks.includes(tools.color)) {
				const drop = button(node, 'foolscap-link', null, () => {
					tools.customInks = tools.customInks.filter((c) => c !== tools.color);
					tools.color = INKS[0]?.id ?? tools.color;
					changed();
					render();
				});
				drop.textContent = 'Remove this color';
			}

			// Pens and highlighters within reach over the page: not at all, in a row, or in a ring round a dot.
			heading(node, 'Pens over the page');
			segmented(
				node,
				[
					{ id: 'off', label: 'Off' },
					{ id: 'row', label: 'Row' },
					{ id: 'ring', label: 'Ring' },
				],
				tools.palette ? tools.paletteShape : 'off',
				(id) => {
					tools.palette = id !== 'off';
					if (id !== 'off') tools.paletteShape = id;
					if (id === 'ring') tools.ringOpen = true;
					changed();
				},
			);
			// How much of a circle the ring's pens are spread round: a fan, or all the way.
			slider(node, {
				label: 'Ring spread',
				min: RING_ARC_MIN,
				max: 360,
				step: RING_ARC_STEP,
				value: tools.ringArc,
				format: (v) => (v >= 360 ? 'Whole' : `${v}\u00b0`),
				onInput: (v) => {
					tools.ringArc = v;
					changed();
				},
			});
		} else {
			const info = (key: InfoKey) => ({ icon: (b: HTMLElement) => host.icon(b, 'info'), open: () => surface.showInfo(key) });
			const back = (value: number) => ({ icon: (b: HTMLElement) => host.icon(b, 'rotate-ccw'), value });
			const tune = (key: keyof PenTuning, label: string, min: number, max: number, step: number, format: (v: number) => string) =>
				slider(node, {
					label,
					min,
					max,
					step,
					value: state[key],
					format,
					info: info(key),
					reset: back(PENS[tools.pen].tuning[key]),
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
			const onOff = (label: string, key: 'adaptive' | 'settle') => {
				heading(node, label, info(key));
				segmented(node, [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }], tools[key] ? 'on' : 'off', (id) => {
					tools[key] = id === 'on';
					changed();
				});
			};
			onOff('Ease off with speed', 'adaptive');
			onOff('Smooth without trailing', 'settle');
			heading(node, 'Settling tail', info('tail'));
			segmented(node, [{ id: 'long', label: 'Long' }, { id: 'medium', label: 'Medium' }, { id: 'short', label: 'Short' }], tools.tail, (id) => {
				tools.tail = id;
				changed();
			});
			button(node, 'foolscap-link', null, () => {
				surface.showCompare();
			}).textContent = 'Compare on the last thing written';
			slider(node, {
				label: 'Lead the pen',
				min: 0,
				max: 30,
				step: 2,
				value: tools.lead,
				format: (v) => (v > 0 ? `${v} ms` : 'Off'),
				info: info('lead'),
				reset: back(0),
				onInput: (v) => {
					tools.lead = v;
					changed();
				},
			});
			if ('getPredictedEvents' in PointerEvent.prototype) {
				segmented(
					node,
					[
						{ id: 'own', label: 'Foolscap' },
						{ id: 'device', label: 'Device' },
					],
					tools.leadFrom,
					(id) => {
						tools.leadFrom = id;
						changed();
					},
				);
			}
			if (PENS[tools.pen].aspect <= 0.995) {
				heading(node, 'Nib turns with the pencil', info('turns'));
				segmented(node, [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }], tools.nibTurns ? 'on' : 'off', (id) => {
					tools.nibTurns = id === 'on';
					changed();
				});
			}
			slider(node, {
				label: 'Hover dot size',
				min: 0.5,
				max: 4,
				step: 0.1,
				value: state.dotSize,
				format: pct,
				info: info('dot'),
				reset: back(DOT_SIZE),
				onInput: (v) => {
					tools.pens[tools.pen].dotSize = v;
					changed();
				},
			});
			slider(node, {
				label: 'Hover dot opacity',
				min: 0,
				max: 1,
				step: 0.05,
				value: state.dotOpacity,
				format: pct,
				reset: back(DOT_OPACITY),
				onInput: (v) => {
					tools.pens[tools.pen].dotOpacity = v;
					changed();
				},
			});
			button(node, 'foolscap-link', null, () => {
				surface.showTip();
			}).textContent = 'Tip position (experimental)';
			const reset = button(node, 'foolscap-link', null, () => {
				Object.assign(tools.pens[tools.pen], PENS[tools.pen].tuning, { dotSize: DOT_SIZE, dotOpacity: DOT_OPACITY });
				tools.tip.x = tools.tip.y = tools.tip.lean = 0;
				tools.lead = 0;
				tools.leadFrom = 'own';
				tools.adaptive = false;
				tools.settle = true;
				tools.tail = 'long';
				tools.nibTurns = false;
				changed();
				render();
			});
			reset.textContent = 'Reset all to defaults';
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
		if (tools.pen !== shownPen || tools.color.startsWith('#') !== shownCustom || tools.favorites.length !== shownFavs) render();
		else {
			drawPreview();
			drawFavs();
		}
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
	const row = swatches(node, HIGHLIGHTS, h.erase ? '' : h.color, (id) => inkColor(id, false), (id) => {
		h.color = id;
		h.erase = false;
		changed();
	});
	// After the colours, no colour: the highlighter takes highlighting off where it goes and leaves the writing.
	const off = button(row, 'foolscap-ink foolscap-ink-erase', 'Take highlighting off', () => {
		Array.from(row.children).forEach((c) => c.classList.toggle('is-active', c === off));
		h.erase = true;
		changed();
	});
	host.icon(off, 'eraser');
	off.classList.toggle('is-active', h.erase);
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

export function buildSelectPopover(node: HTMLElement, surface: Surface): () => void {
	const render = () => {
		node.replaceChildren();
		el(node, 'div', 'foolscap-popover-title', 'Lasso');
		el(node, 'div', 'foolscap-note', 'Draw a loop around writing or cards to take hold of them, or tap a single one. Drag what you hold to move it, its corner to resize it, or the arm that stands off it to turn it; two taps on the arm put it back upright. Tap elsewhere to let go.');
		if (surface.canPaste) {
			const paste = button(node, 'foolscap-row', null, () => surface.paste());
			surface.host.icon(paste, 'clipboard-paste');
			el(paste, 'span', undefined, 'Paste');
		}
	};
	render();
	return render;
}

export function buildSpacePopover(node: HTMLElement): () => void {
	el(node, 'div', 'foolscap-popover-title', 'Add or remove space');
	el(node, 'div', 'foolscap-note', 'Put the pen down in a gap and drag down: everything below moves down to make room. Drag up to close a gap instead.');
	el(node, 'div', 'foolscap-note', 'On ruled paper space moves a whole line at a time, so writing stays on its lines. Closing stops where the writing below would meet the writing above; nothing is ever covered. Pull further and the two that would meet are ringed.');
	return () => undefined;
}

const INSERTS: readonly { kind: InsertKind; icon: string; label: string }[] = [
	{ kind: 'link', icon: 'link', label: 'Link to a note' },
	{ kind: 'embed', icon: 'file-text', label: 'Embed a note' },
	{ kind: 'image', icon: 'image', label: 'Image from the vault' },
	{ kind: 'photo', icon: 'camera', label: 'Photo or file' },
	{ kind: 'text', icon: 'type', label: 'Text' },
];

export function buildInsertPopover(node: HTMLElement, surface: Surface): () => void {
	el(node, 'div', 'foolscap-popover-title', 'Insert');
	const mark = button(node, 'foolscap-row', null, () => surface.addBookmark());
	surface.host.icon(mark, 'bookmark');
	el(mark, 'span', undefined, 'Bookmark');
	for (const item of INSERTS) {
		const b = button(node, 'foolscap-row', null, () => void surface.insert(item.kind));
		surface.host.icon(b, item.icon);
		el(b, 'span', undefined, item.label);
	}
	return () => undefined;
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

		heading(node, 'Edge of the page');
		segmented<Edge>(
			node,
			[
				{ id: 'off', label: 'Nothing' },
				{ id: 'line', label: 'Thin line' },
				{ id: 'shadow', label: 'Soft shadow' },
			],
			page.edge,
			(edge) => surface.setPage({ edge }),
		);
	};

	render();
	return () => undefined;
}

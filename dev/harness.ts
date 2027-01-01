// Dev harness: the notebook surface with a stand-in host, for working on the pen and
// the page in any browser. Also the rig the engine checks drive (scripts/check-engine.mjs).
//
// Query: ?dark=1  ?hud=1  ?mobile=1  ?layout=pages  ?paper=white|yellow|gray|black  ?ruling=…

import { readMarkdown, writeMarkdown, NEW_HEAD } from '../src/model/markdown';
import { emptyNotebook, DEFAULT_PAGE, normalizePage, parse, serialize, type Notebook } from '../src/model/notebook';
import { exportPdf, exportPng, sheetForReading } from '../src/export/export';
import { lookOf } from '../src/paper/paper';
import { defaultTools, type Clip, type SurfaceHost, type ToolbarPlace } from '../src/view/host';
import { renderStatic } from '../src/view/static';
import { Surface } from '../src/view/surface';

const ICONS: Record<string, string[]> = {
	eraser: ['m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9'],
	'undo-2': ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
	'redo-2': ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
	pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4'],
	'sliders-horizontal': ['M21 4h-7', 'M10 4H3', 'M21 12h-9', 'M8 12H3', 'M21 20h-5', 'M12 20H3', 'M14 2v4', 'M8 10v4', 'M16 18v4'],
	highlighter: ['m9 11-6 6v3h9l3-3', 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4'],
	map: ['M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z', 'M9 3v15', 'M15 6v15'],
	'zoom-out': ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.3-4.3', 'M8 11h6'],
	'zoom-in': ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.3-4.3', 'M11 8v6', 'M8 11h6'],
	info: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'M12 16v-4', 'M12 8h.01'],
	lasso: ['M7 22a5 5 0 0 1-2-4', 'M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1', 'M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
	'move-vertical': ['M12 2v20', 'm8 18 4 4 4-4', 'm8 6 4-4 4 4'],
	plus: ['M5 12h14', 'M12 5v14'],
	x: ['M18 6 6 18', 'm6 6 12 12'],
	check: ['M20 6 9 17l-5-5'],
	maximize: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
	minimize: ['M8 3v3a2 2 0 0 1-2 2H3', 'M21 8h-3a2 2 0 0 1-2-2V3', 'M3 16h3a2 2 0 0 1 2 2v3', 'M16 21v-3a2 2 0 0 1 2-2h3'],
	copy: ['M8 8h12v12H8z', 'M4 16V4h12'],
	files: ['M9 2h8l4 4v12H9z', 'M5 6v16h12'],
	'refresh-cw': ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
	'trash-2': ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
	'clipboard-paste': ['M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2', 'M9 2h6v4H9z'],
	star: ['M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z'],
	'star-off': ['M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z', 'M2 2l20 20'],
	'rotate-ccw': ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
	link: ['M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7', 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
	'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z', 'M14 2v5h6', 'M8 13h8', 'M8 17h8'],
	image: ['M3 3h18v18H3z', 'm21 15-5-5L5 21', 'M9 9h.01'],
	camera: ['M3 7h4l2-3h6l2 3h4v13H3z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
	type: ['M4 7V4h16v3', 'M9 20h6', 'M12 4v16'],
	'rotate-cw': ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
	'link-2': ['M9 17H7A5 5 0 0 1 7 7h2', 'M15 7h2a5 5 0 1 1 0 10h-2', 'M8 12h8'],
	bookmark: ['m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z'],
	'eye-off': ['M9.9 5.1A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.7 2.7', 'M6.6 6.6A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.4-1.6', 'm2 2 20 20', 'M14.1 14.1a3 3 0 0 1-4.2-4.2'],
	palette: ['M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z', 'M13.5 6.5h.01', 'M17.5 10.5h.01', 'M6.5 12.5h.01', 'M8.5 7.5h.01'],
	dices: ['M4 10h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'm17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6', 'M6 18h.01', 'M10 14h.01', 'M15 6h.01', 'M18 9h.01'],
	'notepad-text': ['M8 2v4', 'M12 2v4', 'M16 2v4', 'M6 4h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M8 10h6', 'M8 14h8', 'M8 18h5'],
};

function icon(el: HTMLElement, name: string): void {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', '2');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');
	for (const d of ICONS[name] ?? []) {
		const p = document.createElementNS(ns, 'path');
		p.setAttribute('d', d);
		svg.appendChild(p);
	}
	el.appendChild(svg);
}

const q = new URLSearchParams(location.search);
document.body.classList.toggle('theme-dark', q.get('dark') === '1');
// ?mobile=1 adds the kind of button and icon rules Obsidian's mobile app and themes carry,
// to check that none of them can reshape the notebook's controls.
document.body.classList.toggle('is-mobile', q.get('mobile') === '1');

const page = normalizePage({ ...DEFAULT_PAGE, layout: q.get('layout'), paper: q.get('paper'), ruling: q.get('ruling'), edge: q.get('edge') });
const tools = defaultTools();
let saves = 0;
const opened: string[] = [];
let clip: Clip | null = null;
let nextInsert: string | null = null;
/** What the settings would say of zooming: ?pinch=1 and ?keep=1, or set from a check. */
const zooms = { pinch: q.get('pinch') === '1', keep: q.get('keep') === '1' };
const wholeWidths: Record<string, number> = {};
let alerting = false;
const alerts: string[] = [];
const extracted: Notebook[] = [];
const rests: number[] = [];
let nextEdit: string | null = null;

/** A stand-in for the app's Markdown renderer: links, image embeds and plain words. */
function renderCard(el: HTMLElement, md: string): () => void {
	// A drawing moved out of the notebook: shown as the app shows it, ink alone.
	const drawing = /^!\[\[Drawing (\d+)\]\]$/.exec(md.trim());
	const moved = drawing ? extracted[Number(drawing[1]) - 1] : undefined;
	if (moved) {
		const box = document.createElement('div');
		box.className = 'internal-embed foolscap-drawing';
		box.setAttribute('src', `Drawing ${drawing?.[1] ?? ''}`);
		el.append(box);
		const dispose = renderStatic(box, moved, { look: lookOf('yellow'), bare: true, renderCard });
		return () => {
			dispose();
			el.replaceChildren();
		};
	}
	for (const para of md.split('\n')) {
		const p = document.createElement('p');
		let rest = para;
		for (;;) {
			const m = /(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(rest);
			if (!m) break;
			p.append(rest.slice(0, m.index));
			const target = m[2] ?? '';
			if (m[1] && /\.pdf#page=\d+$/i.test(target)) {
				// A page of a PDF as the app makes one: a box of the page's shape with a canvas in it, not an img.
				const box = document.createElement('div');
				box.className = 'foolscap-pdf-page';
				box.setAttribute('alt', 'pdf page');
				box.setAttribute('data-ready', '');
				box.style.aspectRatio = '8.5 / 11';
				const c = document.createElement('canvas');
				c.width = 170;
				c.height = 220;
				const ctx = c.getContext('2d');
				if (ctx) {
					ctx.fillStyle = '#fff';
					ctx.fillRect(0, 0, 170, 220);
					ctx.fillStyle = '#333';
					for (let y = 20; y < 200; y += 14) ctx.fillRect(16, y, 138, 2);
				}
				box.append(c);
				el.append(box);
				return () => el.replaceChildren();
			} else if (m[1] && /\.(png|jpe?g)$/i.test(target)) {
				const img = document.createElement('img');
				const c = document.createElement('canvas');
				c.width = 240;
				c.height = 150;
				const ctx = c.getContext('2d');
				if (ctx) {
					ctx.fillStyle = '#7fb4d8';
					ctx.fillRect(0, 0, 240, 150);
					ctx.fillStyle = '#f4d35e';
					ctx.fillRect(40, 30, 90, 70);
				}
				img.src = c.toDataURL();
				p.append(img);
			} else if (m[1]) {
				const e = document.createElement('div');
				e.className = 'internal-embed markdown-embed';
				e.setAttribute('src', target);
				e.textContent = `Embedded: ${target}`;
				p.append(e);
			} else {
				const a = document.createElement('a');
				a.className = 'internal-link';
				a.dataset.href = target;
				a.textContent = m[3] ?? target;
				p.append(a);
			}
			rest = rest.slice(m.index + m[0].length);
		}
		p.append(rest);
		el.append(p);
	}
	return () => el.replaceChildren();
}

const host: SurfaceHost = {
	tools,
	toolsChanged: () => surface.refreshTools(),
	changed: () => saves++,
	icon,
	dark: () => document.body.classList.contains('theme-dark'),
	diagnostics: () => q.get('hud') === '1',
	saveDefaultPage: () => undefined,
	renderCard,
	openLink: (href) => void opened.push(href),
	insert: (kind) => Promise.resolve(nextInsert ?? { link: '[[Target note]]', embed: '![[Other note]]', image: '![[pic.png]]', photo: '![[photo.jpg]]', text: 'Some words on a card' }[kind]),
	editCard: (md) => Promise.resolve(nextEdit ?? `${md} (edited)`),
	get clip() {
		return clip;
	},
	set clip(c) {
		clip = c;
	},
	toolbar: () => ({ place: (document.body.classList.contains('foolscap-full') && q.get('toolbar') === 'header' ? (q.get('toolbarFull') ?? 'left') : (q.get('toolbar') ?? 'left')) as ToolbarPlace, slot: document.getElementById('slot') }),
	fade: () => Number(q.get('fade') ?? 100) / 100,
	// A check sets `window.tapDim`.
	tapDim: () => (window as { tapDim?: 'off' | 'double' | 'triple' }).tapDim ?? 'off',
	moveToolbar: (side) => q.set(q.get('toolbar') === 'header' ? 'toolbarFull' : 'toolbar', side),
	alert: () => (alerting ? { label: 'This notebook is getting large', open: () => void alerts.push('opened') } : null),
	extract: (nb) => {
		extracted.push(nb);
		return Promise.resolve(`![[Drawing ${extracted.length}]]`);
	},
	scrolled: () => void rests.push(surface.scrollY),
	dim: () => q.get('dim') === '1',
	// Both off unless asked for, so the older checks see the page as it was.
	zoom: () => ({ pinch: zooms.pinch, keep: zooms.keep }),
	wholeWidth: { get: (turn) => wholeWidths[turn] ?? 0, set: (turn, px) => void (wholeWidths[turn] = px) },
	corner: () => Number(q.get('corner') ?? 0),
	bookmarkLink: (id) => `[[Harness#^${id}]]`,
	full: {
		on: () => document.body.classList.contains('foolscap-full'),
		set: (on) => {
			document.body.classList.toggle('foolscap-full', on);
			surface.refreshTools();
		},
	},
};

const app = document.getElementById('app');
if (!app) throw new Error('no #app');
const head = document.getElementById('head');
if (head && q.get('toolbar') === 'header') {
	head.style.display = 'flex';
	app.style.height = 'calc(100vh - 44px)';
}
const surface = new Surface(app, host);
surface.load(emptyNotebook(page));

// ---- a pen the page is told about, instead of one it hears ----
//
// A browser on an iPad rounds a pencil's position to a device pixel before a page sees it.
// A native shell around this page (a web view with its own touch handling on top) can read
// the pencil exactly and say so here. The samples go to the surface as plain objects shaped
// like pointer events, not as real ones: a synthetic PointerEvent's coordinates may be
// rounded on the way through the browser, and plain numbers are not.

interface Hold {
	/** Altitude and azimuth, radians, as pointer events give them */
	up?: number;
	round?: number;
	/** Barrel roll, degrees */
	roll?: number;
	/** Round every position to half a css pixel first, as Safari does */
	rounded?: boolean;
}

type Inner = {
	fineness: Map<string, unknown>;
	gesture: { pointerId: number } | null;
	onDown(e: unknown): void;
	onMove(e: unknown): void;
	onUp(e: unknown): void;
	moved(g: unknown, e: unknown): void;
};

const PEN_ID = 9001;
/** What to add to the shell's clock to get this page's */
let clockSkew: number | null = null;
let wasRounded = false;

/**
 * @param kind 'hover' (pencil above the glass), 'down', 'move', 'up' or 'cancel'
 * @param flat the samples since the last call, oldest first: x, y in css px of this page's viewport, force 0–1, time in ms on any steady clock
 */
function pen(kind: 'hover' | 'down' | 'move' | 'up' | 'cancel', flat: number[], hold: Hold = {}): void {
	const inner = surface as unknown as Inner;
	const n = Math.floor(flat.length / 4);
	if (!n) return;
	if (clockSkew === null) clockSkew = performance.now() - (flat[n * 4 - 1] as number);
	// The surface learns how finely a pen reports from what it sees, once. Changing the answer under it means it must look again.
	if (!!hold.rounded !== wasRounded && !inner.gesture) {
		wasRounded = !!hold.rounded;
		inner.fineness.clear();
	}
	const skew = clockSkew;
	const snap = (v: number) => (hold.rounded ? Math.round(v * 2) / 2 : v);
	const type = kind === 'down' ? 'pointerdown' : kind === 'up' ? 'pointerup' : kind === 'cancel' ? 'pointercancel' : 'pointermove';
	const make = (i: number, more: object) => {
		const x = snap(flat[i * 4] as number);
		const y = snap(flat[i * 4 + 1] as number);
		return {
			type,
			pointerId: PEN_ID,
			pointerType: 'pen',
			isPrimary: true,
			button: 0,
			buttons: kind === 'hover' || kind === 'up' || kind === 'cancel' ? 0 : 1,
			clientX: x,
			clientY: y,
			pressure: kind === 'hover' ? 0 : (flat[i * 4 + 2] as number),
			timeStamp: (flat[i * 4 + 3] as number) + skew,
			width: 1,
			height: 1,
			tiltX: 0,
			tiltY: 0,
			twist: hold.roll ?? 0,
			altitudeAngle: hold.up,
			azimuthAngle: hold.round,
			ctrlKey: false,
			metaKey: false,
			target: document.elementFromPoint(x, y),
			preventDefault: () => undefined,
			...more,
		};
	};
	const samples = Array.from({ length: n }, (_, i) => make(i, {}));
	const last = make(n - 1, { getCoalescedEvents: () => samples });
	if (kind === 'down') {
		inner.onDown(make(0, {}));
		if (n > 1 && inner.gesture) inner.moved(inner.gesture, make(n - 1, { getCoalescedEvents: () => samples.slice(1) }));
	} else if (kind === 'up' || kind === 'cancel') {
		if (inner.gesture && kind === 'up') inner.moved(inner.gesture, last);
		inner.onUp(last);
	} else if (inner.gesture?.pointerId === PEN_ID) {
		inner.moved(inner.gesture, last);
	} else if (kind === 'hover') {
		inner.onMove(last);
	}
}

Object.assign(window, {
	zooms,
	wholeWidths,
	foolscap: {
		surface,
		pen,
		host,
		tools,
		saves: () => saves,
		serialize: () => serialize(surface.notebook),
		markdown: () => writeMarkdown(surface.notebook, NEW_HEAD),
		loadMarkdown: (text: string) => surface.load(readMarkdown(text, DEFAULT_PAGE).notebook),
		opened,
		alerts,
		extracted,
		rests,
		alerting: (on: boolean) => {
			alerting = on;
			surface.refreshTools();
		},
		next: (insert: string | null, edit: string | null) => {
			nextInsert = insert;
			nextEdit = edit;
		},
		embed: (el: HTMLElement) => renderStatic(el, surface.notebook, { look: lookOf('yellow'), renderCard }),
		png: () => exportPng(surface.notebook, { doc: document, image: () => Promise.resolve(null) }),
		pdf: () => exportPdf(surface.notebook, { doc: document, image: () => Promise.resolve(null) }),
		reading: (sheet: number) => sheetForReading(document, surface.notebook, sheet),
		load: (text: string) => surface.load(parse(text, DEFAULT_PAGE)),
		theme: (dark: boolean) => {
			document.body.classList.toggle('theme-dark', dark);
			surface.themeChanged();
		},
	},
});

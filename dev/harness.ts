// Dev harness: the notebook surface with a stand-in host, for working on the pen and
// the page in any browser. Also the rig the engine checks drive (scripts/check-engine.mjs).
//
// Query: ?dark=1  ?hud=1  ?mobile=1  ?layout=pages  ?paper=white|yellow|gray|black  ?ruling=…

import { emptyNotebook, DEFAULT_PAGE, normalizePage, parse, serialize } from '../src/model/notebook';
import { defaultTools, type SurfaceHost } from '../src/view/host';
import { Surface } from '../src/view/surface';

const ICONS: Record<string, string[]> = {
	eraser: ['m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9'],
	'undo-2': ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
	'redo-2': ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
	pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4'],
	'sliders-horizontal': ['M21 4h-7', 'M10 4H3', 'M21 12h-9', 'M8 12H3', 'M21 20h-5', 'M12 20H3', 'M14 2v4', 'M8 10v4', 'M16 18v4'],
	highlighter: ['m9 11-6 6v3h9l3-3', 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4'],
	map: ['M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z', 'M9 3v15', 'M15 6v15'],
	'zoom-in': ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.3-4.3', 'M11 8v6', 'M8 11h6'],
	info: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'M12 16v-4', 'M12 8h.01'],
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

const page = normalizePage({ ...DEFAULT_PAGE, layout: q.get('layout'), paper: q.get('paper'), ruling: q.get('ruling') });
const tools = defaultTools();
let saves = 0;

const host: SurfaceHost = {
	tools,
	toolsChanged: () => surface.refreshTools(),
	changed: () => saves++,
	icon,
	dark: () => document.body.classList.contains('theme-dark'),
	diagnostics: () => q.get('hud') === '1',
	saveDefaultPage: () => undefined,
};

const app = document.getElementById('app');
if (!app) throw new Error('no #app');
const surface = new Surface(app, host);
surface.load(emptyNotebook(page));

Object.assign(window, {
	foolscap: {
		surface,
		host,
		tools,
		saves: () => saves,
		serialize: () => serialize(surface.notebook),
		load: (text: string) => surface.load(parse(text, DEFAULT_PAGE)),
		theme: (dark: boolean) => {
			document.body.classList.toggle('theme-dark', dark);
			surface.themeChanged();
		},
	},
});

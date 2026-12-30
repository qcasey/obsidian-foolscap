// Turning what the lasso holds by its arm, bookmarks at the edge of the page, the button that
// dims the screen, and where Insert sits in the toolbar (after the space tool). Leaves two pictures in the temp folder:
// the ink while it is being turned (the old ink, turned as a picture) and after (drawn afresh
// from the turned points). They should look alike; if the nib turned the wrong way they would not.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const { browser, page } = await open('?dim=1');
const out = {};

Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
	const labels = [...document.querySelectorAll('.foolscap-toolbar .foolscap-tool')].filter((b) => !b.hidden).map((b) => b.getAttribute('aria-label'));
	o.insertAfterSpace = labels[labels.indexOf('Add or remove space') + 1] === 'Insert';
	o.dimButtonShown = labels.includes('Dim the screen');
	// a broad nib, so that which way it turns can be seen
	F.tools.pen = 'calligraphy'; F.tools.pens.calligraphy.size = 1.6; F.host.toolsChanged();
	await I.play([I.pen(I.gen.arches(60, 120, 6, 8, 10)), I.pen(I.gen.line(60, 126, 110, 126))]);
	o.nibBefore = S.notebook.strokes[0].angle;
	window.before = S.notebook.strokes.map((s) => s.pts.slice());
	F.tools.tool = 'select'; F.host.toolsChanged();
	await I.play([I.pen([...I.gen.line(50, 100, 120, 100), ...I.gen.line(120, 100, 120, 135), ...I.gen.line(120, 135, 50, 135), ...I.gen.line(50, 135, 50, 100)])]);
	o.held = S.sel ? S.sel.strokes.length : 0; // want 2
	const arm = document.querySelector('.foolscap-selection-arm');
	o.armShown = !!arm && !arm.hidden && getComputedStyle(arm).display !== 'none';
	o.armAbove = S.armAt(S.sel).y < S.sel.box.minY;
	// take the arm and bring it 37 degrees clockwise round the middle; hold it there
	const L = S.layout; const b = S.sel.box; const a = S.armAt(S.sel);
	const cx = (b.minX + b.maxX) / 2; const cy = (b.minY + b.maxY) / 2; const r = cy - a.y;
	const col = document.querySelector('.foolscap-column').getBoundingClientRect();
	const sc = document.querySelector('.foolscap-scroller');
	window.fire = (type, x, y, more = {}) => {
		const e = new PointerEvent(type, { pointerId: 91, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, pressure: type === 'pointerup' ? 0 : 0.3, buttons: type === 'pointerup' ? 0 : 1, clientX: col.left + x * L.sx, clientY: col.top + L.toCss(y), ...more });
		(type === 'pointerdown' ? document.elementFromPoint(e.clientX, e.clientY) ?? sc : sc).dispatchEvent(e);
	};
	const move = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
	fire('pointerdown', a.x, a.y);
	const turn = (37 * Math.PI) / 180;
	for (let i = 1; i <= 10; i++) { const t = (turn * i) / 10 - Math.PI / 2; fire(move, cx + r * Math.cos(t), cy + r * Math.sin(t)); }
	window.end = [cx + r * Math.cos(turn - Math.PI / 2), cy + r * Math.sin(turn - Math.PI / 2)];
	o.turningDeg = +((S.gesture.aux.turn * 180) / Math.PI).toFixed(1); // want 37
	// the frame and buttons are not ink: out of the pictures
	const st = document.createElement('style'); st.id = 'bare'; st.textContent = '.foolscap-selection,.foolscap-actions,.foolscap-toolbar{visibility:hidden}'; document.head.append(st);
	const f = document.querySelector('.foolscap-float').getBoundingClientRect();
	o.clip = { x: Math.max(0, f.left - 60), y: Math.max(0, f.top - 80), width: f.width + 120, height: f.height + 160 };
	return o;
}));
const clip = out.clip; delete out.clip;
const during = await page.screenshot({ clip });
await page.evaluate(() => { window.fire('pointerup', ...window.end); });
await page.waitForTimeout(100);
const after = await page.screenshot({ clip });
const dir = tmpdir();
const { writeFileSync } = await import('node:fs');
writeFileSync(join(dir, 'foolscap-turning.png'), during);
writeFileSync(join(dir, 'foolscap-turned.png'), after);
out.pictures = [join(dir, 'foolscap-turning.png'), join(dir, 'foolscap-turned.png')];

// how unlike the two pictures are, counted in the page
out.inkAlike = await page.evaluate(async ([a, b]) => {
	const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + src; });
	const px = async (src) => { const i = await load(src); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
	const [p, q] = [await px(a), await px(b)];
	// ink is far darker than paper: count what is ink in one picture and paper in the other
	const paper = p[1]; let ink = 0; let odd = 0;
	for (let i = 0; i < p.length; i += 4) { const x = paper - p[i + 1] > 90; const y = paper - q[i + 1] > 90; if (x || y) ink++; if (x !== y && Math.abs(p[i + 1] - q[i + 1]) > 120) odd++; }
	return { inkPx: ink, plainlyDifferentPx: odd };
}, [during.toString('base64'), after.toString('base64')]);

Object.assign(out, await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const o = {};
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	document.getElementById('bare').remove();
	o.nibAfter = S.notebook.strokes[0].angle; // want the nib's angle less 37
	o.strokes = S.notebook.strokes.length; // want 2
	o.stillHeld = S.sel ? S.sel.strokes.length : 0;
	o.frameUpright = document.querySelector('.foolscap-selection').style.transform === '';
	const same = () => S.notebook.strokes.every((s, i) => s.pts.length === window.before[i].length && s.pts.every((v, k) => v === window.before[i][k]));
	o.changed = !same();
	S.undo();
	o.undoneExactly = same();
	o.nibUndone = S.notebook.strokes[0].angle;
	S.redo();
	o.redone = !same();

	// ---- bookmarks ----
	const L = S.layout; const sc = document.querySelector('.foolscap-scroller');
	const col = () => document.querySelector('.foolscap-column').getBoundingClientRect();
	document.querySelector('.foolscap-tool[aria-label="Insert"]').click();
	[...document.querySelectorAll('.foolscap-popover .foolscap-row')].find((r) => r.textContent === 'Bookmark').click();
	await frame();
	const marks = () => S.notebook.bookmarks;
	const tab = () => document.querySelector('.foolscap-bookmark');
	o.bookmarks = marks().length; // want 1
	o.popoverClosed = !document.querySelector('.foolscap-popover');
	document.querySelector('.foolscap-tool[aria-label="Insert"]').click();
	o.insertHasNoDescriptions = document.querySelectorAll('.foolscap-popover .foolscap-note').length === 0;
	document.querySelector('.foolscap-tool[aria-label="Insert"]').click();
	o.named = marks()[0].id; // want mark-1
	o.tabAtLeftEdge = Math.round(tab().getBoundingClientRect().left - col().left) === 0;
	const y0 = marks()[0].y;
	const bar = document.querySelector('.foolscap-toolbar').getBoundingClientRect();
	o.tabShowsPastToolbarPx = Math.round(document.querySelector('.foolscap-bookmark-tab').getBoundingClientRect().right - bar.right); // want about 26
	o.tabOnItsLine = Math.abs(tab().getBoundingClientRect().top + tab().getBoundingClientRect().height / 2 - (col().top + L.toCss(y0))) < 1;
	// by its point: with the toolbar floating at the left, the rest of the tab is under the bar
	const drag = (type, id, dy) => {
		const r = tab().getBoundingClientRect(); const y = r.top + r.height / 2; const x = r.width - 8;
		const ev = (t, yy) => new PointerEvent(t, { pointerId: id, pointerType: type, isPrimary: true, bubbles: true, cancelable: true, width: 20, height: 20, pressure: 0.3, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: r.left + x, clientY: yy });
		const at = document.elementFromPoint(r.left + x, y);
		at.dispatchEvent(ev('pointerdown', y));
		const live = S.gesture !== null; // the page took it: the pen is writing
		const to = live ? sc : tab();
		for (let i = 1; i <= 8; i++) to.dispatchEvent(ev(live && 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', y + (dy * i) / 8));
		to.dispatchEvent(ev('pointerup', y + dy));
	};
	await wait(450); // a finger straight after the pen is taken for a resting hand
	drag('touch', 61, 120);
	o.fingerDraggedMm = +(marks()[0].y - y0).toFixed(1);
	o.wantMm = +(120 / L.sy).toFixed(1);
	S.undo();
	o.dragUndone = marks()[0].y === y0;
	S.redo();
	// the pen, with a pen in hand, writes straight over it
	F.tools.tool = 'pen'; F.host.toolsChanged();
	const n = S.notebook.strokes.length; const y1 = marks()[0].y;
	drag('pen', 62, 60);
	o.penWroteOver = S.notebook.strokes.length === n + 1 && marks()[0].y === y1;
	// and with the lasso in hand, moves it
	F.tools.tool = 'select'; F.host.toolsChanged();
	drag('pen', 63, -40);
	o.lassoPenDraggedMm = +(marks()[0].y - y1).toFixed(1);
	o.wantMm2 = +(-40 / L.sy).toFixed(1);
	// room opened above it carries it down
	F.tools.tool = 'space'; F.host.toolsChanged();
	const y2 = marks()[0].y;
	await I.play([I.pen(I.gen.line(150, y2 - 20, 150, y2 - 20 + 21))]);
	o.spaceCarriedMm = +(marks()[0].y - y2).toFixed(1); // want 21: three lines of 7
	S.undo();
	o.spaceUndone = marks()[0].y === y2;
	// in the note, and back
	const md = F.markdown();
	F.loadMarkdown(md);
	await frame();
	o.keptInNote = marks().length === 1 && marks()[0].y === y2 && document.querySelectorAll('.foolscap-bookmark').length === 1;
	// in the overview: a red line right across at its height
	F.tools.overview = true; F.host.toolsChanged();
	await wait(120);
	const cv = document.querySelector('.foolscap-overview canvas'); const ctx = cv.getContext('2d');
	const row = Math.round(marks()[0].y * (cv.clientWidth / 210) * devicePixelRatio);
	const px = ctx.getImageData(cv.width - 4, row, 1, 1).data;
	o.overviewLine = px[0] > 200 && px[1] < 110 && px[2] < 110;
	const off = ctx.getImageData(cv.width - 4, row + 12 * devicePixelRatio, 1, 1).data;
	o.overviewElsewhereNotRed = !(off[0] > 200 && off[1] < 110);
	F.tools.overview = false; F.tools.tool = 'pen'; F.host.toolsChanged();
	// a tap offers to remove it
	await wait(450);
	drag('touch', 64, 0);
	o.tapOpens = tab().classList.contains('is-open');
	// its buttons: a colour, a link, Remove
	const press = (label) => document.querySelector(`.foolscap-bookmark [aria-label="${label}"]`).click();
	press('Blue');
	await frame();
	o.turnedBlue = marks()[0].color === 'blue' && getComputedStyle(document.querySelector('.foolscap-bookmark-tab')).backgroundColor === 'rgb(62, 123, 250)';
	o.blueInNote = F.markdown() !== md;
	S.undo();
	o.colourUndone = marks()[0].color === 'red';
	S.redo();
	o.nextIsBlue = F.tools.bookmark === 'blue';
	let copied = null;
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { copied = t; return Promise.resolve(); } } });
	press('Copy a link to this bookmark');
	await frame();
	o.linkCopied = copied; // want [[Harness#^mark-1]]
	// a name of its own: asked for, tidied, shown, used by the link, and undone
	o.nameShown = document.querySelector('.foolscap-bookmark-name span').textContent; // want ^mark-1
	// it is named in a bar at the top of the page; with a keyboard over the lower part of the screen the bookmark is brought above it
	const tabY = () => document.querySelector('.foolscap-bookmark').getBoundingClientRect().top + 18;
	const real = window.visualViewport;
	const kb = new EventTarget(); kb.offsetTop = 0; kb.height = window.innerHeight; kb.width = window.innerWidth;
	Object.defineProperty(window, 'visualViewport', { configurable: true, value: kb });
	sc.scrollTop += tabY() - (window.innerHeight - 60); await frame();
	o.tabLowBefore = tabY() > 500;
	press('Rename this bookmark');
	await frame();
	const nbar = document.querySelector('.foolscap-naming'); const input = nbar.querySelector('input');
	o.barAtTop = nbar.getBoundingClientRect().top - document.querySelector('.foolscap-root').getBoundingClientRect().top < 20;
	o.fieldFocused = document.activeElement === input;
	o.fieldEmptyForGivenName = input.value === ''; // mark-1 says nothing, so there is nothing to edit
	o.menuPutAway = !document.querySelector('.foolscap-bookmark.is-open');
	kb.height = 400; kb.dispatchEvent(new Event('resize')); await frame();
	o.tabAboveKeyboard = tabY() < 400 - 20 && tabY() > nbar.getBoundingClientRect().bottom;
	// what the name does to links is behind the info button
	const help = nbar.querySelector('.foolscap-naming-help');
	o.helpHiddenAtFirst = getComputedStyle(help).display === 'none';
	nbar.querySelector('[aria-label="More about bookmark names"]').click();
	o.helpShown = getComputedStyle(help).display !== 'none' && /old name/.test(help.textContent);
	// the tab shows the name as it is typed
	const label = () => { const l = document.querySelector('.foolscap-bookmark-label'); return getComputedStyle(l).display === 'none' ? null : l.textContent; };
	o.noLabelForGivenName = label(); // want null
	const type = (text) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); };
	type('Chapter 2');
	o.labelWhileTyping = label(); // want Chapter 2
	o.notRenamedYet = marks()[0].id === 'mark-1';
	// a press on the page leaves the name as it was
	sc.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, pointerType: 'mouse', bubbles: true, clientX: 600, clientY: 300 }));
	sc.dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'mouse', bubbles: true, clientX: 600, clientY: 300 }));
	o.pressElsewhereCancels = !document.querySelector('.foolscap-naming') && marks()[0].id === 'mark-1' && label() === null;
	// Enter takes it
	const rename = async (text, key = 'Enter') => {
		const node = document.querySelector('.foolscap-bookmark');
		if (!node.classList.contains('is-open')) { const tab = node.querySelector('.foolscap-bookmark-tab').getBoundingClientRect(); const at = { pointerId: 78, pointerType: 'mouse', isPrimary: true, button: 0, bubbles: true, cancelable: true, clientX: tab.left + 8, clientY: tab.top + 8 }; node.dispatchEvent(new PointerEvent('pointerdown', at)); node.dispatchEvent(new PointerEvent('pointerup', at)); }
		press('Rename this bookmark'); await frame();
		const field = document.querySelector('.foolscap-naming input');
		field.value = text; field.dispatchEvent(new Event('input', { bubbles: true }));
		field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		await wait(30);
	};
	await rename('Chapter 2');
	o.renamed = marks()[0].id; // want Chapter-2
	o.barGone = !document.querySelector('.foolscap-naming');
	o.labelOnTab = label(); // want Chapter 2
	const ntab = document.querySelector('.foolscap-bookmark-tab');
	o.tabGrewForName = ntab.getBoundingClientRect().width > 60;
	o.labelFont = getComputedStyle(document.querySelector('.foolscap-bookmark-label')).fontFamily.split(',')[0];
	o.newNameShown = document.querySelector('.foolscap-bookmark-name span').textContent === '^Chapter-2';
	o.oldNameGone = !S.showBookmark('mark-1') && S.showBookmark('chapter-2');
	// its own name is offered for editing; Escape leaves it
	await rename('Something else', 'Escape');
	o.escapeLeavesIt = marks()[0].id === 'Chapter-2' && label() === 'Chapter 2' && !document.querySelector('.foolscap-naming');
	// a name with nothing in it that a link can use leaves the bookmark as it was
	await rename('!!!');
	o.emptyNameLeftAlone = marks()[0].id === 'Chapter-2' && !document.querySelector('.foolscap-naming');
	S.undo();
	o.renameUndone = marks()[0].id === 'mark-1' && label() === null;
	Object.defineProperty(window, 'visualViewport', { configurable: true, value: real });
	// a link leads to it: from far away the page comes to it
	sc.scrollTop = 3000; await frame();
	o.linkFinds = S.showBookmark('mark-1');
	await frame();
	const tr = tab().getBoundingClientRect(); const vr = sc.getBoundingClientRect();
	o.broughtIntoView = tr.top > vr.top && tr.bottom < vr.bottom && tab().classList.contains('is-found');
	o.noSuchBookmark = S.showBookmark('mark-99');
	await wait(450);
	drag('touch', 65, 0);
	press('Remove bookmark');
	await frame();
	o.removed = marks().length === 0 && !tab();
	S.undo();
	o.removalUndone = marks().length === 1 && !!tab() && marks()[0].id === 'mark-1';
	// removed for good, the next one does not take its name
	S.redo();
	document.querySelector('.foolscap-tool[aria-label="Insert"]').click();
	[...document.querySelectorAll('.foolscap-popover .foolscap-row')].find((r) => r.textContent === 'Bookmark').click();
	await frame();
	o.nextNameIsNew = marks().length === 1 ? marks()[0].id : null; // want mark-2
	F.loadMarkdown(F.markdown());
	o.countKeptInNote = S.notebook.marked; // want 2

	// ---- dimming ----
	const strokes = S.notebook.strokes.length;
	document.querySelector('.foolscap-tool[aria-label="Dim the screen"]').click();
	const dim = document.querySelector('body > .foolscap-dim');
	const r = dim?.getBoundingClientRect();
	o.dimCoversWindow = !!r && r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight;
	o.dimOnTop = document.elementFromPoint(innerWidth / 2, innerHeight / 2) === dim || dim.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2));
	const at = document.elementFromPoint(600, 400);
	at.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 70, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, pressure: 0.3, buttons: 1, clientX: 600, clientY: 400 }));
	o.staysDimWhilePressed = !!document.querySelector('.foolscap-dim');
	at.dispatchEvent(new PointerEvent('pointerup', { pointerId: 70, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: 600, clientY: 400 }));
	o.tapLiftsIt = !document.querySelector('.foolscap-dim') && !S.dimmed;
	o.tapWroteNothing = S.notebook.strokes.length === strokes && S.gesture === null;
	return o;
}));
console.log(JSON.stringify(out, null, 1));
await browser.close();

// Without the setting there is no button.
const plain = await open('');
console.log(JSON.stringify({ dimButtonHiddenByDefault: await plain.page.evaluate(() => document.querySelector('.foolscap-tool[aria-label="Dim the screen"]').hidden) }));
await plain.browser.close();

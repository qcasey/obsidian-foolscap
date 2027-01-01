// The highlighter set to take highlighting off (the eraser after its colours): it takes the
// highlighting it goes over and leaves the writing under it, as wide as the highlighter, and a
// colour picked again highlights as before. Leaves a picture.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './lib.mjs';

const { browser, page } = await open();
const out = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const I = window.ink; const T = F.tools; const o = {};
	const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	const count = () => ({ ink: S.notebook.strokes.filter((s) => !s.hl).length, hl: S.notebook.strokes.filter((s) => s.hl).length });
	const span = (hl) => S.notebook.strokes.filter((s) => !!s.hl === hl).map((s) => [Math.round(s.box.minX), Math.round(s.box.maxX)]);
	// A line of writing with a highlight right along it.
	await I.play([I.pen(I.gen.loops(40, 60, 18, 5, 8))]);
	T.tool = 'highlighter'; T.highlighter.size = 8; F.host.toolsChanged();
	await I.play([I.pen(I.gen.line(36, 57, 140, 57, 60))]);
	o.before = count(); // 1 ink, 1 hl
	// The eraser after the colours in the highlighter's popover.
	document.querySelector('.foolscap-tool[aria-label="Highlighter"]').click(); await frame();
	const sw = document.querySelector('.foolscap-ink-erase');
	o.offered = sw?.getAttribute('aria-label');
	o.lastInTheRow = sw === sw?.parentElement.lastElementChild;
	sw.click(); await frame();
	o.set = T.highlighter.erase && sw.classList.contains('is-active') && sw.parentElement.querySelectorAll('.is-active').length === 1;
	document.querySelector('.foolscap-tool[aria-label="Highlighter"]').click(); await frame();
	// Down through the middle of both: the highlight is parted, the writing is whole.
	const ink0 = JSON.stringify(S.notebook.strokes.find((s) => !s.hl).pts);
	await I.play([I.pen(I.gen.line(90, 40, 90, 75, 30))]);
	o.after = count(); // 1 ink, 2 hl
	o.highlightParted = span(true); // about [36..86] and [94..140]: a gap as wide as the highlighter
	o.writingUntouched = JSON.stringify(S.notebook.strokes.find((s) => !s.hl).pts) === ink0;
	o.noNewStroke = count().ink === 1;
	S.undo(); await frame();
	o.undone = count(); // 1 ink, 1 hl
	S.redo(); await frame();
	// A colour again: it highlights.
	document.querySelector('.foolscap-tool[aria-label="Highlighter"]').click(); await frame();
	document.querySelector('.foolscap-inks .foolscap-ink').click(); await frame();
	o.colourAgain = T.highlighter.erase === false;
	document.querySelector('.foolscap-tool[aria-label="Highlighter"]').click(); await frame();
	await I.play([I.pen(I.gen.line(40, 80, 100, 80, 30))]);
	o.highlightsAgain = count(); // 1 ink, 3 hl
	// The eraser itself is as it was: it takes writing.
	T.tool = 'eraser'; T.eraserMode = 'stroke'; F.host.toolsChanged();
	await I.play([I.pen(I.gen.line(60, 45, 60, 70, 20))]);
	o.eraserTakesWriting = count().ink === 0;
	return o;
});
await page.screenshot({ path: join(process.env.OUT || tmpdir(), 'unhighlight.png') });
console.log(JSON.stringify(out, null, 1));
await browser.close();

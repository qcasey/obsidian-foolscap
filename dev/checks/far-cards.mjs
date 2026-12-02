// A notebook made from a long document has a picture on every sheet. Only the ones near the view
// are in the page; the rest keep their place and size and come back when scrolled to. Ink written
// over a page stays where it was written, and a card the lasso holds stays put while the view moves.
import { open } from './lib.mjs';
const { browser, page } = await open('?layout=pages');
const r = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	const sc = document.querySelector('.foolscap-scroller');
	const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => setTimeout(r, 60)); };
	const inPage = () => document.querySelectorAll('.foolscap-column .foolscap-card').length;
	const SHEET = 297; const N = 120;
	S.notebook.cards = Array.from({ length: N }, (_, i) => ({ x: 0, y: i * SHEET, w: 210, md: `![[doc.pdf#page=${i + 1}|pdf page]]`, h: 280, text: `words of page ${i + 1}` }));
	const note = F.markdown();
	out.noteHasWords = note.includes('words of page 87');
	F.loadMarkdown(note);
	await settle();
	out.cards = S.notebook.cards.length;
	out.inPageAtTop = inPage(); // want a handful, not 120
	// The harness draws a stand-in picture of its own shape, so a card that has been in the page is measured afresh; one that never was keeps the height it was saved with.
	out.awayHeightKept = S.notebook.cards[50].h === 280;
	out.wordsKept = S.notebook.cards[86].text;

	// far down: page 90
	S.showCard(89); await settle();
	const here = [...document.querySelectorAll('.foolscap-column .foolscap-card .foolscap-pdf-page canvas')].length;
	out.inPageAtSheet90 = inPage();
	out.picturesThere = here > 0;
	const c90 = S.notebook.cards[89];
	out.sheet90InView = Math.abs(S.scrollY - (c90.y - 30)) < 40;
	out.awayHeightStillKept = S.notebook.cards[50].h === 280;

	// ink under a page shows through it, and the page lies edge to edge in its card
	const card90 = document.querySelector('.foolscap-column .foolscap-card');
	out.inkShowsThrough = getComputedStyle(card90).mixBlendMode; // want multiply
	out.pageFillsCard = getComputedStyle(card90).paddingTop === '0px' && !!card90.querySelector('.foolscap-pdf-page canvas');

	// write on it, scroll away and back: the ink is where it was, the picture is back
	await window.ink.play([window.ink.pen(window.ink.gen.loops(40, 89 * SHEET + 60, 5, 5, 8))]);
	const ink = S.notebook.strokes.at(-1).box.minY;
	sc.scrollTop = 0; await settle();
	out.backAtTop = inPage();
	S.showCard(89); await settle();
	out.inkStayed = S.notebook.strokes.at(-1).box.minY === ink;
	out.backAtSheet90 = inPage();

	// a held card stays in the page however far the view goes
	F.tools.tool = 'select'; F.host.toolsChanged();
	S.select([], [S.notebook.cards[89]], 89);
	sc.scrollTop = 0; await settle();
	const held = [...document.querySelectorAll('.foolscap-column .foolscap-card.is-selected')].length;
	out.heldStaysInPage = held === 1;
	S.deselect();
	return out;
});
console.log(JSON.stringify(r, null, 1));
await browser.close();

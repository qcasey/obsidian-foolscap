// Write a page of marks, then undo, redo, erase, reload: is the ink the same each time?
// Two lines read false in Chrome and always have: "redo == replayed ink" and "lead 16ms leaves same ink as off".
// Chrome antialiases a path differently as it grows, so live and repainted ink differ in a few edge pixels.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const log = (k, v) => console.log(k.padEnd(34), JSON.stringify(v));
const hash = () => page.evaluate(() => {
	// checksum of all live tile pixels
	let h = 0; for (const c of document.querySelectorAll('.foolscap-tile')) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; } return h;
});
const count = () => page.evaluate(() => window.foolscap.surface.notebook.strokes.length);

const blank = await hash();
await page.evaluate(async () => { await window.ink.play(window.ink.specimen(36, 20, 1)); });
log('strokes after specimen', await count());
const inked = await hash();
log('ink changed pixels', inked !== blank);

// undo all, redo all
for (let i = 0; i < 8; i++) await page.click('.foolscap-toolbar [aria-label="Undo"]');
log('undo x8 -> strokes', await count());
log('undo restores blank page', (await hash()) === blank);
for (let i = 0; i < 8; i++) await page.click('.foolscap-toolbar [aria-label="Redo"]');
log('redo x8 -> strokes', await count());
const redone = await hash();
log('redo == replayed ink (hash eq live)', redone === inked);

// replay determinism: rebuild twice
await page.evaluate(() => window.foolscap.surface.setPage({ spacing: 7 })); await page.waitForTimeout(150);
const r1 = await hash();
await page.evaluate(() => window.foolscap.surface.setPage({ spacing: 7 })); await page.waitForTimeout(150);
log('rebuild is repeatable', r1 === (await hash()));
log('rebuild == redo pixels', r1 === redone);

// eraser: drag across the loops
await page.evaluate(async () => {
	const { play, pen, gen } = window.ink; window.foolscap.tools.eraserMode = 'stroke'; window.foolscap.surface.setTool('eraser');
	await play([pen(gen.line(30, 16, 80, 16))]);
});
log('erase drag -> strokes', await count());
await page.click('.foolscap-toolbar [aria-label="Undo"]');
log('undo erase -> strokes', await count());
await page.waitForTimeout(50);
log('undo erase restores pixels', (await hash()) === r1);

// save / load round trip
const text = await page.evaluate(() => window.foolscap.serialize());
log('file bytes', text.length);
await page.evaluate((t) => window.foolscap.load(t), text); await page.waitForTimeout(150);
log('reload == same pixels', (await hash()) === r1);
log('reload serializes identically', (await page.evaluate(() => window.foolscap.serialize())) === text);

// prediction leaves no residue: same strokes with lead on must equal lead off
await page.evaluate(() => window.foolscap.load('')); await page.waitForTimeout(100);
await page.evaluate(async () => { window.foolscap.surface.setTool('pen'); await window.ink.play(window.ink.specimen(36, 20, 1)); });
const off = await hash();
await page.evaluate(() => window.foolscap.load('')); await page.waitForTimeout(100);
await page.evaluate(async () => { window.foolscap.tools.lead = 16; window.foolscap.host.toolsChanged(); await window.ink.play(window.ink.specimen(36, 20, 1)); window.foolscap.tools.lead = 0; });
log('lead 16ms leaves same ink as off', (await hash()) === off);

// scroll growth
const h0 = await page.evaluate(() => document.querySelector('.foolscap-column').offsetHeight);
await page.evaluate(() => { document.querySelector('.foolscap-scroller').scrollTop = 5000; }); await page.waitForTimeout(200);
const h1 = await page.evaluate(() => document.querySelector('.foolscap-column').offsetHeight);
log('endless scroll grows', [h0, h1, await page.evaluate(() => document.querySelectorAll('.foolscap-tile').length)]);
// pages
await page.evaluate(() => { window.foolscap.surface.setPage({ layout: 'pages' }); }); await page.waitForTimeout(200);
log('pages after switch (kept place)', await page.evaluate(() => [document.querySelectorAll('.foolscap-page').length, Math.round(document.querySelector('.foolscap-scroller').scrollTop)]));
await page.evaluate(() => { const s = document.querySelector('.foolscap-scroller'); s.scrollTop = s.scrollHeight; }); await page.waitForTimeout(200);
log('pages after scrolling to foot', await page.evaluate(() => document.querySelectorAll('.foolscap-page').length));
log('hud', await page.evaluate(() => document.querySelector('.foolscap-hud').textContent));
await page.screenshot({ path: 'basics.png' });
await browser.close();

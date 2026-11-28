// Moving a selection to a notebook of its own (the embed must look as the ink did), the size warning, and where the scroll comes to rest. The pixel comparison at the end needs Python with Pillow and numpy.
import { open } from './lib.mjs';
const log = (k, v) => console.log(k.padEnd(40), JSON.stringify(v));
const { browser, page } = await open('');
const r = await page.evaluate(async () => {
	const F = window.foolscap; F.load(''); await new Promise((r) => setTimeout(r, 100));
	const out = {};
	// --- warning sign
	const alertBtn = () => document.querySelector('.foolscap-alert');
	out.alertHidden = alertBtn().hidden; F.alerting(true); out.alertShown = !alertBtn().hidden && getComputedStyle(alertBtn()).display !== 'none'; out.alertLabel = alertBtn().getAttribute('aria-label');
	alertBtn().click(); out.alertOpened = F.alerts.length; F.alerting(false); out.alertGone = getComputedStyle(alertBtn()).display === 'none';
	// --- write a doodle and some words beside it
	await window.ink.play(window.ink.specimen(30, 40, 0.9));
	await window.ink.play([window.ink.pen(window.ink.gen.circle(60, 80, 12)), window.ink.pen(window.ink.gen.loops(40, 90, 5, 6, 10)), window.ink.pen(window.ink.gen.zigzag(45, 100, 6, 5, 8))]);
	await new Promise((r) => setTimeout(r, 200));
	const snap = () => { const sc = document.querySelector('.foolscap-scroller'); const col = document.querySelector('.foolscap-column').getBoundingClientRect(); return col; };
	out.strokesBefore = F.surface.notebook.strokes.length;
	out.sizeBefore = F.markdown().length;
	return out;
});
for (const [k, v] of Object.entries(r)) log(k, v);
const clip = { x: 100, y: 150, width: 800, height: 520 };
await page.screenshot({ path: 'extract-size-scroll-before.png', clip });
const r2 = await page.evaluate(async () => {
	const F = window.foolscap; const S = F.surface; const out = {};
	// lasso the doodle: the last three strokes
	const strokes = S.notebook.strokes.slice(-3);
	S.setTool('select'); S.select(strokes, [], undefined);
	out.actions = [...document.querySelectorAll('.foolscap-action')].map((b) => b.getAttribute('aria-label'));
	await S.extractSelection(); await new Promise((r) => setTimeout(r, 500));
	out.strokesAfter = S.notebook.strokes.length; out.cards = S.notebook.cards.map((c) => [c.x, +c.y.toFixed(2), c.w, +(c.h ?? 0).toFixed(2), c.md]);
	out.extracted = F.extracted.map((n) => [n.strokes.length, +Math.min(...n.strokes.map((s) => s.box.minY)).toFixed(2), n.page.layout]);
	out.sizeAfter = F.markdown().length;
	S.setTool('pen');
	return out;
});
for (const [k, v] of Object.entries(r2)) log(k, v);
await page.waitForTimeout(600);
await page.screenshot({ path: 'extract-size-scroll-after.png', clip });
const r3 = await page.evaluate(async () => {
	const F = window.foolscap; const out = {};
	document.querySelector('.foolscap-toolbar [aria-label="Undo"]').click(); await new Promise((r) => setTimeout(r, 200));
	out.undo = [F.surface.notebook.strokes.length, F.surface.notebook.cards.length];
	// round trip of the file with the card in it
	document.querySelector('.foolscap-toolbar [aria-label="Redo"]').click(); await new Promise((r) => setTimeout(r, 200));
	const md = F.markdown(); F.loadMarkdown(md); await new Promise((r) => setTimeout(r, 300));
	out.reloaded = [F.surface.notebook.strokes.length, F.surface.notebook.cards.length, md.includes('![[Drawing 1]]'), F.markdown() === md];
	// scrolled -> host told once at rest
	const sc = document.querySelector('.foolscap-scroller'); F.rests.length = 0; sc.scrollTop = 300; await new Promise((r) => setTimeout(r, 200)); sc.scrollTop = 500; await new Promise((r) => setTimeout(r, 900));
	out.rests = F.rests.map((v) => Math.round(v));
	return out;
});
for (const [k, v] of Object.entries(r3)) log(k, v);
await browser.close();
const { execSync } = await import('node:child_process');
console.log(execSync(`python3 -c "
from PIL import Image, ImageChops
import numpy as np
a=Image.open('extract-size-scroll-before.png').convert('RGB'); b=Image.open('extract-size-scroll-after.png').convert('RGB')
d=np.asarray(ImageChops.difference(a,b)).max(axis=2)
print('pixels', d.size, 'differing >24:', int((d>24).sum()), 'max', int(d.max()))
"`).toString());

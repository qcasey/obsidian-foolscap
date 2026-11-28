// What the diagnostics readout says after a burst of writing.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
const r = await page.evaluate(async () => { const F = window.foolscap; F.load(''); await new Promise((r) => setTimeout(r, 100)); await window.ink.play(window.ink.specimen(30, 30, 0.9)); await new Promise((r) => setTimeout(r, 700)); return document.querySelector('.foolscap-hud')?.textContent ?? 'no hud'; });
console.log(r);
await browser.close();

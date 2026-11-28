// A picture of the pen settings tab, to look over.
import { open } from './lib.mjs';
const { browser, page } = await open('?hud=1');
await page.evaluate(async () => {
	const F = window.foolscap;
	const b = document.querySelector('.foolscap-tool.is-active') || document.querySelector('.foolscap-tool'); b.click(); await new Promise((r) => setTimeout(r, 150)); if (!document.querySelector('.foolscap-tabs')) b.click();
	await new Promise((r) => setTimeout(r, 200));
});
const tabs = await page.$$('.foolscap-tab');
console.log('tabs', tabs.length);
if (tabs[1]) await tabs[1].click();
await page.waitForTimeout(200);
const pop = await page.$('.foolscap-popover');
if (pop) { await pop.evaluate((n) => { n.scrollTop = 250; }); await page.waitForTimeout(100); await pop.screenshot({ path: 'pen-settings-shot.png' }); }
console.log(await page.evaluate(() => document.querySelector('.foolscap-hud')?.textContent.split('\n')[3]));
await browser.close();

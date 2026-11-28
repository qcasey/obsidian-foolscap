// Keeps the hidden text copy of each notebook up to date: when a sheet's ink has
// changed and the pen has been still for a while, that sheet is read again.

import { Notice, requestUrl } from 'obsidian';
import { Reader, type Http } from '../ai/reader';
import { sheetForReading } from '../export/export';
import { inkHashes } from '../model/notebook';
import { timed } from '../view/stalls';
import type FoolscapPlugin from '../main';
import type { NotebookView } from './notebook-view';

/** How long the pen must rest before changed sheets are read, ms */
const IDLE_MS = 60_000;
/** After opening a notebook */
const OPEN_MS = 6_000;
/** After a failure, automatic reading waits this long before trying again */
const BACKOFF_MS = 10 * 60_000;

const http: Http = async (req) => {
	const res = await requestUrl({ url: req.url, method: req.method, headers: req.headers, body: req.body, throw: false });
	let json: unknown = null;
	try {
		json = res.json;
	} catch {
		// Not JSON: the status code says enough.
	}
	return { status: res.status, json };
};

export class Reading {
	readonly reader: Reader;
	private readonly timers = new Map<NotebookView, number>();
	private readonly running = new Set<NotebookView>();
	private pausedUntil = 0;
	/** Why the last read failed, if it did: shown where the handwriting text is shown */
	lastError = '';

	constructor(private readonly plugin: FoolscapPlugin) {
		this.reader = new Reader(() => plugin.settings, http);
	}

	/** A notebook was opened or edited: read it once things have been quiet. */
	touch(view: NotebookView, opened = false): void {
		this.forget(view);
		if (!this.plugin.settings.autoRead || !this.reader.enabled) return;
		this.timers.set(
			view,
			window.setTimeout(() => {
				this.timers.delete(view);
				void this.run(view, false);
			}, opened ? OPEN_MS : IDLE_MS),
		);
	}

	forget(view: NotebookView): void {
		const t = this.timers.get(view);
		if (t !== undefined) window.clearTimeout(t);
		this.timers.delete(view);
	}

	/**
	 * Read every sheet whose ink has changed since it was last read. `manual` is the
	 * command: it reports what it did, and ignores the pause after an error.
	 */
	async run(view: NotebookView, manual: boolean): Promise<void> {
		const surface = view.surface;
		if (!surface) return;
		if (!this.reader.enabled) {
			if (manual) new Notice('Set up a handwriting reader in the plugin settings first.');
			return;
		}
		if (this.running.has(view) || (!manual && Date.now() < this.pausedUntil)) return;
		// Drawing a page for the reader takes a moment in which ink cannot be laid. Never while the pen is about.
		if (surface.busy || (!manual && surface.penNear)) {
			this.touch(view);
			return;
		}
		const nb = surface.notebook;
		const hashes = inkHashes(nb);
		let changed = false;
		for (const key of Object.keys(nb.text)) {
			if (!hashes.has(Number(key))) {
				delete nb.text[Number(key)];
				changed = true;
			}
		}
		const stale = Array.from(hashes).filter(([sheet, hash]) => nb.text[sheet]?.hash !== hash);
		let read = 0;
		this.running.add(view);
		try {
			for (const [sheet, hash] of stale) {
				// The notebook was reloaded or closed under us, or the pen is back: stop here.
				if (view.surface !== surface || surface.notebook !== nb) break;
				if ((surface.busy || surface.penNear) && !manual) {
					this.touch(view);
					break;
				}
				const picture = timed('drawing a page for the reader', () => sheetForReading(view.containerEl.doc, nb, sheet));
				const text = picture ? await this.reader.read(picture) : '';
				if (view.surface !== surface || surface.notebook !== nb) break;
				// Kept with the ink it was read from. If more was written meanwhile, the next pass sees the difference.
				nb.text[sheet] = { hash, text };
				changed = true;
				read++;
			}
			this.lastError = '';
			if (manual) new Notice(read ? `Read ${read} page${read === 1 ? '' : 's'} of handwriting.` : 'The handwriting text is already up to date.');
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			this.pausedUntil = Date.now() + BACKOFF_MS;
			// Reading in the background is a favour; a network that is down is not news. Asked for by hand, it is.
			if (manual) new Notice(`Foolscap could not read the handwriting: ${message}`);
			this.lastError = message;
		} finally {
			this.running.delete(view);
			if (changed && view.surface === surface && surface.notebook === nb) view.scheduleSave();
		}
	}
}

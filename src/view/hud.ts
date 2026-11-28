// Pen diagnostics: a small readout of what the pen and the screen are actually doing.
// Pen feel cannot be judged from a desk with a mouse, so this is how a session on the
// iPad gets reported back: turn it on, write a line, read the numbers.

import { el } from './dom';
import { stallLines } from './stalls';

/** How finely a source reports positions: whether they ever fall between whole css pixels, and how far between. */
class Grid {
	private n = 0;
	private finest = 1;

	add(v: number): void {
		this.n++;
		const f = Math.abs(v - Math.round(v));
		if (f > 1e-3 && f < this.finest) this.finest = f;
	}

	get label(): string {
		if (!this.n) return '–';
		if (this.finest === 1) return 'whole px';
		return this.finest > 0.45 ? '1/2 px' : this.finest > 0.2 ? '1/4 px' : 'finer';
	}
}

/**
 * How this browser fills shapes that overlap inside one path. Some work out the union and
 * antialias its edge once ("union"). Others add up each shape's share of a pixel, so an
 * edge shared by several shapes fills in and thickens ("summed", with how much heavier
 * four identical discs come out than one). The ink is traced so that neither matters, and
 * this line is here to tell the two apart if a page ever looks heavier on one device.
 */
function overlapFill(doc: Document): string {
	try {
		const weigh = (times: number): number => {
			const c = doc.createElement('canvas');
			c.width = c.height = 48;
			const ctx = c.getContext('2d');
			if (!ctx) return 0;
			ctx.beginPath();
			for (let i = 0; i < times; i++) {
				ctx.moveTo(23.4 + 15.3, 24.7);
				ctx.arc(23.4, 24.7, 15.3, 0, Math.PI * 2);
				ctx.closePath();
			}
			ctx.fill();
			const d = ctx.getImageData(0, 0, 48, 48).data;
			let sum = 0;
			for (let i = 3; i < d.length; i += 4) sum += d[i] as number;
			return sum;
		};
		const one = weigh(1);
		if (!one) return '–';
		const k = weigh(4) / one;
		return k > 1.004 ? `summed +${((k - 1) * 100).toFixed(1)}%` : 'union';
	} catch {
		return '–';
	}
}

export class Hud {
	private readonly box: HTMLElement;
	private events = 0;
	private samples = 0;
	private frames = 0;
	/** Samples handed over a second time, since the readout began, and all samples in that time */
	private repeats = 0;
	private given = 0;
	private workMs = 0;
	private pointerNew: number[] = [];
	private pointerOld: number[] = [];
	private touchAge: number[] = [];
	private ages = 'sample age: –';
	private guess = '';
	private ahead = 0;
	private copied = 0;
	private starts = 0;
	private readyStarts = 0;
	private worstMs = 0;
	private last = '';
	private pointer = '–';
	private readonly pointerGrid = new Grid();
	private readonly touchGrid = new Grid();
	private stamped = 0;
	private sameStamp = 0;
	private lastStamp = -1;
	private raf = 0;
	private timer = 0;
	private readonly win: Window;
	private readonly fills: string;

	constructor(
		parent: HTMLElement,
		private readonly lead: () => string,
		private readonly steady: () => string,
	) {
		this.box = el(parent, 'div', 'foolscap-hud');
		this.win = parent.ownerDocument.defaultView ?? window;
		this.fills = overlapFill(parent.ownerDocument);
		const tick = () => {
			this.frames++;
			this.raf = this.win.requestAnimationFrame(tick);
		};
		this.raf = this.win.requestAnimationFrame(tick);
		this.timer = this.win.setInterval(() => this.render(), 500);
		this.render();
	}

	/** One input event was handled: how many samples it carried and how long the work took. */
	event(samples: number, ms: number): void {
		this.events++;
		this.samples += samples;
		this.workMs += ms;
		if (ms > this.worstMs) this.worstMs = ms;
	}

	/**
	 * How old a pen sample was when it reached the plugin: the time between the pencil making
	 * it and this code seeing it. `newest` is the latest sample an event carried, `oldest`
	 * the first of the batch it came with. Touch events carry the same samples by another
	 * road; if they arrive fresher, ink could be drawn from them instead.
	 */
	age(source: 'pointer' | 'touch', newest: number, oldest = newest): void {
		if (!(newest >= 0) || newest > 2000) return;
		if (source === 'pointer') {
			this.pointerNew.push(newest);
			this.pointerOld.push(oldest);
		} else {
			this.touchAge.push(newest);
		}
	}

	/** A sample came that the pen had already been given. */
	again(): void {
		this.repeats++;
	}

	/** The device offered its own guess at where the pen is going: how many points, and how far ahead the last is. */
	guessed(points: number, ms: number | null): void {
		this.guess = points === 0 ? 'device gave none' : ms === null ? `${points} pts, no times` : `${points} pts to ${ms.toFixed(0)} ms`;
	}

	/** @param nib the angle the nib is set to for this hold, if the hold is steering it */
	sample(e: PointerEvent, nib?: number): void {
		const deg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round((v * 180) / Math.PI)}°` : '–');
		const lean = e as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
		const tilt = e.tiltX || e.tiltY ? ` tilt ${e.tiltX},${e.tiltY}` : '';
		const held = e.pointerType === 'pen' ? `  up ${deg(lean.altitudeAngle)} round ${deg(lean.azimuthAngle)}${nib === undefined ? '' : `  nib ${nib}°`}` : '';
		this.pointer = `${e.pointerType} p ${e.pressure.toFixed(2)}${tilt}${held}`;
	}

	/** The page under a hovering pencil was made ready ahead of the stroke. */
	readied(tiles: number, squares: number): void {
		this.ahead += tiles;
		this.copied += squares;
	}

	/** A stroke began: did it find its first square of page already copied? */
	began(ready: boolean): void {
		this.starts++;
		if (ready) this.readyStarts++;
	}

	/**
	 * One pen sample's position, as a pointer event or a touch event gave it. A line can
	 * only be as smooth as the positions it is drawn from, and browsers differ in how
	 * finely they report them.
	 */
	position(source: 'pointer' | 'touch', x: number, y: number, time?: number): void {
		const grid = source === 'pointer' ? this.pointerGrid : this.touchGrid;
		grid.add(x);
		grid.add(y);
		if (time === undefined) return;
		this.stamped++;
		this.given++;
		if (time === this.lastStamp) this.sameStamp++;
		this.lastStamp = time;
	}

	private render(): void {
		const proto = (this.win as unknown as { PointerEvent?: { prototype: object } }).PointerEvent?.prototype;
		const has = (k: string) => (proto && k in proto ? 'yes' : 'no');
		const raw = 'onpointerrawupdate' in this.win ? 'yes' : 'no';
		const avg = this.events ? (this.workMs / this.events).toFixed(2) : '–';
		const mid = (a: number[]): string => (a.length ? (a.sort((x, y) => x - y)[a.length >> 1] as number).toFixed(0) : '–');
		// Kept from the last stretch of writing, so it can be read after the pen lifts.
		if (this.pointerNew.length >= 8) {
			this.ages = `sample age ms: pointer ${mid(this.pointerNew)} newest, ${mid(this.pointerOld)} oldest  touch ${mid(this.touchAge)}`;
		}
		this.pointerNew = [];
		this.pointerOld = [];
		this.touchAge = [];
		const text =
			`${this.pointer}\n` +
			`events ${this.events * 2}/s  samples ${this.samples * 2}/s  frames ${this.frames * 2}/s\n` +
			`work ${avg} ms avg  ${this.worstMs.toFixed(2)} ms worst\n` +
			`coalesced ${has('getCoalescedEvents')}  predicted ${has('getPredictedEvents')}  rawupdate ${raw}  lead ${this.lead()}${this.guess ? ` (${this.guess})` : ''}  steady ${this.steady()}  dpr ${this.win.devicePixelRatio}\n` +
			`${this.ages}\n` +
			`hover: ${this.readyStarts} of ${this.starts} strokes found the page ready (${this.copied} squares copied ahead, ${this.ahead} tiles drawn ahead)\n` +
			`positions: pointer ${this.pointerGrid.label}  touch ${this.touchGrid.label}  shared times ${this.stamped ? Math.round((this.sameStamp / this.stamped) * 100) : 0}%  given twice ${this.given ? Math.round((this.repeats / this.given) * 100) : 0}%\n` +
			`overlapping fills: ${this.fills}\n` +
			stallLines(3).join('\n');
		if (text !== this.last) this.box.textContent = this.last = text;
		this.events = this.samples = this.frames = 0;
		this.workMs = this.worstMs = 0;
	}

	destroy(): void {
		this.win.cancelAnimationFrame(this.raf);
		this.win.clearInterval(this.timer);
		this.box.remove();
	}
}

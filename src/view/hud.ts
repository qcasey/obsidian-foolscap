// Pen diagnostics: a small readout of what the pen and the screen are actually doing.
// Pen feel cannot be judged from a desk with a mouse, so this is how a session on the
// iPad gets reported back: turn it on, write a line, read the numbers.

import { el } from './dom';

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

export class Hud {
	private readonly box: HTMLElement;
	private events = 0;
	private samples = 0;
	private frames = 0;
	private workMs = 0;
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

	constructor(parent: HTMLElement, private readonly lead: () => number) {
		this.box = el(parent, 'div', 'foolscap-hud');
		this.win = parent.ownerDocument.defaultView ?? window;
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

	sample(e: PointerEvent): void {
		const tilt = e.tiltX || e.tiltY ? ` tilt ${e.tiltX},${e.tiltY}` : '';
		this.pointer = `${e.pointerType} p ${e.pressure.toFixed(2)}${tilt}`;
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
		if (time === this.lastStamp) this.sameStamp++;
		this.lastStamp = time;
	}

	private render(): void {
		const proto = (this.win as unknown as { PointerEvent?: { prototype: object } }).PointerEvent?.prototype;
		const has = (k: string) => (proto && k in proto ? 'yes' : 'no');
		const raw = 'onpointerrawupdate' in this.win ? 'yes' : 'no';
		const avg = this.events ? (this.workMs / this.events).toFixed(2) : '–';
		const text =
			`${this.pointer}\n` +
			`events ${this.events * 2}/s  samples ${this.samples * 2}/s  frames ${this.frames * 2}/s\n` +
			`work ${avg} ms avg  ${this.worstMs.toFixed(2)} ms worst\n` +
			`coalesced ${has('getCoalescedEvents')}  rawupdate ${raw}  lead ${this.lead()} ms  dpr ${this.win.devicePixelRatio}\n` +
			`positions: pointer ${this.pointerGrid.label}  touch ${this.touchGrid.label}  shared times ${this.stamped ? Math.round((this.sameStamp / this.stamped) * 100) : 0}%`;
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

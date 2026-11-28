// Raw pen samples in, nib points out.
//
// A nib point, once emitted, is never revised. That is the rule the whole pen is built
// on. What the shaper emits is what gets drawn, and it is also exactly what gets saved,
// so reopening a notebook replays the same points through the same painter and lands on
// the same ink.
//
// There are two ways of steadying the line. The plain one is causal: each point is
// decided from the samples up to now and emitted at once, so it trails the pen. The
// other (`settle`) looks a few milliseconds either side of each sample, so the line does
// not trail, and pays for it by holding the newest stretch back as a `tail` that is
// shown but not yet emitted. The tail is not ink until it settles.
//
// Settling is also the only way to undo, without trailing, what a browser does to a
// pencil's positions. Safari on an iPad rounds them to a device pixel, a tenth of a
// millimetre of page, and a line through rounded positions is a staircase: lumps along
// its edges that no later antialiasing can take out. Told the size of the step (`grain`),
// the settling window reaches far enough to see a few steps either side of each sample
// and puts the line through the middle of them, then holds the result to the cell the
// pencil reported, so a corner is never cut by more than the rounding already cost.
//
// Points are integers in hundredths of a millimetre: x, y and nib width.

import type { PenTuning } from './pens';

/** The part of a pen the shaper cares about. */
export interface PenResponse {
	speedThinning: number;
	speedThinningNoPressure: number;
}

/** How the line is steadied. Both off is the plain pen. */
export interface Steadying {
	/** Steady more the slower the pen moves, and less the faster. */
	adaptive?: boolean;
	/** Smooth from both sides of each sample, so the line does not trail the pen. */
	settle?: boolean;
	/** The step, in mm, that the pen's positions arrive rounded to. 0 or absent if they are fine. Used when settling. */
	grain?: number;
	/**
	 * Settling over rounded positions only. How long a sample waits to settle, as a share of
	 * the full wait: 1 or absent is the full wait, less is a shorter tail and a line with a
	 * little more of the staircase left in it.
	 */
	wait?: number;
}

/** Hundredths of a millimetre per millimetre. */
export const Q = 100;

/** A sample closer than this to the last emitted point adds nothing the eye can see. */
const MIN_STEP_MM = 0.1;
/** Speed at which speed-thinning is half spent, in mm per ms. */
const SPEED_KNEE = 0.25;
/** Time constant of the speed estimate, in ms. */
const SPEED_TAU = 14;
/** Gap assumed between samples whose timestamps cannot be trusted: 240 Hz. */
const FALLBACK_DT = 1000 / 240;
/**
 * Adaptive steadying: the speed, in mm per ms, at which steadying has fallen to half.
 * The reach of the steadying is (at rest) / (1 + speed / this).
 */
const EASE_SPEED = 0.02;
/**
 * Adaptive steadying at rest, against the plain pen's at the same setting. With the
 * half-speed above this makes the two equal at about 35 mm/s, an ordinary writing
 * pace: slower than that it steadies more than the plain pen, faster it steadies less.
 */
const EASE_REST = 2.75;
/**
 * A two-sided window of half-width h quietens a shaky line about as much as the
 * one-sided filter with time constant τ when h = τ × this (equal gain on noise:
 * 2T / 3h = T / 2τ for samples T apart), plus a millisecond so that the lowest
 * settings, whose windows would fall between two samples, still do something.
 */
const TWO_SIDED = 4 / 3;
const TWO_SIDED_MORE = 1;
/** No sample waits longer than this to settle, ms. */
const MAX_REACH = 45;
/**
 * Rounded positions: the window reaches as far as the pen takes to cross this many steps,
 * either side. Three or four are what it takes to tell a staircase from a slope.
 */
const GRAIN_STEPS = 3.5;
/** And never less than this, ms: a fast stroke's samples are far apart and each is rounded just the same. */
const GRAIN_LEAST = 10;
/** Nor more than this, ms, however slowly the pen creeps. */
const GRAIN_MOST = 80;
/** How far from the position the pen reported a settled point may sit, in steps. Half is the rounding itself. */
const GRAIN_HOLD = 0.6;

export class Shaper {
	/** Emitted points, flat: x, y, w, x, y, w … */
	readonly out: number[] = [];

	private readonly fullPressure: number;
	private readonly minWidth: number;
	private readonly posTau: number;
	private readonly widthTau: number;
	private readonly thinning: number;
	private readonly adaptive: boolean;
	private readonly settle: boolean;
	private readonly grain: number;
	private readonly wait: number;

	/**
	 * Settling only. The newest stretch of line as it stands, flat x, y, w in the same
	 * units as `out`. It continues `out`, ends at the pen, and is replaced on every sample.
	 */
	tail: number[] = [];
	/** Settling only. Recent samples, flat: x, y, width, time, reach. */
	private buf: number[] = [];
	/** Samples in `buf` already emitted */
	private done = 0;
	/** Time of the first sample */
	private t0 = 0;

	private started = false;
	private t = 0;
	/** Last raw position, mm */
	rawX = 0;
	rawY = 0;
	/** Steadied position, mm */
	private fx = 0;
	private fy = 0;
	/** Smoothed velocity, mm per ms */
	vx = 0;
	vy = 0;
	/** Smoothed nib width, mm */
	width = 0;
	/** Last emitted point, mm */
	private ex = 0;
	private ey = 0;
	private ew = 0;

	constructor(
		pen: PenResponse,
		tuning: PenTuning,
		private readonly size: number,
		private readonly hasPressure: boolean,
		steadying: Steadying = {},
	) {
		// 1 needs the pencil pressed flat out; 10 is full width at a light touch.
		this.fullPressure = 1 / (1 + 0.3 * (tuning.pressure - 1));
		this.minWidth = tuning.minWidth;
		this.posTau = tuning.motionSmoothing * 1.5;
		this.adaptive = steadying.adaptive === true;
		this.grain = steadying.settle === true && steadying.grain !== undefined && steadying.grain > 0 ? steadying.grain : 0;
		this.settle = steadying.settle === true && (this.posTau > 0 || this.grain > 0);
		this.wait = typeof steadying.wait === 'number' && steadying.wait > 0 ? Math.min(1, steadying.wait) : 1;
		this.widthTau = tuning.widthSmoothing * 80;
		this.thinning = hasPressure ? pen.speedThinning : pen.speedThinningNoPressure;
	}

	/**
	 * Is this a sample the pen has already been given? An iPad's web view can hand a page the
	 * same batch of pencil samples twice, so that time runs back a step and forward again.
	 * A sample from before the last one, or the last one over again, says nothing new, and
	 * taking it would send the line back on itself.
	 */
	old(x: number, y: number, time: number): boolean {
		return this.started && (time < this.t || (time === this.t && x === this.rawX && y === this.rawY));
	}

	/** Feed one sample in page millimetres. Returns how many points it added to `out` (0 or 1). */
	push(x: number, y: number, pressure: number, time: number): number {
		if (!this.started) {
			this.started = true;
			this.t = time;
			this.rawX = this.fx = x;
			this.rawY = this.fy = y;
			// A mouse lands at full force, so let its first mark swell in instead of starting as a blob.
			this.width = this.target(pressure, 0) * (this.hasPressure ? 1 : 0.7);
			if (this.settle) {
				this.t0 = time;
				this.buf.push(x, y, this.width, time, 0);
				this.done = 1;
			}
			return this.emit(x, y, this.width);
		}

		if (this.old(x, y, time)) return 0;

		let dt = time - this.t;
		if (!(dt > 0)) dt = FALLBACK_DT;
		else if (dt > 60) dt = 60;
		this.t = time;

		const k = 1 - Math.exp(-dt / SPEED_TAU);
		this.vx += k * ((x - this.rawX) / dt - this.vx);
		this.vy += k * ((y - this.rawY) / dt - this.vy);
		this.rawX = x;
		this.rawY = y;

		const speed = Math.hypot(this.vx, this.vy);
		// How far back the steadying reaches at this speed, as a time constant.
		const tau = this.adaptive ? (this.posTau * EASE_REST) / (1 + speed / EASE_SPEED) : this.posTau;

		const want = this.target(pressure, speed);
		if (this.widthTau > 0) this.width += (1 - Math.exp(-dt / this.widthTau)) * (want - this.width);
		else this.width = want;

		if (this.settle) {
			let reach = tau > 0 ? Math.min(MAX_REACH, tau * TWO_SIDED + TWO_SIDED_MORE) : 0;
			if (this.grain > 0) reach = Math.max(reach, Math.min(GRAIN_MOST, this.wait * Math.max(GRAIN_LEAST, (GRAIN_STEPS * this.grain) / Math.max(speed, 1e-4))));
			this.buf.push(x, y, this.width, time, reach);
			return this.run(time, false);
		}

		if (tau > 0) {
			const a = 1 - Math.exp(-dt / tau);
			this.fx += a * (x - this.fx);
			this.fy += a * (y - this.fy);
		} else {
			this.fx = x;
			this.fy = y;
		}

		const dx = this.fx - this.ex;
		const dy = this.fy - this.ey;
		const moved = dx * dx + dy * dy;
		// Emit on travel, or when the pen sits still and leans in hard enough to show.
		if (moved >= MIN_STEP_MM * MIN_STEP_MM || Math.abs(this.width - this.ew) > 0.08 * this.size) {
			return this.emit(this.fx, this.fy, this.width);
		}
		return 0;
	}

	/**
	 * The pen lifted. Run the line out to where the pen really was (steadying trails it
	 * by a hair), and give a bare tap enough body to be a dot.
	 */
	finish(): number {
		if (!this.started) return 0;
		if (this.settle) {
			const n = this.run(this.t, true);
			if (this.out.length === 3) return this.emit(this.rawX, this.rawY, Math.max(this.width, this.size * 0.7), true);
			return n;
		}
		if (this.out.length === 3) {
			return this.emit(this.rawX, this.rawY, Math.max(this.width, this.size * 0.7), true);
		}
		return this.emit(this.rawX, this.rawY, this.width);
	}

	/**
	 * Settling: emit every sample that has waited out its reach, and lay the rest out as
	 * the tail. A sample is steadied over a window that reaches equally far before and
	 * after it, and never past either end of the stroke, so the window closes to nothing
	 * at the pen and the tail ends exactly there. `last` is the pen lifting: the windows
	 * are then as wide as they will ever get, and the tail is emitted as it stands.
	 */
	private run(now: number, last: boolean): number {
		const b = this.buf;
		const n = b.length / 5;
		const before = this.out.length;
		let i = this.done;
		for (; i < n; i++) {
			const t = b[i * 5 + 3] as number;
			const reach = b[i * 5 + 4] as number;
			if (!last && now - t < reach) break;
			this.place(i, Math.min(reach, t - this.t0, now - t), i === n - 1, null);
		}
		this.done = i;
		this.tail.length = 0;
		if (!last) {
			// The same steps the emitting takes, on a copy of where it has got to.
			const at = { x: this.ex, y: this.ey, w: this.ew };
			for (; i < n; i++) {
				const t = b[i * 5 + 3] as number;
				this.place(i, Math.min(b[i * 5 + 4] as number, t - this.t0, now - t), i === n - 1, at);
			}
		}
		// Samples far behind the oldest one still waiting can no longer be reached.
		if (this.done > 512) {
			const drop = this.done - 128;
			b.splice(0, drop * 5);
			this.done -= drop;
		}
		return (this.out.length - before) / 3;
	}

	/**
	 * Steady sample `i` over a window `half` ms either side of it and put the result on
	 * the line: into `out`, or into the tail if `at` is given (the last tail point so far).
	 */
	private place(i: number, half: number, newest: boolean, at: { x: number; y: number; w: number } | null): void {
		const b = this.buf;
		const ti = b[i * 5 + 3] as number;
		let x = b[i * 5] as number;
		let y = b[i * 5 + 1] as number;
		const w = b[i * 5 + 2] as number;
		if (half > 0.5) {
			// A straight-line fit through the neighbours, weighted towards the middle and read
			// off at this sample: unlike an average it does not drift when samples arrive unevenly.
			let s0 = 0;
			let s1 = 0;
			let s2 = 0;
			let sx = 0;
			let sy = 0;
			let sxt = 0;
			let syt = 0;
			const n = b.length / 5;
			for (let j = i; j >= 0; j--) {
				const d = (b[j * 5 + 3] as number) - ti;
				if (d <= -half) break;
				const k = 1 + d / half;
				s0 += k;
				s1 += k * d;
				s2 += k * d * d;
				sx += k * (b[j * 5] as number);
				sy += k * (b[j * 5 + 1] as number);
				sxt += k * d * (b[j * 5] as number);
				syt += k * d * (b[j * 5 + 1] as number);
			}
			for (let j = i + 1; j < n; j++) {
				const d = (b[j * 5 + 3] as number) - ti;
				if (d >= half) break;
				const k = 1 - d / half;
				s0 += k;
				s1 += k * d;
				s2 += k * d * d;
				sx += k * (b[j * 5] as number);
				sy += k * (b[j * 5 + 1] as number);
				sxt += k * d * (b[j * 5] as number);
				syt += k * d * (b[j * 5 + 1] as number);
			}
			const det = s0 * s2 - s1 * s1;
			if (det > 1e-6 * s0 * s0) {
				x = (s2 * sx - s1 * sxt) / det;
				y = (s2 * sy - s1 * syt) / det;
			} else {
				x = sx / s0;
				y = sy / s0;
			}
		}
		if (this.grain > 0) {
			// Wherever the fit puts it, the pen was in the cell it reported.
			const hold = this.grain * GRAIN_HOLD;
			const rx = b[i * 5] as number;
			const ry = b[i * 5 + 1] as number;
			x = Math.min(rx + hold, Math.max(rx - hold, x));
			y = Math.min(ry + hold, Math.max(ry - hold, y));
		}
		const ex = at ? at.x : this.ex;
		const ey = at ? at.y : this.ey;
		const ew = at ? at.w : this.ew;
		const moved = (x - ex) * (x - ex) + (y - ey) * (y - ey);
		// The same rule as the plain pen, and the point under the pen always counts.
		if (!newest && moved < MIN_STEP_MM * MIN_STEP_MM && Math.abs(w - ew) <= 0.08 * this.size) return;
		if (!at) {
			this.emit(x, y, w);
			return;
		}
		const qx = Math.round(x * Q);
		const qy = Math.round(y * Q);
		const qw = Math.max(2, Math.round(w * Q));
		if (qx === Math.round(at.x * Q) && qy === Math.round(at.y * Q) && qw === Math.round(at.w * Q)) return;
		this.tail.push(qx, qy, qw);
		at.x = qx / Q;
		at.y = qy / Q;
		at.w = qw / Q;
	}

	private target(pressure: number, speed: number): number {
		let force = 0.6;
		if (this.hasPressure) {
			const n = Math.min(1, Math.max(0, pressure) / this.fullPressure);
			force = Math.pow(n, 0.8);
		}
		const thin = 1 - this.thinning * (speed / (speed + SPEED_KNEE));
		return this.size * (this.minWidth + (1 - this.minWidth) * force) * thin;
	}

	private emit(x: number, y: number, w: number, force = false): number {
		const qx = Math.round(x * Q);
		const qy = Math.round(y * Q);
		const qw = Math.max(2, Math.round(w * Q));
		const n = this.out.length;
		if (!force && n > 0 && this.out[n - 3] === qx && this.out[n - 2] === qy && this.out[n - 1] === qw) return 0;
		this.out.push(qx, qy, qw);
		this.ex = qx / Q;
		this.ey = qy / Q;
		this.ew = qw / Q;
		return 1;
	}
}

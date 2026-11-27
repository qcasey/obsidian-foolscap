// Raw pen samples in, nib points out.
//
// Everything here is causal: a nib point is decided from the samples up to now and is
// never revised. That is the rule the whole pen is built on. What the shaper emits is
// what gets drawn, and it is also exactly what gets saved, so reopening a notebook
// replays the same points through the same painter and lands on the same ink.
//
// Points are integers in hundredths of a millimetre: x, y and nib width.

import type { PenTuning } from './pens';

/** The part of a pen the shaper cares about. */
export interface PenResponse {
	speedThinning: number;
	speedThinningNoPressure: number;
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

export class Shaper {
	/** Emitted points, flat: x, y, w, x, y, w … */
	readonly out: number[] = [];

	private readonly fullPressure: number;
	private readonly minWidth: number;
	private readonly posTau: number;
	private readonly widthTau: number;
	private readonly thinning: number;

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
	) {
		// 1 needs the pencil pressed flat out; 10 is full width at a light touch.
		this.fullPressure = 1 / (1 + 0.3 * (tuning.pressure - 1));
		this.minWidth = tuning.minWidth;
		this.posTau = tuning.motionSmoothing * 1.5;
		this.widthTau = tuning.widthSmoothing * 80;
		this.thinning = hasPressure ? pen.speedThinning : pen.speedThinningNoPressure;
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
			return this.emit(x, y, this.width);
		}

		let dt = time - this.t;
		if (!(dt > 0)) dt = FALLBACK_DT;
		else if (dt > 60) dt = 60;
		this.t = time;

		const k = 1 - Math.exp(-dt / SPEED_TAU);
		this.vx += k * ((x - this.rawX) / dt - this.vx);
		this.vy += k * ((y - this.rawY) / dt - this.vy);
		this.rawX = x;
		this.rawY = y;

		if (this.posTau > 0) {
			const a = 1 - Math.exp(-dt / this.posTau);
			this.fx += a * (x - this.fx);
			this.fy += a * (y - this.fy);
		} else {
			this.fx = x;
			this.fy = y;
		}

		const want = this.target(pressure, Math.hypot(this.vx, this.vy));
		if (this.widthTau > 0) this.width += (1 - Math.exp(-dt / this.widthTau)) * (want - this.width);
		else this.width = want;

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
		if (this.out.length === 3) {
			return this.emit(this.rawX, this.rawY, Math.max(this.width, this.size * 0.7), true);
		}
		return this.emit(this.rawX, this.rawY, this.width);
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

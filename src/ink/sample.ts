// A sample stroke for previews: one wave, pressed harder through the middle, run
// through the real shaper and painter so the preview is the pen and not a picture of it.

import { strokePath } from './painter';
import { PENS, type PenId, type PenTuning } from './pens';
import { Q, Shaper } from './shaper';

/**
 * @param w,h box to fill, in px
 * @param pxPerMm how big a millimetre of nib is drawn
 */
export function samplePath(pen: PenId, tuning: PenTuning, size: number, w: number, h: number, pxPerMm: number): Path2D {
	const def = PENS[pen];
	const shaper = new Shaper(def, tuning, size, true);
	const pad = (size * pxPerMm) / 2 + 6;
	const span = Math.max(10, w - pad * 2);
	const amp = Math.max(4, h / 2 - pad);
	const steps = 120;
	for (let i = 0; i <= steps; i++) {
		const u = i / steps;
		const x = (pad + span * u) / pxPerMm;
		// A lazy S: up, over, down and away, like the first stroke of a signature.
		const y = (h / 2 - amp * Math.sin(u * Math.PI * 2.1 + 0.5) * (0.55 + 0.45 * u)) / pxPerMm;
		const p = 0.04 + 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.04)), 1.3);
		shaper.push(x, y, p, i * 5);
	}
	shaper.finish();
	return strokePath(shaper.out, def, 1.2, pxPerMm / Q);
}

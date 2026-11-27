// Paper: its colour, its ruling, and which paper a notebook shows right now.

import type { PageSettings, PaperColor } from '../model/notebook';

export interface PaperLook {
	color: PaperColor;
	dark: boolean;
	fill: string;
	rule: string;
	margin: string;
}

const LOOKS: Record<PaperColor, PaperLook> = {
	white: { color: 'white', dark: false, fill: '#ffffff', rule: '#b9c7dd', margin: '#e79a94' },
	yellow: { color: 'yellow', dark: false, fill: '#fdfae9', rule: '#c6c8ba', margin: '#e28f86' },
	gray: { color: 'gray', dark: true, fill: '#232326', rule: '#3d3d44', margin: '#6e3a3a' },
	// True black, so an OLED panel switches those pixels off.
	black: { color: 'black', dark: true, fill: '#000000', rule: '#2b2b30', margin: '#5a2b2b' },
};

/** The paper to show: a fixed colour, or day/night by the theme Obsidian is in. */
export function paperLook(page: PageSettings, darkTheme: boolean): PaperLook {
	const color = page.paper === 'dynamic' ? (darkTheme ? page.night : page.day) : page.paper;
	return LOOKS[color];
}

export function lookOf(color: PaperColor): PaperLook {
	return LOOKS[color];
}

/** Where the margin line sits, mm from the left edge: 1¼ inch, as on a legal pad. */
export const MARGIN_X = 31.75;

/**
 * Paint paper and ruling for one band of the page.
 *
 * Works in device pixels with lines snapped to whole pixels, so rules are crisp and
 * every repaint of the same band lands on the same pixels.
 *
 * @param y0 top of the band in mm, measured from the top of its sheet (ruling restarts on every page)
 */
export function paintPaper(
	ctx: CanvasRenderingContext2D,
	wPx: number,
	hPx: number,
	y0: number,
	sx: number,
	sy: number,
	page: PageSettings,
	look: PaperLook,
): void {
	ctx.fillStyle = look.fill;
	ctx.fillRect(0, 0, wPx, hPx);

	const sp = page.spacing;
	const lw = Math.max(1, Math.round(page.lineWidth * sy));
	const y1 = y0 + hPx / sy;
	const first = Math.max(1, Math.floor(y0 / sp));
	const last = Math.ceil(y1 / sp);

	if (page.ruling === 'ruled' || page.ruling === 'grid') {
		ctx.fillStyle = look.rule;
		for (let k = first; k <= last; k++) {
			ctx.fillRect(0, Math.round((k * sp - y0) * sy - lw / 2), wPx, lw);
		}
		if (page.ruling === 'grid') {
			const cols = Math.ceil(wPx / sx / sp);
			for (let k = 1; k < cols; k++) ctx.fillRect(Math.round(k * sp * sx - lw / 2), 0, lw, hPx);
		}
	} else if (page.ruling === 'dots') {
		ctx.fillStyle = look.rule;
		const r = Math.max(1, page.lineWidth * 2.2 * sy);
		const cols = Math.ceil(wPx / sx / sp);
		ctx.beginPath();
		for (let k = first; k <= last; k++) {
			const y = (k * sp - y0) * sy;
			for (let c = 1; c < cols; c++) {
				ctx.moveTo(c * sp * sx + r, y);
				ctx.arc(c * sp * sx, y, r, 0, Math.PI * 2);
			}
		}
		ctx.fill();
	}

	if (page.margin && page.ruling !== 'dots' && page.ruling !== 'grid') {
		ctx.fillStyle = look.margin;
		ctx.fillRect(Math.round(MARGIN_X * sx - lw / 2), 0, lw, hPx);
	}
}

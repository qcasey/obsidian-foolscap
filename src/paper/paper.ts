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
 * Paint paper and ruling for one tile of the page.
 *
 * Works in device pixels with lines snapped to whole pixels, so rules are crisp and
 * every repaint of the same tile lands on the same pixels.
 *
 * @param x0 left edge of the tile, mm from the left of the page
 * @param y0 top of the tile in mm, measured from the top of its sheet (ruling restarts on every page)
 */
export function paintPaper(
	ctx: CanvasRenderingContext2D,
	wPx: number,
	hPx: number,
	x0: number,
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
	const firstRow = Math.max(1, Math.floor(y0 / sp));
	const lastRow = Math.ceil((y0 + hPx / sy) / sp);
	const firstCol = Math.max(1, Math.floor(x0 / sp));
	const lastCol = Math.ceil((x0 + wPx / sx) / sp);

	if (page.ruling === 'ruled' || page.ruling === 'grid') {
		ctx.fillStyle = look.rule;
		for (let k = firstRow; k <= lastRow; k++) {
			ctx.fillRect(0, Math.round((k * sp - y0) * sy - lw / 2), wPx, lw);
		}
		if (page.ruling === 'grid') {
			for (let k = firstCol; k <= lastCol; k++) ctx.fillRect(Math.round((k * sp - x0) * sx - lw / 2), 0, lw, hPx);
		}
	} else if (page.ruling === 'dots') {
		ctx.fillStyle = look.rule;
		const r = Math.max(1, page.lineWidth * 2.2 * sy);
		ctx.beginPath();
		for (let k = firstRow; k <= lastRow; k++) {
			const y = (k * sp - y0) * sy;
			for (let c = firstCol; c <= lastCol; c++) {
				const x = (c * sp - x0) * sx;
				ctx.moveTo(x + r, y);
				ctx.arc(x, y, r, 0, Math.PI * 2);
			}
		}
		ctx.fill();
	}

	if (page.margin && page.ruling !== 'dots' && page.ruling !== 'grid') {
		ctx.fillStyle = look.margin;
		ctx.fillRect(Math.round((MARGIN_X - x0) * sx - lw / 2), 0, lw, hPx);
	}
}

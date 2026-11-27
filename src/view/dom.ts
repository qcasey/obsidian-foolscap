// Small DOM helpers. Plain DOM rather than Obsidian's createEl, so the surface also
// runs in the dev harness; everything is created in the owning document so popout
// windows work.

export function el<K extends keyof HTMLElementTagNameMap>(
	parent: HTMLElement,
	tag: K,
	cls?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = parent.ownerDocument.createElement(tag);
	if (cls) node.className = cls;
	if (text !== undefined) node.textContent = text;
	parent.appendChild(node);
	return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface SvgShape {
	/** Path data */
	d: string;
	/** Drawn as a cut-out line in the background colour instead of filled */
	cut?: boolean;
}

/** A 24×24 filled icon built from path data. */
export function svgIcon(parent: HTMLElement, shapes: readonly SvgShape[], cls: string): SVGSVGElement {
	const doc = parent.ownerDocument;
	const svg = doc.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('class', cls);
	svg.setAttribute('aria-hidden', 'true');
	for (const s of shapes) {
		const p = doc.createElementNS(SVG_NS, 'path');
		p.setAttribute('d', s.d);
		if (s.cut) p.setAttribute('class', 'is-cut');
		svg.appendChild(p);
	}
	parent.appendChild(svg);
	return svg;
}

export function clamp(v: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, v));
}

/** Size a canvas for crisp drawing and return its pixel scale. */
export function sizeCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number): void {
	const w = Math.max(1, Math.round(cssW * dpr));
	const h = Math.max(1, Math.round(cssH * dpr));
	if (canvas.width !== w) canvas.width = w;
	if (canvas.height !== h) canvas.height = h;
}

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

/**
 * A button that is not a `<button>`. Obsidian and its themes style every real button
 * (padding, minimum sizes, mobile touch targets), and those rules reach into custom
 * controls and squeeze them. A plain element with the button role keeps the behaviour
 * and none of the inherited styling.
 */
export function button(parent: HTMLElement, cls: string, label: string | null, onPress: () => void): HTMLElement {
	const b = el(parent, 'div', cls);
	b.setAttribute('role', 'button');
	b.tabIndex = 0;
	if (label) b.setAttribute('aria-label', label);
	b.addEventListener('click', (e) => {
		e.stopPropagation();
		if (b.getAttribute('aria-disabled') !== 'true') onPress();
	});
	b.addEventListener('keydown', (e) => {
		if (e.key !== 'Enter' && e.key !== ' ') return;
		e.preventDefault();
		b.click();
	});
	return b;
}

export function setDisabled(b: HTMLElement, disabled: boolean): void {
	if (disabled) b.setAttribute('aria-disabled', 'true');
	else b.removeAttribute('aria-disabled');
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

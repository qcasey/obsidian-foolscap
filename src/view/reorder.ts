// Hold and drag to put the things in a row in another order: the inks, the favourite pens.
// A press that lets go is still a press; only one that is held still for a moment picks
// the thing up, so nothing gets rearranged by a tap that wandered. One that is picked up
// and let go where it was has asked for something else: what can be done with it.

/** How long a press must be held still before it picks the thing up, ms */
const HOLD = 350;
/** How far a press may wander and still count as held still, css px */
const SLOP = 8;

/**
 * Let the children of `row` that match `selector` be dragged into another order.
 * @param onMove called once, when a thing is let go somewhere new: where it was and where it is now, counted among the matching children
 * @param onHeld called when a thing was held and let go without being taken anywhere: which one, counted the same way
 * @returns what takes the listeners away again
 */
export function reorderable(row: HTMLElement, selector: string, onMove: (from: number, to: number) => void, onHeld?: (at: number, item: HTMLElement) => void): () => void {
	const win = row.ownerDocument.defaultView ?? window;
	const items = (): HTMLElement[] => (Array.from(row.children) as HTMLElement[]).filter((c) => c.matches(selector));
	let press: {
		id: number;
		item: HTMLElement;
		/** Where the press began, window px, and where in the thing it took hold */
		x: number;
		y: number;
		gx: number;
		gy: number;
		timer: number;
		from: number;
		held: boolean;
		/** Once held, it was taken somewhere */
		carried: boolean;
		/** The neighbour it last changed places with: not again until the pointer has left it */
		last: HTMLElement | null;
	} | null = null;
	/** The press that has just ended was a drag: the click that follows it is not a pick. */
	let dragged = false;

	const lift = (): void => {
		const p = press;
		if (!p) return;
		p.held = true;
		p.item.classList.add('is-dragging');
		row.classList.add('is-reordering');
		// The row takes the pointer, not the thing: the thing is about to be moved about in the page, which would let go of it.
		try {
			row.setPointerCapture(p.id);
		} catch {
			// Not a live pointer; the drag still works while the pointer stays over the row.
		}
	};

	const end = (commit: boolean): void => {
		const p = press;
		if (!p) return;
		press = null;
		win.clearTimeout(p.timer);
		if (!p.held) return;
		p.item.classList.remove('is-dragging');
		row.classList.remove('is-reordering');
		p.item.style.removeProperty('transform');
		dragged = true;
		// The click, if one is coming, comes before this.
		win.setTimeout(() => (dragged = false), 0);
		const to = items().indexOf(p.item);
		if (commit && to >= 0 && to !== p.from) onMove(p.from, to);
		else if (commit && !p.carried) onHeld?.(p.from, p.item);
		else if (to !== p.from) {
			// Called off: back where it was.
			const others = items().filter((c) => c !== p.item);
			row.insertBefore(p.item, others[p.from] ?? others[others.length - 1]?.nextSibling ?? null);
		}
	};

	const onDown = (e: PointerEvent): void => {
		if (press || (e.pointerType === 'mouse' && e.button !== 0)) return;
		const item = (e.target as Element | null)?.closest?.(selector) as HTMLElement | null;
		if (!item || item.parentElement !== row) return;
		const all = items();
		if (all.length < 2) return;
		const r = item.getBoundingClientRect();
		press = { id: e.pointerId, item, x: e.clientX, y: e.clientY, gx: e.clientX - r.left, gy: e.clientY - r.top, timer: win.setTimeout(lift, HOLD), from: all.indexOf(item), held: false, carried: false, last: null };
	};

	const onMoved = (e: PointerEvent): void => {
		const p = press;
		if (!p || e.pointerId !== p.id) return;
		if (!p.held) {
			// It moved before it was picked up: a scroll or a slip, not a drag.
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) end(false);
			return;
		}
		e.preventDefault();
		if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) p.carried = true;
		// The thing under the pointer gives up its place, and the one held takes it.
		const over = items().find((c) => {
			if (c === p.item) return false;
			const r = c.getBoundingClientRect();
			return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
		});
		if (over && over !== p.last) {
			const all = items();
			row.insertBefore(p.item, all.indexOf(over) > all.indexOf(p.item) ? over.nextSibling : over);
		}
		p.last = over ?? null;
		// Wherever in the row it now belongs, it is shown under the pointer.
		p.item.style.removeProperty('transform');
		const home = p.item.getBoundingClientRect();
		p.item.style.transform = `translate(${e.clientX - p.gx - home.left}px, ${e.clientY - p.gy - home.top}px) scale(1.12)`;
	};

	const onUp = (e: PointerEvent): void => {
		if (press && e.pointerId === press.id) end(e.type === 'pointerup');
	};

	// A finger that has picked something up must not scroll the popover along with it.
	const onTouchMove = (e: TouchEvent): void => {
		if (press?.held && e.cancelable) e.preventDefault();
	};

	const onClick = (e: MouseEvent): void => {
		if (!dragged) return;
		dragged = false;
		e.stopPropagation();
		e.preventDefault();
	};

	row.addEventListener('pointerdown', onDown);
	row.addEventListener('pointermove', onMoved);
	row.addEventListener('pointerup', onUp);
	row.addEventListener('pointercancel', onUp);
	row.addEventListener('touchmove', onTouchMove, { passive: false });
	row.addEventListener('click', onClick, true);
	return () => {
		end(false);
		row.removeEventListener('pointerdown', onDown);
		row.removeEventListener('pointermove', onMoved);
		row.removeEventListener('pointerup', onUp);
		row.removeEventListener('pointercancel', onUp);
		row.removeEventListener('touchmove', onTouchMove);
		row.removeEventListener('click', onClick, true);
	};
}

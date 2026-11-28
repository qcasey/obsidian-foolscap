// Runs in the harness page before anything else, put there by the shell.
//
// The shell reads the pencil itself and tells the page through __rig.pen(). The web view
// still hears the same pencil and would draw every stroke twice, so while the shell is
// telling, the page's own pen events are stopped before the notebook sees them. Only over
// the notebook's page: the toolbar, sliders and popovers keep the events they need.
// Touch events are left alone; the notebook uses them to keep the pen from scrolling.
(() => {
	const rig = {
		/** true: the shell tells the page about the pencil. false: the page listens for itself, as in Safari. */
		told: true,
		/** A stroke the shell is telling, begun over the notebook's page */
		live: false,
	};
	const overPage = (el) => !!(el && el.closest && el.closest('.foolscap-scroller'));

	const heard = ['pointerdown', 'pointermove', 'pointerrawupdate', 'pointerup', 'pointercancel', 'pointerover', 'pointerenter', 'pointerout', 'pointerleave'];
	for (const type of heard) {
		window.addEventListener(
			type,
			(e) => {
				if (rig.told && e.isTrusted && e.pointerType === 'pen' && overPage(e.target)) e.stopImmediatePropagation();
			},
			true,
		);
	}

	/** Same arguments as foolscap.pen(). Strokes that begin off the notebook's page are left to the web view. */
	rig.pen = (kind, flat, hold) => {
		const F = window.foolscap;
		if (!F || !rig.told || flat.length < 4) return;
		if (kind === 'hover') {
			if (!rig.live && overPage(document.elementFromPoint(flat[flat.length - 4], flat[flat.length - 3]))) F.pen(kind, flat, hold);
			return;
		}
		if (kind === 'down') rig.live = overPage(document.elementFromPoint(flat[0], flat[1]));
		if (!rig.live) return;
		F.pen(kind, flat, hold);
		if (kind === 'up' || kind === 'cancel') rig.live = false;
	};

	/** Who reads the pencil from here on. The notebook must look again at how finely the pen reports. */
	rig.tell = (told) => {
		rig.told = told;
		rig.live = false;
		window.foolscap?.surface?.fineness?.clear();
	};

	window.__rig = rig;
})();

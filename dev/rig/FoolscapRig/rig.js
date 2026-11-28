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
		/**
		 * Everything the web view said about the pencil, whoever is reading it, for laying beside
		 * what the shell saw. Flat rows: kind (0 down, 1 move, 2 up, 3 cancel), which (0 the event
		 * alone, 1 one of its coalesced samples, 2 the event that carried them), x, y, pressure,
		 * the sample's time, the time it was heard, buttons.
		 */
		heard: [],
	};
	const KIND = { pointerdown: 0, pointermove: 1, pointerup: 2, pointercancel: 3 };
	const note = (e) => {
		const kind = KIND[e.type];
		if (kind === undefined || rig.heard.length > 400000) return;
		const now = performance.now();
		const row = (which, s) => rig.heard.push(kind, which, s.clientX, s.clientY, s.pressure, s.timeStamp, now, e.buttons);
		const within = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
		for (const s of within) row(1, s);
		row(within.length ? 2 : 0, e);
	};
	const overPage = (el) => !!(el && el.closest && el.closest('.foolscap-scroller'));

	const heard = ['pointerdown', 'pointermove', 'pointerrawupdate', 'pointerup', 'pointercancel', 'pointerover', 'pointerenter', 'pointerout', 'pointerleave'];
	for (const type of heard) {
		window.addEventListener(
			type,
			(e) => {
				if (e.isTrusted && e.pointerType === 'pen') note(e);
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

	/** What was heard since the last asking, with what is needed to read it. */
	rig.log = () => {
		const F = window.foolscap;
		const out = JSON.stringify({
			heard: rig.heard,
			told: rig.told,
			dpr: window.devicePixelRatio,
			origin: performance.timeOrigin,
			zoom: F?.surface?.layout?.zoom,
			settle: F?.tools?.settle,
			tail: F?.tools?.tail,
			motion: F?.tools?.pens?.[F.tools.pen]?.motionSmoothing,
		});
		rig.heard = [];
		return out;
	};

	window.__rig = rig;
})();

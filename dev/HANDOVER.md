# Handover, 28 November 2026

Written at the end of a long working session, for whoever picks this up next. `CLAUDE.md` has the standing rules; this is the state of play.

## Where it stands

- `master` is at **0.4.8**. Everything below is on it.
- The owner writes with the fountain pen on an iPad Pro with an Apple Pencil, installs through BRAT, and tests by feel. He is part-way through the tests listed under "Being tested now".
- Nothing from 0.4.4 onward has been confirmed on the iPad except where it says so.

## The question

Noteful "feels a touch more flowy and precise". The work of the day was finding out why, by measurement where possible.

### Ruled out

- **The plugin's own speed.** On the iPad: pen samples reach the plugin about 2 ms after the pencil makes them; the plugin spends about 0.1 ms on each (1.0 ms worst); 120 frames a second; no late ink.
- **Delay against Noteful.** Filmed at 240 fps, both apps put ink where the nib was about 40 ms later: Noteful 39 ms (34 to 41), Foolscap 42 ms (39 to 44). The method is an estimate (see `dev/checks/README.md`) and the difference is inside its noise. Noteful does not hide the delay either.
- **Touch events instead of pointer events.** Same age, same rounding.

### Found

1. **Safari adds up overlapping coverage** (readout: `overlapping fills: summed +4.8%`), where Chrome fills the union. A stroke is therefore one outline, never overlapping pieces (0.3.2). That fix had a flaw: on the inside of turns the outline wound backwards on purpose, and where a slow hand dithered it cancelled the ink to holes. Fixed in 0.4.6; nothing winds backwards now. The owner has not yet said the holes are gone.
2. **Safari rounds the pencil's position to a device pixel** (readout: `positions: pointer 1/2 px`). This is the best explanation so far for "less precise". A line through rounded positions is a staircase. In simulation, lumpiness (how far each point sits off the line between its neighbours, device px): exact positions 0.12; rounded with plain smoothing at 2 / 4 / 6: 0.29 / 0.19 / 0.18. The owner, unprompted, called 2 and 3 gritty and 4 the limit. Plain smoothing only buys smoothness by trailing and rounding corners.
3. **Looking both ways fixes it without trailing** (0.4.7): with Smooth without trailing on, the line is fitted through a few rounding steps either side of each sample and held to the pixel the pencil reported: 0.15 in the same simulation, corners kept. The cost is a settling tail of about 0.4 mm at writing speed, longer on fast strokes. Whether the owner accepts a tail that settles is the open question; it bends "ink is final" and he knows it.

Native apps can read the pencil at sub-pixel precision. That this is Noteful's edge is an inference. The test rig below would settle it.

## Switches added today (pen settings, second tab; all off by default)

| Switch | Since | What it is |
|---|---|---|
| Lead the pen: Foolscap / Device | 0.4.4 | The tip drawn ahead from the plugin's straight-line guess or from the iPad's predicted events. |
| Ease off with speed | 0.4.5 | Motion smoothing follows the pen's speed: more when slow, less when fast. |
| Smooth without trailing | 0.4.5, 0.4.7 | Two-sided smoothing with a settling tail; also irons out pixel-rounded positions at any slider setting. |
| Nib turns with the pencil | 0.4.8 | A broad nib set, stroke by stroke, to the pencil's bearing. |

Also: "Compare on the last thing written" (redraws recent strokes each way from the pen's own samples), a hovering pencil readying the page (always on, worth about 1 ms on the iPad), and more in the diagnostics readout (sample age, late ink, the pencil's hold, roll, what the device predicted, hover).

## Being tested now, by the owner

1. Motion smoothing 5, then 2, then 0, on small tight letters and a fast zigzag.
2. Each steadying switch, and both, at low smoothing. With Smooth without trailing the readout's `steady` entry should say `steps of 0.10 mm ironed out`.
3. Lead the pen at 0 / 8 / 16 / 24 ms, then Foolscap against Device. In Device mode the readout's `lead` entry says what the iPad offered (`3 pts to 8 ms`, `no times`, or `device gave none`). That reading is wanted.
4. Width smoothing 40%, then 20% and 60%.
5. Nib turns with the pencil; and whether `roll` in the readout ever leaves 0 when the barrel is rolled.

## Not done

- **Barrel roll does not steer the nib.** WebKit's support for `twist` from an Apple Pencil Pro (the only one that reports roll) was marked experimental in 2025 and it is not known whether iPadOS ships it, or which way it counts. Wire it into `nibAngleHeld` once the owner reports what the readout shows.
- **A native test rig** (next section).
- **The comparison sheet could draw a stroke as Safari would have reported it**, beside the exact one, once a rig supplies exact positions.
- Never confirmed inside Obsidian or on the iPad, only in the harness: inserting a PDF as sheets, moving a selection to a notebook of its own, the size warning dialog, scroll position across restarts, the link picker for headings and blocks, ruling left out under pictures, link cards as wide as their title.
- Offered and not asked for: PDF pages as paper (ink over a PDF), a wet-ink layer, an eraser gesture, an import from Apple Notes handwriting.
- Litter on the owner's Mac from this session, safe to delete: `selfcheck.pdf` and `selfcheck.request` in the repo folder (untracked), and `foolscap-aa-test.html` in `node_modules/` and in a `Downloads/Archive 2026-11-27…` folder.

## The native test rig

**Purpose.** One question: does this same engine, fed exact pencil positions, feel like Noteful? If yes, the rounding is the cause and 0.4.7 is the right lever. If no, the gap is elsewhere.

**Shape.** A small iPad app: a `WKWebView` showing `dev/harness.html`, with native touch handling that reads the Pencil and tells the page. A switch chooses exact positions or the same positions rounded to half a point, as Safari gives them. Same engine, same screen, same hand.

**The door is built and checked in Chrome** (`dev/checks/told-pen.mjs`): the harness exposes

```
foolscap.pen(kind, flat, hold)
  kind  'hover' | 'down' | 'move' | 'up' | 'cancel'
  flat  the samples since the last call, oldest first: x, y, force, time
        x, y in css px of the page's viewport (points of the web view), fractions kept
        force 0 to 1; time in ms on any steady clock (the page works out the offset)
  hold  { up, round, roll, rounded }   altitude and azimuth in radians, roll in degrees,
        rounded: true rounds positions to half a css px first
```

It hands the surface plain objects shaped like pointer events. It does not make real `PointerEvent`s, because a synthetic event's coordinates may be rounded on the way through WebKit.

**The native side, not written.** Notes for whoever writes it:

- A gesture recognizer on the web view with `allowedTouchTypes` set to pencil only, so fingers still reach the page for scrolling. In its touch callbacks use `event.coalescedTouches(for:)` and, per touch, `preciseLocation(in: webView)`, `force / maximumPossibleForce`, `timestamp` (seconds), `altitudeAngle`, `azimuthAngle(in:)`, and `rollAngle` where the system has it. Send each batch with `evaluateJavaScript("foolscap.pen('move', [...], {...})")`.
- Hover: `UIHoverGestureRecognizer` gives position (and `zOffset`); send as `'hover'` so the dot, the nib angle and the page-readying all work.
- Load the page from the repo folder with `loadFileURL(_:allowingReadAccessTo:)` pointed at the repo root: `dev/harness.html` pulls `../styles.css` and `dev/harness.js`. Run `npm run harness` first. Useful query: `?hud=1`.
- The page must not scroll or zoom as a whole (it already asks not to); the notebook scrolls inside it. Points of the web view are then css px of the page.
- The Simulator has no Apple Pencil. The rig only means something on the iPad.
- The hop from native code into the page costs a few milliseconds, so this tests the shape of the line, not delay. Do not compare its delay with the camera numbers above.

**The test.** The same sentence at motion smoothing 0, plain: exact, then rounded. Then against Noteful. Then rounded with Smooth without trailing, which should land close to exact.

## Things that cost time

- The harness's `foolscap.load()` takes the old JSON form of a notebook; a `.md` notebook goes through `foolscap.loadMarkdown()`.
- Chrome antialiases a path differently as it grows, so live ink and repainted ink differ in a few edge pixels there. Two lines of `basics` read `false` for that reason and are not regressions.
- A grid of rounded positions makes exact reversals and repeated points. Any geometry in `painter.ts` has to survive them; `tests/engine.test.ts` has the cases that once broke it.
- Reloading Obsidian by script once hit the wrong window. Ask the owner to reload instead.

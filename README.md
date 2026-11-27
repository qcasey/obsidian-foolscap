# Foolscap

Handwritten notebooks for Obsidian, built around one question: does it feel right under an Apple Pencil?

This is a first draft. It has a pen, an eraser, undo, and paper. It does not have a highlighter, lasso, images, shapes, zoom, or notebook management.

## Using it

- **New notebook**: the ribbon icon, the `Foolscap: New notebook` command, or right-click a folder. A notebook is one `.foolscap` file.
- **Toolbar** (left edge): pen, eraser, undo, redo, page settings, ink.
  - Tap the pen again to choose **ballpoint, fountain or calligraphy**, a tip size, and an ink. The second tab holds the per-pen sliders: writing pressure, min width, width smoothing, motion smoothing.
  - Tap the eraser again to set its size. It removes whole strokes.
  - Page settings: endless scroll or pages, paper colour, ruling, line height, line thickness, margin line.
- **Fingers scroll, the pen writes.** A mouse writes too, without pressure.
- **Auto paper** shows one paper on a light theme and another on a dark one (white or yellow by day; true black or grey at night). Ink is stored by name, so navy written on yellow paper becomes a pale blue on black.

## Pencil squeeze

iPadOS hands a squeeze or double-tap only to native code. Nothing reaches a plugin, so Foolscap cannot listen for it directly. What does work is the system's own escape hatch:

1. In Shortcuts, make a shortcut with a single **Open URLs** action: `obsidian://foolscap?tool=toggle`
2. Settings → Apple Pencil → Squeeze → **Shortcut**, and pick it.

`tool=pen` and `tool=eraser` also work. The catch: that setting is system-wide, so while it is on, apps with their own squeeze handling stop receiving squeezes. The `Foolscap: Switch between pen and eraser` command does the same thing and takes a hotkey.

## How the pen works

Three rules, in the order they matter.

1. **Ink is final.** A nib point is decided from the samples so far and never revised: no re-smoothing behind the pen, no swap to a "finished" stroke when the pen lifts. Smoothing is causal (`src/ink/shaper.ts`).
2. **Work per pen sample is small and done at once.** Each pointer event (with every coalesced sample it carries) restores the few pixels around the new piece of line to how they were before the stroke, and fills the stroke's shapes there as one path, directly in the event handler (`Surface.lay` in `src/view/surface.ts`). No framework, no SVG, no per-frame redraw.
3. **What is drawn is what is saved.** The file stores the nib points that were laid down (x, y, width in 1/100 mm), not raw pen data. Reopening replays the same points through the same code. Tuning the engine later does not reshape old writing.

A pen is an elliptical nib plus a response to force and speed (`src/ink/pens.ts`). The ballpoint is a round nib that barely reacts. The fountain pen is slightly oval and swells with pressure. The calligraphy pen is a broad edge held at 40°, so thick and thin come from direction, as on paper. Geometry is the nib swept along the line (`src/ink/painter.ts`).

**Lead the pen** (pen settings, off by default) draws the tip a few milliseconds ahead of the last real sample to hide screen delay. The predicted tip is never saved and is replaced by real ink on the next sample.

### Reporting pen feel

`Foolscap: Toggle pen diagnostics` shows a readout in the corner: pointer type and pressure, input events and samples per second, frames per second, and time spent per event. Those numbers say whether the pencil is arriving at 240 Hz, whether the screen is updating at 60 or 120, and whether the plugin is the slow part.

## File format

```json
{"format":"foolscap","version":1,"page":{"layout":"scroll","paper":"dynamic","day":"yellow","night":"black","ruling":"ruled","spacing":7,"lineWidth":0.15,"margin":true},"strokes":[
{"c":"navy","a":0.72,"r":40,"p":[3600,2000,22,4,-3,1,...]}
]}
```

`c` ink, `a` nib aspect, `r` pen angle; `p` is x, y, width for the first point and differences after that, in hundredths of a millimetre on a page 210 mm wide. One stroke per line. The layout is display only: switching between scroll and pages never moves ink.

Obsidian Sync skips unknown file types unless **Sync all other types** is on.

## Development

```bash
npm install
npm run dev        # watch build → main.js
npm run build      # typecheck + minified build
npm run lint
npm test           # engine checks, plain Node
npm run harness    # dev/harness.js: the notebook in a bare browser page, no Obsidian
```

Load into a vault by symlinking the repo into `<vault>/.obsidian/plugins/foolscap`, or set `OBSIDIAN_VAULT` (env or `.env`) and run `npm run copy-to-vault` after a build. `scripts/obsidian-cdp.mjs` drives a running Obsidian over DevTools (`launch`, `reload foolscap`, `shot out.png`).

`dev/harness.html` runs the real surface with a stand-in host; `?dark=1`, `?hud=1`, `?layout=pages`, `?paper=white` vary it. `node scripts/build-harness.mjs serve` watches and serves it, which is also a way to try the pen in Safari on an iPad without Obsidian.

Everything under `src/ink`, `src/model`, `src/paper` and `src/view` is free of Obsidian imports. `src/main.ts`, `src/settings.ts` and `src/obsidian/` are the only glue. The plugin's names live in `src/constants.ts`.

## Not yet

- Pinch zoom. The page is always fitted to the pane width, so a narrow pane means small writing.
- A partial ("pixel") eraser, highlighter, lasso, shapes, images.
- Ink embedded in or laid over markdown notes.
- Android and Windows pens are untested. Fingers pan there by a simple hand-rolled scroll with no momentum.
- The settings tab uses the classic API, so its rows do not appear in settings search on Obsidian 1.13+.

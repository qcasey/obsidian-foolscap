# Checks

Things that were written to answer a question about the pen or the page and were worth keeping. They are not a test suite: each prints what it found, and some leave pictures to look at. The unit tests (`npm test`) are the suite.

## In a browser

These drive `dev/harness.html` in headless Chrome with a made-up pen. Build the harness first (`npm run harness`), and again after any change under `src/`. They need Playwright and a Chrome; see the top of `lib.mjs`.

```
node dev/checks/basics.mjs
```

| Check | What it answers |
|---|---|
| `basics` | Write, undo, redo, erase, reload: is the ink the same each time? Two lines read `false` in Chrome and always have (see the file's first lines). |
| `readout` | What diagnostics says after a burst of writing. |
| `lead-from-device` | Lead the pen from the plugin's guess and from a device's predicted events. |
| `steadying` | Plain, eased, without trailing, both: ink under the pen, corners cut, pixels changed by lifting. |
| `compare-sheet` | The comparison sheet end to end. |
| `rounded-positions` | Strokes from half-pixel positions: plain at 2 and 6 against smoothing without trailing. Leaves pictures. |
| `nib-and-hover` | Nib turns with the pencil; a hovering pencil readies a tile. |
| `first-touch` | Cost of a stroke's first sample on a busy page, with and without a hover. Needs `NOTEBOOK=`. |
| `hover-copies` | Copies made under a hovering pencil are never used stale. |
| `told-pen` | `foolscap.pen()`, the door for a native shell (see `dev/HANDOVER.md`). |
| `lasso-ways` | A `[` takes the lines beside it, a finger moves what the lasso holds, a selection held at the edge carries the page, the Let go button, full screen on and off. |
| `turn-mark-dim` | The lasso's arm turns ink and its nib (two pictures to compare), undo puts it back exactly; a bookmark is added, dragged by a finger, written over by the pen, moved by the pen with the lasso, carried by the space tool, kept in the note, shown in the overview, coloured, named in the bar at the top of the page (brought above a keyboard, its help behind the info button, the name on the tab as it is typed, kept, left and undone), linked to, found by its link and removed, and its name not given again; the dim button covers the window until a tap; Insert sits after the space tool. |
| `favorites-space-turn` | Favourites with an icon and an order (inks in an order too), all of a size, and a name, an update and a way out when one is held; the favourites floating over the page: the toolbar's star, dragging, a column at either side and a row elsewhere without flickering between them, keeping its place, the × that hides it; two or three taps of a finger dim the screen, as chosen (not slow or scattered ones, not the pen's); the edge round at the screen's corners; a selection turns freely and its arm goes round with it, a tap on the arm does nothing, two put it back upright; the space tool rings what stops it; the edge set from the Page popover and kept in the notebook, the taps no longer there (they are the plugin's setting; the check stands in for it with `window.tapDim`). Leaves four pictures. |
| `quick-pens` | The pens over the page, in the row and in the ring: nothing there to begin with but a faint plus, whatever favourites there are; the plus adds the pen or highlighter in hand as it is, once; a tap takes one in hand as it was kept; held, each shows a cross and a tap takes it away; a press elsewhere ends that. The ring's spread: where the pens stand at 360°, 240°, 180° and 120° with the dot at the right, the left and the middle, that the ring is whole, how close the dot stays to the side, and the slider that sets it. Leaves five pictures. |
| `zoom-keep` | The two zoom settings (`?keep=1`, `?pinch=1`; both off in the harness unless asked for). Off: the page fits any pane and two fingers do nothing. Keep: a narrower pane keeps the page its width and slides, a wide one shows it whole, a width asked for whole is the one kept, a turned screen keeps the zoom, a notebook opened narrow starts at the remembered width. Pinch: two fingers slide the page without a redraw, zoom once spread in earnest, the button brings the whole width back, and the setting switched off with the page zoomed does too. |
| `squeeze-ring-tip` | The eraser chosen while the pen is down takes the stroke over, in both eraser modes, and undoes in two steps; a favourite in hand offers variants and the way back; the favourites in a ring: from twelve o'clock, shut and opened by the dot, dragged by the dot alone, the dot faint until dragged, the dot in sight and the pens off the edge in a corner, written through; the tip shifted, fixed and with the lean, for a pencil and not a mouse, the hover dot with it, and the sheet that sets it; the place in the notebook still known with the view out of the page. Leaves three pictures. |
| `docked-bar` | The toolbar at each of the four edges: against the edge with no gap, in the middle to begin with; a quick drag leaves it, a press held still picks it up and it slides along the edge, stays where it is let go without pressing a button, stops with its curve inside the view, and is kept per edge; buttons and popovers still work; with the overview open a bar at the right meets the overview. Then from edge to edge: slid into a corner it keeps its edge, carried out to the top it stands there and the setting follows, then to the right, and a drag called off goes back. With `?fade=40` (percent): left alone it goes to that, a press while faint works and brings it back, it stays in full with a popover open, and at 100 it never goes faint. Leaves pictures of each edge. |
| `unhighlight` | The highlighter set to take highlighting off (the eraser after its colours): a highlight it crosses is parted by the highlighter's width, the writing under it is untouched, undo puts it back, a colour picked again highlights, and the eraser itself still takes writing. Leaves a picture. |
| `overview-look` | The overview strip over three sheets of made-up handwriting with highlights and bookmarks. Leaves a picture in light and in dark to look at: do lines read as words, can the highlights be found. Then the slider is dragged past the foot of the strip (the last of the writing is still on the screen), the page is scrolled further by hand (the slider follows; a second picture) and the strip is touched halfway up (back in the writing). |
| `far-cards` | A notebook of 120 pages from a PDF keeps only the few near the view in the page; heights, words and ink over them survive the coming and going. |
| `rig-shim` | The page-side half of the native test rig (`dev/rig`): told strokes land once, the web view's own pen is stopped over the page only. |
| `redraw-toolbar-pdf`, `extract-size-scroll`, `picture-ruling`, `link-width`, `pen-settings-shot` | Page features, each named for what it covers. |

Chrome is not Safari. Chrome fills overlapping shapes as their union; Safari on the iPad adds up coverage. A clean result here says the logic is right, not that the ink looks right on the device.

## In Node

```
node dev/checks/node.mjs rounding
```

| Check | What it answers |
|---|---|
| `rounding` | What rounding positions to a pixel costs in lumpiness, and what smoothing gets back. |
| `outline-holes` | Does a stroke's outline ever wind to zero inside the ink? Silent when it does not. |
| `fill-emulator` | The outline through a stand-in for Safari's fill (`fill-emulator-lib.ts`): holes, pale pixels, edge error. |

## From a camera

`camera/` is the Python used to measure pen-to-ink delay from 240 fps phone clips of both apps (numpy, OpenCV, scipy, ffmpeg on the path). It is rough. In order:

1. `load.py` reads a band of each clip around the line being written into `.npy` (set `CLIPS=` to the folder of `.MOV` files, and the band's top row in the file).
2. `reg.py` measures how the picture shifts over time from a patch of older writing. Phone footage is not still: focus hunts and the tablet gets nudged.
3. `tip.py` finds the nib in each frame from the straight edges of the pencil's cone, good to about a tenth of a pixel. `nib.py` draws the nib's outline for masking.
4. `series3.py` follows each point the nib passed through later frames: when is it uncovered, and is there ink?
5. `an2.py` turns that into a delay. At handwriting speed the new ink is under the nib more than half the time, so it estimates the distribution from "was the ink already there when the nib moved off" as well as from arrivals it saw. `acc.py` measures how far the ink sits from the nib's path.

What it found, and how far to trust it, is in `dev/HANDOVER.md`. For a direct reading instead of an estimate, film fast zigzags with focus and exposure locked.

# Handover, 28 November 2026

Written at the end of a long working session, for whoever picks this up next. `CLAUDE.md` has the standing rules; this is the state of play.

## Where it stands

- `master` is at **0.4.23**, released on 3 December. 0.4.22 was released on 2 December, with 0.4.19 to 0.4.21 as steps on the way to it, and 0.4.18 earlier that day (see "Not done" for what is in each). Before those 0.4.14 was the last release; 0.4.15 to 0.4.17 were never tagged and first reached the iPad as part of 0.4.18.
- The owner writes with the fountain pen on an iPad Pro with an Apple Pencil, installs through BRAT, and tests by feel. He is part-way through the tests listed under "Being tested now".
- Nothing from 0.4.4 onward has been confirmed on the iPad except where it says so.

## The question

Noteful "feels a touch more flowy and precise". The work of the day was finding out why, by measurement where possible.

### Ruled out

- **The plugin's own speed.** On the iPad: pen samples reach the plugin about 2 ms after the pencil makes them; the plugin spends about 0.1 ms on each (1.0 ms worst); 120 frames a second; no late ink.
- **Delay against Noteful.** Filmed at 240 fps, both apps put ink where the nib was about 40 ms later: Noteful 39 ms (34 to 41), Foolscap 42 ms (39 to 44). The method is an estimate (see `dev/checks/README.md`) and the difference is inside its noise. Noteful does not hide the delay either.
- **Touch events instead of pointer events.** Same age, same rounding.

### Found

1. **Safari adds up overlapping coverage** (readout: `overlapping fills: summed +4.8%`), where Chrome fills the union. A stroke is therefore one outline, never overlapping pieces (0.3.2). That fix had a flaw: on the inside of turns the outline wound backwards on purpose, and where a slow hand dithered it cancelled the ink to holes. Fixed in 0.4.6; nothing winds backwards now. The owner has since looked: the holes appear to be gone.
2. **Safari rounds the pencil's position to a device pixel** (readout: `positions: pointer 1/2 px`). This is the best explanation so far for "less precise". A line through rounded positions is a staircase. In simulation, lumpiness (how far each point sits off the line between its neighbours, device px): exact positions 0.12; rounded with plain smoothing at 2 / 4 / 6: 0.29 / 0.19 / 0.18. The owner, unprompted, called 2 and 3 gritty and 4 the limit. Plain smoothing only buys smoothness by trailing and rounding corners.
3. **Looking both ways fixes it without trailing** (0.4.7): with Smooth without trailing on, the line is fitted through a few rounding steps either side of each sample and held to the pixel the pencil reported: 0.15 in the same simulation, corners kept. The cost is a settling tail of about 0.4 mm at writing speed, longer on fast strokes. The owner accepted the tail after the rig ("not bad", could get used to it), and the switch is on by default from 0.4.9. It bends "ink is final" and he knows it.

Native apps can read the pencil at sub-pixel precision. That this is Noteful's edge was an inference; the rig has since borne it out (next section).

### Settled with the native rig, 28 November, on the owner's iPad Pro

One sitting, the owner's hand, not blind. Motion smoothing 0 and every switch off unless said. The sentence was "Sphinx of black quartz, hear my vow" and a zigzag.

1. **The iPad gives a native app finer positions than Safari passes on.** Every pencil position the rig read fell between half points (the bar said 100%).
2. **The rig is a fair instrument.** "Rounded like Safari" and "Safari's own" felt identical.
3. **Rounding is the cause.** Exact felt best. With the rig drawing at 120 frames a second, the owner called Exact and Noteful "functionally identical". So the engine, fed what Noteful is fed, feels like Noteful; nothing else is missing.
4. **Smooth without trailing closes most of the gap, on the rig's own rounding (see the correction below for the web view's).** Rounded with it on looked the same as Exact at a glance (readout: `steady 0 untrailed, steps of 0.09 mm ironed out`). The owner notices the tail settling, calls it "not bad", could get used to it. Exact still felt 10 to 15% better; he thinks that is splitting hairs. A blind test of Exact against rounded-with-the-switch was considered and not done.
5. **A web view in an app draws 60 times a second** unless WebKit's `PreferPageRenderingUpdatesNear60FPSEnabled` is turned off, which the rig does through a private list. At 60 there was "a very slight difference" from Noteful; at 120 none. The owner, who has a sharp eye for refresh rate, had not noticed the 60 by looking. Obsidian measured 120 earlier, so the plugin is not held back this way.
6. **Barrel roll reaches a native app and not a page.** The readout showed roll moving (273°, 23°) when the shell told it; in Safari's own it stayed 0. WebKit on this iPadOS has the switch `ExposeRollAngleAsTwistEnabled` and it is off by default. A plugin cannot turn it on.
7. **What the iPad predicts:** `1 pts to 4 ms`. One point, about 4 ms ahead.
8. **Taste, not measurement:** the owner finds a lower minimum width (30%) the dial that makes writing feel "fluid", thin to wide strokes feeling better in the hand.

### A correction the same afternoon: the web view hands samples over twice

Finding 2 held only with everything off. With Smooth without trailing on, "Safari's own" was plainly gritty where "Rounded like Safari" was clean (the owner writes at no zoom, then zooms in to look; written zoomed in, nothing shows). The rig was given a recorder (**Save log**: the pencil as the app sees it beside everything the web view tells the page) and one log, 17 strokes in Safari's own, says why:

- Positions are rounded to the nearest half css px, times to a whole ms, pressure is untouched, and almost no samples are missing (8 of 1153). The rig's rounding was a fair copy of all that.
- **Most pointermove events arrive twice in a row with the same coalesced samples.** The page was handed 2142 samples for 1187 the pencil made. So time runs s1, s2, s1, s2, s3, s4, s3, s4: back a step every event. A hovering pencil's moves were not repeated.
- Put through the pen as handed (`dev/rig/replay.ts`): plain, 32 µm lumpy and 369 places where the line doubles back; without trailing, **83 µm and 678**. With the repeats left out: 31 and 24 µm, the same as the rig's rounding (31 and 25). Smoothing both ways is hit hardest because it fits a line through samples by their times.

0.4.11 makes the pen ignore a sample from before the last one, or the last one over again (`Shaper.old`), and the readout's `positions` line says what share were `given twice`. **Not known:** whether Obsidian's web view repeats events too, or only the rig's. It may come from the rig's own switch for 120 frames a second, or from pointer capture; neither was tested. `given twice` read inside Obsidian settles it. If Obsidian does it, every version before 0.4.11 drew on doubled samples, and the "reversals and repeated points" blamed on rounded positions further down were partly this.

What follows from it: a plugin lives in Obsidian's web view and only ever gets rounded positions, so Exact is out of reach there. Smooth without trailing is the lever that is left, and its tail is the thing to shorten. The owner chose to have it on by default (0.4.9). Settings already saved keep what they had, so on his iPad it is whatever he last set.

## Switches added today (pen settings, second tab; off by default except Smooth without trailing, on from 0.4.9)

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

- **0.4.12, a list from the owner, none of it yet run inside Obsidian or on the iPad.** Checked in Chrome (`dev/checks/lasso-ways.mjs`) and by unit test: a `[` or `(` lasso takes the lines beside it (`bracketSide`), a finger moves a selection, a selection held at the edge of the view carries the page, a Let go button, full screen. Only type-checked: the Report lag command; other files opening in a new tab when a notebook is in front (a patch on `WorkspaceLeaf.openFile`; going back and forward in a tab's history is left alone); full screen's hiding of the app's own bars (class `foolscap-full` on the body, selectors guessed from the desktop app); the `touchstart` that keeps the page from scrolling under a finger drag. The owner saw a searched note "render lines on top" when opened over a notebook; why was not found, and the new-tab rule sidesteps it.
- **0.4.13:** the toolbar can also float along the top or bottom, and full screen has a place of its own for it (`toolbarFull`). Seen in Chrome only. It also takes out a strip the height of the status bar that covered the top of the page in full screen on the iPad: the app already keeps clear of the status bar, and 0.4.12 kept clear of it a second time.
- **0.4.14:** a third handwriting reader, anything that speaks the OpenAI chat API (base URL, optional key, model; no default model). Unit-tested against made-up answers only: no real server has been asked. It sends no length limit and no temperature, because servers disagree on both.
- **0.4.15 to 0.4.17, PDFs.** The owner did not want PDFs in Insert, so that is gone (the page still knows how to lay several cards down as sheets, `addSheets`, and nothing in the app calls it now). In its place a PDF's file menu has *Convert into a notebook*. It went through two designs in a day:
  - *0.4.15, 0.4.16: a picture file for every page.* Dropped before release. The owner: "cluttering an attachments folder with 500 images is wrong", and deleting the notebook left them behind.
  - *0.4.17: the notebook points at the PDF* (as Excalidraw is believed to; a web search did not confirm it). A sheet's card is `![[doc.pdf#page=3|pdf page]]` (`pdfPageCard`, `pdfPageOf` in the model) and `PdfPages` in `obsidian/pdf.ts` draws the page from the PDF onto a canvas: at once on a notebook's own page, only while in view where a notebook is shown inside a note. One PDF is opened once however many pages show, pages are drawn one at a time, and it is closed 20 s after the last has gone. No files are made, so there is nothing to clean up and no option to trash the PDF. Export draws pages from the PDF a sheet at a time.
  - What made a long PDF possible, kept from 0.4.16: only the cards near the view are in the page (`CardLayer.near`, two sheets either way), which needed a card's height saved in the file (`h` in its line of the ink block; older files measure every card once, as before, and save the heights next time). Each page's words (`Card.text`) are in the note's hidden comment, in a section of its own starting `:::`, once and not in the ink block; `locate` turns a search hit there into the card.
  - A renamed PDF: Obsidian rewrites links it can see, which is the copies of the cards in the comment; `followRenames` in `model/markdown.ts` takes the names from there when the note is read.
  - *0.4.19, after the owner's first look on the iPad (2 December):* two faults. Pages were drawn 1654 px wide whatever the screen, "a LOT lower res than the PDF"; they are now drawn at the size they are seen (`getBoundingClientRect` times the pixel ratio), up to 8.5 million pixels a page, and cards stay in the page 350 mm either side of the view where it was 600, to pay for it. And a PDF's page that was not the shape of a sheet (his was sideways) left the rest of the sheet showing as paper with the margin line; a converted PDF is now a scrolling notebook with its pages one under another, 3 mm apart, no ruling and no margin line (`sheetCards`, which keeps its name). Notebooks converted before that keep their sheets; convert again to get the new arrangement. 0.4.20 gives a converted PDF white paper by day (the owner's own night paper by night), because the yellow of his paper showed in the strip between pages and beside the page by the scrollbar. 0.4.21: ink written over a page was hidden under it. The rule that lets ink show through a picture was written for `img`, and a page is a canvas; the Chrome checks missed it because the harness stands a page in with an `img`. 0.4.22: a scanned book (316 pages of sudoku, every page a JPEG 2000 and JBIG2 image) converted to blank white pages. The app's PDF.js keeps those decoders, its fonts and its character tables in files of their own (`/lib/pdfjs/wasm/` and beside it), and has to be told where; the plugin opened PDFs without saying, and PDF.js only warns in the console. `PARTS` in `obsidian/pdf.ts` now gives the places the app's own viewer gives, read out of the desktop app's bundle. Reproduced and fixed against that PDF with PDF.js 5.7 from npm in Chrome; not yet seen in the app. Not done: a page stays as sharp as it was drawn when the notebook is zoomed, so print softens where ink does not. Sharp at any zoom would mean drawing only the part in view, as the ink's tiles do. The export still cuts a scrolling notebook every 297 mm, which now falls across a PDF's pages.
  - **Tested where:** the file format, renames and layout by unit test; the coming and going of cards in Chrome (`dev/checks/far-cards.mjs`); `PdfPages` against PDF.js 4 from npm in Chrome with stand-ins for Obsidian (a scratch page, not kept): two real PDFs drawn, words read, a missing page, lazy drawing and letting go. **Never run inside Obsidian or on the iPad**, where PDF.js is whatever version the app carries. A version before 0.4.16 that saves such a notebook drops the words and the heights.
- **0.4.18, a list from the owner (2 December), released that day and not yet run inside Obsidian or on the iPad.** Checked in Chrome (`dev/checks/turn-mark-dim.mjs`) and by unit test:
  - *An arm on what the lasso holds turns it* about its middle (`rotateStroke`; the nib's angle turns with the ink, kept to the tenth of a degree the file holds). Cards do not turn: one held with ink stays upright and its middle is carried round, and cards alone get no arm. Within 3° of upright or a quarter turn it settles there. Turned past the edge of the page or its sheet, it is slid back on. The arm goes below the selection when there is no paper above it.
  - *Insert now sits after the space tool* in the toolbar, ahead of undo (the owner first wrote "expand", meaning the space tool, and it was briefly put after Full screen).
  - *Bookmarks* (Insert → Bookmark): `Notebook.bookmarks`, saved as `marks` in the ink block's first line (and in the old JSON form); a notebook with none is written byte for byte as before. `view/bookmarks.ts` is the tabs. A finger or mouse drags one; the pen does only with the lasso in hand and otherwise writes over it, so writing is never caught on one. The space tool carries those below the pen. They are red lines in the overview. They are not in exports or where a notebook is shown inside a note. A drag does not pull the page along at the edge of the view. A toolbar floating at the left lies over the page's left edge, so the tabs are made long enough to show past it (`clearTabs`); the owner may prefer something else there.
  - *Dim the screen*: Settings → Dim button, off by default; the button covers the whole window (a cover on the body, above the app's own bars) until a tap. The owner's note said "for privacy for 5 seconds"; this was read as what it is for, not as a timer, and there is none. A page cannot turn the device's own brightness down.
- **0.4.23 (3 December), released that day and not yet run inside Obsidian or on the iPad.** (A tag and release named 0.4.19 were made for the same code by mistake, by a session that had not seen 0.4.19 to 0.4.22 go by; its manifest says 0.4.22. It is safe to delete.) Checked in Chrome (`turn-mark-dim`, `light-resize`) and by unit test:
  - *Bookmarks have colours* (five, `BOOKMARK_COLORS`; a tap on a tab opens its buttons; the colour last picked is the next new one's, `tools.bookmark`) *and names* (`mark-1` and up, `nextBookmarkId`). A number once given out is not given again: the notebook keeps the highest (`Notebook.marked`, `marked` in the file), because the owner did not want a link to a removed bookmark landing on a later one. The name shows among a bookmark's buttons and pressing it asks for another (`nameBookmark`, `bookmarkName` tidies what is typed); links with the old name are not rewritten. A link `[[Notebook#^mark-3]]` opens the notebook at the bookmark: `setEphemeralState` reads the subpath (`blockOf`) and calls `showBookmark`. **This leans on the app handing a notebook view the subpath of a block it has never heard of**, as it does `#Page 3`; that is not known until it is tried in Obsidian. The link button copies what `generateMarkdownLink` gives. The app's own index knows nothing of these names, so no suggestions while typing and no embedding (the owner asked for none). He then asked whether suggestions could be had. The way would be to write each bookmark into the note as a real block (a line ending `^mark-3`); it turns on whether the app indexes block names inside a `%%` comment, which he was asked to try. If it does, the lines can live in the hidden comment; if not, they would have to be text that shows wherever the note is shown as Markdown or embedded. The file now keeps each bookmark as `{y, id, c}`; 0.4.18 reads only bare numbers and so drops them.
  - *The Insert popover has no descriptions.*
  - *Lighter turning (experimental, Settings, off by default)*: the owner found turning the iPad between landscape and portrait "clunky", "janky or massive". He sent a video; only one still of it could be seen, so the cause is a guess: every step of a resize threw away all the tiles and drew the page again (`rebuild`). With the switch on, a change of width scales the column as a picture (`fitAsPicture`, the same trick as the pinch) and rebuilds once, 200 ms after the last change. In Chrome a turn in 8 steps is 8 fresh layouts off and 1 on. Whether the iPad resizes in steps at all, and whether this is what he felt, is for him to say. Not done while zoomed in. If it is not this, the next suspects are the app's own layout and the cards being laid out again.
- **Asked for and left until full screen has been tried:** blending the app's tab bar and the toolbar better (a shadow, say).
- Something on the owner's Mac rewrites `manifest.json` in this folder onto one line now and then (the folder may be a live plugin folder). `git checkout manifest.json` before bumping the version.

- **Barrel roll does not steer the nib, and cannot yet.** WebKit keeps roll from pages (`ExposeRollAngleAsTwistEnabled`, off). At the owner's asking, 0.4.9 took the roll reading out of the readout and the mention of it out of the help. The harness door and the rig still pass roll (as `twist`), unused. The rig could turn the WebKit switch on to learn which way `twist` counts, for the day WebKit ships it.
- **The hover dot cannot turn with the hand.** With Nib turns with the pencil on, strokes turn, but the dot keeps the angle of the last stroke. In the rig the readout's `round` follows a hovering hand when the shell tells the page, and stays put in Safari's own: WebKit does not tell a page how a hovering pencil is held. The help and README now say so (0.4.10).
- **New in 0.4.10 and never run inside Obsidian or on the iPad:** a tap on the status bar no longer scrolls a notebook to its top (the plugin stops the app's `statusTap` event while a notebook is in front; this leans on listeners that capture being called first, which is how current WebKit orders them); and `obsidian://foolscap?...` with no notebook in front opens the notebook last used (`lastNotebook` in settings) instead of switching tools, at the end of what is written if it had to open a new tab.
- **The tail of Smooth without trailing** is what now stands between the plugin and Exact. Two things were tried on 28 November, in simulation only (the wavy line of `tests/engine.test.ts`, positions rounded to half a css px, motion smoothing 0):
  - *Drawing the unsettled stretch where it will probably end up* (a line or a curve fitted to the samples behind it, looking back 1 to 6 times the wait) did not work and was not shipped. How far tail points sat from where they settled, rms: 22 µm as it is; 25 to 58 µm with a line; 27 to 42 µm with a curve. Only on a slow stroke did a curve help, 17 down to 14 µm. The reason is plain once measured: the tail is off by the rounding itself, and the samples behind it are too few and too curved to guess the fraction from.
  - *Waiting less* works and is in 0.4.10 as **Settling tail**: Long (as before), Medium (70% of the wait), Short (45%). At a writing pace the tail is about 0.43 / 0.33 / 0.25 mm and the lumpiness of the settled line about 15 / 17 / 23 µm, against 12 for exact positions and 39 for rounded ones left alone. The owner is to try them on the iPad and say which should be the default.
- **A blind test of Exact against rounded with Smooth without trailing**, if the 10 to 15% ever needs proving. The rig would need a hidden, shuffled choice.
- **The comparison sheet could draw a stroke as Safari would have reported it**, beside the exact one. The rig now supplies exact positions.
- Of the tests under "Being tested now": holes gone; nib turns (see the dot, above); Lead the pen and width smoothing, the owner cannot tell a difference.
- The fountain pen's minimum width stays at 50% by default. The owner writes at 30% and calls that his own taste.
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

**The native side is written** (`dev/rig`, see its README) and has run on the owner's iPad Pro; what it found is above. Its page-side script passes `dev/checks/rig-shim.mjs` in Chrome. It reads touches at the window rather than with a gesture recognizer, so the web view's own gestures cannot get in its way, and it stops the web view's own pen events in the page so strokes are not drawn twice. The notes it was written from:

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

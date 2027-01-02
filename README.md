# Foolscap

Handwritten notebooks for Obsidian, built around one question: does it feel right under an Apple Pencil?

It has three pens, a highlighter, an eraser, a lasso, a tool for opening and closing space, cards for links, pictures and text, paper, an overview strip and zoom. It does not have shapes, a ruler, or notebook management.

## What is different

Foolscap was written by someone who had found one handwriting app he liked and wanted that feeling inside his notes. These are the choices that came out of it.

### The pen

- **Ink is final.** The line under the nib is the line you keep. Nothing is re-smoothed behind the pen or swapped for a tidier stroke when it lifts, so your handwriting never shifts after you have written it.
- **Old writing stays as written.** The file holds the line that was drawn, not raw pen data to be worked out again. Changing a pen's settings, or a later version changing the engine, does not reshape what is already on the page.
- **Pens are nibs.** One family runs from ballpoint through fountain pen to a broad-edged calligraphy pen held at an angle. Thick and thin come from pressure and direction, as they do on paper.
- **Settings you can learn.** Getting a pen right takes many small changes. Every slider has single-step buttons, an explanation with a live sample of what it does, its default written out, and a reset of its own. A pen you have got right is kept whole as a favourite.
- **You see the nib before it lands.** A hovering Pencil shows a dot in the nib's shape and at its angle, with its size and strength set per pen.
- **The eraser tidies.** It removes only what is under the circle, so the tail of a letter can be cleaned up without losing the letter.
- **Squeeze for the eraser, squeeze back.** Back to whichever tool you were holding, not always the pen.
- **The same line on every screen.** An iPad and a desktop fill shapes differently. Ink is drawn so that both give the same weight and the same soft edge.

### The page

- **Fingers scroll, the pen writes.** Two fingers zoom, but only once they spread or close in earnest; until then they slide the page. A resting hand does nothing.
- **Margins are for writing.** The toolbar can sit in the pane's title bar and leave the whole page free.
- **Paper follows the time of day.** White or yellow by day, true black or grey at night. Ink is kept by name, so it stays readable when the paper changes under it.
- **One long sheet, or pages.** Switching between them never moves ink. An overview of the whole notebook appears when you ask for it and stays out of the way otherwise.
- **Room where you need it.** Drag in a gap to push everything below it down, or to close the gap up.

### The notebook

- **Handwriting stays handwriting.** It is never converted to type. A hidden text copy can be kept beside it so that search finds what you wrote, made by a reader you choose: an Ollama server of your own, Claude with your own key, or any OpenAI-compatible server. With none set up, nothing is sent anywhere.
- **A notebook is a note.** It is a Markdown file, so it has properties, tags, links, backlinks and embeds like any other, and the ink is stored so that a search never lands in it.
- **What you put on the page is Markdown too.** A link, an embedded note, a picture or a line of text is a card drawn by Obsidian itself. Its links are real links, and the pen writes straight over it.
- **Easy in, easy out.** Notebooks from Noteful come across stroke for stroke, erasures included. Any notebook exports as PNG or as a PDF that can be searched.
- **Pen feel can be reported.** A diagnostics readout shows what the pencil, the screen and the plugin are each doing, for the times something feels off and words are not enough.

## Install

With [BRAT](https://github.com/TfTHacker/obsidian42-brat): **Add beta plugin** → `qcasey/obsidian-foolscap`. Works on desktop and iPad.

## Using it

- **New notebook**: the ribbon icon, the `Foolscap: New notebook` command, or right-click a folder. A notebook is a Markdown note that the plugin opens as a notebook (see [File format](#file-format)). In the quick switcher, the app's own or Quick Switcher++, a notebook's row carries the notebook icon beside its name. In the file list it carries the same icon, in place of the row's file icon where the app shows one. After its name it has the word NOTEBOOK, as a canvas has CANVAS.
- **Toolbar**: pen, highlighter, eraser, lasso, space, insert; undo, redo; page settings, overview, zoom, full screen; ink. A tool's button selects it; pressed again it opens that tool's settings. It stands at an edge of the page (left, right, top or bottom), joined to the edge like the tab of a folder, or sits in the pane's title bar (Settings → Toolbar), which leaves the whole page free. At an edge, hold a finger, the pencil or the mouse still on it for a moment and it is picked up: slide it along its edge and let go, and it stays there (each edge keeps its own place; near the middle it settles in the middle). Carried out into the page and towards another edge, it goes to stand at that edge instead, and the setting follows. Left alone for four seconds it goes faint, so the page shows through, and comes back at a touch or when the pencil or mouse is over it; it works as usual while faint. How faint is set in tens of a percent (Settings → Toolbar opacity when idle: 30 to begin with, and at 100 it never goes faint). At an edge it keeps that edge in full screen. Full screen has no title bar, so a toolbar that lives in the title bar is given an edge for then (Settings → Toolbar in full screen, which is only there while the title bar is chosen).
  - **Pen**: ballpoint, fountain or calligraphy, a tip size, and an ink. The **+** after the inks adds a colour of your own. The star keeps the pen in hand, with its ink, size and every setting, as a **favourite**; favourites sit at the top, four to a row, each shown as the kind of pen it is, in its ink, beside the line it makes, over its name or its size. The star is only there while the pen in hand is not yet a favourite. Hold a favourite, or an ink, for a moment and drag it to put the row in another order. Hold a favourite and let go, and it offers a box for its name, a button that removes it and, when the pen in hand is not that favourite, **Update**: the pen in hand as it is now takes the favourite's place and keeps its name, which is how a favourite that has since been adjusted is kept again. With a favourite in hand, the dice at the end of the row of pens (Try a variant) puts in hand the same pen with a few settings changed: finer, bolder, thin to wide, steadier, the same hand as another kind of pen, and so on, each named for what to expect. Every variant is worked out from the favourite and never from the variant before; press again for another, none comes twice until all have been seen, and one that is already a favourite of yours is left out. The favourite is not touched: **Back** returns to it, and the star keeps a variant that is liked. *Favorites over the page*, at the foot of this tab, chooses Off, Row or Ring (see Favorite pens below). The second tab holds the per-pen sliders: writing pressure, min width, width smoothing, motion smoothing (with its two switches and a side-by-side comparison on your own writing), and the size and opacity of the hover dot. *Tip position (experimental)* there moves the line a little way off from where the pencil says its tip is (see [Pen feel](#pen-feel)). The (i) beside each explains it and gives its default; the arrow beside that puts the one slider back to its default.
  - **Highlighter**: a chisel tip in five colours. It tints the page without covering the writing, on light paper and dark.
  - **Eraser**: removes only what is under the circle, so a letter can be cleaned up; or whole strokes, if you switch it.
  - **Lasso**: draw a loop around writing or cards to take hold of them, or tap a single one. A bracket does for whole lines: draw a `[` or `(` beside a line or two and it takes everything level with it, out to the edge of the page (a `]` at the far side takes what is to its left). Drag to move, with the pen or a finger; drag the corner to resize; drag the arm that stands off the top edge to turn it (ink turns, and a broad nib's angle with it; a card stays upright and is carried round). It turns freely and settles nowhere, and the arm goes round the frame with it, so it shows which way up the ink now is; two quick taps on the arm put the ink back upright, where it would have been, for as long as the lasso still holds it. Held near the top or bottom of the view, a selection carries the page along with it. The buttons above copy, duplicate, delete and let go. What you copy can be pasted into any notebook.
  - **A drawing in a notebook of its own**: with ink in the lasso, *Move to a notebook of its own* takes it out of this notebook and leaves it showing in the same place, drawn from the new one. A dense drawing can be thousands of strokes; this keeps them out of the notebook's own file (see [How big a notebook gets](#how-big-a-notebook-gets)). Pick it up with the lasso to move it; tap it with a finger to open it and draw on.
  - **Space**: put the pen down in a gap and drag down to push everything below further down, or up to close the gap. On ruled paper it moves a whole line at a time. Closing stops where the writing below would meet the writing above; pull further and the two things that would meet are ringed in red, and the label says why it goes no closer (on ruled paper that may be less than a whole line of room).
  - **Full screen**: gives the notebook the whole window, hiding the app's tabs, title bar and side panes (the device's own status bar stays). The same button, the small one that appears in the top corner, or the `Full screen on or off` command brings them back, and so does going to anything that is not a notebook.
  - **Insert**: a link to a note, an embedded note, an image from the vault, a photo from the device, or some text. Each is a *card*: a small block of Markdown on the page, drawn by Obsidian itself, so `[[links]]` in a card are real links and the note they point to lists the notebook under its backlinks. The pen writes straight over cards. Pick one up with the lasso to move, resize or edit it. A finger tap on a link follows it (ctrl- or cmd-click with a mouse).
  - **Bookmark** (under Insert): a coloured tab at the left edge of the page that keeps a place. Drag it up or down with a finger, or with the pen while the lasso is in hand; with any other tool the pen writes straight over it. Tap it for its buttons: five colours (a new bookmark comes in the colour last picked), its name (press it to give it one of your own), a link, and Remove. A name of your own is written on the tab in a hand; the names bookmarks come with are not. Naming is done in a bar at the top of the page, clear of the keyboard on the screen, and the page moves if the bookmark would be under the keyboard; the tab shows the name as it is typed. Enter or the tick keeps it, Escape, the cross or a press on the page leaves it, and the ⓘ says what a name may hold and what it does to links. Opening or closing space above a bookmark carries it along with the writing. Each shows in the overview as a line of its own colour right across, so the places kept are plain to see and a touch there goes to one. Where the toolbar floats at the left, the tabs are longer, so they show past it.
  - **Linking to a bookmark**: a bookmark has a name, as a block of a note has: `mark-1`, `mark-2` and so on. Its link button copies a link such as `[[Notebook#^mark-3]]`; pasted into any note, the link opens the notebook at that bookmark. It can be written by hand too. The app does not know the notebook's bookmarks, so it will not offer them while a link is being typed, and such a link cannot be embedded with `!`. A bookmark keeps its name wherever it is dragged, and the name of one that is removed is never given to another, so a link to a bookmark that has gone finds nothing rather than the wrong place. Press the name among a bookmark's buttons to give it one of your own (`chapter-2`): letters, digits and hyphens, and no two alike. Links made with the old name are not rewritten and stop finding it.
  - **Linking and embedding part of a note**: when choosing what to link to or embed, type the note's name, then `#` to pick one of its headings or `^` to pick one of its blocks of text, as when writing a link in a note. A block that has no id yet is given one, written at its end in its own note. A link takes up only the width of its words.
  - **Pictures and ruling**: a picture lets the page show through, so ink written on it shows. The ruled lines are left out under it, so they do not run across the picture.
  - **Writing on a PDF**: *Convert into a notebook* in a PDF's file menu (or the `Convert this PDF into a notebook` command while it is open) makes a notebook beside it under the same name, with its pages one under another down a plain white scrolling page, each at its own size and way round, ready to be written and highlighted on: a puzzle, a form, a list. The notebook does not copy the PDF. Each sheet names a page of it, and the page is drawn from the PDF as it comes into view, so the vault gains one small note and no pictures, and the PDF has to stay where the notebook can find it. The words on each page are kept, hidden, in the notebook, so search finds them and lands on the right page. If the PDF is renamed or moved inside Obsidian, the notebook follows it. On night paper a page is shown light on dark so the ink over it stays visible.
  - **Page**: endless scroll or pages, paper colour, ruling, line height, line thickness, margin line.
  - **Overview**: the whole notebook in miniature down the right-hand side, with sheet numbers. Drag it to move through a long notebook. It ends half a screen below the last of the writing, so the slider cannot be dragged off into empty sheets; a finger on the page still scrolls as far as you like, and the strip follows. In a wide pane it is wider (up to 140 points, from 92), so the writing in it is larger. Writing is drawn fine, so lines and words keep their shape; each highlight is drawn in a strong colour and flagged at the strip's right edge, and each bookmark is a line right across.
  - **Zoom**: a two-finger pinch (or ctrl-scroll, or a trackpad pinch) zooms up to 5×; "Fit" appears when you are back at the full page width, and the zoom button in the toolbar goes straight there. Two fingers moved together slide the page, and zoom only once their spread has changed by about 8%, so that a slide is not taken for a pinch. With *Settings → Zoom → Two fingers always zoom* off, two fingers zoom only while the toolbar's button is on, as they did up to 0.4.28.
  - **A narrower pane keeps the writing its size.** Give the notebook less room (another app beside it, a sidebar opened, a split) and the page is not shrunk to fit: part of it shows, to be slid across with a finger, and it is whole again when the pane is wide enough. A notebook opened in a narrow pane starts at the width the page last stood whole on this device. Bring the whole width back in a narrow pane (the zoom button, or a pinch to "Fit") and that is the size kept from then on. Turning the screen keeps the zoom, not the size. *Settings → Zoom → Keep the size of the writing in a narrower pane*, off, always fits the whole width, as up to 0.4.28.
  - **Pens over the page** (the painter's palette): shows or hides a row of large buttons floating over the page, so a pen is one tap away. It starts with nothing in it but a faint **+**, which adds the pen or highlighter in hand as it is now: a pen with its ink, size and every setting, a highlighter with its size and colour. The same pen at another size is another pen, and nothing is added twice; there is room for twelve. This is a list of its own: the favourites in the pen's settings are not put here unless you add them. A tap takes one in hand. Hold the row still for a moment and each shows a small **×**: a tap on one then takes it away, until you press anywhere else. Drag the row anywhere, by a pen in it or its rim; it stays where it is put, in every notebook. Taken to the left or right side of the view it stands there as a column. Held, it also shows an **×** at its corner that hides it, as the star does. As a **ring** instead (pen settings → Pens over the page), the same pens stand in a circle round a grey dot, the first at twelve o'clock and the rest clockwise, with the **+** last. A tap on the dot shuts the ring down to the dot alone and opens it again; only the dot drags it. The pens lie on a band that is half seen through, and the pen writes through all of it but the pens themselves. The dot is faint until it is being dragged. It can be dragged as near an edge of the view as leaves the dot itself in sight, and the ring stays where it is put, with the pens on that side running off the edge. A ring that has never been dragged moves in far enough to be whole when opened, and goes back when it is shut. **Ring spread** (pen settings, under Pens over the page) sets how much of a circle the pens stand round, from 120° to the whole circle in steps of 30°. Less than the whole is a fan that opens into the page, away from whichever side of the view the dot is nearer, with the first pen at its top end; the fewer the degrees, the farther out the pens stand, so that they do not touch. A fan needs no room behind it, so its dot can stay close against the side. In the ring a pen has no size written under it, so two of one colour look alike there.
  - **Dim the screen**: a button that is only there if asked for (Settings → Dim button, off to begin with). It darkens the whole window so nothing on it can be read, until the screen is tapped again. The tap that lifts it does nothing else. *A finger dims the screen*, in the plugin's settings (Off to begin with, and the same for every notebook; until 0.4.36 each notebook kept its own), does the same without the button: two quick taps in one place, or three, as chosen, with a finger and never the pen. A first tap that lands on a link in a card still follows it.
- **Edge of the page**, in the Page popover: a thin line or a soft shadow just inside the edge of the notebook. The line is the colour of the app's own bars; the shadow is faint, light on night paper and dark by day. On an iPad they follow the round corners of the screen wherever a corner of the notebook lies in one. On a screen whose black is truly black a black page cannot be told from the frame round the screen; this shows where it stops. Off to begin with, and each notebook's own: it is kept in the note with the rest of the page's settings, and *Use for new notebooks* carries it to new ones.
- Every slider has a − and + beside it for single steps.
- **A notebook keeps its tab.** Any other file asked for while a notebook is in front (a search result, today's daily note, a link in a card) opens in a tab of its own beside it, not in the notebook's place.
- **Fingers scroll, the pen writes.** A mouse writes too, without pressure. On an iPad, a tap on the clock at the top of the screen does not throw a notebook back to its top, as it does a note. A hovering Pencil shows the nib where it will land, at the nib's own shape and angle.
- **Auto paper** shows one paper on a light theme and another on a dark one (white or yellow by day; true black or grey at night). Ink is stored by name, so navy written on yellow paper becomes a pale blue on black. A colour of your own keeps its one value by day; on night paper a dark one is shown at the opposite lightness so it stays readable.
- **Embedding**: `![[My notebook]]` in any note shows the notebook's ink there, cropped to what is written.
- **Export**: *Export as PDF* and *Export as PNG* in the notebook's ⋯ menu (and as commands) write a file beside the notebook. The PDF is A4 pages; each page is a 200 dpi picture, with the handwriting text (below) laid invisibly over it so the PDF can be searched.

## How big a notebook gets

Handwriting is a lot of points. A page of writing is around 100 KB, and a notebook you write in every day for a couple of months reaches a few megabytes. That matters if a sync service limits how big one file can be: Obsidian Sync takes files up to 5 MB on its Standard plan.

- Ink is packed tightly: about three and a half characters a point, without rounding anything off.
- Settings → Size can show a warning sign in the toolbar once a notebook passes 4.5 MB. Pressing it says what can be done; it can be put off for a week.
- A big drawing is the usual culprit. Lasso it and move it to a notebook of its own.

## Searching your handwriting

Obsidian's search cannot read ink. If you set up a reader (Settings → Handwriting text), a text copy of each page is kept inside the notebook, hidden. Search then finds your handwriting like any other text, and opening a result takes you to the page it is on.

- The ink is never converted, replaced or changed. The text is only ever a hidden copy.
- If a page cannot be read while you write (no network, say), nothing interrupts you and it is tried again later. Only *Read handwriting now* reports a failure.
- A page is read about a minute after you stop writing on it (or only on command, if you prefer), by sending a picture of that page to the reader: an **Ollama** server of your own with a vision model, **Claude** through the Anthropic API with your own key, or anything that speaks the **OpenAI** chat API (OpenAI itself, a LiteLLM or OpenRouter gateway, LM Studio, an Ollama server's `/v1`): give its base URL, a key if it wants one, and the name of a model that can read images. With no reader set up, nothing is sent anywhere.
- *Show handwriting text* shows what has been read. A misread word can be corrected by opening the notebook as Markdown and editing the text at the bottom; it is kept until that page's ink changes.
- `[[My notebook#Page 3]]` links to a page.

## Importing from Noteful

*Foolscap: Import notebooks from Noteful* (command palette, or Settings → Import) takes notebooks exported from Noteful in its own `.noteful` format and makes a notebook from each. In Noteful, export a notebook, or everything at once, as "Noteful format".

- Strokes are brought across as they were captured: every point, the width of the line at every point, the colour, and the parts you had erased stay erased. Checked against Noteful's own PDF export, the ink lands in the same place at the same weight.
- Each Noteful page is fitted to the width of the page, so writing is the size on screen it was in Noteful, and the pages follow one another down one endless sheet.
- The notebook takes its ruling from the paper most of its pages used. Pages that used a different ruling keep their writing, but it will not sit on the lines.
- The cover is left out unless something is written on it. Typed text, pictures and shapes are not imported; the report after an import says how many there were, and anything else it could not read.
- Nothing is changed in Noteful.

The format is undocumented and was worked out from exported notebooks (Noteful 1.5), so a later version of the app may write something this does not know. It says so rather than guessing.

## Pencil squeeze

iPadOS hands a squeeze or double-tap only to native code. Nothing reaches a plugin, so Foolscap cannot listen for it directly. What does work is the system's own escape hatch:

1. In Shortcuts, make a shortcut with a single **Open URLs** action: `obsidian://foolscap?tool=toggle`
2. Settings → Apple Pencil → Squeeze → **Shortcut**, and pick it.

A squeeze then switches to the eraser, and from the eraser back to whichever tool was last in hand. A notebook that is on the screen takes the squeeze even if a sidebar or another pane was touched last. With a puzzle of the Pencil Sudoku plugin on the screen, and no notebook the active pane, the squeeze does nothing. If no notebook is to be seen when the link arrives (the app was closed, or showing an ordinary note), it brings up the notebook last used and leaves the tool alone: in its tab as it was left if it is still open, otherwise in a new tab at the end of what is written. `tool=pen`, `tool=highlighter`, `tool=eraser`, `tool=lasso` and `tool=space` select one outright. The catch: that setting is system-wide, so while it is on, apps with their own squeeze handling stop receiving squeezes. The `Foolscap: Switch between eraser and last tool` command does the same thing and takes a hotkey.

The shortcut can take a second or two to arrive, most of all the first time in a while. If the pen is already down and writing when the eraser arrives, it erases from there on without being lifted: the stroke it was writing is taken off the page and the eraser is run over where it went, since that stroke was meant as rubbing. Undo once brings back what was rubbed out and that stroke with it; undo again takes the stroke away.

## How the pen works

Three rules, in the order they matter.

1. **Ink is final.** A nib point is decided from the samples so far and never revised: no re-smoothing behind the pen, no swap to a "finished" stroke when the pen lifts. Smoothing is causal (`src/ink/shaper.ts`). The one exception is opt-in and described below under *Smooth without trailing*.
2. **Work per pen sample is small and done at once.** Each pointer event (with every coalesced sample it carries) restores the few pixels around the new piece of line to how they were before the stroke, and fills the stroke there as one outline, directly in the event handler (`Surface.lay` in `src/view/surface.ts`). No framework, no SVG, no per-frame redraw.
3. **What is drawn is what is saved.** The file stores the nib points that were laid down (x, y, width in 1/100 mm), not raw pen data. Reopening replays the same points through the same code. Tuning the engine later does not reshape old writing.

A pen is an elliptical nib plus a response to force and speed (`src/ink/pens.ts`). The ballpoint is a round nib that barely reacts. The fountain pen is slightly oval and swells with pressure. The calligraphy pen is a broad edge held at 40°, so thick and thin come from direction, as on paper. Geometry is the nib swept along the line (`src/ink/painter.ts`).

**Lead the pen** (pen settings, off by default) draws the tip a few milliseconds ahead of the last real sample to hide screen delay. The predicted tip is never saved and is replaced by real ink on the next sample. The guess is either the plugin's own, a straight line on from the speed and direction of the stroke, or the device's: an iPad predicts where its pencil is going and hands that to apps, and with **Device** chosen the tip follows those points, as far ahead as the setting allows. With diagnostics on, the `lead` entry of the readout shows how many points the device gave and how far ahead they reach.

**Motion smoothing** has two switches beside it. Ease off with speed is off by default; Smooth without trailing is on.

- **Ease off with speed** makes the smoothing follow the pencil's speed: more than the slider alone when the pencil moves slowly, where a wobble shows, and less when it moves fast, where trailing and rounded corners show. The two are equal at about 35 mm/s. However fast the pencil goes, the line is never further behind it than about 0.08 mm for each step of the slider.
- **Smooth without trailing** steadies each point from the samples just after it as well as those before, so the line stays on the pencil's path and does not cut inside turns. This is the one place a line is shown before it is final: the newest stretch (a millimetre or so) is drawn up to the pencil at once and settles by a hair as the pencil moves on. Only settled points are saved, nothing already settled is ever changed, and lifting the pencil leaves the line exactly as it last looked. It also mends what the slider cannot mend without trailing: Safari on an iPad gives a pencil's position only to the nearest device pixel (the readout's `positions: pointer 1/2 px`), so the raw path is a staircase and a lightly smoothed line has lumpy edges. With this switch on, at any slider setting including 0, the line is put through the middle of the steps and then held to the pixel the pencil reported, so corners stay where they were made. The step is worked out from the positions themselves; the readout's `steady` entry says when it is being ironed out, and how big it is.
- **Settling tail** (Long, Medium, Short; with Smooth without trailing) sets how long that newest stretch waits. Long, the default, waits for the pencil to move about three and a half pixels on, some 0.4 mm at a writing pace, and gives the smoothest line. Medium and Short wait 70% and 45% as long: less of the line is still settling under the pencil, and a little more of the staircase is left in it. It does nothing where positions are not rounded.

**Compare on the last thing written** (same tab) draws your last few strokes again from the pencil's own samples, once for each combination of the two switches, at a motion and width smoothing you pick, with the pencil's true path laid over each as a red hairline. *Use this* takes a row's settings. The samples of the last 60 strokes are kept in memory for this and never saved. It shows the shape each choice leaves on the page, not how the line feels while it is drawn.

The first line of the readout shows the pencil's hold: how upright it is (`up`), which way it leans (`round`), and the `nib` angle in use when the nib turns with the pencil. The `positions` line ends with `given twice`: the share of pencil samples the browser handed over a second time, which the pen leaves out (an iPad web view has been seen to repeat most of them). With diagnostics on, the `steady` entry of the readout gives the motion smoothing in use, with `eased` and `untrailed` after it when those switches are on.

**Tip position (experimental)** (pen settings, second tab; nothing unless set) draws the line a little way off from where the pencil says its tip is, for a hand that sees ink land to one side of the point. A knob dragged in one square sets a fixed shift, up to 4 px each way, and the square beside it is for trying it: ink written there fades after a few seconds. *More as the pencil leans* adds a shift away from the barrel (or towards it) that is the full amount with the pencil lying flat, less the more upright it is held, and nothing held straight up. It moves writing, erasing, the hover dot and the eraser's circle, for a pencil only, and not the lasso or the space tool. The hover dot goes by how the pencil was held for the stroke before, because Safari on an iPad does not tell a page how a hovering pencil is held; the dot is therefore never worse than one stroke out of date.

**Nib turns with the pencil** (pen settings, off by default; fountain and calligraphy pens) sets a broad nib square to the barrel, as on a real pen. The pencil reports which way it leans, and each stroke is written with the nib at the angle the hold gives it as the stroke begins: about the pen's own 40° in an ordinary right-handed hold, and turning as the hand turns. The hover dot shows the angle of the stroke before: Safari on an iPad does not tell a page how a hovering pencil is held, only a writing one. The nib keeps one angle for a whole stroke, which is also what the file can hold. Rolling the barrel (Apple Pencil Pro) does not steer it: Safari on an iPad does not pass the roll on to a page.

**A hovering pencil readies the page.** A stroke's first act is to copy the square of page it lands on, so the predicted tip can be taken back, and to draw any stored ink that tile was still waiting for. While the pencil hovers, both are done ahead for the spot under it. The copy is used only if nothing has been drawn on that tile since. Diagnostics counts how many strokes found the page ready.

### Reporting pen feel

`Foolscap: Toggle pen diagnostics` shows a readout in the corner: pointer type and pressure, input events and samples per second, frames per second, and time spent per event. Those numbers say whether the pencil is arriving at 240 Hz, whether the screen is updating at 60 or 120, and whether the plugin is the slow part. The last two lines are about the device itself: how finely it reports pen positions, and how its browser fills overlapping shapes (`union` on desktop, `summed` on an iPad, where a stroke built from overlapping pieces would come out heavy and hard-edged; ink is drawn as one outline so that both give the same line).

**Report lag** (command) is for the moment the pen falls behind: it writes a note with the version, the notebook's size, the pen settings, the device, every late pen sample on record with what the plugin was doing at the time, and the readout if it is showing, and opens it in a new tab with a line left for what you were doing. Late samples are recorded whether or not the readout is on.

The **sample age** line is how long a pen sample took to get from the pencil to the plugin, in milliseconds, by each of the two roads the browser offers (pointer events and touch events); it is the part of the delay that comes before any of the plugin's own work. Below that is **late ink**. Every pen sample carries the time the pencil made it; one that reaches the plugin more than a tenth of a second later is noted, with what the plugin itself was doing in the meantime (saving, drawing the page, drawing a page for the handwriting reader, reading the file again because it changed on disk) and how much of the wait was *not Foolscap*: the app, another plugin, sync, the system. It is kept whether or not the readout is showing, so when a letter turns up late, switch diagnostics on afterwards and it is there. *Copy diagnostics* in the command list puts it all on the clipboard.

## File format

A notebook is a Markdown note, because Obsidian searches and builds backlinks from Markdown only. The plugin opens any note with `foolscap: true` in its properties as a notebook (*Open as Markdown* in the ⋯ menu shows the text instead).

````markdown
---
foolscap: true
---

```foolscap
^-;''-,''(:(''?''-!,&…        page settings
=&;(.,'!{:')!+-,/,.&@…        one stroke per line
>-;''-@''(:(.(!'?''--…        one card per line
```

%%
[[Trip to Bend]]               the cards' Markdown: where links and search find them

::::
:: 1 ::
The quick brown fox…           what was read from page 1
%%
````

- Everything above the ink block is yours and is kept as it is: add tags, aliases or a line of text.
- The ink block is written in sixteen punctuation marks and nothing else, so a search for a word, a colour or a year never lands in the ink. A stroke is its look (ink, nib aspect and angle, or one mark meaning "as the stroke before"), its first point, and then for each later point how far it is from where the last two said it would be, bit-packed in a Rice code (`src/model/codec.ts`). Positions and widths are whole hundredths of a millimetre on a page 210 mm wide, and nothing is rounded: what is read back is what was written.
- Notebooks written before 0.4 packed their points more loosely. They open as they are and are repacked the next time they are saved. A notebook saved by 0.4 cannot be read by an older version of the plugin, which says so and leaves the file alone; update the plugin on every device.
- The `%%` comment is hidden wherever the note is shown. It is rewritten from the cards on every save; the handwriting text in it is the only copy.
- The layout is display only: switching between scroll and pages never moves ink.
- Bookmarks are kept with the page settings, each as how far down the notebook it is, its name and its colour, along with the highest number a bookmark there has been named with. 0.4.18 to 0.4.22 kept only how far down; a notebook they wrote opens with its bookmarks named in order, and they cannot read the newer form: they open such a notebook without its bookmarks and, if they save, leave them out, as any version before them does.

Notebooks made before 0.3 are `.foolscap` files of plain JSON. They still open and save as they are, but cannot be searched, linked from or embedded. *Convert to a Markdown notebook* (⋯ menu, or the command for all of them at once) makes the note and moves the old file to the trash.

## Development

```bash
npm install
npm run dev        # watch build → main.js
npm run build      # typecheck + minified build
npm run lint
npm test           # engine checks, plain Node
npm run harness    # dev/harness.js: the notebook in a bare browser page, no Obsidian
```

Releases: `npm version patch` (or `minor`) bumps `manifest.json` and `versions.json` and tags the commit; pushing the tag makes `.github/workflows/release.yml` build and publish the release BRAT installs from. Tags carry no `v` prefix (`.npmrc`), because the tag has to equal the manifest version.

Load into a vault by symlinking the repo into `<vault>/.obsidian/plugins/foolscap`, or set `OBSIDIAN_VAULT` (env or `.env`) and run `npm run copy-to-vault` after a build. `scripts/obsidian-cdp.mjs` drives a running Obsidian over DevTools (`launch`, `reload foolscap`, `shot out.png`).

`dev/harness.html` runs the real surface with a stand-in host; `?dark=1`, `?hud=1`, `?layout=pages`, `?paper=white` vary it. `node scripts/build-harness.mjs serve` watches and serves it, which is also a way to try the pen in Safari on an iPad without Obsidian.

Everything under `src/ink`, `src/model`, `src/paper` and `src/view` is free of Obsidian imports. `src/main.ts`, `src/settings.ts` and `src/obsidian/` are the only glue. The plugin's names live in `src/constants.ts`.

## Not yet

- Shapes, a ruler, typed text boxes with their own formatting bar. Text is a Markdown card.
- Cards sit above the ink. A picture lets ink under it show through, so writing over a picture stays visible, but text in a card covers the ink it overlaps.
- A lasso in the pages layout stays on its sheet; copy and paste to move ink to another sheet.
- The space tool shows the strip it will open or close while you drag, and moves the ink when you lift.
- Exported PDFs are pictures of the pages, not vector outlines. Cards other than pictures are exported as their plain words.
- A notebook made from a PDF shows the PDF's pages but is not the PDF: its text cannot be selected, nothing on a page can be rubbed out, and the PDF itself is not changed by what you write. Delete the PDF and the sheets say so where the pages were; the ink stays. A PDF renamed outside Obsidian, or with the app's automatic updating of links turned off, has to be put back under its old name. A scanned PDF has only the words its scanner put in it, if any; one with none is found only by what you write on it. Pages are drawn only near the view, and take a moment to appear after a fast scroll. A page is drawn as sharp as the screen shows it at the page's full width; zoomed in, its print softens where ink stays sharp.
- Custom colours for the highlighter.
- The eraser cuts a stroke along its centre line, so the edge of a very broad stroke cannot be shaved, only cut through.
- Android and Windows pens are untested. Fingers pan there by a simple hand-rolled scroll with no momentum.
- The settings tab uses the classic API, so its rows do not appear in settings search on Obsidian 1.13+.

# The native test rig

A small iPad app that asks one question: does this same engine, fed exact pencil positions, feel like Noteful? `dev/HANDOVER.md` has the reasoning.

It shows `dev/harness.html` in a web view and reads the Apple Pencil itself. The bar at the top chooses who reads the pencil:

| Choice | What the page gets |
|---|---|
| Exact | The pencil as a native app sees it, fractions of a point kept. |
| Rounded like Safari | The same samples by the same road, each position rounded to half a point first. |
| Safari's own | The web view's own pointer events; the shell says nothing. The control: it should feel the same as Rounded. If it does not, the rig itself is changing the feel. |

A stroke keeps the choice it began with. The line beside the choice says what the pencil gave in the last second (`240 positions a second; 97% fell between half points`). If that share is near zero on Exact, the iPad is not giving the app finer positions than Safari gets, and the test means nothing.

## Getting it onto the iPad

1. In the repo folder: `npm run harness`. The app carries a copy of the harness made when it is built, so do this again, and build again, after any change under `src/`.
2. Open `dev/rig/FoolscapRig.xcodeproj` in Xcode.
3. Xcode, Settings, Accounts: sign in with an Apple ID. A free one will do; an app signed with it runs for seven days, then needs building again.
4. Click the project, the FoolscapRig target, Signing & Capabilities: pick that Apple ID's team. If Xcode says the bundle identifier is taken, change it to anything of your own.
5. On the iPad: Settings, Privacy & Security, Developer Mode, on (it restarts). Plug it into the Mac and trust the Mac.
6. Choose the iPad at the top of the Xcode window and press Run. The first time, the iPad refuses to open the app until you trust yourself: Settings, General, VPN & Device Management.

## How it works

- `App.swift`: the window sees every touch before any view does and shows the pencil's to `Pencil`.
- `Pencil.swift`: turns touches into calls to `__rig.pen()`, with every sample the pencil reported between screen events.
- `rig.js`: runs in the page first. Passes the calls to `foolscap.pen()` and stops the web view's own pen events over the notebook's page, which would otherwise draw every stroke a second time. The toolbar and the sliders still hear the pencil.
- `node dev/checks/rig-shim.mjs` checks `rig.js` in Chrome.

## Frame rate

A web view in an app draws 60 times a second even on a 120 Hz screen. The rig turns that off through a private WebKit list (`drawAtFullRate` in `RigViewController.swift`); the readout's `frames` should say about 120 while writing. If a new iPadOS breaks that, it falls back to 60 without complaint, and the rig will feel a shade worse than Noteful for that reason alone.

## The log

The rig keeps two lists whoever is reading the pencil: every sample as the iPad gave it to the app, and everything the web view told the page about the same strokes. **Save log** writes both to a file in the app's Documents (Files, On My iPad, Foolscap rig) and starts them afresh. `replay.ts` puts a log through the real pen; its first lines say how to fetch one and run it.

## What it cannot tell you

- Delay. Each batch of samples hops from the app into the page, which costs a few milliseconds. Judge the shape of the line, not how closely it follows.
- Pressure is sent as first reported. The pencil later corrects some of those readings and the rig ignores the corrections, as far as is known the same as Safari does.
- Which way barrel roll counts. It is passed on as the iPad gives it.

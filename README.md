# Ghost Pace

An iPhone running app for racing your own ghost on routes you run regularly. Your first run of a route records it and becomes your ghost. On every later run, Ghost Pace matches your position along the route and draws the gap between you and your ghost as you run: above the line you're ahead, below it you're behind.

- **With no target,** your ghost is an earlier run as you ran it: your reference, your best or your last run.
- **With a target time,** your ghost is that run scaled to the target, so it keeps your pacing on the hills.

Afterwards you see who won and by how much, and History keeps your wins and losses on every route.

You can also race a friend. Send any run as a ghost file; your friend opens it in Ghost Pace and races your ghost on their own copy of the route, or anywhere over the same distance. History keeps your record against each friend.

Everything works offline. Your runs stay on the phone unless you send one as a file. There is no account, server or subscription.

## Status

| Area | State |
| --- | --- |
| Route matching, ghost pacing, splits, required pace, projected finish | Implemented and tested on simulated GPS (loops, out-and-backs, hairpins, noise, gaps, pauses) |
| Background GPS with the phone locked | Implemented (background location task, "Always" permission flow, crash recovery); **needs a real iPhone run to confirm** |
| Run screen: live gap graph with a meter, and a flash when you pass your ghost or it passes you | Implemented and tested; layout checked in a browser preview from iPhone SE to Pro Max size, dark, light and large text. **Check on device** |
| "Race your ghost" card, race result and graph after a run, wins and losses in History | Implemented and tested; layout checked the same way |
| Routes, settings | Implemented; layout not yet checked on a device |
| Spoken cues and haptics | Implemented; spoken cues with the screen locked **need on-device confirmation** |
| Lock Screen Live Activity and Dynamic Island | Implemented with `expo-widgets`; **only visible on a real iPhone** |
| Hill segment bests (best time per climb, "Best on this hill" cue) | Implemented and tested on simulated runs |
| Negative-split ghost (Even, or 2/4/6% faster second half) | Implemented and tested on simulated runs |
| 3-2-1 countdown before a run (Off / 3 s / 5 s) | Implemented and tested; **check the spoken count on device** |
| Effort rating (1–10) and notes for each run | Implemented and tested |
| Weekly totals, 8-week distance chart and week streak on History | Implemented and tested |
| Personal records (fastest 1 km to marathon, longest run), best efforts per run | Implemented and tested |
| Kilometre splits spoken while recording a new route; "New best on this route" at the finish | Implemented and tested on simulated runs |
| Auto-pause at stops (optional, off by default) | Implemented and tested on simulated stops; **check at a real traffic light** |
| After-run map coloured by ahead/behind (Apple Maps) | Implemented; map tiles need a connection; **check on device** |
| Race your best or last run; race plan per kilometre; choose which cues you hear | Implemented and tested |
| Start a run from Shortcuts, Siri or the Action button (`ghostpace://start`) | Link handling tested; **check on device** |
| GPX and JSON backup export, restore from a backup file | Implemented; restore tested in the data layer, **file picker needs a device** |
| Friends' ghosts: Send Ghost… shares a run as a `.ghostpace` file; opening one adds it, matched to your routes | Implemented and tested on simulated runs, hostile files included; Settings › Friends › Import Ghost… works in Expo Go. **Opening a file from Mail, Messages, AirDrop or Files needs a real build** |
| Racing a friend's ghost on your route, or Anywhere by distance | Implemented and tested on simulated runs, crash recovery included; layout checked in the browser preview. **Check outdoors on device** |
| Results and History against friends: "You beat Sam by 0:12", History › Friends, each friend's page | Implemented and tested; layout checked in the browser preview |
| Apple Watch, Android | Out of scope for v1 (the engine has no UI dependencies, so they can be added later) |

Automated checks: `npm test` (1,127 tests, including the brief's acceptance criteria 1–16), `npm run typecheck`, `npm run lint`, and `npx expo export --platform ios`, which compiles the iOS bundle.

## Try it on your iPhone for free (Expo Go)

[Expo Go](https://apps.apple.com/app/expo-go/id982107779) runs the app on your own iPhone with real GPS, without an Apple Developer membership.

1. Install **Expo Go** from the App Store.
2. On your computer, in this folder (`npm install` the first time):
   ```bash
   npx expo start --go --no-dev --minify
   ```
   `--go` opens it in Expo Go rather than a development build, and `--no-dev --minify` runs it as the release would, without developer warnings popping up mid-run.
3. With the iPhone on the same Wi-Fi as the computer, scan the QR code with the Camera app. If the phone can't reach the computer (a firewall, or a different network), add `--tunnel`.
4. Allow location **While Using the App**.

Once it has loaded, you can leave the Wi-Fi and go for a run. Keep the app open with the screen on (it stays awake during a run).

What Expo Go can't do, so test these with a real build: recording with the phone locked, the Lock Screen Live Activity, the map after a run (Expo Go draws the route outline instead), the app icon, the "Always" location prompt, and opening a ghost file by tapping it in another app.

To race a friend's ghost in Expo Go, save their `.ghostpace` file to Files, then use **Settings › Friends › Import Ghost…** and pick it. To send one of yours, open the run (History › a route › a run) and tap **Send Ghost…**.

## See it in your browser (no Mac or iPhone needed)

EAS can build an iPhone Simulator version of the app in the cloud, and [Appetize](https://appetize.io) runs it in a browser tab. You don't need an Apple Developer membership, because nothing is installed on a phone.

1. Create a free [Expo account](https://expo.dev/signup), then in this folder:
   ```bash
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest init                 # first time only: links the project to your Expo account
   npx eas-cli@latest build --profile simulator --platform ios
   ```
2. When the build finishes, open the link it prints and download the build (a `.tar.gz` with the app inside).
3. Upload that file at [appetize.io/upload](https://appetize.io/upload) and press play.
4. In the app, **Settings › Load Sample Data**, then **Try a Simulated Run** on the Run tab, fill every screen without GPS.

Appetize's free plan gives 30 minutes a month, in sessions of up to 3 minutes. Each new version needs a new build (about 15–20 minutes; the free EAS plan allows 15 iOS builds a month).

## Put it on your iPhone without a Mac

The app needs a **development build**. Expo Go can't run background location or Live Activities. Apple only lets you install your own builds through a **paid Apple Developer Program membership** ($99/year). EAS Build compiles and signs the app in the cloud, so a Mac is never required.

1. Join the [Apple Developer Program](https://developer.apple.com/programs/) with your Apple ID.
2. Create a free [Expo account](https://expo.dev/signup).
3. In this folder:
   ```bash
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest init                 # links the project to your Expo account
   npx eas-cli@latest device:create        # open the link on your iPhone and install the profile
   ```
4. On the iPhone, turn on **Settings › Privacy & Security › Developer Mode**. The phone restarts.
5. Build:
   ```bash
   npx eas-cli@latest build --profile development --platform ios
   ```
   EAS asks to sign in to your Apple account and creates the certificates and provisioning profile. When the build finishes (the free plan queue can take a while), open the link or QR code on the iPhone to install.
6. Day to day, start the dev server and open the app on the phone. The phone and computer must be on the same Wi-Fi; otherwise add `--tunnel`.
   ```bash
   npx expo start --dev-client
   ```
   JavaScript changes reload instantly. You only rebuild after changing native configuration (`app.json` plugins or native packages).

For a build that runs without the dev server, use `--profile preview`. For TestFlight and the App Store, follow `store/owner-checklist.md`: it lists, in order, what only the owner can do (the Apple Developer Program, GitHub Pages for the privacy policy, the App Store Connect record, `npx eas-cli@latest build --profile production --platform ios`, then `npx eas-cli@latest submit -p ios --latest`). The listing, review notes and screenshot plan are beside it in `store/`.

The free EAS plan allows 15 iOS builds a month, at low priority.

## Try it without running

**Settings › Load Sample Data** adds a simulated 2.4 km hill loop with five simulated runs and a friend's ghost from "Sample Runner", all marked *Sample*. On the Run tab, **Try a Simulated Run** plays a live run with simulated GPS at real speed, marked *SIMULATED*. Choose Sample Runner under Friends' Ghosts, or choose Anywhere, to try both friend races. Sample runs stay on the sample route. A simulated run on one of your routes shows in its history, marked *Simulated*, with a race result, but never counts towards your best time, hill bests or record against your ghost.

`docs/samples/sample-ghost.ghostpace` is a sample ghost file: a simulated 3 km out-and-back from "Sample Runner" that fits none of your routes, so opening it shows **Add as a Route** and **Race Anywhere**. It's rebuilt from the simulator with `WRITE_SAMPLE_GHOST=1 npx jest src/dev/__tests__/sample-ghost.test.ts`.

## What to test on a real iPhone

Things that can't be verified without the device:

1. Record a route with the phone **locked in your pocket**. Grant **Always** location when asked (you'll see the blue location indicator). Then check that the route looks right.
2. Run the route again with a ghost target. Check that the gap graph and the meter move sensibly, especially on the hills, and that you can read them at arm's length. When you pass your ghost, the screen should flash and the phone should tap.
3. Pause, wait, resume: the gap should not jump.
4. Spoken cues with the screen locked (checkpoints, "Hill ahead", status changes).
5. The Live Activity on the Lock Screen and in the Dynamic Island, including the run timer while paused.
6. Force-quit the app mid-run: it should resume the run on the next location update or app launch.
7. Battery use over a 30–60 minute run.
8. A run's map in its summary: the coloured stretches should match where you gained and lost time.
9. The countdown: you should hear "3, 2, 1, Go" and feel a tap on each count, and the run should start at Go.
10. Backups: Export Backup, save the file to Files, then Restore from Backup… and pick it. It should report "Nothing new to add".
11. A Shortcuts link (below): run it with the app closed and with it open; the countdown should start on the right route.
12. Spoken cues with the phone locked **and** the Silent switch on: you should still hear them.
13. The Live Activity with the iPhone in Light Mode: the text should be readable.
14. VoiceOver in Settings: every switch should be read out and changeable.
15. Restore a large backup (hundreds of runs): it should finish and report what it added.

Friends' ghosts, only on a real iPhone (a Release or TestFlight build; the development build's launcher can hold links):

16. AirDrop, Messages and Mail: the file should arrive as a file card, not JSON text, and a tap should open Ghost Pace (or Quick Look with Ghost Pace in the share row).
17. Several files at once over AirDrop: each should open in turn.
18. Files: tapping a `.ghostpace` file should open it in Ghost Pace, and Import Ghost… should show only `.ghostpace` files.
19. Opening a file from each of these with the app closed, open on each tab, and during a run: the run screen must never be lost.
20. The file Ghost Pace received should be gone from its incoming folder after it is read.
21. A friend without the app installs it through TestFlight, then opens the file.
22. No ITMS-90737 warning when the build is uploaded.
23. Two phones on the same route: the gap each shows should match within a few seconds.
24. An Anywhere race outdoors with the phone locked: the cues should name the friend, and the Live Activity should read "AHEAD OF SAM".

## Start a run from Shortcuts or the Action button

Each route's page has **Add to Shortcuts…**, which gives you a link like `ghostpace://start?route=Riverside%20Loop`. In the Shortcuts app, create a shortcut with the **Open URLs** action and that link. Then run it from the Action button (Settings › Action Button › Shortcut), a Home Screen icon or Siri. The run starts with your countdown.

- `ghostpace://start`: the route selected on the Run tab (by default the one you ran last), or a new recording if you have none
- `ghostpace://start?route=<name>`: that route (by name, ignoring case)
- `ghostpace://start?mode=record`: record a new route

If a run is already in progress, the link opens it instead of starting another.

## Development

```bash
npm test             # all tests
npm run test:core    # engine only
npx jest src/core/__tests__/matcher.test.ts   # one file
npm run typecheck
npm run lint
npx expo-doctor
```

On Windows, the same commands work in PowerShell.

How the code is organised is described in `CLAUDE.md`; the full design is in `docs/superpowers/specs/`.

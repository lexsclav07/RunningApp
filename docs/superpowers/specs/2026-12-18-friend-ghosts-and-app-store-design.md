# Friend ghosts and the App Store: design

Date: 2026-12-19. Status: settled. The owner's ten decisions (listed under Intent) are theirs. Every other choice is marked **Design call:** so it can be checked. The builder check's four questions were settled as Design calls (section 5 home row, section 7, section 3 in-app import, section 11 start links, Build order). Parent specs: `2026-10-29-route-ghost-pacing-design.md` and `2026-12-07-ghost-first-redesign-design.md`.

Evidence behind this design came from five investigations in `/tmp/claude-1000/s/127800475638/scratchpad/friend-design/` (a scratch area that may be cleared). Where a claim was proven there, this document says so and gives the result, so nothing here depends on that folder still existing.

## Intent

Today you can only race yourself. The owner wants to race friends, and to get the app onto friends' iPhones through Apple.

There is no account or server, so a friend's run travels as a file. Friends can only install the app through Apple: TestFlight first, then the App Store.

The owner's decisions:
1. Two kinds of friend race. **Same route**: a friend's run raced on one of your routes, matched point by point, with everything a ghost race has now (gap graph, meter, passing flash, hills, cues, Live Activity, result). **Anywhere**: race a friend's run by distance on any streets. The gap is the friend's time at the distance you've covered against your time. The race ends when you reach the friend's distance.
2. No accounts, server or new packages. A ghost travels as a `.ghostpace` file through the share sheet (AirDrop, Messages, Mail, Files). Tapping one opens the app on an import screen. It can also be imported from Files inside the app.
3. A friend's run never counts as yours: not in best times, hill bests, personal records, best efforts, weekly totals, streaks, your record against your own ghost, or the Best Run and Last Run choices. It is always labelled with the friend's name.
4. Your runs against a friend's ghost are yours and count normally. Results name the friend: "You beat Sam by 0:12", "Sam won by 0:06".
5. The sender's name is asked once, at the first send, kept in Settings and editable there. It travels in the file. The receiver sees it and can rename the friend.
6. A ghost file holds one completed run (raw events, so it replays exactly), its route if it has one (name, geometry, climbs), finish time, date, sender name and a format version. Nothing else. The send screen says the file includes where you ran.
7. Import treats the file as hostile. If the run completes one of your routes, offer to race it there. Otherwise offer to add their route as a new route (when the run has one). Offer the Anywhere race whenever the run is long enough. Importing the same ghost twice adds nothing.
8. You can send any of your completed runs, including a run against a friend, so ghosts go back and forth.
9. App Store: do everything that can be done in the repo. What only the owner can do goes in a checklist. TestFlight first.
10. Keep the project's rules: `src/core` stays pure; ahead/behind never by colour alone; simulated and sample data stay labelled; what you race is "your ghost", a friend's is "Sam's ghost".

## Goals

1. Race a friend's run on your route with every part of today's ghost race.
2. Race a friend's run anywhere, by distance, with the same gap graph, meter, passing flash, cues, Live Activity and result.
3. Send any of your completed runs as a file in a few taps; open one with a tap or from Files.
4. Friends' runs never count as yours. Your races against them count and name them.
5. Any file, however broken or hostile, leads to a clear message and changes nothing.
6. The repo holds everything Apple needs for TestFlight and review. The owner has an ordered checklist for the rest.

## Non-goals

- Accounts, sync, a server, live racing in real time, leaderboards, groups.
- Racing several ghosts at once.
- A target time, negative split or "Compare Against" against a friend. You race Sam as Sam ran.
- Anywhere races against your own runs (possible later: the engine supports it).
- Importing GPX or other apps' files as ghosts.
- Merging two friends, or editing a received ghost.
- Android ghost files. Android must still compile and run; it just doesn't register the file type.
- Apple Watch.

## Anti-goals (a failure even if it works)

- **A friend's run in your numbers.** Any best, record, total, streak, ghost record or Best/Last choice that includes one.
- **A result that isn't a fair race.** "You beat Sam by 9:12" because Sam's ghost waited 9 minutes at the start, or because a run went round a loop backwards.
- **Sending more than the owner said.** Notes, effort, other runs or settings in the file; or a send without the privacy note.
- **A hostile file that crashes, hangs, half-imports or spoofs.** Including names that reverse text direction in headings.
- **A friend race that a crash turns into a recording,** or a recovered race that differs from the one being run.
- **Losing friends' data** in a backup and restore.
- **An App Store rejection** for something the repo controls: purpose strings, the privacy link, the privacy manifest, document-type keys.
- **Colour as the only signal** of ahead or behind.

## Constraints

- No new packages. Everything needed is installed: `expo-sharing` 58.0.24, `expo-document-picker`, `expo-file-system` 58.0.x, `expo-linking`, `expo-router` 58.0.34.
- `src/core` stays pure. File parsing, validation, matching rules and the Anywhere engine are core and unit-tested.
- Migrations are appended, never edited (`src/data/schema.ts`).
- Layers: `core` ← `data` ← `state` ← `app`/`features`/`ui`.
- Replay is the source of truth. A received run's numbers are always recomputed from its events, never read from the file.
- `ios/` and `android/` are never created in the project. Native config goes in `app.json` and config plugins. Prebuild only in a scratch copy.
- Document types and the privacy manifest need a new native build (EAS). Expo Go can't register the file type, so tapping a `.ghostpace` file can only be checked in a real build.
- iPhone SE (667 pt) must fit the run screen, the import screen and the send screen.

## Approaches

### How a ghost travels

1. **A file through the share sheet (chosen; owner's decision 2).** AirDrop, Messages, Mail and Files all carry files. `expo-sharing` already shares GPX and backups this way (`src/services/export.ts`).
2. **A link with the run in it** (`ghostpace://ghost?d=…`). A 5 km run is about 300 KB of events. Messages and Mail mangle or cut links that long. Rejected.
3. **A QR code.** A few KB at most. Rejected.

For the file's contents:
- **Design call: plain JSON with events in the app's own `SessionEvent` shape.** It reuses the backup validators and types. It's about 170 bytes per fix: 300 KB for a 5 km run, 1.8 MB for 3 hours.
- Compression would halve it, but there's no compression API without a package.
- GPX can't carry pause markers exactly, so replay wouldn't be exact.

### How friends' runs are stored

1. **Rows in `runs` with `source = 'friend'`, a `friends` table, and list queries that leave friend rows out unless asked (chosen; Design call — the engine investigation preferred option 2, the data investigation option 3).**
   - Everything that reads a run by id keeps working: the race profile (`getRunProfile`), crash recovery, run pages, maps, splits, backups.
   - A route made from Sam's ghost needs Sam's run as its baseline and reference (both NOT NULL, `schema.ts:17-18`). This works with no schema change to `routes`.
   - The data investigation proved that the controller races a friend row and recovers that race after a crash with no change.
   - Risk: an aggregate that counts every row would leak. That's why `listRuns` excludes friend rows by default, so every caller (the controller's two, and the six screens that use `useRuns`) is safe without being touched. The few SQL queries are fixed one by one (section 6).
2. **A separate `ghosts` table.** No leak risk, but:
   - about 15 read paths would need a second lookup or a union;
   - a route can't use a ghost as its baseline without copying it into `runs` anyway, which brings the leak back.
   Rejected.
3. **Rows in `runs` with only a source flag, and every aggregate filtering on it.** This is what the data investigation first proposed. It relies on every current and future query remembering the filter, and it found 15 places that would leak today. Rejected in favour of option 1's default exclusion.

### How the Anywhere race works

1. **A new session mode, `'distance'`, inside `RunSession` (chosen).**
   - It shares route mode's machinery: splits, projection, comparison series, gap trail and finish freeze. Progress is simply the distance run.
   - It was prototyped in the scratch copy in about 120 lines of `src/core`. All 827 tests passed, and crash recovery gave a JSON-identical result.
   - `gap.ts`, `passing.ts`, cues and the Live Activity payload work unchanged.
2. **A fake straight "route" of Sam's length fed to the matcher.** The runner is on other streets, so nothing would match. Rejected.
3. **The gap computed in the controller from `snapshot.distance`.** This would duplicate splits, projection and series. The trail would no longer come from the session, so replay wouldn't rebuild it. Rejected.

### How a ghost is matched to your routes

1. **Replay the friend's events against your route, then apply a fit rule (chosen).**
   - Across 25 simulated cases (5 route shapes × 5 seeds), a friend's run replayed on your separately recorded route always completed.
   - The friend's time came within 1.8 s of what the friend saw. The race margin came within 2.3 s of the true margin.
2. **Compare the two route shapes.** This says the routes are alike, but not where Sam was at each moment, so a replay is still needed. Not useful on its own.
3. **Trust the file's route as identical to yours.** It's wrong whenever your recording starts, ends or wanders differently. Rejected.

## Design

### 1. The ghost file

**Example** (events shortened):

```json
{
  "format": "ghostpace.ghost",
  "version": 1,
  "sender": "Sam",
  "run": {
    "id": "mh2k9x1a-03fz9qk",
    "startedAt": 1765843200000,
    "finishSec": 1438.2,
    "autoPause": false,
    "simulated": false,
    "events": [
      { "type": "start", "t": 1765843200000 },
      { "type": "fix", "fix": { "t": 1765843201000, "lat": -33.86, "lon": 151.21, "hAcc": 5, "alt": 12.4, "vAcc": 3, "speed": 3.1, "course": 92 } },
      { "type": "finish", "t": 1765844650000 }
    ]
  },
  "route": {
    "name": "Riverside Loop",
    "geometry": { "points": [{ "lat": -33.86, "lon": 151.21, "d": 0, "ele": 12 }], "length": 5140.2, "isLoop": true, "elevationReliable": true },
    "climbs": [{ "startD": 800, "endD": 1150, "gain": 18, "avgGrade": 0.05, "maxGrade": 0.08 }]
  }
}
```

**Fields**

| Field | Meaning |
|---|---|
| `format` | Always `"ghostpace.ghost"`. |
| `version` | Format version, `1`. |
| `sender` | The sender's name from Settings. |
| `run.id` | The sender's own run id. It identifies the ghost, so a second import of it adds nothing. |
| `run.startedAt` | The date: epoch ms. It must equal the start event's `t`. |
| `run.finishSec` | Finish time (s). It is the route finish when the file has a route, otherwise the run's whole run time. |
| `run.autoPause` | The run's own auto-pause flag (`PersistedRunConfig.autoPause`). |
| `run.simulated` | True when the run was made with simulated GPS. |
| `run.events` | Raw events, exactly as stored (`getRunEvents`). |
| `route` | The run's route (name, geometry, climbs), or `null`. |

- **Design call: `run.id`, `run.autoPause` and `run.simulated` are part of "one completed run".**
  - `id` is what makes "importing the same ghost twice adds nothing" possible. It's a random local id and reveals nothing new.
  - `autoPause` is part of "replays exactly". The same events give a time 42–57 s different with it on and off (proven).
  - `simulated` keeps the rule that simulated data stays labelled.
- **Never in the file:** notes, effort, other runs, settings, the route's id, its target, reference or baseline choices, stored summaries.
  - The sender builds the object field by field. Never spread a `RunRecord`.
  - On the receiving side the parser also rebuilds every object from known fields, so nothing extra is ever stored.
- **Versions.**
  - A reader refuses `version` greater than it knows, with the "newer version" message.
  - It ignores unknown fields.
  - A change that old readers would misread bumps the version.
- **Text.**
  - UTF-8 `JSON.stringify` output, no pretty-printing.
  - File name `Sam’s ghost – Riverside Loop.ghostpace`, or with no route `Sam’s ghost – 5.02 km, 15 Dec.ghostpace`.
  - In the name, `/ \ : * ? " < > |` and control characters become spaces; spaces are collapsed and trimmed; the name is capped at 120 characters.
  - Don't reuse `safeName` from `export.ts`: it drops the apostrophe and the dash.

**What can be sent.**
- **Design call:** any of your finished runs that isn't sample data or a friend's ghost, simulated runs included.
  - A simulated run is sent with `simulated: true` and is labelled on the other phone.
  - Sample runs aren't yours (they're demo data on a demo route), so they can't be sent.
- **Design call:** a run that didn't complete its route is sent without the route.
  - The receiver couldn't race it there anyway: it would never complete, so "Add their route" wouldn't be offered.
  - Leaving it out sends less.
- A run raced Anywhere has no route, so its file has none.

**Limits** (pure, in `src/core/ghost-file.ts`). **Design call** on every number:

| What | Limit |
|---|---|
| File size | 16 MiB, checked before reading (a 12 h run is about 7.3 MB) |
| Events | 2 to 100,000 (27 h at 1 Hz) |
| Route points | 2 to 50,000 (250 km at the 5 m spacing routes use) |
| Climbs | at most 500 |
| Sender name | cleaned, then cut to 20 characters |
| Route name | cleaned, then cut to 60 characters |
| Run id | matches `/^[A-Za-z0-9_-]{1,64}$/` |
| Run length | finish `t` − start `t` ≤ 48 h |

**Name cleaning** (`cleanName(s, max)`):
1. Normalise to NFC.
2. Remove C0 and C1 control characters, U+200B–U+200F, U+202A–U+202E, U+2066–U+2069 and U+FEFF. Bidi controls in a large heading can reverse text.
3. Collapse whitespace, trim, and cut to `max` code points (never split a surrogate pair).

- **Design call:** an empty sender becomes "Friend". An empty route name becomes "Untitled route", as today.
- **Design call: possessives always add "’s"**, as in "James’s ghost", with the typographic apostrophe the app already uses.

**Validation**, in this order. The first failure decides the message:

| # | Check | Fails as |
|---|---|---|
| 1 | Size ≤ 16 MiB and > 0 | tooLarge / damaged |
| 2 | `JSON.parse`; an object with `format === "ghostpace.ghost"` | notGhost |
| 3 | `version` is an integer ≤ 1 | newer |
| 4 | Shape and types (see below) | damaged |
| 5 | Event order | damaged |
| 6 | Replay as a recording is plausible | damaged |
| 7 | The route (if any) is valid geometry | the route is dropped, not the ghost |
| 8 | The run fits its own route, and its replayed finish matches `finishSec` | the route is dropped, or damaged |

Shape and types (step 4):
- Every number is finite.
- Times (ms) fall between 2020-01-01 and now + 1 day.
- `lat` is in −90…90 and `lon` in −180…180.
- `hAcc`, `vAcc` are null or ≥ 0. `alt` is null or in −1000…10000. `speed` and `course` are null or finite.
- `autoPause` and `simulated` are booleans.
- These checks are stricter than `backup.ts`'s `validEvent`. The data investigation found that one accepts a text `hAcc`, lat 999 and unordered events.

Event order (step 5):
- Exactly one `start`, first. Exactly one `finish`, last.
- `pause` only while running and `resume` only while paused.
- Fix times strictly increase. Marker times never decrease.
- Every time is ≥ start − 60 s and ≤ finish.
- `run.startedAt` equals the start's `t`.

Plausibility (step 6). Replay with `RunSession.replay({ mode: 'record', autoPause }, events)`, then require:
- `runSec ≥ 10`;
- `distance > 0`;
- `distance / runSec ≤ 7 m/s` (the matcher's `maxSpeed`). This stops a forged `autoPause: true` with speed-0 fixes from erasing its time.

Geometry (step 7):
- `d[0] = 0`, and `d` strictly increases.
- `length` equals the last `d` within 0.5 m, and is 100 m to 500 km.
- Each step's great-circle length matches its `Δd` within 1 m + 1 %.
- `ele` is null or in −500…9000. `isLoop` and `elevationReliable` are booleans.
- **Design call: climbs are recomputed** from the checked geometry with `detectClimbs` (`routeGain` for the gain). The file's climbs are only shape-checked. They're carried because decision 6 lists them, and so a later version can show Sam's hills exactly as he sees them.

Own route and finish time (step 8). Replay the run on the file's route with the fit rule below.
- If it doesn't fit, the route is dropped and the ghost stays usable Anywhere. There is then no finish check, because `run.finishSec` was measured on that route.
- If it fits, the replayed finish must be within 5 s of `run.finishSec`. With no route in the file, the recording replay's `runSec` must be.
- Otherwise the file is refused as damaged.
- **Design call: the file's finish time is a check, never shown.** Times shown are always measured on this iPhone. This catches cut or edited event lists.
- If a later version changes how runs are measured, widen the tolerance for version 1 files rather than refusing them.

What validation does not do: it stops crashes and nonsense, not cheating. A made-up but plausible run will pass, as it would on any app without a server.

### 2. Sending

**Where Send appears:**
- **Your run's page** (`run/[runId].tsx`): "Send Ghost…" first in the actions section. Not shown for sample runs or friends' ghosts.
- **The summary** after a race against a friend: a tinted "Send Sam Your Ghost…" button right under the race graph. After other runs, a "Send Ghost…" row at the end.
- **Design call:** no separate Send on the route page. Every run on it is one tap away.

**The send screen**, `src/app/send-ghost/[runId].tsx`:
- A `modal` with Cancel on the left and a bold **Send** on the right.
- Not a formSheet: at `[0.8, 1]` detents the button is cut off on the SE before the keyboard appears (proven in the screen mocks).

```
Cancel              Send Ghost              Send
[route shape]  Riverside Loop · 5.14 km
               24:46 · Tue, 15 Dec
YOUR NAME
[ Lex______________ ]          ← first send only, focused; Send stays off while empty
Friends see this name on your ghosts. You can change it in Settings.
                               ← later sends: "From Lex" row instead, no field
📍 This file includes where you ran: your GPS track with its times, and the route.
   Anyone you send it to can see where and when you ran, including where you
   started and finished. It holds nothing else: no notes, effort or other runs.
   A file you've sent can't be taken back.
```

**What Send does:**
1. Saves the name to Settings (`senderName`, a new `Settings` field defaulting to `null`).
2. Builds the file (`state/ghost-send.ts` reads the run, its events and its route; `core` serialises it).
3. Writes it to `Paths.cache/ghost-out/`, clearing that folder first. Don't delete right after sharing: an AirDrop may still be sending.
4. Calls `Sharing.shareAsync(uri, { mimeType: 'application/vnd.ghostpace.ghost+json', UTI: 'com.lexsclav.ghostpace.ghost', dialogTitle })`.
5. Closes the screen when the sheet closes. The promise resolves whether or not anything was sent, so the app never says "Sent".

The name is asked inside the send screen, before the sheet opens, because nothing can be learnt after it.

### 3. Opening a ghost on iOS

**Native configuration** (`app.json`, exact keys in App Store readiness):
- `CFBundleDocumentTypes` and `UTExportedTypeDeclarations` for `com.lexsclav.ghostpace.ghost`: extension `ghostpace`, MIME `application/vnd.ghostpace.ghost+json`, conforming to `public.data` and `public.content`.
  - **Design call:** not `public.json`. A type conforming to it would show up in the backup picker (which asks for `application/json`). Quick Look would also probably show the raw JSON, coordinates included, instead of a file card.
  - The MIME type must be unique so `UTType(mimeType:)` finds this type for the in-app picker.
- **Design call: `LSSupportsOpeningDocumentsInPlace: false`.** iOS then hands the app its own copy, in `Documents/Inbox/` or a `tmp/…-Inbox/` folder.
  - So no security-scoped access is needed. Reading a security-scoped Files URL through expo-file-system is unproven.
  - Apple's upload check (ITMS-90737) wants the key whenever document types are declared.
- Proven by prebuild in a scratch copy: the keys reach `Info.plist` exactly. SDK 58 generates a `SceneDelegate` subclassing `ExpoAppSceneDelegate`.

**The URL reaches JavaScript** (read in the installed source, proven in JS with the real `ExpoRoot`):
- Cold start: `ExpoAppSceneDelegate` → expo-linking stores the URL → expo-router's first `getLinkingURL()` → `redirectSystemPath({ path: 'file:///…/x.ghostpace', initial: true })`.
- Warm start: one `url` event per file → `redirectSystemPath({ initial: false })`.
- Today that path is returned unchanged and expo-router shows "Unmatched Route" (proven). This is the missing piece, and it's JS only.

**`src/state/incoming-ghost.ts`** (platform-free, like `start-link.ts`):
- `parseGhostFileUrl(url)`: the URL when it starts with `file://` and the part before `?` or `#` ends in `.ghostpace` (any case), else null.
- A **queue** of URLs, not one slot, because a warm start sends one event per file.
- `queueIncomingGhost(uri)`, `takeIncomingGhost()`, `useIncomingGhosts()`, and `incomingGhostReceived()` for `launch.ts`.
- Never pass the file URL as a route parameter. A `ghostpace://import-ghost?uri=…` link would let any link name a file to read.

**`src/app/+native-intent.tsx`**, ghost files first, then start links:
```ts
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const ghost = parseGhostFileUrl(path);
    if (ghost) {
      queueIncomingGhost(ghost);
      // during a run the run screen stays; the queued ghost opens once the run is over
      return runController.getSnapshot().status === 'active' ? null : '/import-ghost';
    }
    const req = parseStartLink(path, initial);
    if (!req) return path;
    setStartRequest(req);
    return '/';
  } catch {
    return /^file:/i.test(path) ? '/' : path; // a file path is never routed as a screen
  }
}
```
- On a cold start the controller is idle until recovery. Recovery then opens `/live` over the import screen.
- `launch.ts`: when `incomingGhostReceived()`, skip reopening an unsaved recording (as start links already do), so its summary doesn't cover the import screen. A recovered run still comes first.
- **Design call: a ghost that arrives during a run waits.**
  - When the Run tab is focused, idle, and a ghost is queued, it opens `/import-ghost`. After a run, that's when the summary is closed.
  - An import screen that is already open while a run is going (opened before the run) shows its race buttons off, with "Finish your run first."
- When one file is done and the queue has more, the screen opens again for the next.

**Reading and cleaning up** (`src/services/ghost-file.ts`):
1. `new File(uri)`. Refuse when `!exists` ("This ghost was already opened."), `size <= 0`, or `size > 16 MiB`.
2. Read with `await file.text()`.
3. Delete the file once it's in memory, but only paths inside the app's own folders: `/Documents/Inbox/`, `/tmp/*-Inbox/` or Caches, compared after removing a leading `/private`. Documents is backed up to iCloud, so leftovers matter.
4. At launch, sweep `Documents/Inbox` of files that aren't queued.
- The incoming file's name is never shown or used.

**In-app import** (Settings › Import Ghost…):
- `DocumentPicker.getDocumentAsync({ type: 'application/vnd.ghostpace.ghost+json', copyToCacheDirectory: true, multiple: false })`. Its URI goes through the same queue, then `router.push('/import-ghost')`.
- Pass the MIME type, never the UTI: the picker turns each string into `UTType(mimeType:)`, so a UTI string is dropped and the filter ends up empty.
- **Design call:** in Expo Go the type isn't registered, so the picker asks for `'*/*'` when `Constants.executionEnvironment === 'storeClient'`. The parser refuses anything that isn't a ghost, so this is safe. This is the way to try friend ghosts before a paid build: send from one phone with the share sheet, then Settings › Import Ghost… on the other.

### 4. Import

**The pipeline** (`src/state/ghost-import.ts`). Nothing is stored until the runner taps Add or a race button.

1. `parseGhostFile(text)` (core) gives a checked `GhostFile` or a `GhostFileError`. It covers validation steps 1–8.
2. **Is it already here?**
   - A friend row with `ghost_id = run.id` means "already added": show its state and offer the races again.
   - A row of yours with `id = run.id` means "This is your own run." Ghost Pace appears in the sender's own share sheet, because it owns the type.
3. **Match your routes** (**Design call** on the prefilter).
   - Consider your non-sample routes whose first point is within 150 m of the run's first active fix, and whose length is ≤ 1.25 × the run's distance.
   - Check at most the 20 with the nearest start.
   - For each, `fitGhostToRoute` (below), with an `await` between routes so the spinner turns.
   - A half marathon took 203 ms per route replay in Node. Expect several times that on a phone.
4. **Their route**, when no route of yours fits and the file's route passed step 8: offer "Add “Canal Path” as a Route".
5. **Anywhere**, when the run's distance is ≥ `ANYWHERE_MIN_M`: offer "Race Anywhere · 5.14 km".
   - **Design call: `ANYWHERE_MIN_M = 400`.** Distance-only racing carries GPS start jitter and a 0.3–0.6 % distance bias, so a 100 m race would be noise.
6. If nothing can be offered: "This ghost is too short to race. It covers 250 m."

**The fit rule** (new `src/core/ghost-fit.ts`):

```ts
export const GHOST_FIT = { maxOffRouteSec: 60, maxLeadInM: 100, maxSpeed: 7 } as const;
export const ANYWHERE_MIN_M = 400;
export type GhostFit =
  | { fits: true; summary: RunSummary; profile: TimeProfile; finishSec: number }
  | { fits: false; reason: 'notCompleted' | 'offRoute' | 'lateStart' | 'tooFast' };
/** Measures a run on a route as buildRouteFromRecording does: a pass against a placeholder for the profile, then one against that profile. */
export function fitGhostToRoute(
  route: { geometry: RouteGeometry; climbs: Climb[] },
  events: readonly SessionEvent[],
  opts: { autoPause: boolean },
): GhostFit;
```

A run fits when all of these hold:
- **It completed the route.**
- **`offRouteSec ≤ 60`.** "Completed" alone lets bogus runs through. While off route the matcher's window keeps widening, and a loop's finish is at its start, so these all "complete" a 3 km loop today: the reverse direction (881 s off route), half the loop and back (438 s), a 488 m shortcut (296 s). Honest runs with 20–180 s GPS gaps have 0 s. This is proven.
- **Lead-in ≤ 100 m.** The lead-in is the distance run before the first on-route reading, minus that reading's progress.
  - The matcher acquires anywhere in the first 150 m. While acquiring, nothing counts as off route. The profile starts at (0, 0).
  - So a friend who jogged 2 km before reaching your start would race as a ghost standing at the start for 10 minutes.
  - Implement it by having `RouteRun` record the distance run at its first matched fix. `summary.route` gains an optional `leadInM`.
- **The route length ÷ finish time ≤ 7 m/s.**
- **Design call** on all four numbers.
- Start offsets up to ±50 m complete and shift the friend's time by about offset ÷ speed (±25 m ≈ ±8 s). That's accepted, and the import screen says so when it matters (below).

Your own runs have the same reverse-loop bug today. **Design call:** fixing it for your own bests is a separate change. It's noted under Left to the builder.

**The import screen**, `src/app/import-ghost.tsx`:
- A root Stack `modal` with a title bar ("Sam’s Ghost"), Cancel on the left and a bold **Add** on the right.
- Not a formSheet. It fits on the SE above the fold (proven in mocks).
- **Design call: nothing is stored until Add or a race button.** The runner sees what came in before it's kept. Cancel adds nothing.
- Every race button adds the ghost, sets the Run tab's selection, then `router.dismissAll()` and `router.navigate('/')`. Nothing starts by itself.

```
Cancel              Sam’s Ghost              Add
23:58                                         👻
Riverside Loop · 5.14 km · Tue, 3 Dec   [FROM SAM]
[ ▶ Race on Riverside Loop ]        ← one button per route of yours it fits
[ Race Anywhere · 5.14 km ]         ← when ≥ 400 m
Sam’s run follows your Riverside Loop from start to finish, so you race it point by
point, hills and all. It’s always labelled with Sam’s name and never counts as your run.
Measured on your route. Sam’s own time was 24:04.   ← only when they differ by ≥ 2 s
FRIEND
  Name                                        Sam ›   ← rename (Alert.prompt)
SAM’S RUN
  [plain track shape]   5.21 km · 4:36 /km
```

Other states:

| State | Shows |
|---|---|
| Checking | "Checking your routes…" with a spinner; Add and the buttons are off |
| No route of yours fits, file has a route | [Add “Canal Path” as a Route] then [Race Anywhere · 5.14 km]. Text: "Sam’s run doesn’t match any of your routes. Add Sam’s route to race it there, or race it anywhere by distance." |
| No route in the file | [Race Anywhere · 5.14 km]. Text: "Race Sam’s time at each distance on any streets. The race ends at 5.14 km." |
| Simulated | A "Simulated" badge, and "Sam made this run with simulated GPS." |
| Already added | No Add; title bar Done. "You added this ghost on 4 Dec." The race buttons stay, so a route you've recorded since can be raced. |
| Your own run | "This is your own run. Race it from your runs." Close. |
| During a run | Race buttons off: "Finish your run first." Add still works. |

Errors, with title "Can’t Open This Ghost" and a Close button:

| Kind | Message |
|---|---|
| notGhost | "This file isn’t a Ghost Pace ghost." |
| newer | "This ghost comes from a newer version of Ghost Pace. Update the app, then try again." |
| damaged | "This ghost is damaged and can’t be opened." |
| tooLarge | "This ghost is too large to open." |
| gone | "This ghost was already opened." |
| tooShort | "This ghost is too short to race. It covers 250 m." (`formatDistance`) |

**Adding** (`src/data/ghosts.ts`, one transaction, everything computed before it opens):
1. Find or make the friend: match `sent_key` = the cleaned sender, lowercased.
2. Insert the **home row** (section 5) with its events.
3. Insert one **placement row** per fitting route, with its events.
4. For "Add as a Route":
   - Insert a placement row on a new route id.
   - Insert the route with the file's checked geometry, recomputed climbs and gain, the cleaned name, `target: null`, `comparisonMode: 'both'`. Its baseline and reference are that placement row.
   - Use `insertRouteRecord` and `insertRunRecord` under one transaction, as `seedSampleData` does. `createRouteFromRun` opens its own transaction and would deadlock.
- Transactions are serialised (`transaction-queue.ts`), so checking for the `ghost_id` inside the transaction can't race a second import.
- A later race button on an already-added ghost adds the missing placement only.

**The friend's name.**
- **Design call: friends are recognised by the name they send.** The file has no sender id, and decision 6 allows nothing else.
- A later file with the same sender name joins the same friend, even after you renamed them, because `sent_key` keeps the original.
- If Sam changes his own name, his next ghost arrives as a new friend. Two different friends who send the same name share one entry. Merging is a non-goal.

### 5. Storage and migration

**Migration 3**, appended to `MIGRATIONS` in `src/data/schema.ts`:

```sql
CREATE TABLE friends (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,       -- shown, renameable
  sent_key TEXT NOT NULL,   -- cleaned sender name, lowercased: later files join this friend
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX friends_sent_key ON friends (sent_key);
ALTER TABLE runs ADD COLUMN friend_id TEXT;
ALTER TABLE runs ADD COLUMN ghost_id TEXT;
CREATE INDEX runs_ghost ON runs (ghost_id) WHERE ghost_id IS NOT NULL;
```

- The bundled SQLite is 3.53.3, so partial indexes and ADD COLUMN work. The data investigation tested this shape on a v2 database with rows: old rows read NULL.
- `runs.mode` and `runs.source` are TEXT with no CHECK, so `'friend'` and `'distance'` need no migration.
- `friend_id` and `ghost_id` are set if and only if `source = 'friend'`.

**A ghost is one home row plus one placement row per route** (**Design call**):

| | Home row | Placement row |
|---|---|---|
| `route_id` | NULL | the route it's raced on |
| `summary` | `fitGhostToRoute(...).summary` on the file's own route when it fits; otherwise the replay as a recording (route null) | `fitGhostToRoute(...).summary` on that route |
| `finish_sec` | NULL | the friend's time on that route |
| events | copied from the file | the same events (`copyRun` pattern) |
| used for | the ghost page, the Anywhere race, Anywhere lists | the same-route race (`getRunProfile` works unchanged), the route's friend list |

Both kinds of row share:
- `id = newId()`, `mode = 'record'`, `status = 'completed'`, `source = 'friend'`, `started_at = run.startedAt`, `ended_at` from the replay;
- `config_json` written fresh: `{ mode: 'record', routeId, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: <'gps' or 'simulated' from the file>, autoPause: <from the file> }`;
- `is_sample = 0` (1 for the sample ghost), `effort` and `note` NULL, `friend_id`, and `ghost_id = run.id`.

Why this shape:
- `mode = 'record'` means `raceResult` is null for every friend row with no code change. A placement's summary is measured against itself, so it would otherwise read as a dead heat.
- `config.source` keeps the sender's `gps` or `simulated`, which is what "Simulated" labels read.
- Deleting a route deletes its runs, placements included (`deleteRoute`, unchanged). The home row has no route, so the ghost survives for Anywhere and the ghost page.
- Duplicate fixes cost little: a 10 km ghost is about 3,600 fix rows per copy.

**Types** (`src/data/types.ts`):
```ts
export type StoredRunSource = RunSource | 'friend';          // RunSource stays 'gps' | 'simulated' for live runs
export interface FriendRecord { id: string; name: string; sentKey: string; createdAt: number }
// RunRecord:
mode: 'record' | 'route' | 'distance';
source: StoredRunSource;
friendId: string | null;
ghostId: string | null;
// PersistedRunConfig:
mode: 'record' | 'route' | 'distance';
opponent?: 'reference' | 'best' | 'latest' | 'friend';
/** Set on a run that raced a friend's ghost, captured at the start so results keep the name if the ghost goes. */
friend?: { ghostId: string; friendId: string; name: string; finishSec: number; distance: number; simulated: boolean };
export const isFriendRun = (r: Pick<RunRecord, 'source'>) => r.source === 'friend';
export const isFriendRace = (r: Pick<RunRecord, 'config'>) => r.config.friend != null;
```
- `RUN_COLUMNS`, `RUN_SELECT`, `toRecord`, `insertRunRecord` (now 16 values) and `copyRun` all gain `friend_id` and `ghost_id`. Today's `copyRun` would drop them (proven).
- `friend.finishSec` is Sam's time on the route raced, or for Anywhere the last time of the Anywhere profile (section 7). `friend.distance` is the route length, or for Anywhere the profile's last distance.

**Data functions:**
- `src/data/friends.ts`: `listFriends`, `getFriend`, `renameFriend(id, name)` (cleaned, 20 characters), `friendForSender` (find or make, inside the import transaction).
- `src/data/ghosts.ts`:
  - `listGhosts(db, { friendId?, routeId? })`: home rows, or placements on a route.
  - `getGhost(db, ghostId)`: the home row, events loaded separately with `getRunEvents`.
  - `addGhost(db, plan, choice)`.
  - `placeGhost(db, ghostId, routeId, summary)`.
  - `deleteGhost(db, ghostId)`, which deletes all rows with that `ghost_id`.
- `listRuns(db, { routeId?, status?, friends?: 'exclude' | 'only' | 'include' })`, with **`'exclude'` the default**.

**Deleting a ghost** (**Design call** on both refusals).
- From the ghost page: "Delete Sam’s Ghost?" with "Your races against it are kept." Delete / Cancel.
- Refused while one of its rows is a route's baseline or reference: title "Can’t Delete This Ghost", message "Sam’s ghost is the original run of Canal Path. Make one of your runs its baseline, or delete the route, first."
- Refused while a run against it is active: "Finish your run first."
- Your races keep `config.friend` (name and times), so their results still read "You beat Sam by 0:12".

**Backups become version 2** (`src/data/backup.ts`):
- **Design call:** the header line carries the friends: `{"version":2,"exportedAt":…,"friends":[…],"routes":[`. The line-by-line reader already parses the header as `${line}]}`, so the layout barely changes.
- `eachRun` already exports every completed run, friend rows included.
- `validRun` accepts:
  - source `'friend'`;
  - mode `'distance'`;
  - `friendId` and `ghostId` as strings, null or absent;
  - `config.friend` of the right shape.
- Readers accept versions 1 and 2. An old app reading a v2 file says "newer version" instead of "damaged".
- Restore adds friends by id. When a friend with the same `sent_key` already exists under another id, rows are mapped to it.
- Ship the `validRun` change with the first build that can create friend rows. Otherwise Export Backup makes files the app can't restore (proven).
- Settings' Data footer becomes: "A backup holds every route and run with its raw GPS, and your friends’ ghosts, as one file you can keep in Files or iCloud Drive. Restoring only adds what’s missing. Sample data is a simulated route with five simulated runs and a friend’s ghost, marked “Sample”, so you can explore without running."

**Routes made from a friend's ghost.**
- The placement is the route's baseline and reference, as forced by the schema.
- **Design call: your first completed GPS run on such a route becomes its reference automatically.** `RunController.finish` does it when the route's reference is a friend row.
  - From then on, "Reference" means your own ghost and Sam stays under Friends' Ghosts.
  - The baseline stays Sam's: it is the route's original run.
  - The summary says: "This run is now your ghost on Canal Path. Sam’s ghost stays under Friends’ Ghosts."
- Its rows in Routes and Choose Route show "From Sam", where "Sample" shows today. `listRoutes` returns `fromFriend: string | null` through the baseline's friend.
- **Design call: Export GPX for such a route exports the geometry only**, not Sam's timed track (`export.ts:18` exports the baseline's track today).

### 6. Keeping friends' runs out of your numbers

With `listRuns` excluding friend rows by default, most of these need no change. Each line was found by the data and screens investigations. "Proven" means a probe test showed the leak with today's code.

| Place | Today with a friend row | Change |
|---|---|---|
| `listRuns`/`useRuns`: `run-controller.ts:198` (opponent), `:404` (hill bests, route best), Run tab `finishedRuns` (`(run)/index.tsx:46`), RaceCard last race, History, route history, Compare, route page, `RunReport.tsx:135` | counted | Default `friends: 'exclude'` |
| `routes.ts:115-116` best | leaks on a route whose baseline was simulated (proven) | `u.source = 'gps' OR (u.source = 'simulated' AND b.source = 'simulated')`. On a sample route, `u.is_sample = 1 AND u.source <> 'friend'` |
| `routes.ts:117,121` last run, count, order (which also sets the Run tab's default route) | leaks (proven) | Over `u.source <> 'friend'` only; add `friend_ghosts` count and `fromFriend` |
| `counted-runs.ts:14-15` | leaks on a simulated route (proven) | `r.source === 'gps' \|\| (simulatedRoute && r.source === 'simulated')`; sample branch also `r.source !== 'friend'` |
| `opponent.ts:21` "latest" | every run (proven) | Safe through the list; also filter `!isFriendRun` |
| `runs.ts:261` unsaved recording | a home row is `record` with no route, so it would reopen at every launch (proven) | `AND source <> 'friend'` |
| `features/runs/race.ts:27-31` `ghostRecordFor` | your races against Sam count as Ghost W–L | Leave out `isFriendRace` runs |
| `lastRace` callers | Sam's own result, or your race against Sam, as "your ghost" | Own-ghost callers drop friend races; friend callers pass only races against that ghost |
| `routes.ts:183-201` `setReferenceRun`, `replaceBaseline` | a friend row is accepted (proven) | Refuse: "Only your own runs can be a reference." / "…the baseline." |
| `runs.ts:268-283` `copyRun` | drops the friend columns (proven) | Copy them |
| `backup.ts:131-133` `validRun` | rejects the whole backup as damaged (proven) | Accept, as in section 5 |
| `export.ts:18` route GPX | exports Sam's timed track | Geometry only when the baseline is a friend row |
| `summary/[runId].tsx`, `run/[runId].tsx` | a friend row would show as your run, with Use as Reference | A friend row id redirects to `/ghost/[ghostId]` |
| `activity.ts`, `records.ts`, `RunReport.tsx:151,159` | safe: positive `=== 'gps'` tests | None (covered by the regression test) |
| `core/race.ts` `raceResult` | null for friend rows (mode `record`) | Type widened for `'distance'` only |

Add one regression test, using the data probe `today.test.ts` as the template. It puts a home row and a placement row (each sample and not, gps and simulated) through every function above and every SQL query, and checks that none counts them.

### 7. Engine: the Anywhere race

From the prototype (patch at `/tmp/claude-1000/s/127800475638/scratchpad/friend-design/anywhere-prototype.diff`, to be rewritten in the project, not applied blind):

```ts
// types.ts
export type SessionMode = 'record' | 'route' | 'distance';
SessionConfig.mode: SessionMode;   // reference is required for 'route' and 'distance'
LiveSnapshot.mode: SessionMode;
// distance-race.ts (new)
export class DistanceTrack { push(total: number, runSec: number): void; profile(): TimeProfile | null }
// session.ts
RunSession.distanceProfile(): TimeProfile | null;   // every mode
// route-builder.ts
export function computeDistanceProfile(events: readonly SessionEvent[], opts?: { autoPause?: boolean }): TimeProfile | null;
// race.ts: type widened only
raceResult(run: { mode: SessionMode; summary: RunSummary | null }): RaceResult | null;
```

- **Design call: the mode is named `'distance'` in core and in stored runs.** "Anywhere" is only the word on screen.
- **Design call: which stretch of Sam's run the Anywhere race uses.**
  - When the file's route fitted Sam's run (validation step 8), the race is Sam's route from start to finish: the Anywhere reference is the profile of that fit (route progress → his run time). Its lead-in is at most 100 m, so it starts at about (0, 0). A cool-down or walk home after his route finish is never part of the race. This matches the sketches: "Race Anywhere · 5.14 km" for a 5.21 km run.
  - Otherwise (no route in the file, or it was dropped) it is his whole run: `computeDistanceProfile(events, { autoPause })`.
  - The fitted profile is kept in the home row's `summary.route` (section 5), so `getRunProfile(homeRowId)` returns it, at start and at recovery. Summaries already carry profiles, so this adds nothing to configs.
  - So the Anywhere reference is `getRunProfile(homeRow) ?? computeDistanceProfile(events, { autoPause: homeRow.config.autoPause })`, in one helper used by the import screen, the Run tab, `startRun` and `sessionConfig`.
- **`DistanceTrack`** keeps the run time at each distance run. This is the filtered distance, with pauses already out of run time.
  - A stop at a crossing stays a stop: each point moves to the last time spent at its distance.
  - The final distance keeps the first time it was reached, so standing before Finish doesn't count.
  - `RunSession` feeds it in every mode, so any run's events can become an Anywhere opponent.
- **`createDistanceRun(config)`:**
  - `RouteRun` gains `kind: 'route' | 'distance'`; `geometry` and `matcher` may be null.
  - `length = reference.d.at(-1)` (the friend's distance). No climbs.
  - Splits, projection and target code are shared with route mode.
- **`distanceFix`**, used instead of the matcher:
  - Progress = min(distance run, L).
  - Every accepted active fix is a reading. The match state is `'onRoute'` from the first fix, so there are no off-route states.
  - The finish is the first fix with distance ≥ L, at `prev.t + (L − prev.d) / (d − prev.d) · (t − prev.t)`. The crossing is bracketed, so unlike `finishRoute` there is no extrapolation.
  - After the finish the race freezes. The run keeps recording until Finish.
- Resume calls `matcher?.resetMotion()`.

Proven in the prototype:

| Check | Result |
|---|---|
| Sam: 5 km loop, 45 s stop, auto-pause on | 5013.5 m in 1571.0 s; identical on every replay |
| Sam replayed without his auto-pause flag | +42 s, which is why the file carries it |
| You: 6 km of hairpins 30 km away | Race over at 1561.2 s vs truth 1566.7 s; won by 9.83 s |
| Live gap vs truth | within 5.04 s over 1,563 readings |
| Crash after event 1200, with a 60 s pause and auto-pause on | Replay then live gives a JSON-identical summary and trail |
| You stop 3 km into Sam's 5 km | Not completed; `raceResult` null |
| Same events as a recording and as a distance race | Identical apart from `route`: distance, pace, km splits and best efforts untouched |

- The live-gap error comes from GPS: each phone's distance reads 0.3–0.6 % long in the simulator. That's about twice the same-route error, and it's accepted.
- Your Anywhere run counts as yours in totals, best efforts and records, because the non-route parts of its summary are those of any run.

### 8. RunController

**Start options** (`src/state/run-controller.ts`):
```ts
export interface StartRunOptions {
  mode: 'record' | 'route' | 'distance';
  routeId?: string;
  /** A friend's ghost (its ghost id): with 'route' its placement on routeId; with 'distance' required. */
  friendGhostId?: string;
  targetFinishSec?: number | null; negativeSplitPercent?: number; opponent?: Opponent; primary?: PrimaryComparison; source?: RunSource;
}
export interface ControllerState {
  // …as today, with:
  mode: 'record' | 'route' | 'distance' | null;
  /** The friend this run races; null otherwise. */
  friend: { name: string; finishSec: number; distance: number; simulated: boolean } | null;
}
```

**`startRun`, route mode:**
- With `friendGhostId`, the reference is that ghost's placement on the route. Missing: "Sam’s ghost isn’t on this route any more." Without it, `opponentRunId` picks as today.
- **Design call: a race is a friend race when the raced run is a friend row,** whatever chose it. On a route made from Sam's ghost, "reference" can be Sam.
- For a friend race the persisted config gets:
  - `opponent: 'friend'` and `friend: {…}`, captured now from the friends table and the placement;
  - `targetFinishSec: null`, `negativeSplitPercent: 0` and `primary: 'baseline'`. Without the explicit null, lines 203–208 would apply your route's saved target to Sam's time.
- Hill bests and the route best stay yours: they come from `listRuns`, which now leaves friend rows out.

**`startRun`, distance mode:**
- Persisted: `{ mode: 'distance', routeId: null, referenceRunId: <home row id>, opponent: 'friend', friend, targetFinishSec: null, primary: 'baseline', checkpointInterval, source, autoPause: settings.autoPause }`.
- `autoPause` is your setting for your run. Sam's flag comes from his row.

**`sessionConfig`:**
- **The distance branch must come before the early return at line 399** (`p.mode === 'record' || !p.routeId`). Otherwise a recovered Anywhere race silently becomes a recording.
- Distance config: `{ mode: 'distance', reference: <the Anywhere reference helper, section 7>, autoPause: p.autoPause, primary: 'baseline', checkpointInterval: p.checkpointInterval ?? checkpointInterval(L) }`.
- Route name: `Anywhere vs Sam` (**Design call**: it says what the run is, on the run screen, the countdown and the Live Activity).
- The replay costs 26 ms in Node for a half marathon. Expect a few hundred ms on a phone, once at start and once at recovery.

**Other changes:**
- `publish`: `mode` as persisted; `friend` from `persisted.friend`, with the current name if the friend still exists; `opponent` null for friend races.
- `cueOptions(settings, friendName)` sets the new `CueOptions.opponentName`. `payload()` passes the name to `toLiveActivityPayload`.
- `finish`:
  - `completeRun(…, persisted.routeId)` is unchanged. For distance mode, `finish_sec` is the crossing time (null if not reached) and `distance_m` your whole run.
  - Then the auto-reference rule from section 5.
- `ControllerState.hasBaselineAndGhost` is false in friend races, so there is no ⇄ switch.

### 9. Crash recovery

- **Same route:** unchanged. `sessionConfig` reads the placement's stored profile with `getRunProfile`, so recovery uses the same numbers as the start, even across an app update.
- **Anywhere:**
  - **Design call: Sam's distance profile comes from the same helper as at the start** (section 7): the stored fit on his own route, or else recomputed from his events. It's the same events and the same code, so the same profile.
  - An app update between a crash and the reopen could shift it slightly. That's accepted, because storing it would add about 30 KB to a config that every list query parses.
  - The ghost can't be deleted while the run is active (section 5).
- **Both:** the cue engine is primed after replay, as today. `config.friend` is in the persisted config, so names and times survive.
- **Tests:** recover after events 1, 1200 and the finish, with manual pauses and auto-pause, and compare with an uninterrupted run (JSON-equal summary and trail).

### 10. Names, cues and the Live Activity

- **Labels** (`src/features/run/labels.ts`): `type RaceName = 'ghost' | 'reference' | { friend: string }`. `statusLine`, `passLine`, `spokenAdvantage` and `ghostLabel` take it. So do the meter's accessibility label (`GapMeter.tsx:65`) and `RunTags`.
- **Short names.** `shortName(name, max)`: the first word if it fits, else cut with "…".
  - The Live Activity uses 12 characters, uppercased.
  - The splits table's column header uses 8.
  - **Design call** on both.
- **Cues** (`src/core/cues.ts`, still pure; new `CueOptions.opponentName?: string`):
  - Status change: "Now 12 seconds ahead of Sam." / "Now 8 seconds behind Sam." The of/with rule is as in `labels.ts:30-33`.
  - **Design call: checkpoint cues stay unnamed** ("1 kilometre. 18 seconds behind."). They come often, and short wins.
  - Route finish against a friend: "Route complete in 24 minutes 30 seconds. You beat Sam by 12 seconds." / "Sam won by 6 seconds." / "Dead heat with Sam."
    - The margin uses the race rule: a dead heat under 0.5 s, otherwise rounded to whole seconds, at least 1.
    - "New best on this route, …" still follows, since that best is yours.
  - Anywhere finish (`s.mode === 'distance'`): "Race over. 5.14 kilometres in 24 minutes 30 seconds. You beat Sam by 12 seconds."
  - No off-route or hill cues in distance mode: it has no route and no climbs.
- **Live Activity** (`src/core/live-activity-payload.ts`):
  - `comparisonLabel` becomes `string`.
  - `toLiveActivityPayload(s, routeName, opponentName?: string | null)` sets it to `shortName(name, 12).toUpperCase()` for friend races.
  - The widget already builds `AHEAD OF ${p.comparisonLabel}` and `BEHIND …` (`RunActivity.tsx:20-27`). Its code doesn't change, though it ships in the new build anyway.
  - `routeName` is "Anywhere vs Sam" for Anywhere.

### 11. Screens

**Selection** (`src/state/selection.ts`):
- The Run tab's opponent moves out of local state, so the import screen and the ghost page can preselect it.
- `RunMode = 'route' | 'record' | 'anywhere'`.
- Two new slots: `routeGhostId` (a friend's ghost on the selected route; cleared when the route changes or the ghost isn't on it) and `anywhereGhostId`.

**Run tab** (`src/app/(tabs)/(run)/index.tsx`):
- The mode control becomes [Saved Route | New Route | Anywhere].
  - Anywhere is shown only when a ghost is ≥ 400 m.
  - The control shows when there are routes or such a ghost.
  - Three segments fit on the SE at ×1.35 text (proven).
- **Saved Route with a friend chosen:**
  - Race Against stays for your own ghosts (≥ 2 of your finished runs, as now) and shows no segment selected. `SegmentedControl` already does that when the value matches no option.
  - A fourth Race Against segment won't fit at ×1.35, so friends get their own list below.
  - Ghost Target and Compare Against are hidden.
  - When Race Against is hidden and the reference is your own run, the friends list starts with a "Your Ghost · Reference 25:38" row, so there's a way back.
```
[ Saved Route | New Route | Anywhere ]
┌ Riverside Loop              5.14 km · ↑ 54 m ›┐
│ 23:58                                    👻   │
│ Sam’s ghost · 3 Dec                           │
│ ~mini gap graph of your last race against Sam~│
│ Last race: you beat Sam by 0:12               │
│ Racing                 Sam · 23:58 · 3 Dec ›  │   → the ghost page
└───────────────────────────────────────────────┘
GPS ready · ±4 m     [ ▶ Start Run ]     Try a Simulated Run
──── below the fold on the SE ────
RACE AGAINST  [ Reference | Best Run | Last Run ]   (none selected)
FRIENDS’ GHOSTS
  Sam          3 Dec      23:58  ✓
  Alexandra   28 Nov      26:10
  You race a friend’s run as they ran it, without a target. It never counts as your run.
```
- With no race yet against the chosen friend, the card says "No races against Sam yet." `LastRace` shows only races against the chosen opponent: with your own ghost chosen, it leaves friend races out.
- **Anywhere:**
```
┌ Anywhere                  5.14 km · any streets┐
│ 23:58                                    👻   │
│ Sam’s ghost · 3 Dec                           │
│ Run anywhere. You race Sam’s time at each     │
│ distance, and the race ends at 5.14 km.       │
│ Racing                 Sam · 23:58 · 3 Dec ›  │
└───────────────────────────────────────────────┘
GPS ready · ±4 m     [ ▶ Start Run ]     Try a Simulated Run
FRIENDS’ GHOSTS
  Sam · Riverside Loop · 5.14 km · 3 Dec    ✓
  Alexandra · 5.02 km · 28 Nov
```
- The countdown title is "Anywhere vs Sam" (or the route name).
- **Design call: a `ghostpace://start` link (Shortcuts, Action button) starts what the Run tab shows**, as the README promises: a friend's ghost on the selected route, or Anywhere against the selected ghost. `resolveStartRequest` reads the shared selection's `routeGhostId` and `anywhereGhostId`. If the chosen ghost has gone, it falls back to today's behaviour.
- **Design call: a simulated Anywhere run follows a generated loop** of Sam's distance + 300 m (`makeRoute('loop', …)`), so it can finish. `sampleRouteShape` is only 2.4 km. It's labelled Simulated and never counts.

**Run screen** (`src/app/live.tsx`, `src/features/run`):
- Same route vs Sam:
  - Title: the route name. Tag: "VS SAM", with a person icon.
  - Status words: "AHEAD OF SAM" / "BEHIND SAM". Pass flash: "YOU PASSED SAM" / "SAM PASSED YOU".
  - Under them: "Sam’s ghost · 23:58", without ⇄.
  - Hills, splits and cues as today.
- Anywhere:
  - Title: "Anywhere vs Sam". The GapHero layout (not the recording layout). Chips: GPS only, no route chip.
  - Under the words: "Sam’s ghost · 23:58 for 5.14 km".
  - First row: Pace | Time | Left (Sam's distance minus yours, never below 0). Second row: Distance | Est. Finish | Next Split.
  - The only "unreliable" reasons come from GPS. Before the first fix: "Waiting for GPS", never "Head to the route start".
  - At Sam's distance the gap stops changing, and the words become "YOU BEAT SAM" / "SAM WON" / "DEAD HEAT". The run records on until Finish.
- Names up to about 25 characters fit on the SE. Longer ones shrink (`adjustsFontSizeToFit`). The 20-character cap keeps them readable.

**Summary and RunReport** (`src/features/runs/RunReport.tsx`):
- Against Sam on a route:
  - Verdict "You beat Sam by 0:12" / "Sam won by 0:06" / "Dead heat with Sam". Under it: "Sam’s 23:58 run · 3 Dec".
  - Compared With: only Your Previous Best.
  - Splits header: SPLIT | SAM | OVERALL, and the footer names Sam.
  - The "Send Sam Your Ghost…" button sits under the race graph.
- Anywhere:
  - Caption "TIME FOR 5.14 KM" over the crossing time, then the date.
  - The race graph by distance up to Sam's distance, with no hill bands. `RaceGraph` takes `xMax` and climbs instead of requiring a route.
  - The Run section shows your whole distance and time. Best Efforts count.
  - Kilometres becomes SPLIT | SAM | OVERALL. No map section (no route), as today for routeless runs.
  - Never "Name Your Route" or "Don't Save"; Done always shows. Mode `distance` isn't an unsaved recording.
- Anywhere, stopped short:
  - Caption "RACE NOT FINISHED" and "4.31 of 5.14 km".
  - Compared With row "Sam’s Ghost  −00:41", with the footer "…where this run ended."
- Wherever a run raced a friend, the name comes from the current friend name, falling back to `config.friend.name`. Never derive it from `raceResult.against`.

**Your run page** (`run/[runId].tsx`): "Send Ghost…" first in the actions. Not shown for sample runs. A friend row's id redirects to the ghost page.

**The ghost page** (new `src/app/ghost/[ghostId].tsx`, modal, title "Sam’s Ghost"). **Design call:** its own screen, not a branch of the run page.
```
SAM’S GHOST   23:58   Tue, 3 Dec, 7:02 am   [FROM SAM] [Simulated]
[ ▶ Race on Riverside Loop ]  [ Race Anywhere · 5.14 km ]
ON YOUR ROUTES     Riverside Loop · 23:58 ›          ← its placements
YOUR RACES AGAINST IT   W  Riverside Loop · 15 Dec · 23:46 ›
RUN                5.21 km · 4:36 /km
MAP                plain line of Sam's track (tiles need a connection)
SPLITS             Sam's kilometres only
FRIEND             Name  Sam ›
Delete Ghost
```
- When the page opens, it runs the match against routes you've added since the import. A new match shows as "Race on …", and tapping it places the ghost there (**Design call**).
- Hidden here: verdict, Compared With, record stars, hill bests, notes, Use as Reference, Replace Baseline, Export GPX, Send.

**Route page** (`routes/[id].tsx`):
- Runs lists your runs only. A new "Friends’ Ghosts" section after it lists placements: "Sam · 23:58 · 3 Dec ›".
- Pacing › Reference reads "Sam’s ghost" when the reference is a friend row.
- The Delete Route message adds: "Friends’ ghosts stay under History › Friends."

**History** (`history/index.tsx`):
- Today the empty state counts only routes with runs, and line 41 skips routeless runs. "No Runs Yet" now also needs no friend races and no Anywhere runs.
- A new FRIENDS section after Routes:
```
FRIENDS
  Sam          5 races · 3–2 · Yesterday       ›
  Alexandra    1 ghost · No races yet          ›
  Your wins and losses against each friend’s ghosts, on routes and anywhere.
```
- The route rows' "Ghost 4–2" counts own-ghost races only.
- **The friend page**, new `history/friend/[friendId].tsx`, title "Sam":
  - A tile "vs Sam 3–2".
  - SAM’S GHOSTS: "Riverside Loop · 23:58 · 3 Dec ›" and "5.02 km · 24:46 · 28 Nov ›".
  - YOUR RACES: rows with the W/L mark, "Riverside Loop" or "Anywhere · 5.14 km", date and time.
  - A Name row (rename).
  - Footer: "Races with a simulated run, or against a simulated ghost, show their result but don’t count." (**Design call**, following the rule that simulated runs never count.)
  - **Design call: Anywhere races are listed here, not in a separate list.** Every Anywhere race is against a friend.
- **Route history** (`history/[routeId].tsx`):
  - Ghost Record leaves out friend races. Runs keep your races against Sam, with a "vs Sam" fact (`facts.ts`).
  - The mark's label is "Beat Sam by 0:12" / "Sam won by 0:06".
  - The footer adds: "Races against friends don’t count toward your ghost record."
- **Compare** stays your runs only (**Design call**).

**Settings** (`settings/index.tsx`):
- A new FRIENDS section, between Location and Data:
  - "Your Name · Lex ›", edited with `Alert.prompt` (title "Your Name", message "Friends see this name on the ghosts you send.").
  - "Import Ghost…".
  - Footer: "Your name goes with every ghost you send. To send one, open any of your runs and tap Send Ghost."
- New Location footer and About rows: see App Store readiness.

### 12. Words

| Where | Your ghost (today) | Sam, same route | Sam, Anywhere |
|---|---|---|---|
| Status words | AHEAD OF GHOST / BEHIND GHOST / ON TARGET | AHEAD OF SAM / BEHIND SAM / ON TARGET | same |
| Pass flash | PASSED YOUR GHOST / GHOST PASSED YOU | YOU PASSED SAM / SAM PASSED YOU | same |
| Under the words | Ghost · your 25:02 reference run | Sam’s ghost · 23:58 | Sam’s ghost · 23:58 for 5.14 km |
| Tag | VS BEST RUN | VS SAM | VS SAM |
| Title | Riverside Loop | Riverside Loop | Anywhere vs Sam |
| VoiceOver | 12 seconds ahead of your ghost | 12 seconds ahead of Sam | same |
| Live Activity | AHEAD OF GHOST | AHEAD OF SAM | same |
| Status cue | Now 12 seconds ahead. | Now 12 seconds ahead of Sam. | same |
| Finish cue | Route complete in 24 minutes 30 seconds. 12 seconds ahead. | Route complete in 24 minutes 30 seconds. You beat Sam by 12 seconds. | Race over. 5.14 kilometres in 24 minutes 30 seconds. You beat Sam by 12 seconds. |
| Verdict | You beat your ghost by 0:14 | You beat Sam by 0:12 / Sam won by 0:06 / Dead heat with Sam | same |
| Under the verdict | your 25:02 reference run | Sam’s 23:58 run · 3 Dec | Sam’s 23:58 for 5.14 km · 3 Dec |
| Last race | Last race: you won by 0:08 | Last race: you beat Sam by 0:12 / Last race: Sam won by 0:06 / Last race: dead heat with Sam | — |
| Race mark | Beat your ghost by 0:14 | Beat Sam by 0:12 / Sam won by 0:06 | same |
| Live end state | — | (route frozen, as today) | YOU BEAT SAM / SAM WON / DEAD HEAT |

- **Design call: pass words are "YOU PASSED SAM" / "SAM PASSED YOU"** (symmetric). "ON TARGET" is kept in friend races, so the widget needs no new logic.
- Simulated ghost: "Sam’s ghost · Simulated · 23:58", and a "Simulated" badge where badges show.
- **The privacy note** (send screen, word for word): "This file includes where you ran: your GPS track with its times, and the route. Anyone you send it to can see where and when you ran, including where you started and finished. It holds nothing else: no notes, effort or other runs. A file you’ve sent can’t be taken back."

## App Store readiness

Apple's rules, checked on 2026-12-19:
- Builds need Xcode 26+ and the iOS 26 SDK. EAS's `sdk-58` image is Xcode 27.1, so `eas.json` needs no `image`.
- Required-reason APIs must be declared in a privacy manifest.
- Guideline 5.1.1(i) needs a privacy policy link in App Store Connect **and inside the app**.
- Screenshots are needed for iPhone "Dynamic Island (medium)" (1206×2622 or 1179×2556), and "Dynamic Island (large)" (1320×2868, 1290×2796 or 1260×2736) or "Face ID (large)".
- Sources, to repeat in `store/owner-checklist.md`:
  - SDK rules: https://developer.apple.com/news/upcoming-requirements/
  - Required-reason APIs: https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api and Expo's guide https://docs.expo.dev/guides/apple-privacy/
  - Screenshots: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications
  - Review Guidelines (updated 2026-10-16): https://developer.apple.com/app-store/review/guidelines/
  - App Privacy details: https://developer.apple.com/app-store/app-privacy-details/
  - Age ratings: https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
  - TestFlight: https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
  - EAS images: https://docs.expo.dev/build-reference/infrastructure/ ; EAS Submit: https://docs.expo.dev/submit/ios/
  - GitHub Pages: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site

### Repo changes

**1. `app.json`**, `expo.ios` becomes (icon block unchanged):

```json
"ios": {
  "icon": { "light": "./assets/images/icon.png", "dark": "./assets/images/icon-dark.png", "tinted": "./assets/images/icon-tinted.png" },
  "bundleIdentifier": "com.lexsclav.ghostpace",
  "supportsTablet": false,
  "infoPlist": {
    "UIBackgroundModes": ["location", "audio"],
    "ITSAppUsesNonExemptEncryption": false,
    "CFBundleDocumentTypes": [
      { "CFBundleTypeName": "Ghost Pace Ghost", "CFBundleTypeRole": "Viewer", "LSHandlerRank": "Owner",
        "LSItemContentTypes": ["com.lexsclav.ghostpace.ghost"] }
    ],
    "UTExportedTypeDeclarations": [
      { "UTTypeIdentifier": "com.lexsclav.ghostpace.ghost",
        "UTTypeDescription": "Ghost Pace Ghost",
        "UTTypeConformsTo": ["public.data", "public.content"],
        "UTTypeTagSpecification": {
          "public.filename-extension": ["ghostpace"],
          "public.mime-type": ["application/vnd.ghostpace.ghost+json"] } }
    ],
    "LSSupportsOpeningDocumentsInPlace": false
  },
  "privacyManifests": {
    "NSPrivacyTracking": false,
    "NSPrivacyTrackingDomains": [],
    "NSPrivacyCollectedDataTypes": [],
    "NSPrivacyAccessedAPITypes": [
      { "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryUserDefaults", "NSPrivacyAccessedAPITypeReasons": ["CA92.1", "1C8F.1"] },
      { "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryFileTimestamp", "NSPrivacyAccessedAPITypeReasons": ["C617.1", "3B52.1"] },
      { "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategorySystemBootTime", "NSPrivacyAccessedAPITypeReasons": ["35F9.1"] },
      { "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryDiskSpace", "NSPrivacyAccessedAPITypeReasons": ["E174.1"] }
    ]
  }
}
```

- **Keep the type identifier fixed once it ships.** Changing it orphans every file already sent.
- Why these reasons:
  - 1C8F.1 is app-group UserDefaults (expo-widgets, expo-sharing).
  - 3B52.1 is the document picker's modification date.
  - C617.1 covers expo-sqlite's `stat`, React Native and expo-modules-core.
  - 35F9.1 covers expo-device and React Native timing.
  - E174.1 is SQLite's `statfs`.
  - 0A2A.1 and C56D.1 may only be declared by third-party SDKs, so they stay out of the app's list. React Native's aggregation still merges the pods' own manifests into the app target at `pod install`.

**2. `app.json` › `plugins`.** In the `expo-location` entry, add three options and replace the "Always" text. Add the new plugin before `expo-widgets`:

```json
[
  "expo-location",
  {
    "locationWhenInUsePermission": "Ghost Pace uses your location during a run to measure where you are on your route and compare you with your ghost.",
    "locationAlwaysAndWhenInUsePermission": "Choose Always so your run keeps recording while your iPhone is locked in your pocket. Location is used during runs, and to check GPS while the Run tab is open. Your runs stay on this iPhone unless you send one.",
    "locationAlwaysPermission": "Choose Always so your run keeps recording while your iPhone is locked in your pocket. Location is used during runs, and to check GPS while the Run tab is open. Your runs stay on this iPhone unless you send one.",
    "motionUsagePermission": false,
    "locationFullAccuracyPermission": false,
    "isIosBackgroundLocationEnabled": true,
    "isAndroidBackgroundLocationEnabled": true,
    "isAndroidForegroundServiceEnabled": true
  }
],
"expo-sqlite",
"expo-sharing",
"./plugins/with-app-store.js",
["expo-widgets", { "groupIdentifier": "group.com.lexsclav.ghostpace", "frequentUpdates": true }],
```

- Without these options, prebuild writes generic texts ("Allow $(PRODUCT_NAME) to access your location") for `NSLocationAlwaysUsageDescription`, plus motion and temporary-accuracy strings the app never uses. Guideline 5.1.1(ii) asks for texts that describe the use.
- Proven by prebuild: the motion and temporary-accuracy keys go, and the Always key carries the app's text.

**3. `plugins/with-app-store.js`** (new; full text in Appendix A; proven by prebuild in `/tmp/claude-1000/s/127800475638/scratchpad/friend-design/audit/pb`):
- It removes `fetch` from `UIBackgroundModes`. expo-task-manager adds it, but only `location` is used. Guideline 2.5.4 allows background modes only for their purpose.
- It writes `ExpoWidgetsTarget/PrivacyInfo.xcprivacy` (CA92.1, 1C8F.1; C617.1; 35F9.1) and adds it to that target's Resources phase.
  - The Live Activity extension is its own executable, and React Native's aggregation only serves the app target.
- List it before `expo-widgets`: Xcode project mods listed earlier run later, so the widget target exists by then.

**4. `eas.json`:** no change is needed. Production already uses `autoIncrement` with remote versions. Once the App Store Connect record exists, the owner may add `"submit": { "production": { "ios": { "ascAppId": "<Apple ID of the app>" } } }` so `eas submit` doesn't ask.

**5. Wording that becomes untrue once ghosts can be sent:**
- `src/features/run/permissions.ts:45`: "Ghost Pace uses GPS to measure where you are on your route and compare you with your ghost. Your runs stay on this iPhone unless you send one."
- Settings › Location footer: "Choose Always so runs keep recording with your iPhone locked. Location is used during runs, and to check GPS while the Run tab is open. Your runs leave this iPhone only in files you send: ghosts, GPX files and backups."
- `README.md:10`: "Everything works offline. Your runs stay on the phone unless you send one as a file. There is no account, server or subscription."
- Update the tests that quote these strings (`settings-screen.test.tsx:47`, `permissions.test.ts`).

**6. Settings › About** gains two rows: "Privacy Policy" and "Support".
- They open `https://lexsclav07.github.io/RunningApp/privacy/` and `https://lexsclav07.github.io/RunningApp/` with `Linking.openURL`.
- **Design call:** in Safari, not an in-app browser, so the age rating's "Unrestricted Web Access" stays a clear No.

**7. Public pages** (GitHub Pages from `main` › `/docs`):
- `docs/_config.yml`: `title: Ghost Pace`, `description: Race your ghost on every run.`, `exclude: [superpowers]`. Excluding the specs keeps them off the site and out of Jekyll's Liquid processing.
- `docs/privacy.md` (front matter `permalink: /privacy/`): text in Appendix B.
- `docs/index.md`: the support page, outlined in Appendix C.
- `docs/samples/sample-ghost.ghostpace`: a labelled, simulated sample ghost for reviewers to download (**Design call**).
  - It's a 3 km out-and-back named "Sample · Harbour Out and Back", from sender "Sample Runner", `simulated: true`.
  - It doesn't match the sample route, so importing it shows the "Add as a Route" and "Race Anywhere" flow.
  - A node-environment test builds it from the simulator with fixed seeds, checks that `parseGhostFile` accepts it, and fails if the committed file differs. `WRITE_SAMPLE_GHOST=1` rewrites it.

**8. Sample data** (`src/dev/sample-data.ts`). **Design call:** Load Sample Data also adds one friend's ghost.
- Friend "Sample Runner", a simulated run on the sample route, `is_sample = 1`.
- It's made by building a ghost file in memory and adding it through the real import code.
- Reviewers, and the owner on Appetize or Expo Go, can then try both friend races without a second phone.
- Remove Sample Data also deletes that friend once it has no ghosts or races.

**9. Store files** (`store/`, outside the Pages folder):
- `store/listing.md`: Appendix D.
- `store/review-notes.md`: Appendix E.
- `store/screenshots.md`: the plan below.
- `store/owner-checklist.md`: the checklist below.
- Update the TestFlight paragraph at `README.md:98` to point at the checklist.

### Screenshots plan (`store/screenshots.md`)

- **Sizes needed:**
  - 1206×2622 (or 1179×2556), and 1320×2868 (or 1290×2796 / 1260×2736).
  - 1–10 each, PNG or JPEG, no alpha.
  - From April 2027, apps built with the iOS 27.1 SDK also need iPhone Duo sizes (1398×2034 and 2007×2853). EAS builds with Xcode 27.1, so submit before then, or plan Duo shots.
- **Set, in order:**
  1. live run ahead (gap graph);
  2. passing flash;
  3. "You beat Sam by 0:12" summary;
  4. Run tab race card;
  5. "VS SAM" live Anywhere race;
  6. History route page.
  - All on the dark run screen where it applies. No map screens.
- **The durable way: on a real iPhone from a TestFlight build.**
  - A 14 Pro–17 (non-Max) gives 1179×2556 or 1206×2622 as is. A friend's Pro Max (also on TestFlight) gives the large size.
  - Use Settings › Load Sample Data and Try a Simulated Run for the content.
- **The quick way: the browser preview at `/tmp/claude-1000/s/127800475638/scratchpad/preview/shoot.sh`.** It's not in the repo and may be cleared.
  - `shoot.sh <scenario> --size 402x874,440x956 --theme dark` gave exactly 1206×2622 and 1320×2868, as RGB with no alpha.
  - Risks: Adwaita Sans instead of SF Pro, iOS 18-style bars instead of Liquid Glass, fake map tiles. Compare with the device before using them.
  - Always sync or pass `--project`: the preview's bundle is shared.
- **Captions** are optional (guideline 2.3.3 allows them). Use ImageMagick with `-alpha off`.

### Owner's checklist (`store/owner-checklist.md`), in order

**Design call:** the owner's steps, in order. They can start whenever the owner is ready: nothing in the repo waits for them (see Build order).

1. **Join the Apple Developer Program** ($99 a year).
   - As an individual, your legal name shows as the seller.
   - Accept the agreements in App Store Connect. A free app needs no paid-apps, tax or banking setup.
2. **Choose a public support email.** Turn on GitHub Pages: Settings › Pages › Deploy from a branch › `main` › `/docs`. Check that both URLs load. Pages is off today, and the repo is public.
3. **Create the App Store Connect record.**
   - Name "Ghost Pace". This is the real availability check: no live app has that name, but reserved names don't show in search.
   - Bundle ID `com.lexsclav.ghostpace`, a SKU, and an English variant that spells "kilometre".
   - Declare EU Digital Services Act trader or non-trader status. A trader's contact details are public.
4. **First build, interactively:** `npx eas-cli@latest build -p ios --profile production`. Sign in with your Apple Account. Let EAS register the app id, the widget extension id and the app group `group.com.lexsclav.ghostpace`, and create the certificate and profiles.
5. **Upload:** `npx eas-cli@latest submit -p ios --latest`. Then read Apple's email for ITMS-91053, 91061, 90473 or a document-configuration warning.
   - 90473 would mean the extension's build number didn't follow the app's. Check the widget `Info.plist` in the build log.
6. **TestFlight, internal (you):**
   - Install through the TestFlight app.
   - Do every "check on device" item in the README and the ghost checks under Testing.
   - Record a demo video of a real run with the phone locked: the blue indicator, the Live Activity and a spoken cue.
7. **TestFlight, external (friends):**
   - Make a group with a public link.
   - Fill in the Beta App Description, the feedback email, the privacy policy URL, and Beta App Review contact and notes (Appendix E).
   - The first build goes through Beta App Review. Later builds usually don't.
   - Builds expire after 90 days.
8. **App Store submission:**
   - App Information: subtitle, category Health & Fitness, content rights (no third-party content), age rating (below).
   - Pricing: Free. Uncheck Mac and Apple Vision Pro availability.
   - App Privacy: Data Not Collected, no tracking, and the privacy URL.
   - Version: screenshots, promotional text, description, keywords, support URL, copyright.
   - App Review: contact, notes (Appendix E) and the video.
   - Export compliance is answered by `ITSAppUsesNonExemptEncryption`.
   - Release manually.
   - Optional Accessibility Nutrition Labels: claim Dark Interface, Differentiate Without Color Alone and Reduced Motion now. Claim Larger Text and VoiceOver only after checking on the device.
9. **Age rating answers:** everything None or No, except **Shared Location: Yes**, because a ghost file sends a run's track to another person. The result is still 4+.

## Testing

**What proves each part:**

| Part | Proof |
|---|---|
| File format | Round trip: `ghostFileText` → `parseGhostFile` equals the input. Every field outside the table is dropped. A file is built from a real `RunRecord` with notes, effort and a target, and none of them reach the file. |
| Hostile files | One test per row of the validation table, plus: not JSON; JSON array; `format` wrong; `version` 2 and `"1"`; a text `hAcc`; lat 999; NaN as a string; events out of order; two starts; no finish; a pause while paused; 100,001 events; a 16 MiB + 1 file; a forged `autoPause: true` with speed-0 fixes; `__proto__` keys; a 10,000-character name; bidi and zero-width characters; geometry whose `d` disagrees with its points. Each gives its message and leaves the database unchanged (a row count before and after). |
| Fit rule | The 25 same-route cases (5 shapes × 5 seeds) all fit, with the time within 2 s. The reverse loop, half loop and back, shortcut and half-overlapping cases don't. Start offsets ±25/±50 m fit; a 300 m lead-in doesn't. GPS gaps of 20–180 s fit. A 20 m-further-round loop start doesn't fit, and the import offers Add as a Route. |
| Anywhere engine | The prototype's tests: finish interpolation, replay identity, crash after event 1200 with pauses, stopping short, recording vs distance summaries identical apart from `route`. Plus `DistanceTrack` stops at crossings and standing before Finish. |
| Import | Matching picks the right routes. A second import adds nothing (row counts). Your own run is recognised. A later race button adds one placement. "Add as a Route" makes a route whose baseline and reference are the placement, with recomputed climbs. All in one transaction: a forced failure leaves nothing. |
| Storage | Migration 3 on a v2 database with rows. The friend regression test (section 6). `copyRun` keeps the friend columns. Deleting a route keeps the home row. Delete Ghost is refused while it's a baseline or reference, or during a run. |
| Backups | v2 round trip with friends, home and placement rows, and a route made from a ghost. v1 files still restore. Friends merge by `sent_key`. An old reader says "newer version". |
| Controller | A friend route race starts with no target, even with a saved route target. It recovers to the same state. A distance race starts, recovers, and never becomes a recording (the line 399 ordering). Auto-reference after your first GPS run on a route made from a ghost, and not after a simulated one. |
| Links | `redirectSystemPath`: a file URL returns `/import-ghost` and is queued; `null` during a run; a `file:` path that throws returns `/`; start links unchanged. `launch.ts` skips the unsaved recording when a ghost arrived. The queue holds several files. |
| Words | `labels`, `cues`, `race.ts` wording, `toLiveActivityPayload` with a 25-character name (short name ≤ 12). |
| Screens | RNTL (`await render`): every import state; the send screen with and without a saved name; the Run tab's Anywhere segment and friends list; RunReport verdict variants (won, lost, tie, Anywhere, stopped short); the History friend section and friend page; Settings' Friends section. |
| Native config | `CI=1 npx expo prebuild --platform ios --no-install` in a scratch copy. Check that `Info.plist` has the three document keys, `UIBackgroundModes = [location, audio]`, no motion or temporary-accuracy keys, and the app's Always text. Check that both `PrivacyInfo.xcprivacy` files exist and are in their targets' Resources phases. Then delete the copy's `ios/`. |
| Bundle | `npm test`, `npm run typecheck`, `npm run lint`, `npx expo export --platform ios`. |

**The five inputs a runner is most likely to meet that the main tests might miss:**
1. **Sam started a little before or after your start**, or waited for GPS with the clock running. Test offsets of 0, ±25, ±50, ±80 and 150 m, and a 30 s standing start. Expect a fit up to the lead-in limit, with the "Sam’s own time was…" note.
2. **Sam stopped at traffic lights**, with auto-pause on while yours is off (and the other way round), plus a 60 s GPS gap under a bridge. Each run's own setting must apply to its own clock. The gap mustn't jump at the stop.
3. **Sam's run includes a warm-up or a cool-down** off the route. A cool-down after the finish must still fit (the race freezes at the crossing). A 1 km warm-up before the start must not fit your route or even its own, and must still offer Anywhere.
4. **The same file arrives twice, or in several ways:** "Sam’s ghost – Riverside Loop (1).ghostpace" from Mail, then AirDrop; opened during a run; opened from Files after the app was killed. Nothing is added twice, the run screen is never lost, and no Inbox file is left behind.
5. **The phone is locked or the app is killed mid-race,** in both kinds of race. That includes an Anywhere race that is killed after the race is over but before Finish. Recovery must give the same race, the cues must not repeat, and the Live Activity must still say "AHEAD OF SAM".

**Only on a real iPhone** (Release or TestFlight build; the dev client's launcher can hold links):
1. AirDrop, Messages and Mail: how the file looks (a file card, not JSON text), and whether a tap opens Ghost Pace or Quick Look with Ghost Pace in the share row.
2. Several files at once over AirDrop.
3. Files: a tap with in-place off, and the in-app picker showing only `.ghostpace` files. `new File(uri).type` returning the vendor MIME type proves the type is registered.
4. Cold and warm opening from each source, on each tab, and during a run.
5. The real incoming folder, and that the file is deleted after reading.
6. A receiver without the app installs it through TestFlight, then opens the file.
7. No ITMS-90737 warning on upload.
8. Two phones on the same route: the gap matches between them within a few seconds.
9. An Anywhere race outdoors with the phone locked: cues name the friend, and the Live Activity reads "AHEAD OF SAM".

## Build order

**Design call.** The owner asked to keep going with friend ghosts and is testing for free in Expo Go, without a paid Apple account yet. So the work doesn't wait for an iPhone build:
1. **App Store config.** Repo changes 1–4, 6, 7 (without the sample ghost file) and 9. It's small, and the document-type keys are harmless before the import code exists.
   - The owner's checklist starts with the Apple Developer Program. An internal TestFlight build is the first on-device check of everything under "Only on a real iPhone", whenever the owner joins.
   - Until then, Settings › Import Ghost… (with the Expo Go picker fallback) is the way in that gets built and checked first. Tapping a file is built from Apple's documented behaviour and the proven JS path, and checked on the device later.
2. **Core.** `ghost-file.ts`, `ghost-fit.ts` (with the lead-in), the `'distance'` mode, and the cue, label and payload wording. All pure and tested first.
3. **Data.** Migration 3, the row types, `listRuns` exclusion, the section 6 fixes with their regression test, ghosts and friends, backup v2.
4. **State.** The controller's friend and distance branches with recovery, `incoming-ghost.ts`, `+native-intent`, `launch.ts`, import and send.
5. **Screens.** Run tab, run screen, summary, ghost page, route page, History, Settings, import and send. Then sample data and the sample ghost file, and the wording in repo change 5.
6. **External TestFlight** with friends, then the App Store.

## Left to the builder

- Spacing, fonts and component structure within the sketches. Suggested files:
  - `src/core/ghost-file.ts`, `ghost-fit.ts`, `distance-race.ts`;
  - `src/data/friends.ts`, `ghosts.ts`;
  - `src/state/incoming-ghost.ts`, `ghost-import.ts`, `ghost-send.ts`;
  - `src/services/ghost-file.ts`;
  - `src/app/import-ghost.tsx`, `send-ghost/[runId].tsx`, `ghost/[ghostId].tsx`, `(tabs)/history/friend/[friendId].tsx`.
- How the lead-in is threaded into `RouteRun`, within the definition in section 4.
- The Expo Go picker fallback, once checked.
- A follow-up, separate from this work: apply the off-route rule to your own runs' bests, so a loop run backwards stops counting as completed.
- Possible later features: Anywhere races against your own runs; friends' ghosts in Compare; merging friends; Android intent filters.
- README (status table, "What to test on a real iPhone") and CLAUDE.md (architecture: `friends` table, home and placement rows, `'distance'` mode, `incoming-ghost.ts`, `listRuns` excluding friends; naming: "Sam's ghost") updates.

## Appendix A: `plugins/with-app-store.js`

Proven by prebuild. A checker that verifies the Resources phase is at `/tmp/claude-1000/s/127800475638/scratchpad/friend-design/appstore/check_pbx.js`.

```js
// App Store build settings that app.json can't express. List it in app.json before "expo-widgets":
// an Xcode project mod listed earlier runs later, so the widget target already exists here.
const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const { withInfoPlist, withXcodeProject, IOSConfig } = require('expo/config-plugins');

const WIDGET_TARGET = 'ExpoWidgetsTarget';

// The Live Activity extension is its own executable: it links expo-widgets (UserDefaults in the
// app group) and React Native, and Apple wants a manifest in every bundle with such an executable.
const WIDGET_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1', '1C8F.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
  ],
};

/** expo-task-manager always adds "fetch"; the app only runs a location task. */
const withoutBackgroundFetch = (config) =>
  withInfoPlist(config, (c) => {
    c.modResults.UIBackgroundModes = (c.modResults.UIBackgroundModes ?? []).filter((m) => m !== 'fetch');
    return c;
  });

const withWidgetPrivacyManifest = (config) =>
  withXcodeProject(config, (c) => {
    const project = c.modResults;
    const targetUuid = project.findTargetKey(WIDGET_TARGET);
    if (!targetUuid) throw new Error(`with-app-store: no ${WIDGET_TARGET} target; list this plugin before expo-widgets`);
    const file = path.join(c.modRequest.platformProjectRoot, WIDGET_TARGET, 'PrivacyInfo.xcprivacy');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, plist.build(WIDGET_MANIFEST));
    const target = project.pbxNativeTargetSection()[targetUuid];
    const phases = project.hash.project.objects.PBXResourcesBuildPhase ?? {};
    if (!target.buildPhases.some((p) => phases[p.value])) {
      project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid);
    }
    // the ExpoWidgetsTarget group has path = ExpoWidgetsTarget, so its files are named relative to it
    if (!project.hasFile('PrivacyInfo.xcprivacy')) {
      c.modResults = IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: 'PrivacyInfo.xcprivacy',
        groupName: WIDGET_TARGET,
        project,
        isBuildFile: true,
        targetUuid,
        verbose: true,
      });
    }
    return c;
  });

module.exports = (config) => withWidgetPrivacyManifest(withoutBackgroundFetch(config));
```

## Appendix B: `docs/privacy.md`

The owner fills in the parts in angle brackets.

```markdown
---
title: Privacy Policy
permalink: /privacy/
---

# Ghost Pace Privacy Policy

Effective <date>.

Ghost Pace is an iPhone running app published by <publisher name>. Questions: <support email>, or open an issue at https://github.com/lexsclav07/RunningApp/issues.

## In short

Ghost Pace has no account, no server, no analytics and no ads. What it records stays on your iPhone. It leaves your iPhone only in a file you choose to send or export.

## What the app handles

- **Location.** During a run, and while the Run tab is open to check GPS, Ghost Pace reads your location to measure the run. It keeps each run's GPS track.
- **Your runs and routes:** times, distances, splits, routes and their names, and the notes and effort ratings you add.
- **Names you type:** route names, your name for the ghosts you send, and the names you give friends.
- **Friends' ghosts you open:** the sender's name, their run's GPS track with its times, and their route.

## Where it is kept

On your iPhone, in the app's own storage. Your iPhone's backups (iCloud or a computer) include it, under Apple's terms. The publisher never receives it.

## When it leaves your iPhone

Only when you choose, in a file you send with the iOS share sheet (AirDrop, Messages, Mail, Files or another app):

- **A ghost file** holds one run: its GPS track with times, its route (name, shape and hills), its finish time and date, and your name. Anyone who gets it can see where and when you ran, including where you started and finished. A file you have sent can't be taken back.
- **A GPX file** holds a run's or a route's track.
- **A backup** holds all your routes, runs, notes and friends' ghosts.

Where a file goes after that is up to you and the apps you use.

## Maps

The map after a run is drawn by Apple Maps, which loads map tiles for the area shown, under Apple's privacy policy. Everything else works offline.

## No tracking

Ghost Pace does not track you, does not collect data, and contains no third-party code that does.

## Your choices

- **Location:** iOS Settings › Privacy & Security › Location Services › Ghost Pace. The app works with While Using; Always lets it record with your iPhone locked.
- **Live Activity and spoken cues:** in the app's Settings.
- **Deleting:** delete a run, a route or a friend's ghost in the app. Deleting the app deletes everything it stored.

## Children

Ghost Pace is not directed at children, and it collects nothing from anyone.

## Changes

Changes to this policy are published on this page with a new effective date.
```

## Appendix C: `docs/index.md` (support)

Front matter `title: Ghost Pace`. Sections:
- **Intro:** one line on what the app is, and links to the App Store (when live), TestFlight (when public) and the privacy policy.
- **Contact:** the support email and GitHub Issues.
- **FAQ**, short answers taken from the README:
  - Why Always location, and the battery cost.
  - Hearing cues with the phone locked.
  - The Live Activity.
  - Sample data and simulated runs (labelled, never counted).
  - Backup and restore.
  - Sending and opening a ghost: AirDrop, Messages, Mail; Settings › Import Ghost… from Files; what a ghost file contains.
  - Racing a friend on your route or anywhere.
  - Deleting data.
  - Limits: iPhone only, kilometres only, the map needs a connection.
- **The sample ghost:** a link to `samples/sample-ghost.ghostpace` with "Download it in Safari, then open it from Files or Settings › Import Ghost…".

## Appendix D: `store/listing.md`

- **Name:** Ghost Pace.
- **Subtitle** (28 characters): Race your ghost on every run.
- **Category:** Health & Fitness (secondary: Sports). **Price:** Free.
- **Promotional text** (165 characters): Race the runner you were last time. Ghost Pace replays your own run on the same route and shows, metre by metre, if you're ahead or behind. Race friends' ghosts too.
- **Keywords** (100 bytes): `running,tracker,pacer,pacing,route,gps,virtual,split,personal best,pb,5k,10k,jogging,friends,offline`
- **Support URL:** https://lexsclav07.github.io/RunningApp/ · **Privacy URL:** https://lexsclav07.github.io/RunningApp/privacy/
- **Copyright:** 2027 <publisher name>.
- **Description** (about 2,000 characters):

> Race your ghost: the runner you were last time, on the same streets.
>
> Your first run of a route records it. On every run after that, Ghost Pace matches where you are on the route, point by point, and shows the gap to your ghost as you run: above the line you're ahead, below it you're behind, with the time in seconds and the words "ahead" or "behind". When you pass your ghost, or it passes you, you'll know.
>
> RACE ANY GHOST
> • Your reference run, your best or your last run on the route
> • Set a target time: your ghost becomes that run scaled to the target, keeping your pacing on the hills
> • Even pacing, or a negative split that starts easier and finishes faster
> • Friends' ghosts: send a run as a file with AirDrop, Messages or Mail. Your friend races it on the same route, or anywhere by distance. Results name them: "You beat Sam by 0:12"
>
> DURING THE RUN
> • A big, clear gap graph and meter, readable at a glance
> • Spoken cues with your phone in your pocket: splits, ahead and behind, hills
> • A Lock Screen Live Activity and the Dynamic Island show the gap without unlocking
> • Required pace, projected finish, auto-pause at traffic lights (optional) and a 3-2-1 countdown
>
> AFTER THE RUN
> • Who won and by how much, with the gap graph for the whole route
> • Hill bests, personal records from 1 km to the marathon, weekly totals and streaks
> • History of every race on every route, and your wins and losses against each friend
>
> YOURS, ON YOUR IPHONE
> No account, no subscription, no ads. Your runs stay on your iPhone unless you send one. Export GPX files or a full backup whenever you like. Start a run from Shortcuts or the Action button.
>
> Want to look around first? Load the sample data in Settings, or tap Try a Simulated Run. Both are clearly labelled and never count as your runs.
>
> Ghost Pace measures distance in kilometres. Recording a run uses GPS in the background, which uses more battery. The after-run map needs an internet connection; everything else works offline.

- **Age rating:** 4+ (see the checklist). **App Privacy:** Data Not Collected; no tracking.

## Appendix E: `store/review-notes.md`

> No account, server or in-app purchase. All data stays on the device unless the user sends a file.
>
> Try it without running:
> 1. Settings › Data › Load Sample Data adds a simulated route with five simulated runs and a friend's ghost from "Sample Runner", all labelled "Sample".
> 2. Run tab › Try a Simulated Run starts a live run on simulated GPS at running pace. It needs no location permission. Tap Finish at any time for the result. Simulated runs are labelled and never count as the user's runs.
> 3. Friend ghosts: on the Run tab, choose Sample Runner under Friends' Ghosts (or choose Anywhere), then Try a Simulated Run. To see sending, open any run (History › a route › a run) and tap Send Ghost…: the share sheet opens with a .ghostpace file. To open one, download https://lexsclav07.github.io/RunningApp/samples/sample-ghost.ghostpace in Safari, then use Settings › Friends › Import Ghost…, or tap it in Files.
>
> Location "Always" (2.5.4, 5.1.1): a run's route is recorded with GPS. The first run asks for While Using, then once offers Always so the run keeps recording when the iPhone is locked in a pocket. The app works with While Using alone. Location is used only during a run, and while the Run tab is open to show GPS accuracy before starting. The blue indicator shows during background recording, a Live Activity shows the run, and updates stop when the run ends.
>
> Background audio: spoken cues (splits, ahead/behind, hills, off route, GPS warnings) must be heard with the phone locked. They can be turned off in Settings › Feedback › Spoken Cues. A simulated run pauses in the background, so lock-screen cues need a real walk or run. Demo video of a real run with the phone locked: <link>.
>
> Live Activity: Settings › Display › Lock Screen Live Activity. Shortcuts: `ghostpace://start`.

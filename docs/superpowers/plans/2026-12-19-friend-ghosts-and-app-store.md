# Friend Ghosts and App Store Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Race a friend's run on your route or anywhere by distance, send and receive runs as `.ghostpace` files, and get the repo ready for TestFlight and App Store review.

**Architecture:** A ghost file is parsed and checked in pure core code (`ghost-file.ts`, `ghost-fit.ts`). Friends' runs are stored as `runs` rows with `source = 'friend'` (one home row plus one placement row per route), and `listRuns` leaves them out by default. The Anywhere race is a new session mode, `'distance'`, which shares route mode's machinery. The controller races a friend's row like any other reference, and the screens name the friend.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript strict, Expo Router, expo-sqlite / `node:sqlite` in tests, expo-sharing, expo-document-picker, expo-file-system (`File`, `Paths`), Jest (jest-expo), RNTL v14.

**Spec:** `docs/superpowers/specs/2026-12-18-friend-ghosts-and-app-store-design.md` ("the spec"; § = its numbered Design sections). Every task reads the spec sections it names: the plan pins names, files, order and tests; the spec holds the exact copy, limits and rules.

## Global Constraints

- No new packages. `ios/` and `android/` are never created in the project; prebuild only in a scratch copy, then delete it.
- `src/core` never imports React, React Native, Expo or app folders. Layers: `core` ← `data` ← `state` ← `app`/`features`/`ui`.
- Migrations are appended to `MIGRATIONS` in `src/data/schema.ts`, never edited.
- A received run's numbers are always recomputed from its events, never read from the file (the file's `finishSec` is only a ±5 s check).
- A friend's run never counts as yours: no best, hill best, record, best effort, total, streak, ghost record, or Best Run / Last Run choice. Your races against a friend count as your runs.
- Ahead/behind is never shown by colour alone: sign, bar direction and words.
- Simulated and sample data stay labelled. Races with a simulated run, or against a simulated ghost, show a result but don't count toward "vs Sam".
- Naming: what you race is "your ghost"; a friend's is "Sam’s ghost" (typographic apostrophe, always "’s"); "Anywhere" is only the on-screen word for mode `'distance'`.
- The run screen, import screen and send screen fit an iPhone SE (375 × 667 pt).
- Type identifier `com.lexsclav.ghostpace.ghost`, MIME `application/vnd.ghostpace.ghost+json`, extension `ghostpace`: fixed once shipped.
- Tests that use Node APIs start with `/** @jest-environment node */` and `/// <reference types="node" />`, and import `describe/it/expect` from `@jest/globals`. RNTL `render` is async: `await render(...)`.
- Every commit: author stays `lexsclav07 <lexsclavos@gmail.com>` (git config; never change it), message ends with the two trailer lines below, then `git push origin main`.

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011p72qHAkvKAYs3Td84zApE
```

- Before every commit: `npx tsc --noEmit`, `npm run lint` and `npx jest` all pass.

## Review Focus

1. **Sam started a little before or after your start, or stood waiting for GPS with the clock running** (spec Testing, input 1): offsets 0, ±25, ±50, ±80 and 150 m and a 30 s standing start fit up to the 100 m lead-in limit, and the import shows "Sam’s own time was …" when the times differ by ≥ 2 s. Pinned in Tasks 2 and 9.
2. **Different auto-pause settings on the two phones, and a 60 s GPS gap** (input 2): each run's own flag drives its own clock, and the live gap doesn't jump at Sam's stop. Pinned in Tasks 4 and 8.
3. **A warm-up or cool-down off the route** (input 3): a cool-down after the finish still fits and is never part of the Anywhere race; a 1 km warm-up doesn't fit any route and still offers Anywhere. Pinned in Tasks 2, 3 and 4.
4. **The same file arriving twice, or during a run** (input 4): nothing is added twice, the run screen is never replaced, and the file is deleted after reading. Pinned in Tasks 7 and 9.
5. **The app killed mid-race, including an Anywhere race killed after the crossing but before Finish** (input 5): recovery gives a JSON-equal summary and trail, cues don't repeat, and the Live Activity still names the friend. Pinned in Task 8.

## Execution

Run as one workflow of four agents, one after another, in the main working tree:
- **Builder 1:** Tasks 1–5 (App Store config, then core).
- **Builder 2:** Tasks 6–9 (data and state).
- **Builder 3:** Tasks 10–13 (screens, sample data, docs).
- **Reviewer:** the whole change against the spec and this plan; fixes what it confirms; runs every check, including `npx expo export --platform ios` and the prebuild check.

Each builder commits and pushes after each task. If something in the spec can't be built as written, the builder makes the smallest change that keeps the spec's intent, notes it in the commit message, and goes on.

---

### Task 1: App Store config and public pages

**Files:**
- Modify: `app.json` (spec App Store readiness, repo changes 1 and 2), `src/app/(tabs)/settings/index.tsx` (About rows, repo change 6), `README.md:98` (TestFlight paragraph points at `store/owner-checklist.md`)
- Create: `plugins/with-app-store.js` (Appendix A, verbatim), `docs/_config.yml`, `docs/privacy.md` (Appendix B), `docs/index.md` (Appendix C), `store/listing.md` (Appendix D), `store/review-notes.md` (Appendix E), `store/screenshots.md` and `store/owner-checklist.md` (both from their spec sections, with the sources list)
- Test: `src/__tests__/app-config.test.ts` (node), `src/app/__tests__/settings-screen.test.tsx`

**Interfaces:**
- Produces: `PRIVACY_URL = 'https://lexsclav07.github.io/RunningApp/privacy/'` and `SUPPORT_URL = 'https://lexsclav07.github.io/RunningApp/'` exported from `src/ui/links.ts`.

- [ ] **Step 1: Write the failing tests**

`app-config.test.ts` reads `app.json` with `node:fs` and asserts:
```ts
expect(ios.infoPlist.CFBundleDocumentTypes[0].LSItemContentTypes).toEqual(['com.lexsclav.ghostpace.ghost']);
expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeConformsTo).toEqual(['public.data', 'public.content']);
expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeTagSpecification['public.mime-type']).toEqual(['application/vnd.ghostpace.ghost+json']);
expect(ios.infoPlist.LSSupportsOpeningDocumentsInPlace).toBe(false);
expect(ios.privacyManifests.NSPrivacyAccessedAPITypes.map((t) => t.NSPrivacyAccessedAPIType)).toEqual([
  'NSPrivacyAccessedAPICategoryUserDefaults', 'NSPrivacyAccessedAPICategoryFileTimestamp',
  'NSPrivacyAccessedAPICategorySystemBootTime', 'NSPrivacyAccessedAPICategoryDiskSpace']);
expect(location.motionUsagePermission).toBe(false);
expect(location.locationAlwaysPermission).toMatch(/unless you send one\.$/);
expect(pluginNames.indexOf('./plugins/with-app-store.js')).toBeLessThan(pluginNames.indexOf('expo-widgets'));
```
Settings test: "About has Privacy Policy and Support rows that open the public pages" — pressing each calls `Linking.openURL` with `PRIVACY_URL` / `SUPPORT_URL`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx jest src/__tests__/app-config.test.ts src/app/__tests__/settings-screen.test.tsx`
Expected: FAIL (keys missing; no rows).

- [ ] **Step 3: Make the changes**

`app.json` exactly as the spec's JSON blocks (keep the icon block and every other key). The About rows use `Linking.openURL` (from `expo-linking`), not an in-app browser. `docs/_config.yml` holds `title`, `description` and `exclude: [superpowers]`. Leave the owner's angle-bracket placeholders in `docs/privacy.md` and the store files as they are, and list them in `store/owner-checklist.md` step 2.

- [ ] **Step 4: Run the tests and the prebuild check**

Run: `npx jest src/__tests__/app-config.test.ts src/app/__tests__/settings-screen.test.tsx` → PASS.
In a scratch copy (`rsync` without `node_modules`, `.git`, `ios`, `android`; symlink `node_modules`): `CI=1 npx expo prebuild --platform ios --no-install`. Check the spec's Native config row: three document keys in `Info.plist`, `UIBackgroundModes = [location, audio]`, no `NSMotionUsageDescription` or temporary-accuracy key, the app's Always text, and both `PrivacyInfo.xcprivacy` files in their targets' Resources phases. Delete the copy.

- [ ] **Step 5: Commit and push** — `feat: App Store settings, privacy pages and store files`

---

### Task 2: Names and the fit rule

**Files:**
- Create: `src/core/names.ts`, `src/core/ghost-fit.ts`
- Modify: `src/core/session.ts` (`RouteRun` records the distance run at its first matched fix), `src/core/types.ts` (`RunSummary.route.leadInM?: number`), `src/core/index.ts`
- Test: `src/core/__tests__/names.test.ts`, `src/core/__tests__/ghost-fit.test.ts`

**Interfaces:**
- Produces:
```ts
// names.ts
export const SENDER_MAX = 20;
export const ROUTE_NAME_MAX = 60;
export function cleanName(s: string, max: number): string;   // spec §1 Name cleaning, steps 1–3
export function possessive(name: string): string;            // "Sam’s", "James’s"
export function shortName(name: string, max: number): string; // first word if it fits, else cut with "…"
// ghost-fit.ts (spec §4 The fit rule)
export const GHOST_FIT = { maxOffRouteSec: 60, maxLeadInM: 100, maxSpeed: 7 } as const;
export const ANYWHERE_MIN_M = 400;
export type GhostFit =
  | { fits: true; summary: RunSummary; profile: TimeProfile; finishSec: number }
  | { fits: false; reason: 'notCompleted' | 'offRoute' | 'lateStart' | 'tooFast' };
export function fitGhostToRoute(route: { geometry: RouteGeometry; climbs: Climb[] }, events: readonly SessionEvent[], opts: { autoPause: boolean }): GhostFit;
```

- [ ] **Step 1: Write the failing tests**

`names.test.ts`:
```ts
expect(cleanName('  Sam‮  ', 20)).toBe('Sam');
expect(cleanName('A​l\u0000ex  Smith', 20)).toBe('Alex Smith');
expect(cleanName('x'.repeat(10_000), 20)).toHaveLength(20);
expect(cleanName('😀'.repeat(30), 20)).toBe('😀'.repeat(20));   // never splits a surrogate pair
expect(possessive('James')).toBe('James’s');
expect(shortName('Alexandra Smith', 12)).toBe('Alexandra');
expect(shortName('Bartholomew-Jones', 8)).toBe('Barthol…');
```
`ghost-fit.test.ts` (simulator `makeRoute` / `simulateRun` / `toEvents`, fixed seeds), one `it` per row of the spec's Fit rule test line:
- "the 25 same-route cases fit within 2 s": 5 shapes × 5 seeds, each friend run recorded separately from the route; `fits === true` and `|finishSec − true time| ≤ 2`.
- "a loop run backwards does not fit" → `reason: 'offRoute'`; same for half the loop and back, and a 488 m shortcut.
- "start offsets up to the lead-in limit fit": 0, ±25, ±50, ±80 m fit; a 150 m and a 300 m lead-in give `'lateStart'`; a 30 s standing start fits.
- "GPS gaps of 20–180 s fit".
- "a cool-down after the finish fits, and a 1 km warm-up before the start does not".
- "a forged run faster than 7 m/s does not fit" → `'tooFast'`.
- "the fit summary records leadInM".

- [ ] **Step 2: Run them to see them fail**

Run: `npx jest src/core/__tests__/names.test.ts src/core/__tests__/ghost-fit.test.ts` → FAIL (modules missing).

- [ ] **Step 3: Implement**

`fitGhostToRoute` measures as `buildRouteFromRecording` does (a pass against a placeholder for the profile, then one against that profile; see `computeRunProfile` in `route-builder.ts`), then applies the four checks in the order notCompleted, offRoute, lateStart, tooFast. The lead-in is the distance run before the first on-route reading minus that reading's progress; `RouteRun` stores the distance at its first matched fix, and the summary carries `leadInM`.

- [ ] **Step 4: Run the tests** → PASS. Run the full core suite (`npx jest src/core`) to show your own runs' summaries are unchanged apart from the new optional field.

- [ ] **Step 5: Commit and push** — `feat(core): name cleaning and the rule for when a friend's run fits your route`

---

### Task 3: The ghost file

**Files:**
- Create: `src/core/ghost-file.ts`
- Modify: `src/core/index.ts`
- Test: `src/core/__tests__/ghost-file.test.ts`

**Interfaces:**
- Consumes: `cleanName`, `SENDER_MAX`, `ROUTE_NAME_MAX`, `fitGhostToRoute` (Task 2); `detectClimbs` (`climbs.ts`).
- Produces:
```ts
export const GHOST_FORMAT = 'ghostpace.ghost';
export const GHOST_VERSION = 1;
export const GHOST_MAX_BYTES = 16 * 1024 * 1024;
export const GHOST_MIME = 'application/vnd.ghostpace.ghost+json';
export const GHOST_UTI = 'com.lexsclav.ghostpace.ghost';
export interface GhostRoute { name: string; geometry: RouteGeometry; climbs: Climb[] }
export interface GhostFile {
  version: 1; sender: string;
  run: { id: string; startedAt: number; finishSec: number; autoPause: boolean; simulated: boolean; events: SessionEvent[] };
  route: GhostRoute | null;   // after parsing: checked, climbs recomputed, dropped if it didn't fit
}
export type GhostFileError = 'notGhost' | 'newer' | 'damaged' | 'tooLarge';
export type ParsedGhost =
  | { ok: true; ghost: GhostFile; recording: RunSummary; ownFit: Extract<GhostFit, { fits: true }> | null }
  | { ok: false; error: GhostFileError };
export function parseGhostFile(text: string, now?: number): ParsedGhost;
export function ghostFileText(g: Omit<GhostFile, 'version'>): string;
export function ghostFileName(sender: string, routeName: string | null, distanceM: number, startedAt: number): string;
```
`recording` is the replay as a recording (`mode: 'record'`, the file's `autoPause`); `ownFit` is the fit on the file's own route (validation step 8), null when there was none or it didn't fit.

- [ ] **Step 1: Write the failing tests**

- "round trip": `parseGhostFile(ghostFileText(g))` gives `g` back (climbs recomputed).
- "only the listed fields are kept": an input with extra fields at every level (including `__proto__` keys, `note`, `effort`, `target`) parses, and `JSON.stringify(ghost)` contains none of them.
- One `it` per row of the spec's validation table and per item of its Hostile files row, each asserting `{ ok: false, error: <kind> }`: not JSON and a JSON array → `notGhost`; wrong `format` → `notGhost`; `version: 2` → `newer`; `version: "1"` → `damaged`; text `hAcc`, lat 999, `"NaN"`, events out of order, two starts, no finish, pause while paused, 100,001 events → `damaged`; `GHOST_MAX_BYTES + 1` characters → `tooLarge`; forged `autoPause: true` with speed-0 fixes → `damaged`; a finish 6 s from `finishSec` → `damaged`.
- "a route that disagrees with its points is dropped, not the ghost": `ok: true`, `route: null`, `ownFit: null`.
- "a run that doesn't fit its own route keeps the ghost and drops the route" (the 1 km warm-up case from Task 2).
- "names are cleaned": a 10,000-character sender with bidi and zero-width characters gives ≤ 20 clean characters; an empty sender gives `'Friend'`; an empty route name gives `'Untitled route'`.
- `ghostFileName('Sam', 'Riverside Loop', 5140, t)` → `'Sam’s ghost – Riverside Loop.ghostpace'`; with no route → `'Sam’s ghost – 5.02 km, 15 Dec.ghostpace'`; `/ \ : * ? " < > |` become spaces; ≤ 120 characters.

- [ ] **Step 2: Run them to see them fail** — `npx jest src/core/__tests__/ghost-file.test.ts` → FAIL.

- [ ] **Step 3: Implement** the eight validation steps in the spec's order (§1); the first failure decides the error. Parse with `JSON.parse` and rebuild every object field by field. Never spread input objects.

- [ ] **Step 4: Run the tests** → PASS.

- [ ] **Step 5: Commit and push** — `feat(core): the ghost file format and its checks`

---

### Task 4: The Anywhere engine

**Files:**
- Create: `src/core/distance-race.ts`
- Modify: `src/core/types.ts`, `src/core/session.ts`, `src/core/route-builder.ts`, `src/core/race.ts`, `src/core/index.ts`
- Test: `src/core/__tests__/distance-race.test.ts`; additions to `session.test.ts`, `race.test.ts`

The prototype at `/tmp/claude-1000/s/127800475638/scratchpad/friend-design/anywhere-prototype.diff` may help if it still exists. Rewrite it; don't apply it blind.

**Interfaces:**
- Produces (spec §7):
```ts
export type SessionMode = 'record' | 'route' | 'distance';   // SessionConfig.mode and LiveSnapshot.mode
export class DistanceTrack { push(total: number, runSec: number): void; profile(): TimeProfile | null }
RunSession.prototype.distanceProfile(): TimeProfile | null;   // every mode
export function computeDistanceProfile(events: readonly SessionEvent[], opts?: { autoPause?: boolean }): TimeProfile | null;
/** The Anywhere opponent: the stored fit on Sam's own route when present, else his whole run. */
export function anywhereReference(ghost: { summary: RunSummary | null; events: readonly SessionEvent[]; autoPause: boolean }): TimeProfile | null;
export function raceResult(run: { mode: SessionMode; summary: RunSummary | null }): RaceResult | null;
```
In distance mode `snapshot.route` is filled as in route mode: `length` = the reference's last distance, `match` is `'onRoute'` from the first fix, no climbs, no off-route.

- [ ] **Step 1: Write the failing tests**, one per row of the spec's "Proven in the prototype" table plus:
- "DistanceTrack keeps a stop as a stop, and standing before Finish doesn't count".
- "the finish is interpolated between the two fixes around Sam's distance".
- "after the crossing the race freezes and the run records on".
- "anywhereReference uses the stored route fit and ignores a cool-down": a run of route + 500 m walk gives a profile whose last distance is the route length.
- "each run's own auto-pause flag drives its own clock": Sam with auto-pause on and you off (and the reverse), with a 60 s gap; the gap series has no step larger than 5 s at Sam's stop (Review Focus 2).
- "raceResult gives a result for a finished distance race and null when stopped short".

- [ ] **Step 2: Run them to see them fail** — `npx jest src/core/__tests__/distance-race.test.ts src/core/__tests__/session.test.ts src/core/__tests__/race.test.ts` → FAIL.

- [ ] **Step 3: Implement.** `RouteRun` gains `kind: 'route' | 'distance'`, with `geometry` and `matcher` nullable; `createDistanceRun(config)` sets `length = reference.d.at(-1)`. `distanceFix` replaces the matcher in distance mode (spec §7). Resume calls `matcher?.resetMotion()`.

- [ ] **Step 4: Run the tests** → PASS, then `npx jest src/core` → PASS.

- [ ] **Step 5: Commit and push** — `feat(core): Anywhere races by distance`

---

### Task 5: Names in cues and the Live Activity

**Files:**
- Modify: `src/core/cues.ts`, `src/core/live-activity-payload.ts`
- Test: additions to `src/core/__tests__/cues.test.ts`, `live-activity-payload.test.ts`

**Interfaces:**
- Produces: `CueOptions.opponentName?: string`; `toLiveActivityPayload(s: LiveSnapshot, routeName: string, opponentName?: string | null)`, with `comparisonLabel: string`.

- [ ] **Step 1: Write the failing tests** with the spec's exact wording (§10 and the Words table, §12):
```ts
'Now 12 seconds ahead of Sam.'   'Now 8 seconds behind Sam.'
'1 kilometre. 18 seconds behind.'   // checkpoint cues stay unnamed
'Route complete in 24 minutes 30 seconds. You beat Sam by 12 seconds.'
'Route complete in 24 minutes 30 seconds. Sam won by 6 seconds.'
'Route complete in 24 minutes 30 seconds. Dead heat with Sam.'      // |margin| < 0.5 s
'Race over. 5.14 kilometres in 24 minutes 30 seconds. You beat Sam by 12 seconds.'
```
Also: no off-route or hill cue in distance mode; a 0.6 s margin says "1 second"; `toLiveActivityPayload(s, 'Anywhere vs Sam', 'Alexandra Montgomery-Smith').comparisonLabel` is `'ALEXANDRA'` (≤ 12 characters); without a name it stays as today.

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.** The of/with rule follows `src/features/run/labels.ts:30-33`. "New best on this route, …" still follows a route finish.
- [ ] **Step 4: Run the tests** → PASS.
- [ ] **Step 5: Commit and push** — `feat(core): cues and the Live Activity name the friend you race`

---

### Task 6: Storage, and keeping friends' runs out of your numbers

**Files:**
- Modify: `src/data/schema.ts` (migration 3, spec §5 SQL), `src/data/types.ts`, `src/data/runs.ts` (`RUN_COLUMNS`, `RUN_SELECT`, `toRecord`, `insertRunRecord`, `copyRun`, `listRuns`, `getUnsavedRecordingId`), `src/data/routes.ts` (`listRoutes`, `setReferenceRun`, `replaceBaseline`), `src/state/counted-runs.ts`, `src/state/opponent.ts`, `src/features/runs/race.ts` (`ghostRecordFor`, `lastRace`), `src/services/export.ts` (route GPX)
- Test: `src/data/__tests__/friend-rows.test.ts` (node; the spec §6 regression test), `src/data/__tests__/schema.test.ts` (migration 3 on a v2 database with rows)

**Interfaces:**
- Produces (spec §5 Types, plus):
```ts
export type StoredRunSource = RunSource | 'friend';
export interface FriendRecord { id: string; name: string; sentKey: string; createdAt: number }
// RunRecord: mode: 'record' | 'route' | 'distance'; source: StoredRunSource; friendId: string | null; ghostId: string | null
// PersistedRunConfig: mode as RunRecord; opponent?: 'reference' | 'best' | 'latest' | 'friend';
//   friend?: { ghostId: string; friendId: string; name: string; finishSec: number; distance: number; simulated: boolean };
//   ghost?: { routeName: string | null; addedAt: number };   // friend rows only: the file's route name, and when it was added
export const isFriendRun: (r: Pick<RunRecord, 'source'>) => boolean;
export const isFriendRace: (r: Pick<RunRecord, 'config'>) => boolean;
export function listRuns(db: SqlDb, filter?: { routeId?: string; status?: RunStatus; friends?: 'exclude' | 'only' | 'include' }): Promise<RunRecord[]>; // default 'exclude'
// RouteListItem gains: friendGhosts: number; fromFriend: string | null
```
A simulated friend row has `source: 'friend'` and `config.source: 'simulated'`.

- [ ] **Step 1: Write the failing tests.** `friend-rows.test.ts` seeds a home row and a placement row (each sample and not, gps and simulated) beside your own runs, and asserts for every line of the spec §6 table that none counts them: `listRuns` default, `listRoutes` best/last/count/order, `countedRuns`, `opponentRunId(…, 'latest')`, `getUnsavedRecordingId`, `ghostRecordFor`, `lastRace` (own-ghost callers), `setReferenceRun` and `replaceBaseline` refuse with "Only your own runs can be a reference." / "Only your own runs can be the baseline.", `copyRun` keeps `friend_id` and `ghost_id`, route GPX of a route whose baseline is a friend row has geometry only. `listRuns(db, { friends: 'only' })` returns only the friend rows.

- [ ] **Step 2: Run them to see them fail** — `npx jest src/data/__tests__/friend-rows.test.ts src/data/__tests__/schema.test.ts` → FAIL.

- [ ] **Step 3: Implement** each line of the spec §6 table's Change column.

- [ ] **Step 4: Run the tests** → PASS, then the full suite → PASS.

- [ ] **Step 5: Commit and push** — `feat(data): friend rows, and keeping them out of your numbers`

---

### Task 7: Friends, ghosts and backup version 2

**Files:**
- Create: `src/data/friends.ts`, `src/data/ghosts.ts`
- Modify: `src/data/backup.ts`, `src/data/index.ts`, `src/data/types.ts` (`Settings.senderName: string | null`, default `null`)
- Test: `src/data/__tests__/ghosts.test.ts`, `src/data/__tests__/friends.test.ts`, additions to `backup.test.ts`

**Interfaces:**
- Consumes: `GhostFile`, `ParsedGhost` (Task 3); `GhostFit` (Task 2); `anywhereReference` (Task 4); Task 6 types.
- Produces:
```ts
// friends.ts
export function listFriends(db: SqlDb): Promise<FriendRecord[]>;
export function getFriend(db: SqlDb, id: string): Promise<FriendRecord | null>;
export function renameFriend(db: SqlDb, id: string, name: string): Promise<void>;   // cleanName(name, SENDER_MAX)
export function friendForSender(db: SqlDb, sender: string): Promise<FriendRecord>;   // inside a transaction; sentKey = sender.toLowerCase()
// ghosts.ts
export interface GhostAddition {
  ghost: GhostFile;
  home: RunSummary;                                   // ownFit?.summary ?? recording
  placements: { routeId: string; summary: RunSummary; finishSec: number }[];
  addRoute: { summary: RunSummary; finishSec: number } | null;   // "Add “…” as a Route", from ghost.route
  isSample?: boolean;
}
export interface GhostItem {
  ghostId: string; homeRunId: string; friendId: string; friendName: string;
  startedAt: number; addedAt: number; distance: number; simulated: boolean; isSample: boolean;
  routeName: string | null;                           // the file's route name
  anywhere: { distance: number; finishSec: number } | null;   // null when shorter than ANYWHERE_MIN_M
  placements: { routeId: string; runId: string; finishSec: number }[];
}
export function addGhost(db: SqlDb, a: GhostAddition): Promise<{ ghostId: string; newRouteId: string | null }>;
export function placeGhost(db: SqlDb, ghostId: string, routeId: string, summary: RunSummary, finishSec: number): Promise<string>;
export function listGhosts(db: SqlDb, filter?: { friendId?: string; routeId?: string }): Promise<GhostItem[]>;
export function getGhost(db: SqlDb, ghostId: string): Promise<GhostItem | null>;
export function getAnywhereReference(db: SqlDb, ghostId: string): Promise<TimeProfile | null>;
export class GhostInUseError extends Error {}
export function deleteGhost(db: SqlDb, ghostId: string, activeRunGhostId: string | null): Promise<void>;
```
The copy for `GhostInUseError` is spec §5 "Deleting a ghost".

- [ ] **Step 1: Write the failing tests**
- "adding a ghost twice adds nothing" (row counts before and after the second `addGhost`).
- "a later race button adds one placement".
- "Add as a Route makes a route whose baseline and reference are the placement, with recomputed climbs".
- "a forced failure inside addGhost leaves nothing" (make the second insert throw).
- "a later file with the same sender joins the same friend, even after a rename".
- "deleting a route keeps the home row"; "Delete Ghost is refused while it is a baseline or reference, or during a run against it"; "your races keep config.friend after the ghost is deleted".
- "getAnywhereReference ends at Sam's route finish when the file's route fitted".
- Backups: "v2 round trip with friends, home and placement rows, and a route made from a ghost"; "v1 files still restore"; "friends merge by sent_key"; "a reader that only knows v1 says newer version for a v2 file" (pin with a v3 header against the new reader).

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.** `addGhost` computes everything before its transaction and uses `insertRouteRecord` / `insertRunRecord` inside one `transaction(...)` (not `createRouteFromRun`, which opens its own). Rows follow spec §5's home/placement table; `config.ghost = { routeName: ghost.route?.name ?? null, addedAt: Date.now() }`. Backup v2 layout and restore rules as spec §5; update the Settings Data footer copy there.
- [ ] **Step 4: Run the tests** → PASS.
- [ ] **Step 5: Commit and push** — `feat(data): friends, ghosts and backups that keep them`

---

### Task 8: Racing a friend in the RunController

**Files:**
- Modify: `src/state/run-controller.ts`, `src/state/selection.ts`, `src/state/opponent.ts`, `src/state/start-link.ts`, `src/state/controller-instance.ts` (if wiring needs it)
- Test: additions to `src/state/__tests__/run-controller.test.ts`, `selection.test.ts`, `start-link.test.ts`

**Interfaces:**
- Consumes: Tasks 4–7.
- Produces: spec §8 `StartRunOptions` (`mode` adds `'distance'`, `friendGhostId?: string`) and `ControllerState` (`mode` adds `'distance'`; `friend: { name: string; finishSec: number; distance: number; simulated: boolean } | null`).
```ts
// selection.ts
export type RunMode = 'route' | 'record' | 'anywhere';
export function selectRouteGhost(ghostId: string | null): void;   export function useRouteGhostId(): string | null;
export function selectAnywhereGhost(ghostId: string | null): void; export function useAnywhereGhostId(): string | null;
export function setOpponent(o: Opponent): void;                    export function useOpponent(): Opponent;
export function getSelection(): { routeId: string | null; mode: RunMode; routeGhostId: string | null; anywhereGhostId: string | null; opponent: Opponent };
// start-link.ts
export type StartTarget =
  | { mode: 'record'; title: string }
  | { mode: 'route'; routeId: string; title: string; friendGhostId?: string }
  | { mode: 'distance'; friendGhostId: string; title: string }
  | { error: string };
```
`selectRoute` clears `routeGhostId` when the route changes.

- [ ] **Step 1: Write the failing tests**
- "a friend route race starts with no target, even with a saved route target": `persisted.targetFinishSec === null`, `opponent: 'friend'`, `config.friend.name === 'Sam'`, `hasBaselineAndGhost === false`.
- "a missing placement refuses with “Sam’s ghost isn’t on this route any more.”"
- "a distance race starts, and recovers as a distance race, never a recording" (the `sessionConfig` ordering before line 399).
- "recovery after events 1, 1200 and the finish, with manual pauses and auto-pause, gives a JSON-equal summary and trail", for both kinds of race; plus "an Anywhere race killed after the crossing but before Finish recovers frozen", "cues don't repeat after recovery", and "the payload still says SAM" (Review Focus 5).
- "the auto-reference: your first completed GPS run on a route made from a ghost becomes its reference; a simulated one doesn't".
- "hill bests and the route best ignore friend rows".
- Start links: "with the Run tab on Sam's ghost, a link starts the race against Sam"; "with Anywhere selected, it starts Anywhere"; "if the chosen ghost has gone, it falls back to today's behaviour".

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement** spec §8 and §9. Route name for distance mode: `Anywhere vs ${friendName}`. `cueOptions(settings, friendName)`; `payload()` passes the friend's name.
- [ ] **Step 4: Run the tests** → PASS, then the full suite.
- [ ] **Step 5: Commit and push** — `feat(state): race a friend's ghost on a route or anywhere`

---

### Task 9: Incoming files, import and send

**Files:**
- Create: `src/state/incoming-ghost.ts`, `src/state/ghost-import.ts`, `src/state/ghost-send.ts`, `src/services/ghost-file.ts`
- Modify: `src/app/+native-intent.tsx` (spec §3 code, ghost files first), `src/state/launch.ts`
- Test: `src/state/__tests__/incoming-ghost.test.ts`, `ghost-import.test.ts`, `ghost-send.test.ts`, `src/services/__tests__/ghost-file.test.ts`, additions to `native-intent.test.ts` and `launch.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 7, 8.
- Produces:
```ts
// incoming-ghost.ts
export function parseGhostFileUrl(url: string): string | null;
export function queueIncomingGhost(uri: string): void;
export function takeIncomingGhost(): string | null;
export function useIncomingGhosts(): readonly string[];
export function incomingGhostReceived(): boolean;
// services/ghost-file.ts
export type ReadGhostError = 'gone' | 'tooLarge' | 'damaged';
export function readGhostFile(uri: string): Promise<{ ok: true; text: string } | { ok: false; error: ReadGhostError }>;
export function sweepGhostInbox(keep: readonly string[]): void;
export function shareGhostFile(fileName: string, text: string, dialogTitle: string): Promise<void>;
export function pickGhostFile(): Promise<string | null>;   // '*/*' when Constants.executionEnvironment === 'storeClient'
// ghost-import.ts
export type ImportError = GhostFileError | ReadGhostError | 'tooShort';
export interface ImportFit { routeId: string; routeName: string; summary: RunSummary; finishSec: number }
export type ImportPlan =
  | { kind: 'error'; error: ImportError; distance?: number }
  | { kind: 'own'; runId: string }
  | { kind: 'ready'; parsed: Extract<ParsedGhost, { ok: true }>; fits: ImportFit[]; canAddRoute: boolean;
      anywhere: { distance: number; finishSec: number } | null; existing: GhostItem | null;
      /** "Measured on your route. Sam’s own time was 24:04." when they differ by ≥ 2 s, else null. */
      timeNote: string | null };
export function planImport(db: SqlDb, text: string, onProgress?: () => Promise<void>): Promise<ImportPlan>;
export function matchGhostToRoutes(db: SqlDb, ghost: GhostFile, onProgress?: () => Promise<void>): Promise<ImportFit[]>;
export type ImportChoice = { kind: 'add' } | { kind: 'route'; routeId: string } | { kind: 'anywhere' } | { kind: 'addRoute' };
export function commitImport(db: SqlDb, plan: Extract<ImportPlan, { kind: 'ready' }>, choice: ImportChoice): Promise<{ ghostId: string; routeId: string | null }>;
// ghost-send.ts
export function canSendRun(run: RunRecord): boolean;   // completed, not sample, not a friend row
export function buildGhostFile(db: SqlDb, runId: string, sender: string): Promise<{ text: string; fileName: string }>;
```

- [ ] **Step 1: Write the failing tests**
- `parseGhostFileUrl`: `file:///…/Inbox/Sam%E2%80%99s%20ghost.GHOSTPACE` → the URL; `?x=1` and `#y` after the name still count; `https://…/x.ghostpace` and `ghostpace://import-ghost?uri=file:///x.ghostpace` → null.
- `redirectSystemPath`: a file URL is queued and returns `/import-ghost`; `null` during an active run; a throwing `file:` path returns `/`; start links unchanged. The queue holds several files.
- `launch.ts`: skips the unsaved recording when a ghost arrived; a recovered run still comes first.
- `readGhostFile`: missing → `gone`; 0 bytes → `damaged`; over `GHOST_MAX_BYTES` → `tooLarge`; deletes the file after reading only inside `/Documents/Inbox/`, `/tmp/*-Inbox/` or Caches (also with a leading `/private`), never elsewhere.
- `planImport`: matching picks the routes it fits and skips sample routes, routes starting more than 150 m away and routes longer than 1.25 × the run (at most 20 checked); your own run gives `kind: 'own'`; an already-added ghost gives `existing`; a 250 m run gives `{ kind: 'error', error: 'tooShort', distance: 250 }`; offsets of ±25 and ±50 m give a `timeNote` (Review Focus 1). The database is unchanged after planning (row counts).
- "the same file twice, from Mail then AirDrop, adds nothing" (Review Focus 4).
- `buildGhostFile`: a run with notes, effort and a target yields a file with none of them; a run that didn't complete its route has `route: null`; `canSendRun` is false for sample and friend rows.

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement** spec §2, §3 and §4. Send writes to `Paths.cache/ghost-out/` (cleared first) and calls `Sharing.shareAsync(uri, { mimeType: GHOST_MIME, UTI: GHOST_UTI, dialogTitle })`. Never pass a file URL as a route parameter.
- [ ] **Step 4: Run the tests** → PASS, then the full suite.
- [ ] **Step 5: Commit and push** — `feat: open, import and send ghost files`

---

### Task 10: Run tab and run screen

**Files:**
- Modify: `src/features/run/labels.ts`, `src/app/(tabs)/(run)/index.tsx`, `src/features/run/RaceCard.tsx`, `src/app/live.tsx`, `src/features/run/GapHero.tsx`, `src/features/run/GapMeter.tsx`, `src/features/run/StatusChips.tsx`, `src/features/run/Countdown.tsx` (title), plus the component that draws the "VS …" tag
- Test: additions to `src/features/run/__tests__/labels.test.ts`, the Run tab and live screen tests, `RaceCard` test

**Interfaces:**
- Consumes: Tasks 6–9 (`listGhosts`, selection, `StartRunOptions`, `ControllerState.friend`).
- Produces: `type RaceName = 'ghost' | 'reference' | { friend: string }` taken by `statusLine`, `passLine`, `spokenAdvantage`, `ghostLabel`.

- [ ] **Step 1: Write the failing tests**, using the spec §11 sketches and §12 Words table:
- labels: `statusLine(12, { friend: 'Sam' })` → `'AHEAD OF SAM'`; `passLine('ahead', { friend: 'Sam' })` → `'YOU PASSED SAM'`; `passLine('behind', …)` → `'SAM PASSED YOU'`; spoken `'12 seconds ahead of Sam'`.
- Run tab: the mode control shows [Saved Route | New Route | Anywhere] only when a ghost ≥ 400 m exists; Friends’ Ghosts list selects a friend, hides Ghost Target and Compare Against, and Race Against shows no segment selected; the "Your Ghost · Reference" row returns to your own ghost; Start Run passes `friendGhostId`; the Anywhere card reads "Run anywhere. You race Sam’s time at each distance, and the race ends at 5.14 km."
- Run screen: same route vs Sam shows "VS SAM" and "Sam’s ghost · 23:58" with no ⇄; Anywhere shows the title "Anywhere vs Sam", Pace | Time | Left, no route chip, "Waiting for GPS" before the first fix, and "YOU BEAT SAM" / "SAM WON" / "DEAD HEAT" after the crossing.
- "the run screen fits the SE with a 20-character name at ×1.35 text" (layout test at 375 × 667, as existing live-screen tests do).

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.** A simulated Anywhere run follows `makeRoute('loop', …)` of Sam's distance + 300 m. The meter keeps `PLOT_INSETS`.
- [ ] **Step 4: Run the tests** → PASS. Then shoot the preview rig if it exists (`/tmp/claude-1000/s/127800475638/scratchpad/preview/shoot.sh`) at 375×667 in dark and light, and look at the sheets.
- [ ] **Step 5: Commit and push** — `feat: choose and race a friend's ghost from the Run tab`

---

### Task 11: Import, send and ghost screens, and Settings

**Files:**
- Create: `src/app/import-ghost.tsx`, `src/app/send-ghost/[runId].tsx`, `src/app/ghost/[ghostId].tsx`
- Modify: `src/app/_layout.tsx` (register the three as `modal`s), `src/app/(tabs)/(run)/index.tsx` (open `/import-ghost` when focused, idle and a ghost is queued), `src/app/(tabs)/settings/index.tsx` (Friends section; Location footer, repo change 5), `src/features/run/permissions.ts:45` (repo change 5), `README.md:10` (repo change 5)
- Test: `src/app/__tests__/import-ghost.test.tsx`, `send-ghost.test.tsx`, `ghost-page.test.tsx`; additions to `settings-screen.test.tsx`, `permissions.test.ts`

**Interfaces:**
- Consumes: Task 9 (`planImport`, `commitImport`, `takeIncomingGhost`, `readGhostFile`, `buildGhostFile`, `shareGhostFile`, `pickGhostFile`), Task 7 (`getGhost`, `deleteGhost`, `renameFriend`), Task 8 (selection setters).

- [ ] **Step 1: Write the failing tests**
- Import: one test per row of spec §4's states and errors tables, each with its exact copy; Cancel adds nothing (row counts); every race button adds the ghost, sets the Run tab's selection, then `router.dismissAll()` and `router.navigate('/')`; during a run the race buttons are off with "Finish your run first." and Add still works.
- Send: first send shows the focused name field and Send stays off while it's empty; later sends show "From Lex"; the privacy note is word for word as spec §12; Send saves `senderName` and calls `shareGhostFile`; the screen never says "Sent".
- Ghost page: the race buttons, "ON YOUR ROUTES", "YOUR RACES AGAINST IT", Delete with the spec's two refusals; a route recorded since the import shows a new "Race on …" that places the ghost.
- Settings: Friends section with "Your Name", "Import Ghost…" and the footer copy; the new Location footer; permissions text ends "Your runs stay on this iPhone unless you send one."

- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement** spec §2, §3 (in-app import), §4 (import screen) and §11 (ghost page, Settings). Rename uses `Alert.prompt`.
- [ ] **Step 4: Run the tests** → PASS; shoot the import and send screens at 375×667.
- [ ] **Step 5: Commit and push** — `feat: screens to import, send and look after friends' ghosts`

---

### Task 12: Results and History

**Files:**
- Modify: `src/features/runs/RunReport.tsx`, `src/features/runs/race.ts` (friend verdicts), `src/features/runs/facts.ts` ("vs Sam"), `src/features/runs/RaceMark.tsx`, `src/app/summary/[runId].tsx`, `src/app/run/[runId].tsx` (Send Ghost…, friend-row redirect), `src/app/(tabs)/routes/[id].tsx`, `src/app/(tabs)/history/index.tsx`, `src/app/(tabs)/history/[routeId].tsx`, `src/features/charts/Charts.tsx` (`RaceGraph` takes `xMax` and climbs)
- Create: `src/app/(tabs)/history/friend/[friendId].tsx`
- Test: additions to `RunReport.test.tsx`, `race.test.ts` (features), history and route screen tests; `src/app/__tests__/friend-page.test.tsx`

**Interfaces:**
- Consumes: `isFriendRace`, `config.friend` (Task 6), `listGhosts`, `listFriends` (Task 7).
- Produces: `friendVerdict(r: RaceResult, name: string): string` and `friendLastRaceText(r: RaceResult, name: string): string` in `src/features/runs/race.ts`; `friendRecordFor(runs: readonly RunRecord[], friendId: string): { won: number; lost: number; tied: number } | null` (leaves out simulated runs and simulated ghosts).

- [ ] **Step 1: Write the failing tests** with spec §11 and §12 copy: verdicts "You beat Sam by 0:12" / "Sam won by 0:06" / "Dead heat with Sam"; under it "Sam’s 23:58 run · 3 Dec"; Anywhere caption "TIME FOR 5.14 KM"; stopped short "RACE NOT FINISHED" and "4.31 of 5.14 km"; splits header SPLIT | SAM | OVERALL; "Send Sam Your Ghost…" under the race graph; History FRIENDS rows "5 races · 3–2 · Yesterday"; the friend page tile "vs Sam 3–2" and its footer; route history's Ghost Record leaves out friend races and its footer adds "Races against friends don’t count toward your ghost record."; a friend row's id on `run/[id]` and `summary/[id]` redirects to `/ghost/[ghostId]`; "No Runs Yet" only when there are no friend races and no Anywhere runs either. The name comes from the current friend name, falling back to `config.friend.name`.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests** → PASS; shoot the summary (won, lost, Anywhere) and History at 375×667.
- [ ] **Step 5: Commit and push** — `feat: results and History name the friend you raced`

---

### Task 13: Sample data, sample ghost file and docs

**Files:**
- Modify: `src/dev/sample-data.ts` (repo change 8), `README.md` (status table, "What to test on a real iPhone" gains the spec's "Only on a real iPhone" list, Expo Go section mentions Import Ghost…), `CLAUDE.md` (architecture and naming lines, spec Left to the builder)
- Create: `docs/samples/sample-ghost.ghostpace`, `src/dev/__tests__/sample-ghost.test.ts` (node)
- Test: additions to `src/dev/__tests__/sample-data.test.ts`

- [ ] **Step 1: Write the failing tests**
- "Load Sample Data adds Sample Runner's ghost on the sample route, through the real import code, marked sample"; "Remove Sample Data deletes that friend once it has no ghosts or races".
- `sample-ghost.test.ts`: builds the 3 km out-and-back "Sample · Harbour Out and Back" from sender "Sample Runner", `simulated: true`, with fixed seeds; `parseGhostFile` accepts it; it doesn't fit the sample route; the committed file equals the built text. `WRITE_SAMPLE_GHOST=1 npx jest src/dev/__tests__/sample-ghost.test.ts` rewrites it.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement, write the sample file with `WRITE_SAMPLE_GHOST=1`, and update README and CLAUDE.md.**
- [ ] **Step 4: Run every check:** `npx tsc --noEmit`, `npm run lint`, `npx jest`, `npx expo export --platform ios --output-dir /tmp/claude-1000/s/127800475638/scratchpad/export-friends` → all pass.
- [ ] **Step 5: Commit and push** — `feat: a sample friend's ghost, and docs for friend ghosts`

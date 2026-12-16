# Ghost-first Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make racing your ghost the centre of the app: a live gap graph with a meter on the run screen, and the race result leading on the Run tab, summary and History.

**Architecture:** Pure logic (trail sampling, scale, pass detection, race results) lives in `src/core`; graph geometry is a pure module in `src/features/charts`. The controller publishes the trail, the scale and the last pass with each snapshot. One SVG component, `GapPlot`, draws the live, report and mini graphs.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript strict, react-native-svg 15.16, React Native `Animated` with the native driver, Jest (jest-expo), RNTL v14.

**Spec:** `docs/superpowers/specs/2026-12-07-ghost-first-redesign-design.md`

## Global Constraints

- No new packages, native or otherwise.
- `src/core` never imports React, React Native, Expo or app folders.
- Ahead/behind is never shown by colour alone: use position, sign and words (or the letter W/L).
- Reduce Motion (`src/ui/use-reduce-motion.ts`): animations are instant and no flash plays.
- The live graph draws ≤ 160 points and redraws at most about twice a second.
- The run screen fits an iPhone SE (375 × 667 pt) without scrolling.
- Simulated and sample runs stay labelled. Simulated runs never count in the ghost record.
- The thing you race is called "your ghost". Only the unscaled run, when a target also exists, is "Reference". "Baseline" stays as the name of a route's original run.
- `Screen` keeps its ScrollView as first child, and the tab layout keeps `disableTransparentOnScrollEdge`.
- Colours come from `src/ui/theme.ts`: `ahead` and `behind`.

## Decisions that refine the spec

- **Animation:** React Native `Animated` with `useNativeDriver: true`, as `Countdown` and `DivergingBar` already do. It runs on the UI thread and needs no Jest mocks.
- **Trail sampling:** a power-of-two stride over the recorded points, plus the furthest ahead, furthest behind and latest points. Sampled points stay put as the run grows, so the line doesn't shimmer.
- **No result for recordings:** only runs with `mode === 'record'` are excluded. A route run later promoted to baseline keeps its result, because it was a real race.
- **Gap fill:** one area path with one vertical gradient in user space (mint above the ghost line, orange below), so no clipping is needed.

## Review Focus

1. A four-hour run (14,400 points): the trail stays ≤ 160 points and keeps the extremes. Pinned in Task 1.
2. Standing still or jitter (several points at the same distance): paths contain no `NaN` and x never goes backwards. Pinned in Task 3.
3. A gap beyond the largest scale (over 600 s): the line and meter clamp inside the plot. Pinned in Tasks 3 and 4.
4. Switching between ghost and reference mid-run, or recovering after a crash: no false "passed" message. Pinned in Task 2.
5. Older summaries with empty or one-point series, and runs that didn't finish: no crash, no graph, no W/L mark. Pinned in Tasks 1, 6 and 7.

---

### Task 1: Core gap and race logic

**Files:**
- Create: `src/core/gap.ts`, `src/core/passing.ts`, `src/core/race.ts`
- Modify: `src/core/session.ts` (add `trail`), `src/core/format.ts` (add `formatMargin`), `src/core/index.ts` (exports)
- Test: `src/core/__tests__/gap.test.ts`, `passing.test.ts`, `race.test.ts`; additions to `session.test.ts`, `format.test.ts`

**Interfaces (produces):**
```ts
// gap.ts
export interface GapPoint { d: number; advantage: number }
export interface GapTrail { points: GapPoint[]; maxAhead: number; maxBehind: number } // both ≥ 0, over the full series
export const TRAIL_POINTS = 160;
export function gapTrail(series: readonly GapPoint[], max?: number): GapTrail;
export function gapScale(extremes: { maxAhead: number; maxBehind: number }, current?: number | null): number;
// passing.ts
export const PASS_GAP_SEC = 10;
export interface Pass { side: 'ahead' | 'behind'; runSec: number }
export class PassDetector { update(advantage: number | null, reliable: boolean, runSec: number): Pass | null; reset(): void }
// race.ts
export const DEAD_HEAT_SEC = 0.5;
export interface RaceResult { against: 'ghost' | 'reference'; outcome: 'won' | 'lost' | 'tie'; marginSec: number } // signed, + = won
export function raceResult(run: { mode: 'record' | 'route'; summary: RunSummary | null }): RaceResult | null;
export function raceTally(results: readonly (RaceResult | null)[]): { won: number; lost: number; tied: number };
// session.ts, on RunSession
trail(kind: PrimaryComparison): GapTrail | null; // null in record mode, or for 'ghost' without a target
// format.ts
export function formatMargin(sec: number): string; // unsigned, nearest second: 14 → "0:14", 65 → "1:05"
```

- [ ] **Step 1: Write failing tests**
  - `gapTrail([])` → `{ points: [], maxAhead: 0, maxBehind: 0 }`; one point returns that point.
  - 14,400 points with a one-sample spike of +90 at index 7001 and −40 at 9003: `points.length ≤ 160`; first and last kept; both spikes present; `maxAhead` 90, `maxBehind` 40; `d` strictly in order.
  - Stability: for a series growing from n = 1000 to 1001 to 1002, every sampled point except the last (and the extremes) is unchanged.
  - `gapScale`: zeros → 10; `maxAhead` 8 → 10; 8.1 → 20; 48 → 60; `maxBehind` 100 → 300 (1.25 × 100 = 125); 900 → 600; `current` 30 with zero extremes → 60.
  - `PassDetector`: +5 then −5 gives `{ side: 'behind' }`; the first decided side gives null; values inside ±2 s never decide; a flip 9 s after a pass gives null but still updates the side; a flip 10 s after reports; unreliable or null readings are ignored; after `reset()` the next side gives null.
  - `raceResult`: +0.5 → won; −0.5 → lost; 0.49 → tie; the ghost advantage is used over the reference when not null; not completed, null summary, no route, or `mode: 'record'` → null.
  - `RunSession.trail` on a replayed run equals the trail of the live session fed the same events, for both kinds.
  - `formatMargin`: 0.5 → "0:01", 14 → "0:14", −5 → "0:05", 3661 → "1:01:01".
- [ ] **Step 2:** Run `npx jest src/core`. Expected: the new tests fail, existing ones pass.
- [ ] **Step 3: Implement.** `gapTrail` picks the smallest power-of-two stride that keeps the total, including the three extra points, ≤ `max`.
- [ ] **Step 4:** Run `npx jest src/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: gap trail, pass detection and race results`

### Task 2: Controller publishes the race

**Files:**
- Modify: `src/state/run-controller.ts`
- Test: `src/state/__tests__/run-controller.test.ts`

**Interfaces:**
- Consumes: `gapTrail`, `gapScale`, `PassDetector`, `RunSession.trail` from Task 1.
- Produces, on `ControllerState` (replacing `barScale`):
```ts
/** The primary comparison's gap over the run so far; null in record mode. */
trail: GapTrail | null;
/** Half-range (s) shared by the graph and the meter. */
gapScale: number;
/** The latest time you passed the ghost or it passed you; null before the first. */
lastPass: Pass | null;
/** Finish time (s) of the run being raced, unscaled; null in record mode. */
referenceFinishSec: number | null;
```

- [ ] **Step 1: Write failing tests**
  - During a simulated route run, `trail.points` grows, its last point's advantage equals the primary reading, and `gapScale` never decreases.
  - Record mode: `trail`, `lastPass` and `referenceFinishSec` are null and `gapScale` is 10.
  - After `recover()`, the trail equals the one before the crash and `lastPass` is null.
  - `setPrimary` from a ghost you're behind to a reference you're ahead of: `trail` switches and `lastPass` becomes null. No pass is reported.
  - A run that goes from ahead to behind sets `lastPass.side` to `'behind'`.
- [ ] **Step 2:** Run `npx jest src/state`. Expected: FAIL on the new fields.
- [ ] **Step 3: Implement** in `publish()`, with a `PassDetector` on `Active`, reset in `setPrimary`. Detect passes only while the phase is running.
- [ ] **Step 4:** Run `npx jest src/state`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: publish the gap trail and passes during a run`

### Task 3: Graph geometry, GapPlot and GhostMark

**Files:**
- Create: `src/features/charts/gap-geometry.ts`, `src/features/charts/GapPlot.tsx`, `src/ui/components/GhostMark.tsx`
- Modify: `src/ui/index.ts`
- Test: `src/features/charts/__tests__/gap-geometry.test.ts`, `GapPlot.test.tsx`

**Interfaces:**
- Consumes: `GapPoint`, `gapScale` from Task 1.
- Produces:
```ts
export interface GapGeometry { line: string; area: string; zeroY: number; last: { x: number; y: number } | null; y: (advantage: number) => number; x: (d: number) => number }
export function gapGeometry(o: { points: readonly GapPoint[]; width: number; height: number; scale: number; xMax: number; inset?: { top: number; right: number; bottom: number; left: number } }): GapGeometry;
// GapPlot.tsx: measures its own width
export function GapPlot(p: { points: readonly GapPoint[]; scale: number; xMax: number; height?: number /* omitted = fill the parent */; variant: 'live' | 'report' | 'mini'; climbs?: readonly Climb[]; dimmed?: boolean; drawIn?: boolean; accessibilityLabel: string }): JSX.Element;
export function gapSummary(e: { maxAhead: number; maxBehind: number; current: number | null }, name?: string): string; // VoiceOver sentence from the spec
export function GhostMark(p: { size?: number; color?: string }): JSX.Element; // plain dashed ring below 16 pt
```

- [ ] **Step 1: Write failing tests**
  - `y(0)` is the vertical middle of the inset area; `y(scale)` its top; `y(−scale)` its bottom; `y(5 × scale)` is clamped to the top.
  - Empty and one-point series: `line` is `''`, no throw; one point still gives `last`.
  - Points sharing a `d`, and a 1 cm step: no `NaN` or `Infinity`, and x never decreases.
  - Smoothing never overshoots: for points [0, 10, 10, 0] every sampled y stays between `y(0)` and `y(10)`.
  - `GapPlot` renders its label; `mini` shows no axis labels; `live` shows "+30 s" and "−30 s" at scale 30, and "+2 min" at 120.
  - `gapSummary`: "Ahead of your ghost by 12 seconds. Furthest ahead 18 seconds, furthest behind 6 seconds."
- [ ] **Step 2:** Run `npx jest src/features/charts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use monotone cubic interpolation (Fritsch–Carlson) for the line. `live` and `report` show the you dot with a halo, dashed guides and scale labels; `report` adds shaded climbs and kilometre ticks; `mini` is the line, fill and ghost line only. `drawIn` reveals left to right over 600 ms with two opposing `translateX` animations.
- [ ] **Step 4:** Run `npx jest src/features/charts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: gap graph and ghost mark`

### Task 4: Live run screen

**Files:**
- Create: `src/features/run/GapHero.tsx` (number, words, ghost label, graph, meter, flash), `src/features/run/GapMeter.tsx`
- Modify: `src/app/live.tsx`, `src/features/run/labels.ts`, `src/features/run/MetricCell.tsx` (if a smaller size is needed), `src/core/live-activity-payload.ts` (label text only)
- Delete: `DeltaHero.tsx`, `DivergingBar.tsx` and its test
- Test: `src/features/run/__tests__/GapHero.test.tsx`, `GapMeter.test.tsx`, `labels.test.ts`

**Interfaces:**
- Consumes: `ControllerState` fields from Task 2; `GapPlot`, `gapSummary`, `GhostMark` from Task 3.
- Produces:
```ts
// labels.ts: what the screen calls the comparison
export type RaceName = 'ghost' | 'reference';
export function raceName(kind: PrimaryComparison, hasTarget: boolean): RaceName; // 'reference' only for baseline when a target exists
export function statusLine(advantage: number, name: RaceName): string;     // "AHEAD OF GHOST", "BEHIND REFERENCE", "ON TARGET"
export function passLine(side: 'ahead' | 'behind', name: RaceName): string; // "PASSED YOUR GHOST" / "GHOST PASSED YOU"; same with REFERENCE
export function spokenAdvantage(advantage: number, name: RaceName): string;
export function ghostLabel(o: { name: RaceName; targetSec: number | null; referenceSec: number | null; opponent: Opponent }): string;
// "Ghost · target 24:30", "Ghost · your 25:02 reference run" (or best run / last run), "Reference · 25:02"
```

- [ ] **Step 1: Write failing tests**
  - The labels above, word for word, including `raceName('baseline', false) === 'ghost'`.
  - `GapMeter` at +12, scale 20: `accessibilityValue` `{ min: −20, max: 20, now: 12 }` and the fill is in the upper half; at −12 the lower half; at 0 and null no fill; at 900 with scale 600 the fill is exactly full.
  - `GapHero`: "+00:12" and "AHEAD OF GHOST"; with an unreliable reading the reason shows; with `trail.points` empty, the reason shows and no line is drawn; `lastPass` 2 s ago shows "PASSED YOUR GHOST", 4 s ago shows the normal status; pressing it calls `onSwitch` only when one is given.
- [ ] **Step 2:** Run `npx jest src/features/run`. Expected: FAIL.
- [ ] **Step 3: Implement.** The graph takes the free height (min 140 pt). Meter width 28 pt, spring about 250 ms. The flash is one 600 ms opacity pulse. Metrics: Pace, Time, Left; then Distance, Required (or Est. Finish), Next Split. Record mode keeps the clock and adds the ghost mark and "This run becomes your ghost."
- [ ] **Step 4:** Run `npx jest src/features/run src/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the gap to your ghost leads the run screen`

### Task 5: "Race your ghost" card on the Run tab

**Files:**
- Create: `src/features/run/RaceCard.tsx`, `src/features/runs/race.ts`
- Modify: `src/app/(tabs)/(run)/index.tsx` (the card replaces the Route section)
- Test: `src/features/run/__tests__/RaceCard.test.tsx`, `src/features/runs/__tests__/race.test.ts`

**Interfaces (produces), `src/features/runs/race.ts`, used by Tasks 6 and 7 too:**
```ts
export function raceSeries(run: RunRecord): GapPoint[];          // ghostSeries if it has ≥ 2 points, else baselineSeries, else []
export function lastRace(runs: readonly RunRecord[]): { run: RunRecord; result: RaceResult } | null; // newest with a result
export function ghostRecordFor(isSampleRoute: boolean, runs: readonly RunRecord[]): { won: number; lost: number; tied: number } | null; // null when nothing counts
export function recordText(r: { won: number; lost: number }): string;  // "4–2"
export function verdict(r: RaceResult): string;                  // "You beat your ghost by 0:14" / "Your ghost won by 0:05" / "Dead heat"
export function lastRaceText(r: RaceResult): string;             // "Last race: you won by 0:08" / "Last race: the ghost won by 0:05" / "Last race: dead heat"
```

- [ ] **Step 1: Write failing tests**
  - Every sentence above, word for word.
  - `ghostRecordFor`: a real route counts only GPS runs; a sample route counts its sample runs; a simulated, non-sample run never counts; only simulated runs → null.
  - `lastRace` includes simulated runs and skips recordings and unfinished runs.
  - The card shows the route name, distance and climb, the ghost's time, and the raced run's time and date; "Simulated" beside a simulated last race; "No races yet: your first run against it starts here." with none; the "Record your first route" version with no route. The header and the Racing row fire their own handlers.
- [ ] **Step 2:** Run `npx jest src/features`. Expected: FAIL.
- [ ] **Step 3: Implement,** with `GapPlot variant="mini"` at 64 pt and `drawIn`.
- [ ] **Step 4:** Run `npx jest src/features`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: race your ghost from the Run tab`

### Task 6: The race result leads the run report

**Files:**
- Modify: `src/features/runs/RunReport.tsx`
- Test: `src/features/runs/__tests__/RunReport.test.tsx`

**Interfaces:** consumes `raceResult`, `verdict`, `raceSeries`, `GapPlot`, `GhostMark`.

- [ ] **Step 1: Write failing tests:** the won, lost and dead-heat verdicts; a target names "target 24:30" and a run without one names "your 25:02 reference run"; an unfinished run shows "ROUTE NOT COMPLETED", no verdict, and its partial graph; a recording shows neither; a summary with empty series shows no graph and doesn't crash; "Ahead / Behind" no longer appears as a section.
- [ ] **Step 2:** Run `npx jest src/features/runs`. Expected: FAIL.
- [ ] **Step 3: Implement** at 180 pt, over the whole route length, with `route.climbs`. Delete `AdvantageChart` once nothing uses it.
- [ ] **Step 4:** Run `npx jest src/features`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the race result leads the run report`

### Task 7: History and empty states

**Files:**
- Create: `src/features/runs/RaceMark.tsx` (W/L pill and 60 × 24 pt sparkline)
- Modify: `src/app/(tabs)/history/index.tsx`, `src/app/(tabs)/history/[routeId].tsx`, `src/app/(tabs)/routes/index.tsx`, `src/ui/components/Screen.tsx` (`EmptyState` gains `icon?: ReactNode`)
- Test: `src/features/runs/__tests__/RaceMark.test.tsx`

**Interfaces:** consumes `ghostRecordFor`, `recordText`, `raceSeries`, `raceResult`, `GapPlot`. Produces `RaceMark({ run }: { run: RunRecord })`, which renders nothing without a result.

- [ ] **Step 1: Write failing tests:** "W" labelled "Beat your ghost by 0:14"; "L" labelled "Ghost won by 0:05"; "–" labelled "Dead heat"; nothing for a recording, an unfinished run and an old summary without series or advantages.
- [ ] **Step 2:** Run `npx jest src/features/runs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Route rows read "6 runs · Ghost 4–2 · 2 days ago", without the ghost part when `ghostRecordFor` is null. The route page gains the Ghost Record tile with detail "wins–losses vs the ghost". The mark goes in `ListRow`'s `accessory`, and the row's spoken label includes the result.
- [ ] **Step 4:** Run `npx jest`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: wins and losses against your ghost in History`

### Task 8: Visual check, docs and final verification

**Files:**
- Modify: `README.md`, `CLAUDE.md`, the spec

- [ ] **Step 1:** Render every changed screen with real components in Chrome (react-native-web, in a scratch copy of the project, never in the repo) at 375 × 667 and 430 × 932, dark and light, for: ahead, behind, several crossings, flat near zero, a long run, off route, record mode, and largest text size. Look at each image and fix what's wrong.
- [ ] **Step 2:** Update the README status rows, test count and device checks, and CLAUDE.md's architecture notes.
- [ ] **Step 3:** Run `npx tsc --noEmit`, `npm run lint`, `npx jest` and `npx expo export --platform ios`. Expected: all pass.
- [ ] **Step 4: Commit** `docs: ghost-first redesign`

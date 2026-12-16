# Ghost-first redesign: design

Date: 2026-12-07. Status: approved by the user in conversation ("thats perfect"); builder check done, its three questions settled as marked "builder check, my call". The parent spec is `2026-10-29-route-ghost-pacing-design.md`.

## Intent

The user saw the app for the first time, as an iPhone Simulator build on Appetize. Their feedback: the **ghost pace** idea should be the main feature of the whole app. On the run screen, the positive/negative gap to the ghost should be the centrepiece, something you can **watch going up and down**. Today it's a thin horizontal bar under a number. They asked for a strong emphasis on aesthetics.

From three mockups they chose **a gap graph with a meter**: a line tracing the gap to the ghost over the run, with a thick vertical meter at the right edge showing the gap now. They also approved the rest of this document's proposals as one picture: the Run tab, the summary, History, the ghost mark and motion.

## Goals

1. The live run screen's hero is the **gap graph + meter**. Above the ghost line = ahead, below = behind. You can see the gap rise and fall in real time, including in a simulated run.
2. Racing the ghost is the first thing you see across the app:
   - the Run tab opens on a "Race your ghost" card;
   - after a run, the race result leads;
   - History shows wins and losses against the ghost.
3. One coherent visual language:
   - one ghost mark that matches the app icon;
   - mint = ahead and orange = behind, everywhere;
   - smooth, purposeful motion.
4. Nothing currently on the run screen is lost. Everything shown today is still available.

## Non-goals

- Changing the app icon, the Lock Screen Live Activity layout, the grouped-list style of Settings and Routes, or the tab bar icons.
- New ways of racing, new settings or a new data model. This round is presentation.
- Android styling. The app targets iPhone; Android must still compile and render sensibly.

## Anti-goals (would be a failure even if it works)

- A graph that is pretty but **hard to read at a glance mid-run**. The big signed number and the status words stay readable from arm's length.
- **Colour as the only signal.** Position above/below the ghost line, the sign and the words must carry ahead/behind without colour (an existing app rule).
- Jank: a graph that stutters, rescales every second, or makes the phone hot. It redraws about once a second with ≤ 160 points.
- Sample or simulated runs counting as real wins or records. Existing rule: they stay labelled and never count.

## Constraints

- **No new native packages.** Draw with `react-native-svg` 15.16 and animate with `react-native-reanimated` 4.7, both installed. The user's pending development build must stay valid.
- **Layering** (CLAUDE.md): any logic that can be pure (series downsampling, scale, race results, records, graph geometry) goes in `src/core` or a pure module, with unit tests. `src/core` never imports React or React Native.
- **Determinism.** The live trail must come from the run session's own recorded series, so crash recovery (replay) rebuilds it exactly.
- **Reduce Motion** is respected (`src/ui/use-reduce-motion.ts`): animations become instant, and no flash animation plays.
- The run screen stays dark by default (`<ForceDark>`).
- Small phones (iPhone SE, 667 pt tall) must fit the run screen without scrolling. So must the largest phones, without looking empty.

## Approaches (how to draw it)

1. **SVG paths + native animation (chosen).** *Refined in the plan: React Native's own `Animated` with the native driver replaces Reanimated, because the app already uses it, it also runs on the UI thread, and it needs no test mocks. Read "Reanimated" below that way.* Both are already installed and react-native-svg is already used for every chart. The graph is SVG paths with gradient fills; the meter, the number and the flash animate with Reanimated on the UI thread. Trade-off: SVG redraws on the JS thread. At about 1 Hz with ≤ 160 points that's cheap.
2. **Skia (`@shopify/react-native-skia`).** GPU drawing, real glow and blur effects, the smoothest animation. Rejected: it's a new native package (new dev build, bigger app), against the constraint above.
3. **Plain Views.** No curves or gradients, so it can't look like the chosen mockup. Rejected.

The user described outcomes and left the how to me. Approach 1 was stated to them in conversation ("nothing new to install").

## Design

### 1. Live run screen (`src/app/live.tsx`)

Top to bottom:

```
 Riverside Loop · vs Ghost          GPS ●      ← title, badges, status chips (as today)
                 +0:12                         ← big signed gap (rounded numerals)
             AHEAD OF GHOST                    ← status words
         Ghost · target 24:30                  ← which ghost (small, secondary)
 +30s ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┏━┓
          (mint fill above)  ╭─╮  ┃█┃
                ╭──╮   ╭──╯ ╰──●┃█┃         ← ● = you (solid white dot)
 ghost ──╮   ╭──╯  ╰───╯          ╋◌╋         ← ◌ = ghost mark on the ghost line
          ╰──╯ (orange below)      ┃ ┃
 -30s ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┗━┛
 start                          3.71 km
 PACE 4:52 /km    TIME 18:04    LEFT 1.29 km    ← primary metrics
 DIST 3.71 km     REQUIRED 4:58  NEXT 1:12      ← secondary metrics, smaller
          [hill / projection notice]
        [ ❚❚ Pause ]   [ ■ Finish ]
```

**Gap graph.**
- **Data.** The primary comparison's series (`ghost` or `baseline`) as the session records it: one point per matched fix, `{ d: progress m, advantage s }`. For drawing it is downsampled to ≤ 160 points, always keeping the first and last.
- **X axis.** Route progress, from the start to your current progress. It keeps rescaling so the line always fills the width; "now" is the right edge, next to the meter. Labels: "start" at the left, current distance at the right.
- **Y axis.** Symmetric ± scale, with the ghost line in the middle. The scale is shared with the meter so they line up. It's the smallest `BAR_STEPS` value (10, 20, 30, 60, 120, 300, 600 s) that is ≥ 1.25 × the largest |advantage| in the trail and now, and at least 10 s. It never shrinks during a run, so past peaks never clip and the axis never jitters. This replaces the shrink-with-hysteresis `barScale` for this display. Scale labels: "+30 s" top-left, "−30 s" bottom-left.
- **Drawing.**
  - The line is 2.5 pt in the label colour with round joins, smoothed: a monotone cubic or Catmull-Rom curve through the points, or straight segments if smoothing overshoots visibly.
  - The area between the line and the ghost line is filled mint above and orange below. Each fill is a vertical gradient, strongest at the far edge and fading toward the ghost line.
  - The ghost line is 1.5 pt, label colour at about 50 % opacity.
  - Faint dashed guide lines at ± scale.
  - The latest point is the **you** dot: a solid white circle with a soft halo, matching the app icon's runner dot.
- **Before the first reading,** only the ghost line and the ghost mark show, with the reason ("Head to the route start", "Waiting for GPS").
- **When the reading isn't reliable** (off route, weak or lost GPS), the graph and meter dim to about 45 % and the reason shows under the status words, as `DeltaHero` does today. The session records no points while unmatched, so the line just connects across the gap.
- **When paused,** the graph freezes and the Paused badge shows (as today).

**Meter.** A column about 28 pt wide at the right edge of the graph, spanning the same height and the same scale:
- the track is the faint fill colour;
- from the ghost line it fills **up** in mint when ahead, or **down** in orange when behind, to the current gap;
- the ghost mark sits on the ghost line, centred on the meter;
- the fill animates with a short spring (Reanimated, about 250 ms), or instantly with Reduce Motion.

**Number and labels.** The big signed gap and the status words stay, from `DeltaHero`, restyled to sit above the graph. A small line under them says which ghost you're racing:
- **Ghost · target 24:30** when a ghost target exists;
- **Ghost · your 25:02 reference run** (or best run, or last run) when racing a past run without a target.

**Naming (builder check, my call).**
- The thing you race is always called **your ghost**. With a target, the ghost is the raced run scaled to that target. Without one, the ghost is the raced run itself.
- So the status words are "AHEAD OF GHOST" / "BEHIND GHOST", the passing flash says "PASSED YOUR GHOST" / "GHOST PASSED YOU", and the summary verdict says "ghost" in every race.
- The one exception is when a target exists and you switch the display to the unscaled run. That view says "REFERENCE" ("AHEAD OF REFERENCE"); the word replaces today's "BASELINE" in `src/features/run/labels.ts`, and VoiceOver strings and tests follow.

When both comparisons exist, tapping the graph switches between them, as tapping the bar does today. A small ⇄ hint shows next to the label.

**Passing flash.**
- **Trigger.** You pass the ghost or it passes you: the last decided side flips. The side is ahead/behind from `statusOf`, ignoring the ±2 s on-target band in between.
- **Gating.** Only while reliable, and at most once every 10 s.
- **The flash.** The graph background pulses once in the new side's colour (about 600 ms), and the status words read "PASSED YOUR GHOST" or "GHOST PASSED YOU" for about 3 s.
- **Haptic.** It comes from the existing `statusChange` cue (`src/core/cues.ts`, haptic success/warning), so it follows Settings › Announce › Ahead and Behind and the "Announce Changes Over" threshold. The visual flash always plays, except with Reduce Motion.
- **Wording.** In conversation I said "taps your wrist". It's the phone that taps, and the summary to the user should say so.

**Metrics.** Same data as today, re-laid out under the graph:
- **Primary row:** Pace (accent), Time, Left (remaining distance).
- **Secondary row, smaller:** Distance, Required pace (with a ghost target) or Est. Finish (without), and Next Split (target split and distance to it).
- With no route (record mode), the existing record-mode cells apply.
- Hill and projection notices and the Pause/Finish controls stay as today.

**Record mode (first run on a new route).** No ghost exists yet. The hero is the big run clock, as today, with "RECORDING NEW ROUTE" and a line: **"This run becomes your ghost."** It also shows a faint ghost mark.

**Accessibility.**
- The graph is one accessible element. Its label summarises: "Ahead of your ghost by 12 seconds. Furthest ahead 18 seconds, furthest behind 6 seconds."
- The meter has `accessibilityValue` (min, max, now), as the bar has today.
- Text supports Dynamic Type, with the hero capped as today.

### 2. Run tab (`src/app/(tabs)/(run)/index.tsx`)

The screen opens on a **"Race your ghost" card**. It **replaces today's Route section** and absorbs its details, so nothing appears twice and nothing is lost (builder check, my call):
- the ghost mark, the route name, and the route's distance · ↑ gain (today's Route row subtitle);
- the ghost's finish time, big, in rounded numerals: the target if set, otherwise the time of the run being raced; under it, "Ghost · target" or "Reference" (or "Best Run"/"Last Run");
- a **mini gap graph** of your last race on this route: the most recent completed run with a series, drawn with the same geometry at about 64 pt tall and no labels;
- that race's result: "Last race: you won by 0:08", "Last race: the ghost won by 0:05" or "Dead heat". A simulated last race is labelled "Simulated". With no race yet: "No races yet: your first run against it starts here."
- a **Racing** row inside the card, as today's opponent row: "Reference 25:02 · 3 Nov ›" (or Best Run / Last Run). It opens the run being raced.

Tapping the card's header area opens the route picker, like today's Route row. The other sections (Race Against, Ghost target, Compare Against, GPS) stay below, unchanged in behaviour. The big Start button and Try a Simulated Run stay at the bottom.

**No routes yet, or New Route mode:** the card becomes "Record your first route": the ghost mark plus "Run any route once. That run becomes your ghost, and every run after races it."

### 3. After a run: summary and run detail (`src/features/runs/RunReport.tsx`)

The top of the report becomes the **race result**:
- **Verdict line:** "You beat your ghost by 0:14" (mint), "Your ghost won by 0:05" (orange) or "Dead heat", in every race (see Naming). A small line under it names the ghost: "target 24:30", or "your 25:02 reference run".
- **Under it,** the finish time, big (as today), with the date and the badges (New Route Best, Simulated, Sample).
- **Then the full race graph:**
  - the same visual language as the live graph, over the whole route length;
  - the stored series (`summary.route.ghostSeries`, or `baselineSeries` when there was no ghost);
  - hills shaded (from `route.climbs`), and faint kilometre ticks on the x axis;
  - about 180 pt tall;
  - no meter, but the final gap is marked with the you dot at the finish.
- It replaces the existing "Ahead / Behind" chart section further down.
- **Runs that didn't complete the route:** "Route not completed" as today, and the graph shows the part covered.
- **Record runs** (no comparison): no verdict and no graph, as today.

The other sections (Compared With, Run, Best Efforts, Kilometres, Map, Hills, Splits) stay.

### 4. History

- **History tab, route rows:** the subtitle gains the ghost record, e.g. "6 runs · Ghost 4–2 · 2 days ago".
- **Route history page:**
  - a **Ghost Record** tile ("4–2", detail "wins–losses vs the ghost") joins the tiles;
  - each run row shows a **tiny gap sparkline**, about 60 × 24 pt, drawn with the same geometry;
  - each run row gets a **won/lost mark**: a mint "W" or orange "L" pill, or "–" for a dead heat, always with the letter, never colour alone.
  - Runs without a result (the original recording, DNFs) show no mark. DNFs keep their "DNF" value.

**Race result rules** (pure, in `src/core`, tested):
- A run has a result only if it completed the route and has a final advantage.
- **A recording never has a result** (builder check, refined in the plan). Once saved as a route, a recording's summary is a replay against itself, with a final advantage of about 0, so the rule above would make it a "dead heat". Runs with `mode: 'record'` are excluded. A route run later promoted to baseline keeps its result, because it was a real race.
- The comparison used: the ghost if `ghostFinalAdvantage` isn't null, otherwise `baselineFinalAdvantage`.
- margin ≥ +0.5 s → won; margin ≤ −0.5 s → lost; otherwise dead heat.
- **Where results show vs what counts** (builder check, my call):
  - Simulated runs (Try a Simulated Run) **show** their result everywhere a single run appears: the Run tab's "Last race", W/L marks, sparklines and the summary verdict, always labelled "Simulated". On Appetize they're the only runs the user can make, so hiding them would look broken.
  - They **never count** toward the ghost record.
  - Sample runs are stored with `source: 'simulated'` and `is_sample`. Following `src/features/runs/records.ts`, sample runs count on sample routes (labelled as sample, as History already does). Runs that are only simulated never count. On a real route, only real GPS runs count.

### 5. Ghost mark and visual language

- **Ghost mark** (`src/ui/components/GhostMark.tsx`, SVG, sizes 12–64 pt). It echoes the app icon's ghost: the dashed-ring dot ahead of the solid runner dot on the mint loop. It's a minimal ghost silhouette (rounded head, three-scallop hem) with a translucent grey fill and a dashed light outline. At sizes below about 16 pt it falls back to the plain dashed ring, so it stays legible.
- **Where it's used:**
  - the live graph's ghost line and meter;
  - the Run tab card;
  - the record-mode hero;
  - empty states (History "No Runs Yet", Routes empty);
  - the summary verdict.
- **"You" mark:** a solid white dot, from the icon.
- **Colour roles:** ahead = `colors.ahead` (mint), behind = `colors.behind` (orange), everywhere a gap is shown: graph fills, meter, verdict, W/L pills, split diffs.
- **Gradients** for gap fills: strongest at the edge, fading toward the ghost line. Keep them subtle in light mode.
- **Motion,** with Reanimated and none of it with Reduce Motion:
  - the meter's spring;
  - the big number cross-fading when its sign changes;
  - the passing flash;
  - the Run tab card's mini graph drawing in left to right once when it appears (about 600 ms).
- **No new colours** beyond the palette in `src/ui/theme.ts`, unless a gradient needs a derived tint.

### 6. Tab bar overlap (separate fix, in progress)

The user also reported that the transparent bottom tab bar lets scrolled content show through. That's being fixed separately, and the redesign mustn't undo it: tab screens keep the scroll structure the fix establishes.

## Engine and data changes

There's no database migration. Summaries already store `ghostSeries`/`baselineSeries` (≤ 200 points) and the final advantages.

- **Live trail.**
  - A `RunSession` accessor returns the recorded series for a comparison, downsampled to ≤ N points, keeping first and last.
  - The controller exposes the trail for the primary comparison in its published state.
  - It must survive recovery by replay.
  - It mustn't allocate large arrays per GPS batch: downsample at publish, cap N at 160.
- **Pure helpers, unit-tested:**
  - `gapScale(trail, current)`: the shared y scale above;
  - the graph geometry: series + size + scale → path strings and dot position. Testable, and renderable to SVG for previews;
  - `raceResult(summary)`: `{ against: 'ghost' | 'reference', outcome: 'won' | 'lost' | 'tie', marginSec } | null`;
  - the ghost record over a route's runs, with the counting rules above;
  - pass detection: side flip with the on-target band, gated to once per 10 s and only while reliable.
- `DivergingBar` is replaced by the graph and meter. Remove it and its tests if nothing else uses it. Keep `barGeometry`/`BAR_STEPS` if they're still used (e.g. by the Live Activity).

## Testing and verification

- Unit tests for every pure helper above, including edge cases: an empty series, one point, all ahead, all behind, crossing, a huge gap (600 s cap), replay equality for the trail.
- Component tests (RNTL v14, `await render`):
  - the graph renders and labels itself;
  - the meter's accessibility value;
  - the RunReport verdict variants;
  - the Run tab card states (no routes, no races, last race won/lost);
  - W/L marks.
- Existing tests keep passing (about 397), updated where a component was intentionally replaced.
- `npx tsc --noEmit`, `npm run lint`, `npx jest` and `npx expo export --platform ios` all pass.
- **Visual previews.** No iPhone or Mac is available, but Google Chrome is installed. Render the graph geometry (and ideally the graph/meter/card components) for representative series to images:
  - the series: ahead throughout, behind throughout, several crossings, a flat line near zero, a long 10 km run;
  - both dark and light;
  - inspect them for the look.
  
  An SVG-from-geometry render via headless Chrome is enough; a react-native-web harness is optional.
- **Final check by the user:** a new iOS Simulator build (`eas build --profile simulator --platform ios`) on Appetize.

## Left to the builder

- Exact spacing, font sizes and the curve-smoothing method, within the look described.
- How the trail is threaded from session to controller to screen, within the determinism and performance constraints.
- Component file names and structure (suggested: `src/features/run/GapGraph.tsx`, `src/features/run/GapMeter.tsx`, `src/features/charts/gap-geometry.ts`, `src/ui/components/GhostMark.tsx`, `src/features/run/RaceCard.tsx`).
- Whether the summary graph and the sparklines share one component with size variants or use separate thin wrappers.
- README/CLAUDE.md updates describing the new screens.

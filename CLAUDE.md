# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

Ghost Pace: an offline iPhone running app (Expo SDK 58, React Native 0.88, TypeScript strict, Expo Router). It records a route on the first run, then compares later runs position by position against a reference run and a proportionally scaled "ghost" target. Friends send each other runs as `.ghostpace` files and race them on the same route or anywhere by distance. The design spec, including decisions not stated in code, is `docs/superpowers/specs/2026-10-29-route-ghost-pacing-design.md`; friend ghosts and the App Store work are in `docs/superpowers/specs/2026-12-18-friend-ghosts-and-app-store-design.md`. The implementation plans are in `docs/superpowers/plans/`.

There is no Mac: iOS builds go through EAS (`eas.json`). Background GPS and the Live Activity don't run in Expo Go or on web, so features there can only be checked on a device. See README "What to test on a real iPhone".

## Commands

```bash
npm test                                   # jest (jest-expo preset)
npx jest src/core/__tests__/matcher.test.ts -t "out-and-back"   # single test
npm run typecheck                          # tsc --noEmit
npm run lint                               # expo lint (ESLint flat config)
npx expo export --platform ios --output-dir <tmp>   # proves the iOS JS bundle compiles
CI=1 npx expo prebuild --platform ios --no-install   # inspect generated native config, then delete ios/
```

Tests that use Node APIs (`node:sqlite`, `node:fs`) start with `/** @jest-environment node */` and `/// <reference types="node" />`. They import `describe/it/expect` from `@jest/globals` (TS 6 doesn't load jest globals). `@testing-library/react-native` v14's `render` is async: `await render(...)`.

## Architecture

The layers depend on each other in this order only: `src/core` ← `src/data` ← `src/state` ← `src/app` / `src/features` / `src/ui`.

- **`src/core`: pure TypeScript engine.** It never imports React, React Native, Expo or app folders; `eslint.config.js` enforces this. Import it via `@/core`.
  - A run is an ordered **event log** (`SessionEvent`: start/pause/resume/finish/fix). `RunSession.replay(config, events)` reproduces a run exactly. That replay is how crash recovery works, how a recording becomes a route (`buildRouteFromRecording`), and how any run is measured against a route (`computeRunProfile`).
  - `RouteMatcher` (`matcher.ts`, algorithm in its header) turns fixes into monotonic route progress. A search window along the route is what keeps loops and out-and-backs on the correct leg.
  - A `TimeProfile` maps route progress (m) to run time (s). Advantage = `timeAt(profile, progress) − runSec`, positive = ahead. The ghost is `ghostProfile(reference, target, negativeSplitPercent)`: `scaleProfile` when even, otherwise the reference tilted to start slower and finish faster first.
  - Units: fix timestamps are epoch **ms**; every duration is **seconds**. `runSec` excludes manual pauses and, when the run has `autoPause` on (`auto-pause.ts`), detected stops; it is used for all comparisons and never goes backwards. The finish time is the route-end crossing, not the moment Finish was tapped.
  - `sim/` holds the deterministic GPS simulator used by tests and by the app's sample data.
  - The race: `gap.ts` (the live trail of the gap, thinned so drawn points stay put as the run grows, and the scale the graph and meter share), `passing.ts` (you passed the ghost or it passed you) and `race.ts` (who won).
  - Friends' ghosts: `ghost-file.ts` writes and checks a `.ghostpace` file (every field rebuilt, hostile files refused, names cleaned by `names.ts`); `ghost-fit.ts` says whether a friend's run fits one of your routes and measures it there. "Anywhere" is session mode `'distance'` (`distance-race.ts`): progress is the distance run, raced against the friend's time at each distance, ending at his distance.
  - Finish times use `formatFinish` (nearest second) on every screen; the running clock uses `formatClock` (floored).
- **`src/data`: SQLite.** It works through the `SqlDb` interface: expo-sqlite in the app (`expo-db.ts`), `node:sqlite` in tests (`testing/node-sqlite.ts`). Migrations are keyed to `PRAGMA user_version` in `schema.ts`; append new ones, never edit shipped ones.
  - Runs store raw fixes and markers. Summaries are derived data.
  - A route has an original `baselineRunId`, which only `replaceBaseline` changes, and a separately chosen `referenceRunId`.
  - Backups (`backup.ts`): `exportBackup` writes every route and completed run with raw events, and the friends; `parseBackup` checks a file (versions 1 and 2); `importBackup` only adds missing ids, in one transaction.
  - Friends (`friends.ts`, `ghosts.ts`): a `friends` table, joined by the cleaned sender name. A friend's ghost is runs rows with `source = 'friend'`: one home row with no route (the ghost page, Anywhere) and one placement row per route of yours it fits (the same-route race). They have mode `'record'`, so no race result of their own. `listRuns` leaves them out unless asked (`friends: 'only' | 'include'`), so a list of runs is always yours. A run that raced a friend keeps `config.friend` (his name and time), so its result survives the ghost.
- **`src/state`.**
  - `RunController` owns the active run. It applies GPS batches, flushes events to SQLite every 5 s or 10 events, recovers by replay, and drives cues, keep-awake and the Live Activity. Every operation goes through one queue.
  - Each published state carries the race for the screen: `trail`, `gapScale`, `lastPass`, `targetFinishSec` and `referenceFinishSec`.
  - It's platform-free and tested with fakes. `controller-instance.ts` wires it to device services.
  - `data-store.tsx` provides query hooks that refetch on `emitDataChanged()`.
  - `pending-start.ts` hands a run waiting for its countdown from the Run tab to `live.tsx`, which counts down and then starts it in place.
  - `start-link.ts`: `ghostpace://start` links (Shortcuts, Action button). `src/app/+native-intent.tsx` catches them before navigation and leaves a request that the Run tab acts on.
  - `opponent.ts`: which earlier run a route run races (reference, best, last); it's stored as the run's `referenceRunId`.
  - Friends' ghosts: `incoming-ghost.ts` queues files opened from other apps (`+native-intent.tsx` sends them to `/import-ghost`), `ghost-import.ts` plans an import without writing (`planImport`) and then stores it (`commitImport`), and `ghost-send.ts` builds the file of one of your runs.
- **`src/services`: device integrations.**
  - `location-task.ts` defines the background location task at module scope. It must stay the first import of `src/app/_layout.tsx`, because iOS can relaunch the app in the background straight into that task.
  - The Live Activity uses platform files: `live-activity.ios.ts` (expo-widgets) and a no-op `live-activity.ts`.
- **`src/widgets/RunActivity.tsx`: the Live Activity layout.** It's a `'widget'` function, so no runtime imports, hooks or outer variables are allowed. Everything it shows comes pre-formatted from `toLiveActivityPayload`.
- **UI.**
  - `src/ui` holds the design tokens (`theme.ts`: iOS semantic colours, a green accent (as on the app icon), a red "behind" colour, the iOS type scale) and shared components.
  - The run screen (`src/app/live.tsx`) is dark by default: it wraps itself in `<ForceDark>` from the "Dark Run Screen" setting, and run components call plain `useTheme()` so they inherit it.
  - Naming: whatever of yours you race is "your ghost". A friend's is "Sam’s ghost" (`possessive`, with ’s), and results name him: "You beat Sam by 0:12", "Sam won by 0:06". "Reference" appears on the run screen only for the unscaled run when a target also exists. "Baseline" is only a route's original run.
  - Races against friends never count toward your ghost record; simulated runs and simulated ghosts never count toward a friend record (`friendRecordFor`). A friend's name comes from his row now, falling back to `config.friend.name`.
  - `GapPlot` (`src/features/charts`) draws every gap graph: `live`, `report` and `mini`. Its geometry is pure, in `gap-geometry.ts`. `GapHero` and `GapMeter` (`src/features/run`) build the run screen around it, and the meter must use the plot's `PLOT_INSETS` to stay level with it.
  - `src/features/runs/race.ts` holds the race wording and the rule for the ghost record: simulated runs show a result but never count.
  - Small ahead/behind text uses `aheadText`/`behindText`, which stay readable in light mode.
  - Changing numbers use `numeric` (tabular figures) and `fonts.rounded`.
  - Ahead/behind must never rely on colour alone: use the sign, the bar direction and words.

## Conventions

- Add packages with `npx expo install` (dev: `npx expo install -- --save-dev`). Keep dependencies minimal: no backend, accounts or analytics.
- `ios/` and `android/` are generated and gitignored. Configure native behaviour in `app.json` (location background mode, permission texts, the `expo-widgets` app group).
- Sample data and simulated runs must stay visibly labelled (`is_sample`, `source: 'simulated'`). The sample data includes "Sample Runner"'s ghost, added through the real import; `docs/samples/sample-ghost.ghostpace` is rebuilt with `WRITE_SAMPLE_GHOST=1 npx jest src/dev/__tests__/sample-ghost.test.ts`.
- Every `.tsx` under `src/app` is a route, tests included, so screen tests live under `src/features/*/__tests__`.

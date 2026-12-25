# Notes for App Review

Paste into App Store Connect › App Review › Notes, and into TestFlight's Beta App Review notes. Replace `<link>` with the demo video (see `owner-checklist.md`, step 6).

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

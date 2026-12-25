# Screenshots plan

## Sizes needed

- 1206×2622 (or 1179×2556), and 1320×2868 (or 1290×2796 / 1260×2736): iPhone "Dynamic Island (medium)" and "Dynamic Island (large)" (or "Face ID (large)").
- 1–10 of each, PNG or JPEG, no alpha.
- From April 2027, apps built with the iOS 27.1 SDK also need iPhone Duo sizes (1398×2034 and 2007×2853). EAS builds with Xcode 27.1, so submit before then, or plan Duo shots.

Source: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications

## The set, in order

1. A live run, ahead (the gap graph).
2. The passing flash.
3. The "You beat Sam by 0:12" summary.
4. The Run tab's race card.
5. A live Anywhere race, "VS SAM".
6. A route's page in History.

All on the dark run screen where it applies. No map screens.

## The durable way: a real iPhone with a TestFlight build

- A 14 Pro–17 (non-Max) gives 1179×2556 or 1206×2622 as is. A friend's Pro Max (also on TestFlight) gives the large size.
- Use Settings › Load Sample Data and Try a Simulated Run for the content.

## The quick way: the browser preview

The preview rig at `/tmp/claude-1000/s/127800475638/scratchpad/preview/shoot.sh` is not in the repo and may be cleared.

- `shoot.sh <scenario> --size 402x874,440x956 --theme dark` gave exactly 1206×2622 and 1320×2868, as RGB with no alpha.
- Risks: Adwaita Sans instead of SF Pro, iOS 18-style bars instead of Liquid Glass, fake map tiles. Compare with the device before using them.
- Always sync or pass `--project`: the preview's bundle is shared.

## Captions

Optional (guideline 2.3.3 allows them). Use ImageMagick with `-alpha off`, so the files keep no alpha channel.

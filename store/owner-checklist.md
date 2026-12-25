# Owner's checklist: TestFlight, then the App Store

Everything the repo can hold is already in it: `app.json` (document type, privacy manifest, permission texts), `plugins/with-app-store.js`, the public pages in `docs/`, and the listing and review notes in `store/`. These are the steps only the owner can do, in order. Nothing in the repo waits for them.

1. **Join the Apple Developer Program** ($99 a year).
   - As an individual, your legal name shows as the seller.
   - Accept the agreements in App Store Connect. A free app needs no paid-apps, tax or banking setup.
2. **Choose a public support email, and fill in the placeholders.** Turn on GitHub Pages: Settings › Pages › Deploy from a branch › `main` › `/docs`. Check that both URLs load: https://lexsclav07.github.io/RunningApp/ and https://lexsclav07.github.io/RunningApp/privacy/. Pages is off today, and the repo is public.
   - Replace the parts in angle brackets:
     - `docs/privacy.md`: `<date>` (the effective date), `<publisher name>`, `<support email>`.
     - `docs/index.md`: `<support email>`, `<App Store link, when the app is live>`, `<public TestFlight link, when there is one>`.
     - `store/listing.md`: `<publisher name>` in the copyright line.
     - `store/review-notes.md`: `<link>` to the demo video (step 6).
3. **Create the App Store Connect record.**
   - Name "Ghost Pace". This is the real availability check: no live app has that name, but reserved names don't show in search.
   - Bundle ID `com.lexsclav.ghostpace`, a SKU, and an English variant that spells "kilometre".
   - Declare EU Digital Services Act trader or non-trader status. A trader's contact details are public.
4. **First build, interactively:** `npx eas-cli@latest build -p ios --profile production`. Sign in with your Apple Account. Let EAS register the app id, the widget extension id and the app group `group.com.lexsclav.ghostpace`, and create the certificate and profiles.
5. **Upload:** `npx eas-cli@latest submit -p ios --latest`. Then read Apple's email for ITMS-91053, 91061, 90473 or a document-configuration warning.
   - 90473 would mean the extension's build number didn't follow the app's. Check the widget `Info.plist` in the build log.
   - Once the App Store Connect record exists, you may add `"submit": { "production": { "ios": { "ascAppId": "<Apple ID of the app>" } } }` to `eas.json` so `eas submit` doesn't ask.
6. **TestFlight, internal (you):**
   - Install through the TestFlight app.
   - Do every "check on device" item in the README and the ghost checks under Testing in `docs/superpowers/specs/2026-12-18-friend-ghosts-and-app-store-design.md` ("Only on a real iPhone").
   - Record a demo video of a real run with the phone locked: the blue indicator, the Live Activity and a spoken cue.
7. **TestFlight, external (friends):**
   - Make a group with a public link.
   - Fill in the Beta App Description, the feedback email, the privacy policy URL, and Beta App Review contact and notes (`store/review-notes.md`).
   - The first build goes through Beta App Review. Later builds usually don't.
   - Builds expire after 90 days.
8. **App Store submission:**
   - App Information: subtitle, category Health & Fitness, content rights (no third-party content), age rating (below).
   - Pricing: Free. Uncheck Mac and Apple Vision Pro availability.
   - App Privacy: Data Not Collected, no tracking, and the privacy URL.
   - Version: screenshots (`store/screenshots.md`), promotional text, description, keywords, support URL, copyright (`store/listing.md`).
   - App Review: contact, notes (`store/review-notes.md`) and the video.
   - Export compliance is answered by `ITSAppUsesNonExemptEncryption`.
   - Release manually.
   - Optional Accessibility Nutrition Labels: claim Dark Interface, Differentiate Without Color Alone and Reduced Motion now. Claim Larger Text and VoiceOver only after checking on the device.
9. **Age rating answers:** everything None or No, except **Shared Location: Yes**, because a ghost file sends a run's track to another person. The result is still 4+.

## Sources (checked on 2026-12-19)

- SDK rules: https://developer.apple.com/news/upcoming-requirements/
- Required-reason APIs: https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api and Expo's guide https://docs.expo.dev/guides/apple-privacy/
- Screenshots: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications
- Review Guidelines (updated 2026-10-16): https://developer.apple.com/app-store/review/guidelines/
- App Privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Age ratings: https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- TestFlight: https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
- EAS images: https://docs.expo.dev/build-reference/infrastructure/ ; EAS Submit: https://docs.expo.dev/submit/ios/
- GitHub Pages: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site

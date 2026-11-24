# Putting Oasward in the app stores

Status 2026-11-24. What is done in the code, and what only the founder can do.

## Done in the code
- Installable web app: manifest with 192, 512 and maskable icons, Apple touch icon, standalone display, dark and light theme colours, "Decide" shortcut.
- Phone, iPad portrait and iPad landscape layouts. On iPad landscape the bottom bar becomes a left rail and Home uses two columns.
- Safe-area padding for the notch and the home bar. No pinch zoom. Works offline for the app shell (service worker).
- Account deletion exists inside the app ("Delete this seat"). Apple requires this (guideline 5.1.1(v)).
- The app says on every decision that it does not move money.

## Install today, no store needed
- iPhone and iPad: open oasward.com in Safari, Share, Add to Home Screen.
- Android: Chrome menu, Install app.

## Google Play (the easier store)
1. Pay the one-time Play Console fee and verify the account.
2. Wrap the live site as a Trusted Web Activity with Bubblewrap (`npx @bubblewrap/cli init --manifest https://oasward.com/manifest.webmanifest`).
3. Publish `/.well-known/assetlinks.json` on oasward.com with the signing key's fingerprint (Bubblewrap prints it).
4. Fill the data-safety form and upload the AAB.

## Apple App Store (harder)
1. Apple Developer Program account (paid yearly), and a Mac with Xcode, or a cloud Mac build service.
2. Wrap the site with Capacitor (`npm i @capacitor/core @capacitor/ios`, point `server.url` at https://oasward.com).
3. Apple review guideline 4.2 rejects apps that are only a website in a frame. Expect a rejection unless the app adds something native: push notifications for held payments, Face ID to open the app, and offline reading of the last decisions are the natural three.
4. Fill the privacy "nutrition label" (data collected: name, email, business records; no tracking), supply a demo account (the practice company) and screenshots (6.7 inch iPhone and 12.9 inch iPad are required).
5. Before submitting: strict device check on (roadmap C22), privacy page reviewed by a Nigerian lawyer, support page live.

## Not done and why
- Store listing screenshots: take them from the real app after the redesign is live.
- Capacitor project: needs a Mac and the developer account.

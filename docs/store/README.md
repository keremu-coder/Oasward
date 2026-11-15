# Oasward store submission

Apple App Store and Samsung Galaxy Store. Same shape as AmaNaija: the website is the book, the store binary is a shell, and the policies are pages on that website.

Support email, same as AmaNaija: support@amanaija.vercel.app
Privacy URL: `https://YOUR-HOST/privacy`
Support URL: `https://YOUR-HOST/support`
Account deletion: in the app (header, “Delete this seat”) and `https://YOUR-HOST/delete-account`

The app does not take a card, does not hold funds, and does not sell a subscription inside either store. Category is Business. Age is 18+. It is not for children.

## What is already in the app

- Privacy, terms, support, and delete-this-seat pages. None of them sit behind a login wall except the delete action itself, which needs the seat it is deleting.
- The delete action removes that person’s code, phone key, and device key. It tells them the payment record stays.
- The price screen says it is a contract guide, not an in-app purchase.
- No location, camera, microphone, or payment permission is requested.
- `/.well-known/assetlinks.json` is empty until `OASWARD_ANDROID_SHA256` (or `ANDROID_SHA256`) is set to the signing fingerprint. Do not invent one.

## Do not submit a wrapper and hope

Apple guideline 4.2 rejects an app that is only a website in a shell. Push, location, and a share button do not fix that. Samsung reviews function and privacy the same way: the app has to be the book, usable on a phone, not a brochure.

For one company, the safer Apple path is an unlisted app or a Custom App in Apple Business Manager, from that company’s own developer account if they are the ones offering it to their staff. A public listing is allowed only if a reviewer can open the practice book and the description does not say this is a bank or that theft is gone.

This repository does not contain a signed binary. Building one still needs a Mac (or a cloud Mac) for Apple, and a Samsung seller account for Galaxy Store.

## Samsung Galaxy Store

Seller portal: https://seller.samsungapps.com

1. Create the seller account. A personal account can start. An organisation account needs the company papers when you have them.
2. Package name `com.oasward.samsung`. Samsung asks for a different package from Google Play if you later put the same app there. Do not use a Samsung logo or the word Samsung as the product name.
3. Build a signed Android App Bundle. Galaxy Store accepts AAB and makes a universal APK. Target API 36 (their rule is 33 or higher) and include a 64-bit build, which the bundle does by default. From 1 July 2026, Galaxy Store also wants 16 KB page-size support for native code. This shell is Java. Before you upload, open the bundle and confirm it has no `.so` library, or that any `.so` is 16 KB aligned.
4. Set `TWA_HOST` to the real https host before the first upload. The project is in `mobile/android`. The build refuses to run without that host.
5. Host the privacy policy at `/privacy` and paste that URL in Seller Portal. Samsung’s rule 3.1.2 requires the policy in the app and the URL. The page already lists what is collected, why, who it is shared with, how long it is kept, and how it is deleted.
6. Content rating: 18+. Answers are in `content-rating.md`. No violence, sexual content, gambling, or drugs. No chat with strangers. No location shared.
7. Listing text is in `listing.md`. Data answers are in `data-safety.md`.
8. Screenshots: the real desk on a phone, at least four. Today list, a red bill, the owner’s three checks, Delete this seat. No mock bank balance.
9. After the first signed build, copy the SHA-256 of the app signing key into `OASWARD_ANDROID_SHA256` on the host and redeploy, so the shell can open without the browser bar.

There is no Samsung in-app purchase in this app. Do not turn the annual fee into a Galaxy Store purchase. The company pays by contract.

## Apple App Store

1. Join the Apple Developer Program (99 US dollars a year). An individual account is enough to start, the same as AmaNaija. If a named company will be the one offering the app to its own staff, that company should hold the account.
2. In App Store Connect set the privacy policy URL and the support URL. Both must load with no login.
3. Age rating 18+. Not a Kids app.
4. Privacy nutrition labels: copy `data-safety.md`. Data is not sold.
5. Review notes: copy `review-notes.md` and replace the demo code with a real seat you created on the review book. Do not put the production setup key in the notes if that book is the live company.
6. Encryption question: the store shell uses ordinary HTTPS. The sealed book (AES-256-GCM) is on the server, not inside the binary. Say that. Do not tick “no encryption” if a later build puts crypto in the app itself. If the binary starts sealing records, file the annual mass-market self-classification and answer the form again.
7. Guideline 3.1: do not add a buy button for the licence inside the iOS app. Physical payments the company makes to its vendors are not Apple in-app purchases, and this app does not process them.
8. Guideline 5.1.1(v): account deletion is Delete this seat, in the header, and it completes on `/delete-account`. Deleting is not the same as Leave.
9. Guideline 2.3: screenshots and the description must match the app. Do not write that a 400 billion dollar company is safe, or that a kobo cannot be lost.
10. A reviewer who cannot sign in is a rejection under 2.1. The demo seat has to work on the day you submit.

## Still needed from you

- The public host, already on Vercel, set as `MAVREN_ORIGIN`.
- Phone screenshots of this build.
- A demo owner code, written only in App Store Connect and in the Samsung review note, not in git.
- The Apple account and the Samsung seller account. The fees are theirs, not something this repo can pay.

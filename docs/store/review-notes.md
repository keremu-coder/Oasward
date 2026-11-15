# Notes for store reviewers

Paste this into App Store Connect “App review information”, and into the Samsung review note. Replace the demo lines before you submit. Do not commit the real code.

Oasward is an internal payment-control book for a company. It does not move money, hold funds, or sell a digital subscription. The practice book is Bonny Reach Energy. The bank is not connected.

Demo seat (create it on the review host before you submit, and leave it working):

- Who: owner
- Setup key: DEMO_SETUP_KEY_HERE
- Code: DEMO_CODE_HERE
- Then the six numbers from the authenticator, then the device prompt (face or fingerprint). The app checks the device. It does not receive a face image.

If the owner seat is already claimed on that host, sign in with the demo code instead of the setup key.

How to test:

1. Open the app. Sign in with the demo seat.
2. Read the morning list. Open a bill marked red and read the sentence.
3. Confirm Pay is refused when the same person asked for the bill, or when nobody on the owner's list has counted the work.
4. Open Delete this seat from the header. Do not finish deletion on the only demo seat unless you can claim it again before the reviewer arrives. A second seat (finance) may be deleted to show the control.

Account deletion removes that seat's code, authenticator, and device key at once. The payment record stays, and the screen says so. Support: support@amanaija.vercel.app

There is no location permission, no camera permission, and no payment permission. Face or fingerprint is the phone's own passkey prompt.

Encryption: the binary uses HTTPS. Records are sealed on the server.

# Oasward

Oasward holds a payment until a second person, who did not request it, can see that the work arrived and that the vendor is not tied to staff.

One officer cannot raise a contractor and pay that contractor.

## The rules

1. **Two different hands.** The person who requests a payment cannot release it.
2. **Proof before money.** Someone on the owner's list, who is not an officer, counts what arrived. A typed name is not a count. The same person cannot count every officer's bill in a month. Pay does not invent a count, not even for the owner.
3. **No family on the invoice.** A director or a bank account tied to staff freezes the vendor. A shared account freezes every company on it.
4. **Splits are one bill.** Invoices parked just under the approval line are added together.
5. **Officers are one hand.** The top officials can all sign. Those signatures are still one signature. Only the owner releases an officer’s bill. A junior’s bill, once proved, can still be released by finance.

A company an officer brings, which this company has never paid, is not quiet. The first bills wait for the owner. Not being on the family list is not the same as knowing the vendor.

Small bills add up. When one vendor, or one department, crosses the owner's line in a week, the next bill is his, even if a junior raised it.

The same goods, at the same place, in the same week, are one bill. Three diesel invoices and three company names still show as one line. A new invoice number does not reset the line.

A price more than double the last price this company paid for the same thing is red. The sentence shows the old price. The goods can be real. The price is still a leak.

Officers do not move the owner's line, the family list, or a red mark. Only the owner can.

The same rules cover a Nigerian company in any industry: oil, construction, manufacturing, power, mining, cement, ports, aviation, water, fishing, agriculture, food, textiles, timber, transport, trade, telecoms, healthcare, hospitality, real estate, education, security, financial services, professional services, and public works. Fitters and welders are named, not folded into "labour".

Start with one gate. For this oil company that is the yard, for two weeks. Then electrical and cleaning. Then loading and people. Offshore last. The owner opens the next gate. Officers cannot.

The owner’s seat takes three things. The code he knows. Six numbers from his phone. His face or fingerprint on the device that stays at the house. The device checks the face. Oasward only checks that it is the device he registered. Officers stop after the six numbers. They never reach his seat.

If the phone is stolen and he has forgotten the code, an officer still cannot open the seat. He uses the house device, or the one he added while signed in and keeps away from the house, and one spare code from the paper. That sets a new code and the place he no longer has stops working. If both places are gone, or the paper is gone too, the company cannot open his seat. Officers cannot add a device.

The file is sealed with AES-256-GCM. Each save uses a new nonce. The key is not in git. If the key is missing, the book does not open and nothing is replaced. In production the session cookie is only sent over HTTPS. A witness note is not sent to an officer. Pay or No is checked on the server. Restoring the sample puts the practice bills back and keeps what was decided.

Controls in use: encryption, fresh key material, more than one factor, least privilege, and an audit that is not thrown away. Session cookies are `HttpOnly` and `SameSite=Strict`, and they are sent only over HTTPS in production. A request from another site is refused. A record that is not sealed `v1.` is refused in production. The owner can issue a security certificate for the book. This server signs it, and the public key is on the security page. An outside auditor has not signed that key.

The first time, the owner enters the setup key from the server (`MAVREN_SETUP_TOKEN`, at least 32 characters, kept by whoever deployed it) and chooses his own code. Without that key nobody can claim the seat, so a stranger who reaches a new book first gets nothing. He then sets a code for each person. Those codes are kept on the server. They are not written in this book. An officer cannot set one.

The same invoice number on two bills is one bill. The owner can freeze every payment. An officer cannot lift it. Each line in the record is tied to the line before it. A change made outside the book does not open.

The company pays an annual fee. A small industrial company pays one fee. A medium oil contractor pays the fee and the work to put it in. A large oil company takes a contract. A group with many sites takes one licence. The fee moves with sites, companies in the group, the band of money that moves in a year, books that must be joined, and the help to put it in. It is not a cut of money stopped. Workers are not charged. Oasward does not claim fraud is gone.

Pace stays off until the owner turns it on. Then finance may release a clean bill under the line the same day. A red bill still waits for the owner, and the note is kept. A typed count is still not the goods. The owner names each way money can leave: the bank app, a branch, a card, a cheque. A way left open is said on the week. It does not freeze every bill. Until a bank confirms in writing that the account pays only the sealed file, a person can still pay around it.

## How a company takes it

There is no shop inside the app. A company opens the site and adds it to the home screen. That is the copy they keep, on a phone or a computer, including one with no signal after the first open.

The first 14 days are one company. The bills they file stay. On day 15 a new release waits. Set `OASWARD_LICENSED=yes` on the host after the annual contract is paid. The fee is not taken in the app, and it is not a cut of money stopped. A group then adds its other companies, up to 40 on this install. A larger group is another install, with its own key.

## What you still do by hand

These are not in the app. Nothing in the book can invent them.

- **Mail.** A Resend key (it starts with `re_`) only delivers to other people after a domain is verified, and `OASWARD_ALERT_FROM` is an address on that domain. `onboarding@resend.dev` reaches only the Resend account. To reach a company address before you have a domain, use a free Brevo key instead (it does not start with `re_`) and set `OASWARD_ALERT_FROM` to the sender Brevo confirmed. Brevo may show its own from-address when the sender is a Gmail. In the app, keep the address that should receive the red bill, then send a test.
- **The bank.** Excel, Sage, QuickBooks, and a bank file (csv, xlsx, ofx, qbo, iif) can be brought in with no extra key. A live pull needs a Mono secret key, `MONO_SECRET_KEY`, on the host. The owner links the account with the six numbers. A pull is the bank's list at that moment. It is not a hold. The bank can still pay outside it. A line that is not whole naira is refused, not rounded. Mono sends kobo.
- **Text.** A free Termii trial key and a sender name. Set `TERMII_API_KEY` and `TERMII_SENDER`. In the app, keep the phone number. Until both are set, a red bill is not sent as a text. WhatsApp is not connected.
- **The phone banner.** Open the app on the phone, as the owner, and tap Alert this phone. iPhone needs the site on the home screen. The banner does not include the amount.
- **The bank.** Copy the mandate and take it to the bank. Ask them to confirm in writing that the account pays only a sealed file. A reference they write back is not that promise.
- **The stores.** A signed App Store or Galaxy Store binary needs your Apple and Samsung seller accounts. This build does not include one.

The gate signs in with a code and the six numbers, the same as every other seat. They can file counts and nothing else, and a count is always recorded under the name they signed in with. They are not shown the amount or the account. The site seat can no longer file a count.

A hard stop can be overridden only by the owner, and only after the owner writes why in at least 20 characters. The override stays in the record. A witness note stores no name. Only the owner can read it.

## The channel

Most of the theft in a yard does not happen on a camera. It happens on paper: a request, a gate book, an invoice, and six officers signing each other. Oasward breaks that chain. Each bill has to pass a real order, a count by someone who is not an officer, a vendor that is not tied to staff, and the owner. Officer signatures are kept. They do not close the chain.

Oasward is not a camera, and it does not file a report to a bank. It stops the paper inside the company before the money moves.

Offshore, loading, electrical, people, cleaning, and the yard use that same door. The owner does not learn a new system for each department. In the morning he sees one list, in plain sentences. Red means do not pay. He presses Pay or No.

A worker’s performance, on this door, is not a score. It is whether the work the company paid for arrived. A name on a cleaning roster with no count at the gate is the same problem as a fake haulage invoice.

## This build

The ledger in the app starts as a practice book for Bonny Reach Energy. It is not a bank connection, and it does not move money. The company's bank still pays. Release, refusal, field confirmation, and witness notes are decided in Oasward. A pasted statement shows every debit, including one with no account and one that fits two bills. A statement with a running balance is refused if a line does not follow the one above it. An account that was not pasted is not seen. This is not a promise that a kobo cannot leave.

The copy kept on a device is sealed with a PIN of six to twelve digits chosen on that device (AES-256-GCM, key from PBKDF2 with 210,000 rounds). The PIN is never sent or stored, and the key lives only in memory, so a lost phone shows nothing. Five wrong tries start a wait that doubles to fifteen minutes. That wait is kept on the device, so it slows a person at the screen, but it does not stop someone who copies the stored file and guesses offline; a long PIN is the real defence. Forgetting the PIN means clearing the copy and syncing again, and anything made without signal that had not synced is lost. Leaving keeps the sealed copy only if something has not synced.

Open it once while the laptop has signal. After that a yard with no internet keeps working from the copy on the device, including a company name, the names on the chairs, and a new bill. When the signal returns, that copy syncs. Do not release a bill that was filed offline until the sync has finished. The practice bills stay so a new team can see the rules. The seat stays signed in for seven days so a week at a site does not kick them out. The seven chairs open the company, and the owner can add more people in those same roles. Each company has its own chairs and its own codes. The first install includes 60 chairs for a company. Further chairs are on the licence. There is still one owner. The owner can bring in a user list, a vendor list and invoices as a file. That file is not a live connection to another system. The company can make its own signing key. The private key is shown once and is not stored. A book report signed with it is not an outside auditor's opinion. A second company on its own server is a new install, not a switch inside this one.

Oasward checks that a face or fingerprint was done on the registered device. It does not match a face to an identity card. The record key still lives with the server, not in a hardware security module. The security certificate is this server's signature on one book. An outside auditor has not signed that key. The page says so.

Set `MAVREN_ORIGIN` to the exact https address before a production deploy, or the owner's face step will not open.

The owner cannot skip the face or fingerprint step. Only set `MAVREN_DEVICE_CHECK=relaxed` for a demo or for older phones that cannot do it; then a Skip button appears.

A wrong code locks only the address it came from, so a stranger cannot lock the owner out of his own phone. Wrong codes from every address still add up for that person, and after 20 they hold back any new address. An address where that person already signed in keeps working.

Switch the seat in the header. Chairman, finance, procurement, site, and witness do not see the same actions.

## Before you run it for a company

Set `MAVREN_SESSION_SECRET` to a long random value, at least 32 characters. In production the app will not start without it, and it refuses the old sample value.

Set `MAVREN_ORIGIN` to the exact public address, including `https://`, for example `https://pay.example.com`. In production the face and fingerprint check uses only that address, not whatever host a request claims. Without it, passkeys do not open.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Keep it outside git. Changing it signs everyone out. Outside production, a random secret is made once and kept in `.mavren-session`, which git ignores.

## Where it runs

The public address is https://oasward.com. `oasward.vercel.app` and `www.oasward.com` are sent there. A face or fingerprint saved on the old address has to be saved again on `oasward.com`. The six numbers do not change.

## The database

Do not put this book in another product's Supabase project. Oasward does not use that data.

A laptop, or one long-running server, can keep the sealed files in `data/`. Vercel has no disk that lasts, so a public deploy needs a new empty Supabase project:

1. Create a new project. Do not reuse an existing one.
2. Open the SQL editor and run [db/mavren.sql](db/mavren.sql) once.
3. Set `MAVREN_STORE` to `supabase`.
4. Set `MAVREN_DB_URL` to `https://YOUR_PROJECT.supabase.co`.
5. Set `MAVREN_DB_KEY` to the service role key. Never the anon key, and never a `NEXT_PUBLIC_` variable.
6. Set `MAVREN_DATA_KEY` to 32 bytes, from the command above. On a database the app will not invent a key, because a key written to the server disk would vanish.

The database stores the same sealed text the file store stores. It does not store a readable bill. One lease makes saves take turns, and a save is kept only if the record is still the version that was read. The anon key is granted nothing.

Without `MAVREN_STORE=supabase`, the app keeps using files. That is correct on your own machine. It is not correct on Vercel.

## Apple and Samsung

The pages a store review opens are in the app: `/privacy`, `/terms`, `/support`, and `/delete-account`. The same support address as AmaNaija is used. A signed-in person can delete their own seat from the header. The payment record is not wiped.

What to file, and what the stores will reject, is in [docs/store/README.md](docs/store/README.md). This build does not include a signed App Store or Galaxy Store binary. Those need your Apple and Samsung seller accounts, the same way AmaNaija does.

## Run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
npm test
npm run check
npm run build
```

All rights reserved.

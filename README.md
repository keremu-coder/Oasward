# Mavren

Mavren holds a payment until a second person, who did not request it, can see that the work arrived and that the vendor is not tied to staff.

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

The owner’s seat takes three things. The code he knows. Six numbers from his phone. His face or fingerprint on the device that stays at the house. The device checks the face. Mavren only checks that it is the device he registered. Officers stop after the six numbers. They never reach his seat.

If the phone is stolen and he has forgotten the code, an officer still cannot open the seat. He uses the house device, or the one he added while signed in and keeps away from the house, and one spare code from the paper. That sets a new code and the place he no longer has stops working. If both places are gone, or the paper is gone too, the company cannot open his seat. Officers cannot add a device.

The file is sealed with AES-256-GCM. Each save uses a new nonce. The key is not in git. If the key is missing, the book does not open and nothing is replaced. In production the session cookie is only sent over HTTPS. A witness note is not sent to an officer. Pay or No is checked on the server. Restoring the sample puts the practice bills back and keeps what was decided.

Controls in use: encryption, fresh key material, more than one factor, least privilege, and an audit that is not thrown away. Session cookies are `HttpOnly` and `SameSite=Strict`, and they are sent only over HTTPS in production. A request from another site is refused. A record that is not sealed `v1.` is refused in production. Mavren has no outside security certificate yet.

The first time, the owner enters the setup key from the server (`MAVREN_SETUP_TOKEN`, at least 32 characters, kept by whoever deployed it) and chooses his own code. Without that key nobody can claim the seat, so a stranger who reaches a new book first gets nothing. He then sets a code for each person. Those codes are kept on the server. They are not written in this book. An officer cannot set one.

The same invoice number on two bills is one bill. The owner can freeze every payment. An officer cannot lift it. Each line in the record is tied to the line before it. A change made outside the book does not open.

The company pays an annual fee. A small industrial company pays one fee. A medium oil contractor pays the fee and the work to put it in. A large oil company takes a contract. A group with many sites takes one licence. The fee moves with sites, companies in the group, the band of money that moves in a year, books that must be joined, and the help to put it in. It is not a cut of money stopped. Workers are not charged. Mavren does not claim fraud is gone.

Gate counters sign in with a personal code only, so no phone is needed. They can file counts and nothing else, and a count is always recorded under the name they signed in with. The site seat can no longer file a count.

A hard stop can be overridden only by the owner. The override stays in the record. A witness note stores no name. Only the owner can read it.

## The channel

Most of the theft in a yard does not happen on a camera. It happens on paper: a request, a gate book, an invoice, and six officers signing each other. Mavren breaks that chain. Each bill has to pass a real order, a count by someone who is not an officer, a vendor that is not tied to staff, and the owner. Officer signatures are kept. They do not close the chain.

Mavren is not a camera, and it does not file a report to a bank. It stops the paper inside the company before the money moves.

Offshore, loading, electrical, people, cleaning, and the yard use that same door. The owner does not learn a new system for each department. In the morning he sees one list, in plain sentences. Red means do not pay. He presses Pay or No.

A worker’s performance, on this door, is not a score. It is whether the work the company paid for arrived. A name on a cleaning roster with no count at the gate is the same problem as a fake haulage invoice.

## This build

The ledger in the app starts as a practice book for Bonny Reach Energy. It is not a bank connection, and it does not move money. The company's bank still pays. Release, refusal, field confirmation, and witness notes are decided in Mavren.

Open it once while the laptop has signal. After that a yard with no internet keeps working from the copy on the device, including a company name, the names on the chairs, and a new bill. When the signal returns, that copy syncs. Do not release a bill that was filed offline until the sync has finished. The practice bills stay so a new team can see the rules. The seat stays signed in for seven days so a week at a site does not kick them out. The seven chairs are still the ones in this build. A second company on its own server is a new install, not a switch inside this one.

Mavren checks that a face or fingerprint was done on the registered device. It does not match a face to an identity card. The record key still lives with the server, not in a hardware security module. There is no outside security certificate. The page says so.

Set `MAVREN_ORIGIN` to the exact https address before a production deploy, or the owner's face step will not open.

Switch the seat in the header. Chairman, finance, procurement, site, and witness do not see the same actions.

## Before you run it for a company

Set `MAVREN_SESSION_SECRET` to a long random value, at least 32 characters. In production the app will not start without it, and it refuses the old sample value.

Set `MAVREN_ORIGIN` to the exact public address, including `https://`, for example `https://pay.example.com`. In production the face and fingerprint check uses only that address, not whatever host a request claims. Without it, passkeys do not open.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Keep it outside git. Changing it signs everyone out. Outside production, a random secret is made once and kept in `.mavren-session`, which git ignores.

## Put it on Vercel with Supabase

Vercel has no disk that lasts, so on Vercel Mavren keeps its sealed records in Supabase. Supabase only ever holds ciphertext. The record key stays in the Vercel settings.

1. In Supabase, open the SQL editor and run `supabase/schema.sql` once. It makes two tables, `mavren_records` and `mavren_locks`, and shuts them to the public key.
2. In Vercel, import this repo and set these in Project Settings, Environment Variables (Production, and Preview if you want a preview to work):

| Name | What it is |
| --- | --- |
| `SUPABASE_URL` | The project address, `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | The `service_role` key. Server only. Never put it in a `NEXT_PUBLIC_` name. |
| `MAVREN_SESSION_SECRET` | 32 or more random characters |
| `MAVREN_DATA_KEY` | The record key, 32 random bytes in base64url |
| `MAVREN_SETUP_TOKEN` | 32 or more characters. The owner types it once to claim his seat. |
| `MAVREN_ORIGIN` | The exact public address, `https://...`, no trailing slash |
| `MAVREN_LIVE` | `1` for a company's real book. Leave it out for the practice book. |

### A company's real book

With `MAVREN_LIVE=1` the book is the company's own. The practice vendors and bills are gone, the record starts empty, the headline sample figure and the Restore sample button are not shown, and a bill from any industry reaches the owner's list. The practice book is still there on a deploy without it.

Each bill needs the vendor's bank, a 10-digit account number and the name on the account. Without them the shared-account rule has nothing to compare. A tax number (TIN) and a purchase order number with its amount are optional, and a bill without them is red until the owner decides. Mavren checks that a TIN has the right shape. It does not ask the tax office. The same vendor billing again, same account and same name, is one vendor. The same account under another name is a second vendor and is frozen.

Make each random value with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

Keep a copy of `MAVREN_DATA_KEY` somewhere safe that is not git. Without it the records cannot be opened, and Mavren will not make a new one on Vercel. Changing `MAVREN_SESSION_SECRET` signs everyone out. Changing `MAVREN_DATA_KEY` locks the book.

If `SUPABASE_URL` is set and the key is not (or the other way round), or a Vercel deploy has neither, Mavren stops with a plain message and opens nothing. It does not fall back to a local file.

Two requests can reach two servers, so the lock that stops one save writing over another is kept in `mavren_locks`. A lock that is never let go ends by itself after 20 seconds.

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

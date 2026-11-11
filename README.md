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

If the phone is stolen and he has forgotten the code, an officer still cannot open the seat. He uses the house device and one spare code from the paper. That sets a new code and kills the stolen phone. If he never registered the house device, or the paper is gone too, the company cannot open his seat. That is the lock.

The record on the server is encrypted with AES-256-GCM. Each write uses a new nonce. A copied file cannot be read without the key, and a changed byte is rejected. The key is not in git. Set `MAVREN_DATA_KEY` (32 bytes, base64url) or leave `.mavren-key` on the server, not beside a backup of the files. In production the session cookie is only sent over HTTPS.

These are the same kinds of control Starlink publishes for its own data: encryption in transit, fresh key material, multi-factor access, and least privilege. Starlink decrypts traffic at its point of presence and holds those keys. Mavren is not Starlink, and it does not carry their certificate. The bills are not sent over a satellite.

SpaceX encrypts customer account data at rest, requires more than one factor, and keeps an audit. Tesla does not hand a private recording to someone who does not need it, and some of that data is stored so Tesla itself cannot read it. Mavren follows those rules in the only way this record can. A witness note is not sent to an officer. The pay-or-no decision is checked on the server, not in the browser. Restoring the sample puts the bills back and keeps the record of what was decided. This is not a Tesla, a rocket, or their certificate.

Sample starting codes, for this demonstration only. Change them in `lib/door.server.ts` before a company uses this.

| Person | Code |
| --- | --- |
| The owner | 1908 |
| Amaka Briggs | 5521 |
| Chinedu Okoro | 7730 |
| Tunde Bakare | 6614 |
| A witness | 2288 |

A hard stop can be overridden only by the owner. The override stays in the record. A witness note stores no name. Only the owner can read it.

## The channel

Most of the theft in a yard does not happen on a camera. It happens on paper: a request, a gate book, an invoice, and six officers signing each other. Mavren breaks that chain. Each bill has to pass a real order, a count by someone who is not an officer, a vendor that is not tied to staff, and the owner. Officer signatures are kept. They do not close the chain.

Mavren is not a camera, and it does not file a report to a bank. It stops the paper inside the company before the money moves.

Offshore, loading, electrical, people, cleaning, and the yard use that same door. The owner does not learn a new system for each department. In the morning he sees one list, in plain sentences. Red means do not pay. He presses Pay or No.

A worker’s performance, on this door, is not a score. It is whether the work the company paid for arrived. A name on a cleaning roster with no count at the gate is the same problem as a fake haulage invoice.

## This build

The ledger in the app is a sample for Bonny Reach Energy. It is not a bank connection, and it is not a live set of books. Release, refusal, field confirmation, and witness notes stay in the browser you open.

Switch the seat in the header. Chairman, finance, procurement, site, and witness do not see the same actions.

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

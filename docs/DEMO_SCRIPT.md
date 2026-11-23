# Oasward demo script: one purchase, request to reconciled payment

Shell company. The seven chairs already on the door: The owner (CEO), Amaka Briggs (finance), Chinedu Okoro (procurement), Tunde Bakare (site), Ibrahim Musa (counter), Fatima Lawal (counter), A witness.
ADD TWO MORE PEOPLE first (owner, on the door screen, "add a person"): a second SITE person (call him Site Two) and a second FINANCE person (Finance Two). Set a code for each person you will use.
The system refuses one person doing two steps on the same purchase. Nothing moves money; bank steps are typed in.

1. Owner: /suppliers, say "no link" to the supplier you will use. (Needed before approving the order.)
2. Chinedu: /suppliers, add a supplier with a registration number. Then say "no link". Add the supplier's bank account (10 digits).
3. Amaka: /suppliers, verify the supplier. Upload the bank proof (a PDF or photo) for the account.
4. Ibrahim: /suppliers, open the proof, accept it, then verify the account.
5. Amaka: /purchasing, create a budget.
6. Chinedu: /purchasing, request to buy (say 10 units, NGN 580,000 or more).
7. Owner: /purchasing, approve the request.
8. Chinedu: /purchasing, add three quotations (a document each), or give a written reason of 20+ characters.
9. Chinedu: /orders, make the order from the request. Owner approves it (needed from NGN 1,000,000).
10. Owner: /orders, authorize delivery (first load: say the whole order, e.g. 10 units, and this load, e.g. 4).
11. Tunde: /orders, record the arrival at the gate (vehicle or waybill).
12. Amaka: upload the count sheet. Ibrahim: accept it, then record the verified count.
13. Site Two: /orders, receive the goods. (Repeat 10 to 13 for the rest of the order if partial.)
14. Amaka: /payables, record the invoice for the goods received so far.
15. Ibrahim: /payables, match the invoice.
16. Finance Two: /payables, request payment. If it is held (large amount or new account), the owner releases it on /held-payments with the six numbers.
17. Owner: approve the payment. Amaka: instruct it, then type a bank reference.
18. Ibrahim: confirm from the "bank statement" (amount and account). Fatima: reconcile. The order closes when all invoices are paid.
19. Owner or Ibrahim: /supplier-watch, see what stands out.

Try to break it: approve your own request, receive as the gate person, invoice more than received, change the account, bill the same units twice. Each is refused in plain words.

---

# Part 2: the new screens (stock, assets, fuel, trips, payroll, projects, investigations)

Draft written from the database rules and permissions, not yet walked on a phone. When you walk it, fix any step that is wrong and tell me.

## Who is who in the database
The door's chairs become these database roles. What each can do follows from the role, not the name.
| Door chair | Database role | Notable rights on the new screens |
|---|---|---|
| Owner | owner | nearly everything; approves projects, payroll, payments; closes cases; reads findings |
| Amaka (finance) | finance | registers assets, proposes workers and projects, prepares payroll, charges costs to projects |
| Chinedu (procurement) | procurement | proposes workers and projects, plans and loads trips, approves stock requests |
| Tunde and Site Two (site) | storekeeper | receives stock, hands it out, registers assets, loads trips, counts stock |
| Ibrahim, Fatima (counters) and the witness | auditor | counts stock, verifies assets and workers, reads findings, opens cases |
There is no director or ordinary-employee chair on the door. Everything a director would do is done by the owner here.

## Stock (/stock)
1. Tunde: add an item (for example Cement, bags). Then put the goods from the purchase in Part 1 on the shelf record (only goods already received can be put on).
2. Chinedu: request 10 bags out of stock and say what for. Name the project (see Projects) while the request waits.
3. Amaka: approve the request (not Chinedu, who asked).
4. Site Two: hand the stock out (not Chinedu or Amaka).
5. Amaka (not Tunde, who posted the goods, and not whoever submitted the invoice): once the invoice from Part 1 has matched, put its cost on the goods ("Goods waiting for a cost"). Then on /projects a different person (the owner) charges the handed-out stock to the project at the average cost. A payment whose goods went to stock cannot also be charged to the project: that would count the cost twice.
6. Ibrahim: record a count that is lower than the books. It needs a document, a different person to decide, and a written reason. Try handing out more than is in stock: refused.

## Assets (/assets)
1. Tunde or Site Two (not Amaka, who submitted the invoice): register an asset from the matched invoice, cost within what is left on the invoice. Try more than the invoice: refused.
2. Hand it over to a person, who accepts it. Ibrahim verifies it with a photo. Request disposal, and a different person decides.

## Fuel and trips (/fuel, /trips)
1. Anyone: log a fuel fill for an asset with litres and odometer reading. A reading that goes backwards, or too many litres for the distance, shows up for the owner and auditors.
2. Chinedu: plan a trip. Tunde loads it (the loader cannot be the driver). Site Two drives and delivers; a third person receives it.

## Payroll (/payroll)
1. Amaka: propose a worker with a bank account. Ibrahim (auditor) or the owner verifies the worker with a document from someone else.
2. Amaka: prepare the month's run. The owner approves it. Amaka requests the payroll payment; the owner decides. Try paying someone who is not verified: refused.

## Projects (/projects)
1. Amaka: propose a project with a budget. The owner approves it (not Amaka).
2. Chinedu (not the person who requested the payment): charge a confirmed payment, and a payroll share, to the project. Try going over the budget: refused. Stock requests can name the project, but no money is charged for stock yet.

## Investigations (/investigations)
Seen by the owner and the auditors (Ibrahim, Fatima, the witness).
1. To make findings appear: use a worker with the same bank account as a supplier, a worker who left but is in a later payroll month, or a payment of NGN 500,000 or more to an account verified under 14 days ago.
2. Ibrahim: open a case from a finding with a first note, add a second note after checking. He cannot close it.
3. Owner: decide the outcome (confirmed, explained, no action) with a reason. Closing needs at least two notes from others, and the opener can never close.
4. Notes cannot be edited or deleted. A closed case takes no more notes.

## Things to say to the CEO
Every screen answers one question: could one person do this alone? The system says no, in plain words, at the database, so even a bug or a stolen password in the app cannot get around it.

---

# Part 3: a contract at the yard (the pitch story)

Fictional company: a Port Harcourt fabrication, engineering and marine yard (use a made-up name; never the real client's name or figures). One contract, followed from award to last payment, told as the project manager and the chief executive each see it. Steps 9 to 12 are now built. The demo company is filled by db/demo/yard_seed.sql (see the roadmap, 2026-11-23): projects, phases, suppliers, a dollar rate, casual crews, a crane hire, two traps (a store hand paid into a supplier's account, a welding machine with no invoice) and a held payment are already in place when you open it, so you can start at the owner's morning screen (/morning) and open each item from there.

**The story in one line for the chief executive:** "You win a contract. Money leaves through a dozen doors. Oasward makes sure every door needs two honest people, and tells you the moment two doors do not agree."

1. The owner proposes a project: "Flowline spool fabrication", budget NGN 120,000,000 (Projects). A second person approves it; the owner cannot approve alone.
2. Procurement buys steel plate and welding consumables: request, three quotations, order, delivery at the gate, count by a third person, invoice matched (Part 1). Show the refusal when the same person tries two steps.
3. Stock: the plate goes on the shelf record; the project manager requests 40 plates and names the project; finance approves, the store hands out, a different person puts the cost and charges it to the project. The project budget moves by exactly that amount, once.
4. The trap: someone buys the same steel again directly against the project. The system refuses to count it twice.
5. Fuel and trips: a delivery to the jetty with a fuel fill. The odometer and litres do not add up; the owner sees it.
6. People: a crew is added, one worker shares a bank account with a supplier. Investigations shows it as a question, with names, and opens a case. Closing it needs two notes from others and a different closer.
7. Assets: a welding machine bought for NGN 3,500,000 and registered with no invoice. Investigations flags it.
8. The big payment: a supplier changes bank account, then asks for a large payment. It is held, the owner releases it on the phone with passkey and six numbers. Show the same payment refused to a new account until it is verified.
9. (soon, P2) A dollar invoice from a foreign supplier, with the rate recorded and the naira value fixed.
10. (soon, P3) A mill certificate number on the steel, carried to the job. The same certificate used for more material than it covered is flagged.
11. (soon, P4/P5) The project manager sees only his project, by phase; he cannot approve his own spend.
12. Finish on the owner's morning screen: what is held, what stands out, which project is over budget.

Say plainly in the room: nothing here moves money by itself, the owner's release is the last door, and the record cannot be edited, only added to.

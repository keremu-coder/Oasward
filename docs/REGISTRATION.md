# Company registration

A company does not join because someone found the website. This is how a company gets onto an install.

1. **Invite.** The owner of the install makes one invitation for one named company and one named chief executive, with that person's own email or phone. The key is shown once and stored only as a hash. The system does not send it; the owner gives it to the person in person or on a call. It works once and ends after 14 days.
2. **Register.** The chief executive opens `/register` and writes the key, the company's name, their name, the same email or phone, and the company's Corporate Affairs Commission number. A wrong key, a wrong contact, an expired key and a used key all get the same answer, and wrong tries are counted against the address they came from (five free, then locks).
3. **Pending.** The company is now waiting. Nothing is open. The owner is told, and a line is added to the audit trail.
4. **Approve.** The owner checks the registration number on the Corporate Affairs Commission register and calls the person on a number they already trust. Approving needs the owner signed in and the owner code typed again. Reject and revoke need only the owner.
5. **Start.** Only an approved registration can become a company, and only once. A typed company name no longer makes a company. Set `OASWARD_REGISTRY=open` on a practice or test install to allow typed names.

## What this stops

- Someone with the website and no invitation: nothing to register with.
- A guessed key: long (15 characters from a 32-letter alphabet), single-use, rate limited, and tied to a contact and a company name.
- A fake company with a real invitation: the registration waits for the owner, who checks it outside the system before approving.
- A lost key: the owner revokes the invitation and it is dead.
- A borrowed open phone approving a company: approval needs the owner code again.

## What this does not do yet

- The system does not verify the registration number itself. The owner does, by hand.
- The system does not send the invitation, so the owner is the only person who sees it. An owner who wants to register a company that is not theirs can still give themselves the contact details. The record keeps who was invited, what the chief executive wrote, when, and what the owner noted, all in the sealed audit trail, so it can be questioned afterwards. A check that does not depend on the owner needs the chief executive to confirm by their own channel, and is the next step.
- Each company does not yet have its own chief executive sign-in. The one owner seat of the install still opens every company. A separate sign-in per company is a larger change to the sign-in and is designed separately.

## The company's own chief executive (Part B)

- At /register the chief executive **chooses their own sign-in code** (at least 8 characters). Only a hash is kept, and it is never shown in the owner's list.
- When the owner starts the approved company, that hash becomes the code of the seat `ceo` **in that company only**. The registration then forgets it.
- The company's sign-in link is `/?company=<id>`. The owner sends it to the chief executive. It opens that company's door and no other.
- The chief executive has the chairman's powers **inside their own company**: decide bills, add and remove their own people, give their people codes. They cannot reach the owner's install: no registrations, no adding companies, no owner code, no bank link, no alerts, no certificate, no diagnostics.
- A chief executive cannot reach the owner's face or passkey step, so a company code can never become an owner seat.
- A chief executive changes their own code from the desk (current code needed, wrong tries are counted, every device is signed out).
- A chief executive who lost their code asks the owner. The owner sets a temporary code with the owner code typed again, gives it to them in person or on a call, and the chief executive changes it at once. Both the company's record and the owner's record say so.

Not included yet: a face or passkey step for chief executives, and recovery of a forgotten code without the owner.

While a registration waits, the chief executive can try the public /practice page. It has made-up bills only and saves nothing.

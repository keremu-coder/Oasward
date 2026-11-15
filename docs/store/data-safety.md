# Apple privacy labels and Samsung privacy answers

All traffic uses HTTPS. Personal data is not sold. Seat deletion is in the app and at /delete-account.

Samsung rule 3.1.3 asks for items, purpose, third parties, and retention. Those are the rows below. The same rows are the Apple nutrition labels.

| Data | Collected | Shared | Purpose | Kept |
|---|---|---|---|---|
| Name on a chair | Yes, typed by the company | Other seats at that company see the name on the bill | The book | Removed when that seat is deleted. Other people's decisions stay. |
| Sign-in code | Yes, salted hash only | Hosting and database providers, as stored ciphertext | Account | Deleted with the seat |
| Authenticator secret and spare codes | Yes, sealed | Same providers, ciphertext | Account | Deleted with the seat |
| Device public key | Yes. Not a face image | Same providers, ciphertext | Account | Deleted with the seat |
| Bills (vendor, amount, purpose, who asked) | Yes | Seats at that company, by their chair | The book | Stays. A decision is not wiped. |
| Sign-in cookie | Yes, on the device | Not sold | Account | Cleared on leave and on delete. Seven days if they stay. |
| IP and technical log | Yes, at the host | Vercel, as the host's log | Security | Host log retention, not the book |

Not collected: card number, bank password, precise or approximate location, contacts, photos, advertising ID, face image.

Third parties: Vercel (hosting), Supabase (the sealed record). No payment company. No advertising network. No SMS provider.

Account deletion: header link “Delete this seat”, and the public page /delete-account. Immediate for the sign-in. The payment record is kept and the page says so.

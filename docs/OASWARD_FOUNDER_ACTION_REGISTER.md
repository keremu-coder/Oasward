# Founder action register

Only things that need you. Everything else I do myself. Priorities follow the mission: P0 before real customer data, P1 before serious pilots.

| P | Action | Why | Steps | Cost / help | Success | Risk |
|---|---|---|---|---|---|---|
| P0 | Save the account-sealing key, then say "key saved" | Lets me encrypt the 12 stored account numbers | Make a 32-byte key (I give you the command), save it in a password manager and on paper, outside Vercel | Free | I can seal and verify none are plain | Key lost = numbers unreadable; this is why two copies |
| P0 | Set `MAVREN_DEVICE_CHECK=strict` | Relaxed check lets a sign-in skip the device step | Only after Face ID/fingerprint works on your phone. Vercel, Settings, Environment Variables, delete the relaxed value, redeploy | Free | Sign-in still works with Face ID | Lock-out if the phone step is not working first |
| P0 | Make and test the owner recovery key | Recovery is built but never run on a phone | Sign in as owner, make key, store it offline, test start and cancel on a preview | Free | Cancel works within the wait | Without an alert address nobody is told of a recovery |
| P0 | Real backup restore | Only the method is proven, not production | Needs a paid Supabase plan with backups; restore into a separate project | Supabase paid plan | Row counts and audit chains match | Backup and encryption keys kept together defeats it |
| P1 | Independent penetration test | A self-review is not one | Hire a Nigerian or international firm with a scope of the live app | Roughly a few thousand US dollars; I cannot give a quote | Written report; fixes retested | Findings need time |
| P1 | Bank or payment-provider agreement | Real bank confirmation does not exist yet | Choose a provider; get sandbox keys; send me the API document | Provider fees | Signed callback verified end to end in sandbox | Providers differ; shapes may change |
| P1 | Lawyer review of the data and privacy position (NDPA) | Customer data and employee data | A Nigerian data-protection lawyer reviews terms and retention | Legal fees | Written sign-off | Not legal advice from me |
| P1 | One pilot customer, told plainly Oasward records and checks and the bank pays | Real data tests rules | Pick one company; agree scope and success measures | Your time | 30 days of closed cases | Over-promising |
| P2 | Business accounts: domain mail sender, SMS or WhatsApp provider key | Notifications reach owners | Verify sender domain; send keys | Provider fees | A test alert arrives | Unverified domain lands in spam |

## Added 2026-11-30: things I tried and could not do from here
| P | Action | Why | Steps | Cost / help | Success | Risk |
|---|---|---|---|---|---|---|
| P0 | Edge rate limit on sign-in and registration | Limits today are per account and per source inside the app only. I tried to add Vercel firewall rules and Vercel refused (403: this connection cannot change the firewall) | Vercel, project oasward, Firewall, Add rule. Rule 1: path starts with /api/enter, rate limit 120 per 1 minute per IP, action Deny. Rule 2: path starts with /api/register, 30 per 10 minutes per IP, Deny. Keep limits high: many phones on one mobile network share one address | Free on most plans; check your plan includes rate limiting | Repeating a request quickly gets a 429 | Too low a limit locks out a whole office or network |
| P1 | Turn on GitHub Dependabot alerts and security updates | I cannot reach the package registry or read alerts from here, so no dependency scan has been run | GitHub, repository Oasward, Settings, Code security, enable Dependabot alerts and Dependabot security updates | Free | Alerts list appears; send me the list and I fix them | Updates can break the build; CI will say |

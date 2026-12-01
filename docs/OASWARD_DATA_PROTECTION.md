# Data protection

What is true today. Not legal advice; a Nigerian data-protection lawyer should review it before real customer data (founder register, P1).

- **What is held:** company records (suppliers, orders, invoices, payments, stock, payroll, fuel, trips, projects), the people on each seat (name, role, access-code hash, phone key, device key), evidence file hashes and custody, and an audit trail.
- **Who sees it:** each company's own seats, by role, decided in the database. One company cannot read another's (row-level security, forced; tested). Oasward staff see no business content in logs (`LOGGING_POLICY.md`). Support access to a company is time-limited and logged.
- **Account numbers:** shown as the last four digits on screens. Stored sealed (AES-256-GCM) only after the sealing key is set; **not yet on in production** (item 8).
- **Retention:** a seat's personal credentials are deleted when the seat is deleted. Payment decisions, audit events, held-payment decisions, flag explanations and evidence custody are append-only and are not wiped, by design, and the privacy page says so. Closing a whole company is requested through support.
- **Rights under the Nigeria Data Protection Act:** access, correction and deletion by email or in the app, reply within 2 working days (privacy page). Not yet built: a one-click export of a person's own data. Today it is done by hand through support.
- **Where it lives:** Supabase (database) and Vercel (app). Region and cross-border transfer position have not been reviewed.
- **Not done:** data protection impact assessment, registration with the regulator, a data processing agreement template, and a lawyer's sign-off.

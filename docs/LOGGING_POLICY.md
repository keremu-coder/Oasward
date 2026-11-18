# Logging policy

Why: Oasward staff, and anyone with access to the hosting logs, must not be able to read a customer's business from the logs.

Rules
1. Logs and support reports hold counts, yes/no answers, fixed words and error codes. Never a name, an amount, a bill number, a note, a phone number, a code or a key.
2. A log line about a failure names the kind of failure (`plainCause` in `lib/shadow.server.ts`), never text copied from the database or a request.
3. The owner support report (`lib/diagnostics.server.ts`) enforces this with a runtime guard and tests.
4. Audit result 2026-11-18: the app has two logging calls, both in the core mirror and both follow rule 2. Error messages built from data contain only internal ids (payment, vendor, role), recorded as a known gap: the platform logs uncaught errors, so those ids can appear there.
5. New logging needs a test or a review against these rules before it merges.

# Evidence malware scanning

## What is built
- Every uploaded file starts **pending** and quarantined. Only a scan result recorded by the database function `record_scan` can make it **clean**. Nobody can write the result by hand (a trigger refuses it).
- Pending, failed, infected and pre-scanning (`legacy_unscanned`) files cannot be validated, verified or accepted, so they cannot back a supplier account, a delivery, a hold release or any other decision. The app also refuses to open them.
- A scan that cannot finish (engine down, timeout, unrecognised answer) is recorded as **failed**. It is never clean. A later failed scan does not undo an earlier clean one. A later scan that finds a threat turns clean into infected. An infected file is never cleared.
- Every scan attempt is an append-only row and is in the audit trail. An infected file raises an event.
- An infected upload is refused to the person ("This file was blocked...") and the file is kept aside for investigation.
- Evidence with no stored file (a reference to a document held elsewhere) has nothing to scan and is `not_applicable`.
- Re-scan: an owner, auditor or system seat can re-scan pending, failed or old files from the documents screen route (`PUT /api/core/evidence {action: "rescan"}`).

## Engines
Set one of these in Vercel. With none set, a real company's files stay pending (quarantined) and nothing can be accepted until one is set.
1. **ClamAV daemon** (`OASWARD_CLAMD_HOST`, optional `OASWARD_CLAMD_PORT`, default 3310). Our code speaks the clamd INSTREAM protocol. You must run a clamd somewhere reachable from Vercel (a small server with 2 GB or more of memory) and keep its signatures updating.
2. **HTTP scan service** (`OASWARD_SCAN_URL` and `OASWARD_SCAN_KEY`). Oasward posts the bytes to `{url}/scan` and expects `{status: "clean" | "infected", signature?, version?}`. Any other answer is failed.

A **demonstration company** uses a simulated scanner that recognises only the standard EICAR test string and says it is simulated. The database refuses a simulated scan on a real company.

## What is tested
- Database (test 42): the gate, failed is not clean, infected stays infected, no hand-written results, simulated only for demos, re-scan permission.
- Unit: our clamd client against a protocol-faithful stand-in (chunking, FOUND, ERROR, silence, unreachable host, garbage replies); the HTTP client; "no scanner means pending"; "a file not marked clean is never opened".

## What is NOT tested
- **No real ClamAV or vendor engine has been run.** ClamAV cannot be installed in the build environment, so the clamd tests use a stand-in that follows the protocol. Until a real engine scans a real EICAR file end to end, treat the scanning as built but unproven.
- Files larger than the 2.5 MB upload limit are not accepted at all; the clamd stream limit on your server must be at least that.
- Scanning catches known malware signatures. It does not detect a forged but harmless-looking document.

## Founder action
Choose and run one engine, set its variables in Vercel, then upload the EICAR test file as a real company and confirm it is blocked, and a normal PDF becomes clean. Send me the result and I will update the evidence scanning status here.

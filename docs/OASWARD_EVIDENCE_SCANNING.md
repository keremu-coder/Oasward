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

## Content checks before storing (added 2026-12-14, Phase 1B)

`lib/filecheck.ts` runs after the first-bytes check and before anything is sealed or recorded. It is not malware scanning; it refuses files that are not what they claim or are built to hurt a viewer:

- PNG: full chunk walk, header present, `IDAT` and `IEND` present, no more than 60 megapixels or 16,000 px a side, no large trailing data.
- JPEG: frame header found, size within 60 megapixels, end marker present.
- PDF: version header, `%%EOF` at the end, no active-content names (`/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, `/EmbeddedFile`, `/RichMedia`, `/XFA`, `/SubmitForm`, `/ImportData`, `/GoToR`, `/GoToE`), names written with `#xx` escapes refused, at most 20,000 objects, each Flate stream unpacked with a 25 MB cap and 100 MB in total (zlib bomb).
- Tested with synthetic buffers only (`lib/filecheck.test.ts`, 5 tests). Not tested with real-world scanner-grade malware, and a PDF that a real invoice tool wrote with one of those names will be refused; the person is told to print it to a new PDF.

Still true: nothing is called clean without a scanner verdict, and no real ClamAV has been run by us.

## Scanner deployment procedure (founder action; nothing here is live)

1. Run ClamAV (`clamd`) on a small private machine in the same region as the database. Do not expose port 3310 to the internet; allow only the app's outbound addresses, or put it behind a service that requires a key (`OASWARD_SCAN_URL` + `OASWARD_SCAN_KEY`).
2. Set `OASWARD_CLAMD_HOST` and `OASWARD_CLAMD_PORT` (or the HTTP pair) in the host's settings. Never in the repository or logs.
3. Keep signatures current (`freshclam` daily) and alert if the database is older than 2 days.
4. Test with the harmless EICAR string saved as a PDF-named file in a test company: it must end as `infected`, be impossible to open, and never be cleared by a rescan. Then stop the scanner and upload a good file: it must stay `pending` and be impossible to open. Then start it and use rescan: it must become `clean`.
5. Only after step 4 is recorded in `docs/OASWARD_TEST_EVIDENCE.md` with the date may anyone say production scanning is active.

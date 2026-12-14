# Document intelligence – design and status (Phase 3, 2026-12-14)

## What exists (code, tested locally on synthetic text only)
`lib/docintel.ts` reads the text of an invoice or bank letter and pulls out invoice number, total, account number, bank, account name and date. Each field carries a confidence (`high`/`low`) and the exact place in the text it came from. `compareWithRecord` compares the fields with what the system recorded (invoice number, amount in kobo, verified account, supplier name) and returns **questions to a person with both values shown**, never accusations. Rules kept in code and tests:
- Unclear or conflicting values (two different account numbers) are `low` confidence and reported as unclear, never guessed.
- A near name is not treated as the same payee (`Okoro Supply Ltd` is not `Okoro Supplies Ltd`).
- Instructions written inside a document are plain text; nothing here approves, pays or confirms.
- No network, no database, no file access, no AI service in the module.

Checked once by hand: a synthetic invoice made into a PDF (text extracted with `pdftotext`) and as a PNG (OCR with Tesseract) both gave all six fields correctly. That is one clean sample, not a measurement of accuracy on real Nigerian invoices, scans, photos or handwriting.

## What is NOT built (and why)
1. **Running it on uploads.** Needs text extraction in production. `pdftotext` and Tesseract are not available on the Vercel runtime. It needs a small private worker (same machine class as the virus scanner), fed only files whose scan state is `clean`. Needs the founder's decision on where to run it and cost.
2. **Storing results.** Needs a table for extracted fields, confidence, source position and the human's confirmation (who confirmed, when). Design: one row per document, `UNCONFIRMED` until a different person from the uploader confirms or corrects each field; comparison findings generated only from confirmed or explicitly accepted-low-confidence fields. Needs a migration, so it needs approval.
3. **Comparison with purchase order, goods received, delivery note, quotation, contract, certificate, payroll or bank statement.** Only invoice-versus-record is built. Each further document type needs its own field list and tests.
4. **Any external AI or cloud OCR.** Not used and not designed in. Sending sensitive financial documents outside the system needs an approved design: what leaves, to whom, retention, contract terms, Nigerian data-protection position. Until approved, extraction stays rule-based and in our own infrastructure.
5. **Handwriting, stamps, signatures, forged-document detection.** Not attempted. Do not claim it.

## Honest status
Built and unit tested: the extraction and comparison rules. Not live, not measured on real documents, not connected to uploads. Category: not a customer feature yet.

# Voucher Tracker specification and SDD workflow

Reviewed against the published office application at commit `c9d5615` on 2026-12-03. This specification covers the shared voucher library, administrator workflows, and private office deployment.

Here, SDD means **Spec-Driven Development**. A developer defines intended behavior and acceptance criteria before changing implementation, then checks the result against that specification. This document captures an existing application's behavior retrospectively; it does not establish that earlier development followed SDD. For future changes, update the relevant requirement first and use the [TDD guide](TDD_GUIDE.md) to implement it.

The requirement groups below describe the current application contract. The final decision register identifies matters that still need product or operational decisions. A test listed against a requirement is relevant evidence to inspect and run, not a claim that every criterion has complete coverage or passed a fresh run.

## Purpose and scope

Office employees need to retrieve voucher PDFs without searching through unmanaged folders. Administrators need to upload and organize those files, correct their metadata, identify duplicates, complete amounts, manage accounts, and recover deleted records.

The system provides a shared authenticated library organized by year, payment type (`ADA` or `CHECK`), and month. Staff browse, search, and view saved PDFs. Administrators manage the library. Local text extraction and OCR suggest amounts and utility categories, with manual review where needed.

The scope includes authentication, accounts, browsing, year creation, PDF upload and review, duplicate detection, replacement, amount reading, categorization, file changes, the recycle bin, activity history, and backup verification. Existing deployment scripts support a private Windows office installation and optional private Tailscale access.

The current product does not provide payment execution, voucher approval/signatures, a public API, SSO, per-department document tenancy, arbitrary folder synchronization, persistent upload resumption after closing the browser, or remote LLM/OCR processing. These would require separate specifications.

## Users and permissions

All library permissions require a valid session and completion of any mandatory password change. A temporary-password account can reach its own profile and sign out, but cannot use the library yet.

| Action | Guest | Staff | Administrator |
| --- | --- | --- | --- |
| Sign in | Yes | Already authenticated | Already authenticated |
| Change own password and sign out | No | Yes | Yes |
| Browse years, search, filter, view voucher details | No | Yes | Yes |
| Open a saved PDF through the authenticated viewer | No | Yes | Yes |
| Use the dedicated PDF download route | No | No | Yes |
| Create a year, upload, review, save, replace | No | No | Yes |
| Edit amount/category, rename, move, recycle | No | No | Yes |
| Preview recycled PDFs, restore, permanently delete | No | No | Yes |
| Manage accounts and view activity history | No | No | Yes |
| See manual amount/category reminders | No | No | Yes |

The library is shared: `uploaded_by` records provenance, not a visibility boundary. Staff may view another employee's saved voucher. Restricting the dedicated download route does not prevent a person who can view PDF bytes from saving them through their browser.

Backup and maintenance commands belong to an operating-system operator. Web administrator status does not grant shell access.

Sources: [routes](../routes/web.php), [gates](../app/Providers/AppServiceProvider.php), [staff access tests](../tests/Feature/StaffAccessTest.php).

## Domain data and invariants

| Record | Important fields and meaning |
| --- | --- |
| User | Username, name, hashed password, administrator flag, mandatory-password-change flag, remember token, soft-deletion timestamp. |
| Year | Integer `year` primary key; creation accepts unique values from 2000 through 2200. |
| Voucher | Check/ADA number, DV number, payee, nullable decimal amount, year/type/month, private file path, uploader, amount/category processing state, read token, deletion metadata. |
| Activity entry | Actor identity/label, subject identity/label, action, permitted before/after fields, IP address, timestamp. |
| Upload batch | Session-owned batch UUID, staged file UUIDs, folder selection, part IDs, received counts/bytes, errors, replacement decision and target fingerprints. |
| Supporting records | Database sessions, queue jobs, failed jobs, cache and cache locks. These support the application rather than representing vouchers. |

The duplicate identity is `(Check/ADA number ignoring ASCII case, DV digit string)`, across every year, type, and month. Either field may repeat when its partner differs. DV numbers retain leading zeroes. Recycled vouchers continue to reserve their pair and saved path until permanent removal. SQLite enforces a composite unique index as well as unique stored paths.

Users and vouchers support soft deletion. Deleting an uploader's account preserves voucher files and uploader history. A saved voucher references an existing year and an uploader. Audit subjects use retained labels/IDs rather than a foreign key that removes history with the subject.

Sources: [Voucher](../app/Models/Voucher.php), [User](../app/Models/User.php), [year model](../app/Models/VoucherYear.php), [final pair index](../database/migrations/2026_11_05_014201_preserve_case_insensitive_voucher_pairs_after_recycle_bin.php), [utility columns](../database/migrations/2026_11_25_004741_add_utility_category_to_vouchers_table.php). Consult the full migration sequence; earlier uniqueness rules have been superseded.

## Input and storage contracts

| Input | Current rule |
| --- | --- |
| Check/ADA number | Required on save; 1–40 ASCII letters, digits, or hyphens; normalized to uppercase. |
| DV number | Required on save; 6–12 digits; handled as a string. |
| Payee | Required on save; at most 255 characters. |
| Amount at upload save | Optional; blank becomes `null`. A supplied value must be positive, no greater than `9999999999999.99`, with at most two decimal places. |
| Amount correction | Required and subject to the same positive-value, precision, and upper-bound rules. |
| Folder selection | Existing year, type `ADA` or `CHECK`, month 1–12. |
| Search | Optional string of at most 100 characters. |
| Category filter | `electricity` or `water`. |
| Manual category choice | `electricity`, `water`, or `other`; `other` means a confirmed decision to leave the category empty. |
| Rename | PDF basename of at most 150 characters including extension; unsafe path characters and Windows reserved names rejected. Missing extension is appended before validation. |
| Account username | 3–40 ASCII letters, digits, dots, underscores, or hyphens; unique. |
| Account name | Required; at most 100 characters. |
| New/reset password | Confirmation required; at least 12 characters and mixed case. Self-service change also requires the correct current password and a different new password. |

A filename such as `ADA-123_000123_SAMPLE PAYEE.pdf` suggests metadata. A PDF with an unrecognized name can still enter review with empty metadata for completion. Client filenames do not choose server storage paths.

Generated saved paths have the form `vouchers/{year}/{ADA|CHECK}/{two-digit-month}/{CHECK_OR_ADA}_{DV}_{SANITIZED_PAYEE}.pdf` on the private local disk. The filename payee is sanitized and uppercased, with `PAYEE` as the fallback; the database retains the entered payee text. Staging uses generated UUID filenames.

| Upload limit | Enforced value |
| --- | --- |
| One PDF | 524,288,000 bytes, or 500 MiB; validation uses `max:512000`. |
| Entire batch | 5,000,000,000 bytes, or 5 decimal GB. |
| Multipart part | 943,718,400 bytes, or 900 MiB. |
| Files per part | Server accepts up to 20; current browser groups up to 5. |
| Declared expected batch count | When supplied, 1–20,000 files. |
| Legacy single-request upload | Up to 30 files, still subject to file and total size limits. |

These are application limits, not proof of a successful full-size transfer on the office network. PHP, web-server limits, disk capacity, and multipart overhead also matter. Parts contain whole files; the system does not divide one PDF into resumable byte segments.

Sources: [voucher controller](../app/Http/Controllers/VoucherController.php), [filename parser](../app/VoucherFilename.php), [account controller](../app/Http/Controllers/AccountController.php), [profile controller](../app/Http/Controllers/ProfileController.php), [browser upload code](../resources/js/app.js).

## Functional requirements and acceptance criteria

Each numbered item has an ID formed from its group and number, for example `AUTH-01`. Use these IDs when mapping a proposed change to tests. They identify intended behavior, not a framework or a new database field.

### AUTH Authentication and password changes

1. **AUTH-01:** Valid credentials establish a session and rotate its identifier. Incorrect credentials return a generic failure without authenticating the visitor.
2. **AUTH-02:** Repeated failures are limited by username/IP; the controller permits five failed attempts before its 900-second limit applies. The login route also applies its 10-per-minute throttle.
3. **AUTH-03:** An account requiring a password change cannot open the library until it supplies its correct current password, a different compliant password, and matching confirmation.
4. **AUTH-04:** Successful self-service change rotates the remember token, revokes other database sessions, and keeps the current browser signed in with a regenerated session. Failed validation preserves credentials.
5. **AUTH-05:** POST logout clears session access and regenerates the CSRF token, even if staged-file cleanup reports an error. GET logout redirects without signing out an authenticated user.

Evidence: [AuthenticationTest](../tests/Feature/AuthenticationTest.php), [PasswordSessionSecurityTest](../tests/Feature/PasswordSessionSecurityTest.php), [StagedUploadCleanupTest](../tests/Feature/StagedUploadCleanupTest.php).

### ACCESS Authorization and account management

1. **ACCESS-01:** Server gates enforce the permission table on direct requests as well as visible controls. Guests receive the appropriate login/unauthenticated response; signed-in staff cannot perform administrator actions.
2. **ACCESS-02:** Administrators can create staff/administrator accounts with temporary passwords, edit permitted details, and reset another account's password.
3. **ACCESS-03:** Role changes, resets, and account removal revoke the target account's sessions and remember token. Account mutations recheck persisted administrator privileges.
4. **ACCESS-04:** An administrator cannot remove their own administrator role or delete their own account; the application preserves at least one administrator.
5. **ACCESS-05:** Account deletion preserves uploaded vouchers, PDF bytes, and historical uploader identity. Account/audit output excludes credential values.

Evidence: [StaffAccessTest](../tests/Feature/StaffAccessTest.php), [AccountManagementTest](../tests/Feature/AccountManagementTest.php), [AccountSessionConfigurationTest](../tests/Feature/AccountSessionConfigurationTest.php), [ActivityHistoryTest](../tests/Feature/ActivityHistoryTest.php).

### LIB Library browsing and year folders

1. **LIB-01:** Staff and administrators can browse years in descending order and search saved active vouchers by DV number, Check/ADA number, or payee.
2. **LIB-02:** Year, type, month, and supported category filters narrow results; an unfiltered search spans years/types/months. Search input is bound as data and rendered payees are escaped.
3. **LIB-03:** The library paginates 20 records per page, retains filters, shows month information, and sorts Check/ADA values consistently. Numeric examples must order `2` before `10`, preserve displayed leading zeroes, and retain deterministic tie-breakers across pages. The existing ordering is not a claim of natural sorting for every alphanumeric identifier.
4. **LIB-04:** Administrators can select missing-amount, missing-category, or combined review filters. Pending reads do not count as completed manual-review failures. Staff do not receive administrator reminder controls.
5. **LIB-05:** An administrator can create a unique year from 2000 through 2200. Staff can browse years but cannot create them. Empty libraries and unsuccessful searches show role-appropriate actions.
6. **LIB-06:** Staff and administrators can search the payee directory. It groups active vouchers by payee using SQLite case-insensitive comparison, shows a count for each name, and lists up to 20 names per page. Selecting a payee applies an exact-name filter. Free-text voucher search still supports partial matches.
7. **LIB-07:** Closing a voucher preview returns focus to its row. Staff can open the voucher detail page and its PDF, then return to the filtered list. The workspace supports keyboard navigation and touch.

Evidence includes the [library and payee feature tests](../tests/Feature/VoucherLibraryUsabilityTest.php), [desktop and touch workspace tests](../tests/Browser/voucher-workspace.test.js), [duplicate rules](../tests/Feature/VoucherDuplicateRulesTest.php), [search security](../tests/Feature/SecurityAuditTest.php), [amount reminders](../tests/Feature/MissingAmountBellTest.php), and [year validation](../app/Http/Controllers/YearController.php).

### UP Upload intake and transfer accounting

1. **UP-01:** Only an administrator can start a batch for a valid folder. If that folder contains active vouchers, the server requests an explicit keep/replace choice before starting it.
2. **UP-02:** Accepted files must satisfy both PDF content-type and extension validation, the per-file limit, and transfer validity. A bad filename pattern alone does not reject an otherwise valid PDF.
3. **UP-03:** The current session owns the batch. Part submission includes matching batch/part UUIDs. Replaying an accepted part returns its recorded result without staging the files twice.
4. **UP-04:** Received file sizes, including rejected content, count toward the batch budget. Oversized parts/batches and malformed nested file arrays are rejected without losing earlier valid staging.
5. **UP-05:** A part with a mismatched file count stages nothing from that part. Completion checks the declared overall count; mismatch preserves staging and reports accepted part IDs for retry.
6. **UP-06:** A batch with no accepted files cannot enter review. Individual rejected files have identifiable reasons. The browser can retry missing parts while its selection and session remain available.

Evidence: [VoucherUploadTest](../tests/Feature/VoucherUploadTest.php), [UploadSecurityTest](../tests/Feature/UploadSecurityTest.php), [UploadAccountingTest](../tests/Feature/UploadAccountingTest.php), [JavaScript form tests](../tests/voucher-forms.test.mjs).

### REVIEW Metadata review and finalization

1. **REVIEW-01:** The administrator can review each staged file and edit its suggested numbers, payee, and amount before saving. A staged preview accepts only a file belonging to the current session batch.
2. **REVIEW-02:** Finalization validates the input/storage contracts above. Blank amounts may save as `null`; invalid nonblank amounts cannot silently become accepted amounts.
3. **REVIEW-03:** The packed JSON form representation supports a large review without requiring one PHP form variable per individual field. Invalid JSON, scalar entries, and malformed metadata preserve staged files.
4. **REVIEW-04:** Saving is per voucher: valid files can succeed while rejected ones remain in review. The response reports errors and saved count; successfully saved files leave the pending batch.
5. **REVIEW-05:** Save, cancel, removal, and preview validate current batch ownership. A stale tab cannot save or cancel a newer batch. Cleanup failures retain retryable references where applicable and report the failure.

Evidence: [VoucherReviewSafetyTest](../tests/Feature/VoucherReviewSafetyTest.php), [StagedPdfPreviewTest](../tests/Feature/StagedPdfPreviewTest.php), [StagedUploadCleanupTest](../tests/Feature/StagedUploadCleanupTest.php), [MissingVoucherAmountTest](../tests/Feature/MissingVoucherAmountTest.php).

### PAIR Duplicate identity

1. **PAIR-01:** An existing pair blocks the same pair in another year, type, or month, including differences only in Check/ADA letter case. The error identifies the conflicting voucher/location.
2. **PAIR-02:** The same Check/ADA with a different DV is allowed; the same DV with a different Check/ADA is allowed.
3. **PAIR-03:** Two identical pairs in one incoming batch cannot both save. After the first succeeds, the second remains staged and identified in review.
4. **PAIR-04:** A recycled voucher still blocks reuse of its pair. Restore or deliberate permanent deletion is a separate administrator operation.
5. **PAIR-05:** The database enforces the pair independently of pre-save checks. Migration rollback refuses obsolete uniqueness rules that would lose valid distinct pairs.

Evidence: [VoucherDuplicateRulesTest](../tests/Feature/VoucherDuplicateRulesTest.php), [VoucherRecycleBinTest](../tests/Feature/VoucherRecycleBinTest.php).

### REPLACE Controlled replacement

1. **REPLACE-01:** Keep preserves existing matching PDFs. Replace updates only matching active pairs in the chosen year/type/month; unrelated saved vouchers remain untouched and new pairs can be added.
2. **REPLACE-02:** A pair in another folder or in the recycle bin cannot become a replacement target.
3. **REPLACE-03:** Replacement compares the current target against the fingerprint captured at the user's replacement choice. A changed target remains intact and the incoming file stays in review.
4. **REPLACE-04:** A failed database update restores the original replacement file when recovery succeeds and retains the new staged file. File-lock coordination prevents competing replacements from overwriting each other.
5. **REPLACE-05:** A previous PDF's late amount result cannot populate its replacement. An explicitly confirmed category survives replacement; inferred categories may be recalculated.

Evidence: [VoucherReplacementTest](../tests/Feature/VoucherReplacementTest.php), [VoucherReplacementLockTest](../tests/Feature/VoucherReplacementLockTest.php).

### AMOUNT Amount extraction and manual correction

1. **AMOUNT-01:** Local extraction attempts first-page selectable text before OCR. Failure, missing tools, timeout, or an invalid amount leaves manual entry available.
2. **AMOUNT-02:** Pending, ready, and manual states distinguish ongoing work, a valid amount, and a blank requiring entry. Saving before extraction finishes can dispatch a saved-file job on database queue `voucher-ocr`.
3. **AMOUNT-03:** A valid manual amount wins over a result arriving before, during, or after background processing. An obsolete read token, resolved amount, or deleted voucher cannot be changed by a stale job.
4. **AMOUNT-04:** An administrator can correct an existing amount without modifying PDF bytes. Invalid corrections preserve the previous value. Staff and guests cannot edit amounts.
5. **AMOUNT-05:** Missing-amount reminders count active `null` amounts with `manual` status. Completing an amount clears its reminder. Failed OCR is not automatically offered a second read through a retry endpoint.
6. **AMOUNT-06:** Browser polling must preserve typed/cleared input and tolerate transport failure. A late result must not modify a removed file or an already-submitted review.

Evidence: [VoucherAmountExtractorTest](../tests/Unit/VoucherAmountExtractorTest.php), [PdfAmountReaderTest](../tests/Feature/PdfAmountReaderTest.php), [VoucherAmountQueueTest](../tests/Feature/VoucherAmountQueueTest.php), [SavedVoucherAmountTest](../tests/Feature/SavedVoucherAmountTest.php), [SavedAmountWorkflowTest](../tests/Feature/SavedAmountWorkflowTest.php), [VoucherAmountRetryTest](../tests/Feature/VoucherAmountRetryTest.php), [JavaScript amount tests](../tests/voucher-amounts.test.mjs).

### CATEGORY Utility categorization

1. **CATEGORY-01:** Each voucher can have `electricity`, `water`, or no category. A normal non-utility voucher is allowed to remain uncategorized without an outstanding-review warning.
2. **CATEGORY-02:** Clear supported filename evidence is available immediately and takes precedence over text/OCR inference. Otherwise, the reader uses first-page description evidence. Ambiguous utility evidence requires manual classification.
3. **CATEGORY-03:** Category reading can continue when an administrator already entered an amount. A category read cannot overwrite that amount or a later manual category decision.
4. **CATEGORY-04:** Administrators can confirm electricity, water, or no category. A confirmed empty category is a deliberate choice and must survive a late worker result. Staff can filter by saved category but cannot change it.
5. **CATEGORY-05:** Missing-category reminders apply to unresolved manual-review records, not every empty category. Failed reads of ambiguous utility evidence retain the review need.
6. **CATEGORY-06:** The existing categorization command previews by default, supports bounded processing, and preserves manual decisions. Applying it must skip recycled and in-progress records and coordinate with file mutations.

Evidence: [UtilityVoucherCategoryTest](../tests/Feature/UtilityVoucherCategoryTest.php), [CategorizeExistingVouchersTest](../tests/Feature/CategorizeExistingVouchersTest.php), [classifier](../app/VoucherUtilityCategory.php), [saved worker](../app/Jobs/ReadSavedVoucherAmount.php).

### FILE PDF delivery and file changes

1. **FILE-01:** Authorized viewers receive the selected private saved PDF, including supported byte-range requests. Missing files return 404; unsatisfiable ranges return the correct empty 416 response.
2. **FILE-02:** Rename validates a safe PDF basename, prevents path/filename collisions, and preserves the PDF bytes. A structured name updates numbers/payee and must still satisfy pair uniqueness; an ordinary valid basename changes only the name.
3. **FILE-03:** Moving changes year/type/month and saved path while preserving pair identity and file content. It cannot overwrite another destination file.
4. **FILE-04:** File operations coordinate through the existing lock. A database failure attempts compensating file recovery. If a move's commit result cannot be determined, preserve bytes at both possible paths; if rollback itself fails, retain surviving bytes and report the paths for recovery.

Evidence: [VoucherPdfRangeTest](../tests/Feature/VoucherPdfRangeTest.php), [VoucherUploadTest](../tests/Feature/VoucherUploadTest.php), [VoucherMoveRecoveryTest](../tests/Feature/VoucherMoveRecoveryTest.php), [VoucherFileConcurrencyTest](../tests/Feature/VoucherFileConcurrencyTest.php). Filesystem and SQLite changes cannot share one atomic transaction.

### RECYCLE Reversible deletion and purge

1. **RECYCLE-01:** Deleting one voucher, a selection, a month, or a folder soft-deletes only the intended active records and retains their PDFs. Invalid selections change nothing.
2. **RECYCLE-02:** Administrators can preview and restore recycled vouchers. A missing retained PDF blocks restore and leaves the recycle record intact.
3. **RECYCLE-03:** Only recycled vouchers can be permanently removed. Purge coordinates file quarantine and database/audit writes; failures before commit restore quarantined files when possible.
4. **RECYCLE-04:** A post-commit quarantine-cleanup failure is reported for operator attention; the application must not claim that all bytes were erased. Bulk purge must roll back the database/audit group if its transaction fails.
5. **RECYCLE-05:** Recycling invalidates stale amount jobs and adjusts pending category states. Restoration does not silently restart a second amount read.

Evidence: [VoucherRecycleBinTest](../tests/Feature/VoucherRecycleBinTest.php), [recycle service](../app/VoucherRecycleBin.php).

### AUDIT Activity and browser security

1. **AUDIT-01:** Authentication, account and voucher changes record meaningful identity and permitted before/after fields. Successful OCR changes record system activity; stale/no-op reads do not fabricate successful changes.
2. **AUDIT-02:** Administrators can search/filter read-only activity history. Ordinary staff cannot open it. Rolled-back mutations must not leave successful-change entries.
3. **AUDIT-03:** Successful PDF GET deliveries, including noninitial ranges, are audited. HEAD probes are excluded. Delivery events are not a count of unique human views.
4. **AUDIT-04:** Credentials, session tokens, and PDF contents are excluded from activity records. Application failures return a server-generated correlation ID without exposing internal exception details.
5. **AUDIT-05:** Private pages/PDFs use no-store cache behavior and the configured browser security headers. Development-only asset exceptions remain restricted to local development.

Evidence: [ActivityHistoryTest](../tests/Feature/ActivityHistoryTest.php), [SecurityAuditTest](../tests/Feature/SecurityAuditTest.php), [SecurityHeadersTest](../tests/Feature/SecurityHeadersTest.php).

### BACKUP Recovery artifacts and environment protection

1. **BACKUP-01:** A backup takes the file lock, snapshots SQLite, checks integrity and foreign keys, copies saved PDFs including recycled records, and verifies SHA-256 values.
2. **BACKUP-02:** Only a verified backup receives a completed directory/manifest. Missing files, unsafe paths, corruption, or lock contention must not publish a complete backup.
3. **BACKUP-03:** Backups include the environment file when available; if absent, the manifest records its omission. Destinations must be private and outside public/PDF storage locations.
4. **BACKUP-04:** Recovery is verified in a separate location before any live replacement. Database/PDF backup does not constitute an operating-system, certificate-store, native-tool, or unsaved-upload backup.
5. **BACKUP-05:** Fresh setup refuses evidence of an existing installation before replacing keys or data. Bootstrap seeding creates initial temporary credentials only for an account-empty installation and does not reset existing accounts.

Evidence: [BackupVouchersTest](../tests/Feature/BackupVouchersTest.php), [FreshSetupGuardTest](../tests/Unit/FreshSetupGuardTest.php), [DatabaseSeederSecurityTest](../tests/Feature/DatabaseSeederSecurityTest.php), [recovery procedure](SETUP_AND_DEPLOYMENT.md).

## State and architecture

The application uses Laravel controllers, models, middleware and gates, Blade templates, browser JavaScript, SQLite, private local storage, and database-backed jobs. Preserve these boundaries when extending it; this specification does not require a new service layer or new dependencies.

```mermaid
flowchart TD
    A[Administrator selects folder and PDFs] --> B[Session-owned staging batch]
    B --> C[Validate files and reconcile parts]
    C --> D[Review metadata]
    B --> O[Local text extraction and OCR]
    O --> D
    D --> E{Validate and save each voucher}
    E -->|Rejected| D
    E -->|Accepted| F[Active voucher and private PDF]
    F --> G[Background read if still pending]
    G --> F
    F --> H[Administrator recycles voucher]
    H --> I[Recycled record with retained PDF]
    I -->|Restore| F
    I -->|Permanent deletion| J[Remove record and clean quarantined file]
```

The diagram summarizes normal paths; it does not make a mixed upload all-or-nothing. Saved successes and retained failures can coexist.

| State field | Values and interpretation |
| --- | --- |
| `amount_status` | `pending`: read outstanding; `ready`: valid amount; `manual`: blank amount needs entry. A valid manual edit resolves the amount even if category processing continues. |
| `utility_status` | `pending`: read outstanding; `pending_required`: pending with ambiguous utility-name evidence; `manual`: unresolved evidence needs a decision; `none`: no outstanding review; `confirmed`: administrator chose a category or explicitly chose none. |
| `utility_category` | `electricity`, `water`, or `null`. Status distinguishes an ordinary empty category from unresolved or deliberately cleared classification. |
| `amount_read_token` | Generation identifier checked by workers; changes invalidate obsolete reads. |
| `deleted_at` | Separates active and recycled vouchers. Permanent purge removes the database row. |

For category resolution details, use `VoucherUtilityCategory::resolve()` and the worker's conditional updates; do not treat all missing OCR output as proof of a utility bill.

## Nonfunctional acceptance

| Area | Acceptance condition | Verification boundary |
| --- | --- | --- |
| Privacy | Saved PDFs remain outside public storage; authenticated routes enforce shared-library access and administrator mutations. | HTTP/security tests plus deployment document-root inspection. |
| Data preservation | Rejected input and conflicting operations do not overwrite unrelated PDFs. Recovery failures preserve surviving bytes and surface an error. | File, replacement, recycle, and backup failure tests; isolated restore rehearsal. |
| Concurrency | Batch operations serialize session changes; saved-file mutations and backups coordinate locks; late jobs respect current state. | Queue/lock/concurrency tests, then bounded multi-process checks. |
| Usability | Staff can find and open documents; administrators can identify errors, retry incomplete transfers, and complete manual fields. | Feature tests, browser flows, and representative office-device checks. |
| Compatibility | Application PHP remains compatible with 8.2. Installed PHP package APIs match Laravel 12 and PHPUnit 11. | Version-matched tests and CI matrix; separately inspect CLI, web and worker binaries. |
| Performance | Pagination, queued extraction, upload limits, and bounded maintenance avoid unnecessary blocking. | These mechanisms do not establish an agreed response-time or concurrency target. Set workload and thresholds before a performance acceptance claim. |
| Operations | Backup completeness is distinguishable from an incomplete attempt; errors have useful private logs. | Backup tests and the existing deployment/recovery checklist. |

The handoff uses Laravel 12.74.0 and PHPUnit 11.5.57. Check installed versions with `composer show --direct` and frontend versions in the [npm lockfile](../package-lock.json). The web server, CLI and background worker can use different PHP installations.

## Decisions that remain open

| Decision | Current boundary | What the owner must establish |
| --- | --- | --- |
| Upload performance | The application enforces a 5,000,000,000-byte batch limit. A transfer at that limit is optional for this office release. | If a throughput target becomes necessary, agree on a representative folder size and a test window. |
| OCR quality | Local first-page rules and a synthetic fixture exist. No representative accuracy target is established here. | An authorized/de-identified sample set, amount/category correctness thresholds, and manual-review expectations. |
| Recovery objectives | The office operator handles backups manually on a separate drive. | If another team takes over, agree on ownership, retention and how much downtime and data loss the office can tolerate. |
| Audit/PDF retention | Recycle and purge exist; activity persists. | Office retention requirements and who may authorize permanent deletion. |
| Native runtimes and office access | Historical readiness documentation records pending infrastructure work. | Recheck current web/worker versions, host addressing, certificate trust, and maintenance authorization. |
| Browser/accessibility support | Browser suites and earlier device checks provide bounded evidence. | Supported devices/browsers and keyboard, focus, contrast, and PDF-reader acceptance. |

These are decision items, not invented defects or commitments to implement new features. See [release readiness](RELEASE_READINESS.md) and [office configuration](OFFICE_CONFIGURATION.md) for historical operational evidence.

## How to use this specification before the next change

1. Identify the user problem and the affected requirement IDs. Describe the current and intended behavior with an example.
2. Record permissions, validation, success, rejection, concurrency, and recovery expectations. Decide any ambiguity that changes user-visible behavior before coding it.
3. Identify the smallest set of routes, controllers, views/scripts, jobs, schema, and tests affected. Use existing structure and installed dependencies.
4. Map each new or changed acceptance criterion to a test or a stated manual/operational check. Use the TDD guide for behavior changes.
5. Implement one tested behavior at a time. If the requirement changes during implementation, update the specification and test expectation together.
6. Review the final change against every affected criterion and record actual verification outcomes. Keep operational acceptance separate from source-test results.

Use this compact change template in an issue, PR, or explicitly requested feature note:

```text
Change and affected requirement IDs:
User problem and example:
Current behavior:
Intended behavior:
Actors and permissions:
Acceptance criteria, including failures:
Data, file, concurrency, and recovery effects:
Out of scope:
Implementation areas:
Tests and operational checks:
Open decisions:
Actual verification results:
```

A change is ready when its behavior and failure expectations are unambiguous. It is done when the implementation satisfies those expectations, relevant checks pass, documentation matches, and remaining operational work is explicitly identified. More Markdown files alone do not establish SDD; the specification must guide the work. See [GitHub's spec-driven workflow](https://github.github.com/spec-kit/) for the general approach.

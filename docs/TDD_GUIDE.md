# Voucher Tracker TDD guide and test map

Use this guide when changing Voucher Tracker. The [system specification](SDD_SPECIFICATION.md) gives each behavior a requirement ID. The test map below points from those IDs to the code that verifies them.

TDD means **Test-Driven Development**: write a test for the next behavior, observe its expected failure, implement enough to pass, and refactor while keeping the relevant tests green. Existing passing tests demonstrate tested behavior; they do not establish the order in which the implementation and tests were written. This guide does not claim a historical Red–Green–Refactor cycle or a fresh passing suite. [TDD explanation](https://martinfowler.com/bliki/TestDrivenDevelopment.html)

The repository already contains PHPUnit unit/feature tests, JavaScript tests, browser tests, and Windows configuration checks. Use and extend them. No additional test framework or generated duplicate suite is necessary.

## The combined development cycle

```mermaid
flowchart LR
    A[Specify behavior and acceptance criteria] --> B[Choose one criterion]
    B --> C[Write a focused test]
    C --> D[Run and inspect expected failure]
    D --> E[Implement enough to pass]
    E --> F[Run the test and affected checks]
    F --> G[Refactor if useful and rerun]
    G --> H[Review against the specification]
    H --> B
```

SDD supplies the intended behavior. TDD supplies a repeatable way to implement it. A specification can include operational acceptance that requires human or deployment checks; those checks do not have to be forced into unit tests.

## Test environment and version rules

The published application uses Laravel 12.74.0 and PHPUnit 11.5.57. Keep PHP code compatible with the 8.2 baseline. Use `composer show --direct` to check versions after a dependency update. The PHP CLI, web server and queue worker can use different installations.

Use a disposable development checkout for test execution, as required by the existing [developer guide](DEVELOPER_GUIDE.md). Do not copy production credentials, the production database, or private office PDFs into fixtures.

The existing [phpunit.xml](../phpunit.xml) selects testing mode, SQLite `:memory:`, array sessions/cache, and an isolated configuration-cache path. [Tests\TestCase](../tests/TestCase.php) refuses cached/non-testing configuration, a non-memory default database, or a database URL before database-refresh traits can run. It assigns a disposable storage directory per test. Some integration tests deliberately select a temporary file database after that guard.

Leave these protections in place. An environment-guard failure is a setup problem, not the Red stage for a feature. Do not bypass it or clear the live office configuration cache. Never prepare a test by resetting the office database or regenerating its key.

Laravel distinguishes framework-free unit tests from application feature tests and supports focused execution through Artisan/PHPUnit. Match the installed version's [testing documentation](https://laravel.com/docs/12.x/testing).

## Selecting the test layer

| Layer | Use it to prove | Existing examples |
| --- | --- | --- |
| PHPUnit unit | Deterministic parsing/extraction logic without booting the application. | `tests/Unit/VoucherAmountExtractorTest.php`, `FreshSetupGuardTest.php`. |
| Laravel feature | HTTP authorization, validation, database/file effects, queues, recovery, and application wiring. | `tests/Feature/VoucherDuplicateRulesTest.php`, `UtilityVoucherCategoryTest.php`. |
| JavaScript test | Form behavior, retry accounting, polling, and preservation of user input. | `tests/voucher-forms.test.mjs`, `tests/voucher-amounts.test.mjs`. |
| Browser test | Navigation, actual DOM interaction, viewport behavior, PDF interaction, and role-appropriate controls. | `tests/Browser/access.test.js`, `voucher-workspace.test.js`, `tests/browser-flows.mjs`. |
| Configuration/concurrency integration | Windows configuration rendering, file locks, separate requests/processes, and native integrations. | `tests/office-runtime.test.ps1`, `tests/parallel-requests.mjs`, file-lock tests. |
| Operational acceptance | Actual device access, native OCR performance, full-size transfer, and disaster recovery. | Existing setup/readiness/recovery procedures; these need their own recorded execution. |

Start with a feature test for behavior reachable through a request. Use unit tests for detailed pure-logic cases. A browser test should cover a real interaction risk; it need not duplicate every server-side validation permutation.

## Requirement to test map

Paths in the table are relative to `tests/Feature/` unless another directory is shown. The map identifies relevant existing tests, not a coverage percentage. Inspect assertions and run the affected tests before claiming a requirement passes.

| SDD group | Existing test files | Critical observable outcomes |
| --- | --- | --- |
| AUTH | `AuthenticationTest.php`, `PasswordSessionSecurityTest.php`, `StagedUploadCleanupTest.php` | Session established/revoked; mandatory change enforced; invalid change preserves credentials; logout survives cleanup failure. |
| ACCESS | `StaffAccessTest.php`, `AccountManagementTest.php`, `AccountSessionConfigurationTest.php` | Forbidden mutation changes nothing; intended account changes persist; session revocation targets the correct account; historical uploads survive. |
| LIB | `VoucherLibraryUsabilityTest.php`, `VoucherDuplicateRulesTest.php`, `MissingAmountBellTest.php`, `MissingVoucherAmountTest.php`, `SecurityAuditTest.php`, `tests/Browser/voucher-workspace.test.js` | Shared results and permissions, payee counts and exact filtering, Check/ADA ordering, pagination, keyboard and touch navigation, opening PDFs and returning to the selected row. |
| UP | `VoucherUploadTest.php`, `UploadSecurityTest.php`, `UploadAccountingTest.php` | Correct staging/counts; rejected files do not bypass limits; repeated parts do not duplicate work; incomplete transfers retain recoverable staging. |
| REVIEW | `VoucherReviewSafetyTest.php`, `StagedPdfPreviewTest.php`, `StagedUploadCleanupTest.php`, `MissingVoucherAmountTest.php` | Correct session ownership; invalid payload preserves staging; successful rows save; rejected rows remain; stale tabs cannot affect a new batch. |
| PAIR | `VoucherDuplicateRulesTest.php`, `VoucherRecycleBinTest.php` | Global case-insensitive pair protection; individual repeated numbers allowed; recycled pair still reserved; database constraint protects races. |
| REPLACE | `VoucherReplacementTest.php`, `VoucherReplacementLockTest.php` | Only consenting unchanged targets replaced; unrelated bytes retained; failed update recovers original; late reads cannot populate replacement. |
| AMOUNT | `PdfAmountReaderTest.php`, `VoucherAmountQueueTest.php`, `SavedVoucherAmountTest.php`, `SavedAmountWorkflowTest.php`, `VoucherAmountRetryTest.php`, `MissingVoucherAmountTest.php`, `MissingAmountBellTest.php`; `tests/Unit/VoucherAmountExtractorTest.php` | Exact decimal results or manual fallback; correct queued work; manual values preserved; obsolete token rejected; reminder state correct. |
| CATEGORY | `UtilityVoucherCategoryTest.php`, `CategorizeExistingVouchersTest.php`, `VoucherReplacementTest.php`, `VoucherRecycleBinTest.php` | Supported category or deliberate null; ambiguity needs review; filename priority; manual decision survives workers/replacement; bounded preview does not mutate. |
| FILE | `VoucherPdfRangeTest.php`, `VoucherUploadTest.php`, `VoucherFileConcurrencyTest.php`, `VoucherMoveRecoveryTest.php` | Correct bytes/range responses; metadata/path updated together; collisions rejected; recovery preserves surviving bytes and reports uncertainty. |
| RECYCLE | `VoucherRecycleBinTest.php`, `VoucherUploadTest.php` | Soft deletion retains bytes; restored files reappear; missing bytes block restore; purge/audit transaction failure rolls back. |
| AUDIT | `ActivityHistoryTest.php`, `SecurityAuditTest.php`, `SecurityHeadersTest.php` | Correct actor/action; no secrets; no successful audit for rolled-back work; private response headers; meaningful correlation IDs. |
| BACKUP | `BackupVouchersTest.php`, `DatabaseSeederSecurityTest.php`, `TestEnvironmentSafetyTest.php`; `tests/Unit/FreshSetupGuardTest.php` | Verified recoverable snapshot; no completed artifact on failure; existing installations/accounts preserved; test setup fails closed. |
| Browser behavior across groups | `tests/voucher-forms.test.mjs`, `tests/voucher-amounts.test.mjs`, `tests/Browser/` | Form retry, rename feedback, editable input, review submission, workspace navigation, and staff/admin differences. |

## Writing one useful test

Express one behavior in the name, arrange only the necessary data, perform the action, and assert the result and affected side effects. For a rejected write, assert that protected data/files remain unchanged. A redirect or 200 response alone does not prove a successful save.

Follow nearby conventions: application tests extend `Tests\TestCase`, use descriptive `test_...` methods, and commonly use `RefreshDatabase`. The existing suite uses PHPUnit attributes such as `#[TestWith(...)]` for related cases. The PHPUnit 11 manual documents these [test and assertion conventions](https://docs.phpunit.de/en/11.5/writing-tests-for-phpunit.html).

| Subject | Assertions to consider |
| --- | --- |
| Browser request | Named response assertions such as `assertRedirect`, `assertForbidden`, `assertNotFound`, and the expected validation error. |
| Persisted change | Database assertion plus refreshed model fields with known values. |
| Files | Expected path exists, unexpected path absent, and exact bytes/hash preserved where data loss is the risk. |
| Queue | Correct job/payload/queue, no unwanted dispatch, and worker outcomes in separate applicable cases. |
| Audit | Correct event/actor and permitted before/after values; no successful-change entry on rollback. |
| Concurrency | Final observable state after the competing action, rather than merely checking that a lock method was called. |

Use the response methods supported by [Laravel 12 HTTP tests](https://laravel.com/docs/12.x/http-tests). Native feature tests normally disable CSRF checking, so a passing POST feature test alone does not prove the browser's CSRF behavior.

Use `User::factory()->administrator()->create()` or the existing staff factory when applicable. The repository has no `VoucherFactory`; reuse the local voucher/year setup pattern rather than calling an invented factory. Keep production vouchers out of tests.

Use private storage fakes for file effects and the real isolated database for constraints/transactions. Mock the native OCR boundary when the test concerns workflow rather than installed OCR executables. Do not mock away the duplicate rule or mutation being tested. Tests of actual queue execution need a configured disposable database queue; a fake dispatch only proves dispatch intent.

Control time and external work where they affect results. Prefer a deterministic boundary case to sleeps. Amount expectations should be known decimal strings such as `'5250.00'`; do not calculate the expected amount by calling the same extractor under test.

## The Red Green Refactor procedure

1. **Select one acceptance criterion.** State the input, actor, action, and expected visible/persisted result. Identify the failure cases that could lose files or weaken access.
2. **Inspect adjacent tests and implementation.** Determine whether a test already covers the requirement. Reuse that test when reproducing a regression; do not add a duplicate just to increase the count.
3. **Write the smallest missing test.** Run only that method or file. Confirm its failure concerns the intended missing behavior. Syntax errors, a bad fixture, missing dependencies, or a different feature's failure do not satisfy Red.
4. **Implement enough behavior to pass.** Preserve the specification, access rules, side effects, and recovery semantics. Do not weaken the assertion to accommodate an incorrect implementation.
5. **Run the test again.** Record the actual result. Run the related tests from the map where the change has effects beyond that one case.
6. **Refactor only where useful.** Improve naming/structure or remove duplication while preserving behavior. Run the affected tests after each meaningful refactor; keeping code unchanged is valid if no refactor helps.
7. **Review the complete change.** Check the criterion, related failure cases, diffs, and actual results. Run applicable formatting/build/browser checks. Record outstanding operational acceptance separately.

If the new test passes immediately, investigate whether the behavior already exists or the test fails to exercise it. A useful new test for existing behavior is characterization/regression coverage. Do not break working production code to manufacture a historical TDD claim.

For an actual bug, capture the failing behavior before the fix and rerun the same test after the fix. For a new requirement, the failing assertion should describe that new requirement. Keep the red-to-green evidence in the work record; separate failing commits are not mandatory, and the main branch should remain green.

## Worked example one Duplicate pair in an upload

Specification: `PAIR-03` says that the first valid occurrence can save and a second occurrence must remain in review. The existing method is `test_repeated_pair_in_one_batch_keeps_the_second_pdf_in_review` in [VoucherDuplicateRulesTest](../tests/Feature/VoucherDuplicateRulesTest.php).

Its observable scenario is:

```text
Given an administrator, an empty library, and two staged PDFs
And both carry DV 123456
And their Check/ADA values are ADA-123 and ada-123
When the administrator finalizes the batch
Then exactly one voucher is stored
And the response returns to review with saved_count 1
And the error identifies the repeated pair and incoming file
And the second file remains staged and physically present
```

Read the existing test and its private setup/save helpers, then run it in a disposable checkout:

```powershell
php vendor/bin/phpunit tests/Feature/VoucherDuplicateRulesTest.php --filter=test_repeated_pair_in_one_batch_keeps_the_second_pdf_in_review
```

For a real regression against this rule, Red would be the observed wrong database count, missing retained staging, or incorrect outcome. Green is the same scenario passing after the fix. Refactor would preserve both the per-batch check and the global database constraint. Also run the duplicate and replacement/recycle tests if the fix changes those shared paths.

This is a walkthrough of an existing test, not evidence that it currently fails or was originally developed test-first.

## Worked example two Manual input wins over OCR

Specification: `AMOUNT-03` protects an administrator's manual value from a background result. See `test_manual_amount_entered_during_processing_is_preserved` in [SavedVoucherAmountTest](../tests/Feature/SavedVoucherAmountTest.php).

```text
Given a saved voucher with a pending amount read
When an administrator enters a valid amount while the reader is running
And the reader returns a different amount
Then the saved amount remains the administrator's value
And the read must not record an OCR update that did not happen
```

```powershell
php vendor/bin/phpunit tests/Feature/SavedVoucherAmountTest.php --filter=test_manual_amount_entered_during_processing_is_preserved
php vendor/bin/phpunit tests/Feature/ActivityHistoryTest.php --filter=test_ocr_does_not_audit_an_amount_overridden_during_reading
```

A useful test arranges the competing manual update at the reader boundary and asserts the final value. An assertion that only checks whether the job finished would miss the defect. The worker's conditional state/token update is an implementation detail; the acceptance criterion is preservation of the user's decision.

The category counterpart is `CATEGORY-04`, covered by `test_manual_clear_wins_if_ocr_finishes_after_the_record_was_loaded` in [UtilityVoucherCategoryTest](../tests/Feature/UtilityVoucherCategoryTest.php). A deliberately empty category must remain empty and confirmed.

## Failure and boundary cases to select

Select cases affected by a real change. Do not reproduce this whole table in every test file.

| Area | Important distinctions |
| --- | --- |
| Roles | Guest, staff, administrator, temporary-password account, stale/demoted administrator. Shared staff viewing is allowed; uploader-only access is not the contract. |
| Identity | Same pair; different letter case; same Check/ADA with another DV; same DV with another Check/ADA; another year/month/type; recycled pair. |
| Amounts | Null allowed at finalization; positive lower values; zero/negative rejected; excess precision; upper bound; invalid later correction preserves prior amount. |
| Transfer | File at/over 500 MiB; batch at/over 5 decimal GB; rejected-file accounting; repeated part; missing part; stale batch; malformed nested input. |
| Metadata | Invalid number formats; leading zeroes; empty/oversized payee; safe unstructured filename; traversal/reserved name; conflicting rename. |
| Workers | Pending versus resolved; stale token; manual edit before/during result; missing PDF; exception/timeout; deleted/replaced voucher; queue dispatch failure. |
| Categories | Electricity, water, ordinary non-utility, ambiguous utility, filename priority, explicit empty choice, late worker, replacement preserving confirmed choice. |
| Recovery | Database commit failure, post-commit exception, unreadable commit outcome, failed compensating move, lock contention, incomplete backup, missing restore file. |
| Browser | Failed retry, large review packing, validation on another review page, typed/cleared amount, back navigation, changed DV in confirmation text. |

Uploaded-file fakes can simulate size for validation tests. Such tests do not transfer 500 MiB or prove that a real 5 GB upload succeeds. Keep resource-intensive throughput checks separate.

## Commands and when to run them

From the disposable checkout, confirm versions and inspect existing commands before generating files:

```powershell
composer show --direct
php --version
php artisan route:list --except-vendor --no-interaction
php artisan make:test --help --no-interaction
```

When a genuinely new test class is needed, generate it with Artisan. `VoucherBehaviorTest` below is a placeholder name to replace with the actual behavior; do not create an empty template as a deliverable:

```powershell
php artisan make:test VoucherBehaviorTest --phpunit --no-interaction
```

Use `--unit` only for a test that does not need the application. Follow the surrounding application's test naming and setup conventions. Keep tests under the existing directories.

Run the narrow test first, then affected groups. These are examples of existing checks:

```powershell
php vendor/bin/phpunit tests/Feature/VoucherDuplicateRulesTest.php
php vendor/bin/phpunit tests/Feature/UtilityVoucherCategoryTest.php
php vendor/bin/phpunit tests/Feature/VoucherMoveRecoveryTest.php
node --test tests/voucher-forms.test.mjs tests/voucher-amounts.test.mjs
```

If PHP changed, run the required formatter using the Windows-compatible invocation:

```powershell
php vendor/bin/pint --dirty --format agent
```

If frontend sources changed, run `npm run build`. Run the broader PHPUnit suite when preparing a release or when shared infrastructure changes justify it:

```powershell
php vendor/bin/phpunit --colors=never
```

Record skips, errors, and failures as well as passes. The optional native OCR test skips without `VOUCHER_OCR_SAMPLE`. To exercise the supplied synthetic scan, after confirming native tools are available:

```powershell
$env:VOUCHER_OCR_SAMPLE = (Resolve-Path 'tests/Fixtures/amount-5250-scan.pdf').Path
php vendor/bin/phpunit tests/Feature/VoucherUploadTest.php --filter=test_scanned_sample_amount_is_detected_reviewed_and_saved
Remove-Item Env:VOUCHER_OCR_SAMPLE
```

Run that optional command in a fresh development terminal; the final line removes the setting created for the example. It does not verify other PDF layouts, later pages, or deployment worker configuration.

For the desktop and mobile Playwright suites, follow the fixture preparation and seed commands in the [test workflow](../.github/workflows/tests.yml). Run them in a disposable checkout with `BASE_URL` unset. The [Playwright configuration](../playwright.config.js) checks the fixture directory and its cached configuration before starting the local web server. Setting `BASE_URL` selects an HTTPS preview and skips the fixture sign-in and workspace tests.

GitHub Actions runs the PHP suite on PHP 8.2, 8.3, 8.4 and 8.5. The PHP 8.5 job also runs the JavaScript tests, Chromium desktop and mobile browser tests, and Composer and npm audits. A Windows job checks the office runtime, Tailscale HTTPS and backup configuration. The secret scan runs in a separate workflow.

## Remaining coverage and evidence work

The repository has substantial tests for business rules, negative paths, and recovery. The following targeted items would strengthen the requirement map. These are documentation-review findings, not confirmed application defects.

| Item | What to establish | Suggested scope |
| --- | --- | --- |
| Year creation boundaries | Explicit success at 2000/2200, rejection outside those bounds, duplicate/noninteger rejection, unchanged data on failure. The inspected tests show staff authorization and year browsing; a dedicated boundary matrix was not identified. | A feature test around `years.store`, using existing year/user setup. |
| Combined review filter | `needs_review=1` returns the union of missing amounts and missing categories, excludes completed/pending-only items, and does not duplicate records matching both. The existing browser flow exercises the review link; a dedicated server-side union/exclusion matrix was not identified. | Extend the relevant library/reminder feature tests. |
| Full traceability | Each changed acceptance criterion links to a specific method or an explicit manual check. File-level mapping alone is not exhaustive coverage proof. | Keep mappings in the change record; fill omissions only where distinct behavior needs coverage. |
| Native OCR acceptance | Representative amount/category accuracy with authorized examples, plus actual web/worker runtime compatibility. | Separate native integration/device work; mocks cannot establish parser accuracy. |
| Upload performance | Record elapsed time and responsiveness for an agreed office workload if a performance question arises. | Schedule the test with the office operator. The 5 GB limit is a validation boundary. |
| TDD process evidence | Actual expected failure followed by a pass for the same behavior before/after implementation. Existing source does not prove chronology. | Capture this during the next real behavior change or bug fix. |

Adding tests for currently correct year boundaries or filters is useful coverage work; those tests may pass immediately. Describe them honestly as coverage additions. Practice TDD on the next actual behavior change or reproduced defect, without inventing unnecessary product features.

## Change evidence and completion checklist

Use an issue or PR record rather than adding a document for every small change:

```text
Requirement IDs and behavior:
Test file and method:
Red command, timestamp, and relevant expected failure:
Implementation changed:
Green command and actual result:
Refactoring performed, or none needed:
Related regression checks and results:
Formatting/build/browser checks that apply:
Skipped or blocked checks and their impact:
Operational acceptance still outstanding:
```

Before calling a behavior complete, verify that the test exercises the intended action, uses independent expected values, and checks persisted/file effects where applicable. Confirm that invalid or forbidden requests preserve protected state, related regression tests pass, and the specification matches the final behavior. If tests or operational checks have not run, state that instead of inferring success.

## Using AI while retaining ownership

AI can help turn a requirement into scenarios, draft a test, interpret a failure, and propose implementation. You remain responsible for whether the scenario represents the office's requirement and whether the test proves it. Read the diff, understand the assertion, and inspect the command output.

For a future authorized change, an instruction such as this keeps the work concrete:

```text
Use docs/SDD_SPECIFICATION.md and docs/TDD_GUIDE.md for this change.
Identify the affected requirement IDs and existing tests.
State the intended behavior and failure cases before implementation.
Write or reuse a focused test and run it before changing behavior.
Inspect the actual failure; do not treat setup errors as Red.
Implement the smallest change that satisfies the requirement.
Run the same test, then relevant regression checks; refactor if useful.
Preserve permissions, manual decisions, duplicate rules, and PDF recovery.
Report actual results, skips, and remaining operational checks.
Do not change dependencies or live office data as part of this change.
```

You can demonstrate SDD by explaining how requirements guided a change and how acceptance was checked. You can demonstrate TDD by showing the expected failing test, the implementation that made it pass, and the subsequent review/refactoring. These documents provide the project-specific starting point; consistent use supplies the evidence.

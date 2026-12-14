# PPA Voucher Tracker

PPA Voucher Tracker is a shared office PDF library built with Laravel 12, Blade, Vite and SQLite. Staff can search by DV number, Check/ADA number or payee, browse years and open PDFs. Administrators also manage uploads, accounts, corrections and the recycle bin. Local OCR reads amounts and helps identify water and electricity vouchers. Administrators can resolve uncertain results from the review reminders.

The office runs the application on a Windows PC. Staff can sign in through office HTTPS or private Tailscale HTTPS. Both addresses use the same application and voucher records.

## Fresh development installation

Start in a fresh clone with Composer, a compatible PHP CLI and Node.js 24 with npm. Composer models PHP 8.2.12 and the application requires PHP `^8.2`. Install from the committed lockfiles. When working on the office host, verify the web server and queue worker runtimes separately. [Setup and runtime details](docs/SETUP_AND_DEPLOYMENT.md)

```powershell
composer run setup
php artisan db:seed --no-interaction
```

Run these commands only for a new disposable installation. Setup refuses an existing `.env`, cached configuration, populated SQLite database, or inherited key/environment/database/storage/cache settings before installing dependencies or generating a key. Keep the generated application key and private database safe. Never replace a live `.env`, recreate its database, or regenerate its key as an update procedure. The bootstrap seeder generates a one-time temporary administrator password only when no accounts exist; change it at first sign-in. Treat its console output as a credential. It skips existing installations without changing accounts.

```powershell
composer run dev
```

The development command starts the Laravel server, the database `voucher-ocr` worker, and Vite together. Both web servers bind to `127.0.0.1`; stop them with Ctrl+C. Missing native OCR tools leave amounts available for manual entry. The Vite hot-server CSP exception is restricted to the local environment. Production uses `npm run build` and must not retain a stale `public/hot` file. Uploaded PDFs belong on the private local disk, never under `public/`.

## Tests and security checks

Run tests in a disposable checkout. To use Pint, run `composer --working-dir=.github/tools/pint install` once with a PHP 8.3 or newer CLI. This installs the formatter at `vendor/bin/pint`. The application still supports PHP 8.2. PHPUnit and browser fixtures isolate their records/storage; do not substitute production credentials or PDFs.

```powershell
$env:VOUCHER_OCR_SAMPLE=(Resolve-Path tests/Fixtures/amount-5250-scan.pdf).Path
php vendor/bin/phpunit --colors=never
php vendor/bin/pint --dirty --format agent
node --test tests/voucher-forms.test.mjs tests/voucher-amounts.test.mjs
npm run build
composer audit --locked --format=json
npm audit --json
```

The optional OCR integration requires native PDF/OCR tools. Windows Edge browser tests use `node --test tests/browser-flows.mjs`; configure `BROWSER_TEST_PHP` and `BROWSER_TEST_EDGE` for the installed binaries. Windows configuration checks are in `tests/office-https.test.ps1`, `tests/tailscale-https.test.ps1`, and `tests/office-backup-security.test.ps1`. They test disposable configuration/fixtures rather than provision the live network. See setup documentation for details, parallel-request tests and the separate resource-intensive folder test.

## Office operation and documentation

Existing office task/startup/backup scripts are operating tools, not fresh-install defaults. Review their effective paths, account, network, ACL and TLS configuration before running an elevated setup. Updating application packages does not update Apache, PHP, OpenSSL or native OCR parsers. The security review identified an older native web stack that requires a separately staged maintenance upgrade.

- [Security audit and remaining decisions](docs/SECURITY_AUDIT.md)
- [Security policy and incident handling](SECURITY.md)
- [Architecture and trust boundaries](docs/ARCHITECTURE.md)
- [Office readiness checks and device-test history](docs/RELEASE_READINESS.md)
- [Dependency inventory and advisory checks](docs/DEPENDENCIES.md)
- [Setup, private deployment, backups and recovery](docs/SETUP_AND_DEPLOYMENT.md)
- [Developer handoff, business rules and test selection](docs/DEVELOPER_GUIDE.md)
- [Project specification and SDD workflow](docs/SDD_SPECIFICATION.md)
- [TDD guide, worked examples and requirement-to-test map](docs/TDD_GUIDE.md)
- [Office configuration and machine portability catalog](docs/OFFICE_CONFIGURATION.md)
- [Change history](CHANGELOG.md)

Keep credentials, certificate keys, databases, voucher PDFs, backups, runtime logs and screenshots of office records out of Git. Use synthetic test data in examples and pull requests. [Security reporting](SECURITY.md)

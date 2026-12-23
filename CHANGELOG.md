# Changelog

## 3.0.1

**Beta**, with the same limits as 3.0.0: tested against a local Supabase, never against a hosted project or a domain on the real internet, and no independent security review.

To upgrade from 3.0.0, deploy the function `scan-worker` and `health` again. The database does not change.

### Fixed

- **A domain with very many web servers could not be scanned.** Supabase stops a worker after 2 seconds of processor time. In a test with 2,000 servers, that happened in every one of the three tries, so the scan failed without a result after about 2,900 requests. Now the worker stops in time and saves what it has: all 2,000 names, about 1,000 of them with a web check, and a note that the scan is incomplete.
- If a worker is stopped anyway, the next try checks at most 200 web servers, so that it does not end the same way.
- The documents said that one address gets at most 400 requests in a scan. That is the limit for each try, and a scan whose worker is stopped has up to three.

## 3.0.0

**Beta.** Tested against a local Supabase and never against a hosted project or a domain on the real internet. There has been no independent security review. The open points are in [docs/READINESS.md](docs/READINESS.md).

The files: `cybereye-site` is the website, ready for `docker compose up --build`. `cybereye-server` is the database and the functions, with the documents. The `.cdx.json` file and `deno.lock` list the packages in each. `SHA256SUMS` has the checksums. To check where a file comes from: `gh attestation verify FILE --repo Mrutyunjaya98Gouda/CyberEye`

### Upgrading from 2.x

- Users must prove that they control a domain before they can scan it. Old scans stay readable.
- The function `subdomain-scan` is replaced by `scan-worker`, and there are three new ones. Follow "Upgrade" in [docs/OPERATIONS.md](docs/OPERATIONS.md), and delete the old function.
- The container listens on port 8080 instead of 80, and reads its settings when it starts instead of when it is built.
- Scans older than 90 days are deleted from the first minute. Users can choose 1 to 365 days, so tell them before you upgrade.
- Passwords need at least 12 characters, and new accounts must confirm their address.

### Added

- Proof of control through a DNS record, checked again before every scan.
- A queue in the database. A scan survives a stopped worker and is tried three times.
- Limits: three waiting scans for each user, and ten scans an hour for each user and each domain.
- Data retention, account deletion and usage records.
- Changing a password, which needs the old one, and a way back in after forgetting it.
- A status page and a health address.
- Takeover checks for about 65 services instead of 10, for aliases that lead to nothing, and for domains that are not registered. Each finding shows its evidence.
- Cert Spotter as a second certificate log.
- A strict content security policy with Trusted Types, and accessibility checks in the tests.
- End-to-end tests with a real browser, a local Supabase and Supabase's own runtime.
- A benchmark against nuclei and baddns.
- The domain itself is checked, and not only the names below it. A certificate for `*.dev.example.com` also leads to `dev.example.com`.
- International names can be typed as they are written, such as `bücher.example`.
- An incomplete scan says so on the page and in every report.

### Changed

- React 19, Tailwind 4, and 30 unused components removed.
- Redirects are followed only inside the scanned domain.
- One build of the website works for every Supabase project.

### Fixed

- A scan sends at most 400 requests to one address. Before, redirects or a DNS answer that changed could aim thousands at one.
- Names with thousands of addresses could fill the database.
- A wildcard record that gives another address each time turned every guessed name into a finding.
- A scan that ended while the page was loading was not shown.
- The PDF report left out takeover risks after the tenth, and reports followed the filter on the page without saying so. The overall rating in it had no basis and is gone.
- A character that Postgres cannot store, sent by a scanned server, could cost the whole result.
- One broken international name in a certificate could end a whole scan.
- The graph started more and more timers while it was open.
- Text in the brand colour was too dark to read.

## 2.1.0

Not released as a tag. Fixed the access rules that let anyone read and change every scan, removed invented results, and removed passwords that were stored in the browser.

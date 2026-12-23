# Changelog

## 3.0.0 (not released)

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

### Changed

- React 19, Tailwind 4, and 30 unused components removed.
- Redirects are followed only inside the scanned domain.
- One build of the website works for every Supabase project.

### Fixed

- A character that Postgres cannot store, sent by a scanned server, could cost the whole result.
- One broken international name in a certificate could end a whole scan.
- The graph started more and more timers while it was open.
- Text in the brand colour was too dark to read.

## 2.1.0

Not released as a tag. Fixed the access rules that let anyone read and change every scan, removed invented results, and removed passwords that were stored in the browser.

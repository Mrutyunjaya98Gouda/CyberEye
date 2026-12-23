# Contributing

Open an issue before you write a larger change. Report security faults as described in [SECURITY.md](SECURITY.md).

## Tests

One command installs everything, builds and runs all tests. It needs Docker, `openssl` and `psql`, and `npx playwright install chromium` once.

```bash
npm run verify
```

| Command                                    | What it tests                                                                               | Needs                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `npm test`                                 | User interface                                                                              | Node.js                                    |
| `npm run test:functions`                   | Scanner and request handling, with fuzzing and a floor of 85% branch coverage for each file | `npm ci --prefix tools`                    |
| `npm run test:database`                    | Access rules, queue, upgrade, rollback, backup                                              | A PostgreSQL server in the `PG*` variables |
| `supabase/tests/full_disk.sh`              | A full disk while results are saved                                                         | Docker                                     |
| `e2e/stack.sh up`, then `npm run test:e2e` | Everything together in a browser, with attacks, failures and load                           | Docker, `psql`                             |

Tests must never contact the internet. The end-to-end tests use an internal Docker network with made-up domains.

## Layout

```
src/                           React app
supabase/migrations/           Tables, access rules, queue
supabase/functions/_shared/    Scanner: proof, addresses, DNS and HTTP, rules
supabase/functions/*/          Request handlers
supabase/functions/tests/      Tests of both
supabase/tests/                Database tests
e2e/                           End-to-end tests and their lab
benchmark/                     Comparison with other tools
deploy/                        Configuration of the web container
scripts/                       Local start and release files
```

## Changes

- Never edit a migration that is on `master`. Add a new one.
- A promise in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) needs a test that attacks it.
- A takeover rule needs the alias of the service and the text of its page for unclaimed names.
- `git commit` runs Prettier and ESLint.

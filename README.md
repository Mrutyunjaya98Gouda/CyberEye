# CyberEye

CyberEye finds the public subdomains of a domain and checks what each one exposes. It is a React app with a Supabase backend.

**Scan only domains that you own or have written permission to test.** A scan sends DNS and web requests to the target. Unauthorised scanning may be illegal where you live.

## What it does

| Feature             | How it works                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Subdomain discovery | Certificate Transparency logs (crt.sh), a list of about 280 common names, and variations of nine base names                  |
| Wildcard DNS        | Detected first, so guessed names that match a wildcard are not reported                                                      |
| Web check           | One HTTPS request per name, or HTTP if HTTPS fails, following up to three redirects                                          |
| Technology hints    | Response headers and cookies                                                                                                 |
| Takeover risk       | Reported only if a CNAME points to a known service **and** that service says the name is unclaimed                           |
| Risk score          | A fixed formula in [`detection.ts`](supabase/functions/_shared/detection.ts). It sets a review order and is not a CVSS score |
| Reports             | Table, graph, JSON, CSV, Markdown, PDF, and comparison of two scans                                                          |
| AI suggestions      | Optional. Needs an OpenAI key on the server. Suggestions are guesses and are labelled that way                               |

It does **not** scan ports, contact IPv6 addresses, test for vulnerabilities, or run on a schedule.

If the backend is unavailable, the app shows an error. It never shows sample data. A scan that reaches its time limit is marked as incomplete.

## Security model

- Row level security limits every user to their own scans. Users cannot write results.
- The scan function checks the user's token, and then `claim_scan()` checks ownership, allows one running scan per user, and limits each user to 10 scans an hour.
- The function connects only to an address it has already checked. It refuses private and reserved addresses, and repeats the check at every redirect.
- The domain comes from the database, not from the request.

**Known limits:** CyberEye does not yet ask for proof that you own a domain. Anyone who can sign up can scan, so restrict sign-ups on a public deployment.

## Run it

You need Node.js 20.19 or later and a [Supabase](https://supabase.com) project.

```bash
npm ci
cp .env.example .env    # add your project URL and publishable key
npx supabase@3 login
npx supabase@3 link
npx supabase@3 db push --remote    # without --remote it changes only a local database
npx supabase@3 functions deploy subdomain-scan ai-predict
npm run dev             # http://localhost:8080
```

For AI suggestions: `npx supabase@3 secrets set OPENAI_API_KEY=...`

**Upgrading from 2.0?** Run `db push --remote` before you deploy the functions. Version 2.0 had two policies that let anyone read and change every scan, and this update removes them. It also stored passwords from its offline accounts in the browser as plain text. The app deletes them on its next start, but anyone who reused such a password should change it.

## Tests

```bash
npm test                  # user interface
npm run test:functions    # scan engine and request handling (needs Deno 2)
npm run test:database     # access rules on a real PostgreSQL server (uses PG* variables)
```

## Layout

```
src/                            React app
supabase/functions/_shared/     Scan engine: addresses, DNS and HTTP, detection
supabase/functions/*/           Request handlers
supabase/migrations/            Tables, access rules, quotas
supabase/tests/                 Access rule tests
```

## License

MIT

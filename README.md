# CyberEye

[![CI](https://github.com/Mrutyunjaya98Gouda/CyberEye/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Mrutyunjaya98Gouda/CyberEye/actions/workflows/ci.yml?query=branch%3Amaster)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Mrutyunjaya98Gouda/CyberEye/badge)](https://scorecard.dev/viewer/?uri=github.com/Mrutyunjaya98Gouda/CyberEye)

CyberEye finds the public subdomains of a domain **that you have proved to control**, checks what each one exposes, and shows the evidence for each takeover risk that it reports. It is a React app with a Supabase backend that you host yourself.

**Status: beta.** The latest version is [3.0.1](https://github.com/Mrutyunjaya98Gouda/CyberEye/releases/tag/v3.0.1). Do not use 3.0.0: it cannot scan a domain with very many web servers. The open points are in [docs/READINESS.md](docs/READINESS.md). There has been no independent security review.

![A finished scan of a test domain](docs/scan.png)

## Try it on your computer

You need Linux (or macOS, which is not tested), Docker, Node.js 20.19 or later, and `openssl`. No account is needed.

```bash
npm ci
npm ci --prefix tools
npm run local
npm run dev
```

Open <http://localhost:8080> and sign up. The confirmation mail does not leave your computer: read it at <http://127.0.0.1:54324>. Then add your domain, create the TXT record that CyberEye shows, and start a scan.

To run it for other people, follow [docs/OPERATIONS.md](docs/OPERATIONS.md).

## What it does

| Feature             | How it works                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Proof of control    | A TXT record at `_cybereye-challenge.<domain>` with a random token for each user. Two DNS services must agree. It is read again before every scan                                                            |
| Subdomain discovery | Certificate logs (crt.sh, or Cert Spotter if crt.sh fails), about 280 common names, and variations of nine names. The domain itself is checked too                                                           |
| Wildcard DNS        | Detected first with five questions, so guessed names that match a wildcard are not reported                                                                                                                  |
| Web check           | One HTTPS request per name, or HTTP if HTTPS fails. Redirects are followed only inside the domain, and one address gets at most 400 requests in one try                                                      |
| Takeover risk       | Reported only with evidence: the name leads to a known service **and** the reply is that service's page for unclaimed names, or the name leads to something that does not exist and that anyone may register |
| Queue               | Scans wait in the database. If a worker stops, another one starts the scan again                                                                                                                             |
| Your data           | Scans are deleted after 90 days, or after 1 to 365 days if you choose. You can delete your account and see your usage                                                                                        |
| Reports             | Table, graph, JSON, CSV, Markdown, PDF, HTML, and a comparison of two scans                                                                                                                                  |
| AI suggestions      | Optional, off without a key. Suggestions are guesses and are labelled that way                                                                                                                               |

The risk score is a fixed formula in [`detection.ts`](supabase/functions/_shared/detection.ts). It gives an order for reading and is not a CVSS score.

## How it fits together

```mermaid
flowchart LR
  user([Browser]) -->|static files| web[Web container<br>nginx]
  user -->|sign-in, own rows| api[(Supabase:<br>Auth, Postgres<br>with row level security)]
  user -->|add and verify a domain,<br>wake the worker| fn[Edge functions]
  cron[pg_cron<br>every minute] -->|wake the worker| fn
  api --- cron
  fn -->|claim a scan, keep the lease,<br>save the results at once| api
  fn -->|TXT, A, AAAA, CNAME| dns[Google and<br>Cloudflare DNS]
  fn -->|names| logs[Certificate logs,<br>web archive]
  fn -->|GET, public IPv4 only| target[The verified domain]
```

## Evidence

| Claim                                                                                                                                             | Where it is tested                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Nobody can scan a domain without proof of control, also not by calling the database directly                                                      | [`attacks.spec.ts`](e2e/attacks.spec.ts), [`access_rules.sql`](supabase/tests/access_rules.sql) |
| One address gets at most 400 requests in one try of a scan                                                                                        | [`scan_test.ts`](supabase/functions/tests/scan_test.ts)                                         |
| A scan survives a worker that is killed halfway                                                                                                   | [`failures.spec.ts`](e2e/failures.spec.ts)                                                      |
| No false alarm on 14 safe names, where nuclei had 9. The author wrote these names, and nuclei and baddns each find takeovers that CyberEye misses | [Benchmark](docs/COMPARISON.md)                                                                 |

The [threat model](docs/THREAT_MODEL.md) names the test for each promise. A hosted Supabase project and a domain on the real internet are [not tested yet](docs/READINESS.md).

## What it does not do

- It does not scan ports, contact IPv6 addresses, test for vulnerabilities or run on a schedule.
- It does not check thousands of web servers in one scan. Supabase gives a worker 2 seconds of processor time, which was enough for about 1,000 in our test. The names are all saved, and the scan says that it is incomplete.
- It does not find every subdomain. Tools with dozens of sources, such as subfinder and Amass, find more.
- It does not check NS or MX records for takeovers, or takeovers through a wildcard record. baddns does.
- A reported takeover risk is a sign and not a proof. CyberEye never tries to claim a name, and some services ask a new owner for proof.
- Its only log of actions is the usage list. There are no teams or roles.
- It does not protect against somebody who controls the DNS of your domain, because DNS is the proof.
- "Unknown" and "incomplete" mean what they say. CyberEye does not fill gaps with guesses or sample data.

[docs/COMPARISON.md](docs/COMPARISON.md) compares CyberEye with other tools, with measurements and with the points where they are stronger.

## Documents

|                                         |                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------- |
| [OPERATIONS.md](docs/OPERATIONS.md)     | Set-up, every setting, health, backup, upgrade, rollback, troubleshooting |
| [THREAT_MODEL.md](docs/THREAT_MODEL.md) | What is protected against whom, and the test for each promise             |
| [READINESS.md](docs/READINESS.md)       | The release gates, with the evidence for each                             |
| [COMPARISON.md](docs/COMPARISON.md)     | Other tools, and a benchmark that you can run                             |
| [DECISIONS.md](docs/DECISIONS.md)       | Why it is built this way                                                  |
| [SECURITY.md](SECURITY.md)              | How to report a fault                                                     |
| [CONTRIBUTING.md](CONTRIBUTING.md)      | Tests and layout                                                          |
| [CHANGELOG.md](CHANGELOG.md)            | Changes, and what to do when you upgrade                                  |

## License

[MIT](LICENSE)

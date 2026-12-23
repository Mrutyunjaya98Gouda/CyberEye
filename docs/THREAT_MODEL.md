# Threat model

Written for version 3.0.1. Nobody outside the project has reviewed it.

## What is protected

1. Other people's systems, which a scan must not reach.
2. The results, because they are a list of weak points.
3. Accounts and the keys of the installation.
4. The service itself, which one user must not block.

## Attackers

- **Visitor**: can reach the website and the public key, but has no account.
- **User**: has an account and calls the database and the functions directly, not only through the website.
- **Target**: controls the DNS and the web servers of a scanned domain, and with them every text that a scan reads.
- **Network**: can forge the answer of one DNS service.

## Promises and the attack on each

| Promise                                                                                             | Test                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nobody scans a domain without proof, also not by calling the database directly                      | [`attacks.spec.ts`](../e2e/attacks.spec.ts) "go around the proof", [`access_rules.sql`](../supabase/tests/access_rules.sql)                                                               |
| The proof of one user is worth nothing to another                                                   | the same two                                                                                                                                                                              |
| A withdrawn record stops the next scan before it contacts anything                                  | `attacks.spec.ts` "without its record"                                                                                                                                                    |
| One forged DNS answer, or an alias, is not a proof                                                  | [`proof_test.ts`](../supabase/functions/tests/proof_test.ts), `journey.spec.ts`                                                                                                           |
| Nobody can prove control of a shared domain such as `github.io`                                     | `proof_test.ts`, [`journey.spec.ts`](../e2e/journey.spec.ts)                                                                                                                              |
| Private and special addresses are never contacted, also not after a redirect or a change in DNS     | [`net_test.ts`](../supabase/functions/tests/net_test.ts), [`rules_test.ts`](../supabase/functions/tests/rules_test.ts)                                                                    |
| Redirects to another owner are not followed                                                         | `net_test.ts`, `journey.spec.ts` "only names of the domain"                                                                                                                               |
| One address gets at most 400 requests in one try of a scan, also after redirects or a change in DNS | [`scan_test.ts`](../supabase/functions/tests/scan_test.ts) "cannot aim a scan at one address"                                                                                             |
| Users read only their own rows, and nobody writes results                                           | `access_rules.sql`                                                                                                                                                                        |
| Text from a scanned site is never run as code or as a formula                                       | `journey.spec.ts` "hostile text", [`exports.test.tsx`](../src/test/exports.test.tsx)                                                                                                      |
| The browser refuses inline code, foreign servers and unsafe HTML                                    | `journey.spec.ts` fails for every violation of the policy                                                                                                                                 |
| A scanned domain cannot fill the memory or the database with endless answers                        | `net_test.ts` "very many addresses", [`sources_test.ts`](../supabase/functions/tests/sources_test.ts), `scan_test.ts` "limits text"                                                       |
| Broken input does not end a scan                                                                    | [`fuzz_test.ts`](../supabase/functions/tests/fuzz_test.ts)                                                                                                                                |
| A stranger cannot start the worker                                                                  | `attacks.spec.ts` "refuse strangers"                                                                                                                                                      |
| One user cannot fill the queue, and a new account does not reset the limit of a domain              | `attacks.spec.ts` "fill the queue", `access_rules.sql`                                                                                                                                    |
| A stolen session is not enough to delete an account or to change its password                       | [`handlers_test.ts`](../supabase/functions/tests/handlers_test.ts), [`password.spec.ts`](../e2e/password.spec.ts). It depends on the settings in step 6 of [OPERATIONS.md](OPERATIONS.md) |
| The website does not start with a secret key                                                        | `attacks.spec.ts` "web container"                                                                                                                                                         |
| A worker that lost its scan cannot save results                                                     | `access_rules.sql`, `handlers_test.ts`                                                                                                                                                    |

## What is not protected

- **Whoever controls the DNS of a domain can scan it.** That includes a former employee with access to the DNS. Remove the record to stop it.
- **Names inside the domain that point to other people's servers.** If `shop.example.com` leads to a hosting company, a scan sends it one or two ordinary web requests. That is what a visitor's browser does too, and takeover checks need it.
- **More tries.** A scan whose worker is stopped by the platform starts again, at most twice, and the count of 400 starts again too. These tries check at most 200 web servers.
- **A network with many addresses.** The limit of 400 requests is for each address. A scan has at most 2,000 names, and somebody who controls their DNS can point them at different addresses of one victim. The limit of 10 scans an hour applies.
- **The operator.** Whoever runs the Supabase project can read all results.
- **Supabase, Google, Cloudflare, crt.sh, Cert Spotter and the Internet Archive** learn which names are looked up. With an AI key, that service learns up to 100 names for each question.
- **Google and Cloudflare together.** If both give the same false answer, it counts as a proof.
- **Mass sign-ups.** Each account and each domain is limited, but many accounts with many domains can fill the five places. Turn sign-ups off or add a CAPTCHA in Supabase if that matters to you.
- **Session tokens in the browser** are in local storage, as is usual with Supabase. The content policy makes theft by injected code hard. It does not help against malware on the computer.

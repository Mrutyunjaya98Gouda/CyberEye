# Decisions

**Proof through DNS and not through a file or an address.** A file on a web server proves control of one name, and a scan touches all of them. A mail to an address at the domain proves only that somebody reads that mailbox. The record follows [draft-ietf-dnsop-domain-verification-techniques](https://datatracker.ietf.org/doc/draft-ietf-dnsop-domain-verification-techniques/): a label with an underscore, a random token, and a token for each user.

**The record must stay.** CyberEye reads it before every scan, not once. A domain that is sold can then no longer be scanned by its old owner, and removing one record stops everything. The price is a record that stays visible in DNS.

**A queue in Postgres and not a separate one.** The scan, its lease and its results are in one database, so saving the results and ending the scan is one transaction. A worker holds a scan for 60 seconds and extends that every 15. Each claim gets a new token, so a worker that was only slow cannot overwrite the work of its replacement.

**A scan that is interrupted starts again.** It does not go on from the middle. A scan takes at most two minutes, and stored half results would be another state to get wrong.

**The rules are in the database.** Limits and proof are checked by functions in Postgres and not by the website or the edge functions, because users can call the database directly.

**Own connections and not `fetch` for scanned sites.** `fetch` looks up the name again, and the second answer can be a private address. CyberEye connects to the address that it has checked.

**A takeover finding needs two signs.** The name must lead to the service, and the reply must be the service's page for unclaimed names. That gives up some findings, for example services without a known alias, for fewer false alarms. The numbers are in [COMPARISON.md](COMPARISON.md).

**The website reads its settings when it starts.** The same files work for every project, so a release can contain them.

**No exceptions in the content policy.** Two libraries add `<style>` elements. One is replaced by 30 lines of our own and the other gets its CSS from a file, instead of allowing inline styles for everything.

**Fewer guesses instead of false names.** Some wildcard records give another address each time. Then an address says nothing about whether a guessed name is real, so CyberEye leaves out guesses without an alias and says so. Names from certificates stay.

**A person starts a release.** The workflow makes a draft and no tag. GitHub makes the tag when the draft is published, so a failed run leaves nothing behind.

**Native lists.** The Radix select and scroll area write HTML as text, which Trusted Types refuses. The browser's own elements also work better with phones and screen readers.

# Comparison

Checked on 23 December 2026. CyberEye is a small tool for people who want to watch their own domains. The others in this list do much more in their own field.

## Takeover checks, measured

`benchmark/run.sh` runs three tools against the same 142 names in a Docker network without a way out: CyberEye 3.0.0, [nuclei](https://github.com/projectdiscovery/nuclei) 3.11.1 with its takeover templates 10.5.0, and [baddns](https://github.com/blacklanternsecurity/baddns) 2.5.0 with its CNAME module.

|                                          | CyberEye |   nuclei |   baddns |
| ---------------------------------------- | -------: | -------: | -------: |
| Takeovers from the rules of nuclei       | 62 of 72 | 71 of 72 | 35 of 72 |
| Takeovers from the rules of baddns       | 19 of 50 | 15 of 50 | 49 of 50 |
| Other takeovers                          |   6 of 6 |   3 of 6 |   3 of 6 |
| False alarms on safe names               |  0 of 14 |  9 of 14 |  0 of 14 |
| Web requests                             |      140 |     1074 |      534 |
| Web requests to names outside the domain |        0 |        2 |        0 |
| Seconds                                  |        2 |        9 |       34 |

Measured on a virtual machine with 4 threads of an Intel Xeon at 2.10 GHz and 16 GB of memory.

**How to read this**

- The first two rows come from the rule lists of the other two tools, one name for each rule. Each tool wins on its own list. **nuclei and baddns each know services that CyberEye does not.** Every miss is printed by the script.
- CyberEye took most of its page texts from nuclei's list, so its result there is no surprise. The row with baddns's rules is the better sign of what it misses: 31 of 50.
- The names in the last two groups were written by the author of CyberEye. They are cases that seemed likely, not a sample of the internet. A different choice gives other numbers.
- nuclei's false alarms are pages of the owner that contain the same text as a hosting service, such as "project not found" from an own API. Its templates do not ask where the name leads. That also has a good side: nuclei finds services behind names whose alias nobody has listed.
- baddns asks the registries whether a domain is free. It could not do that in the closed network, so its miss of the unregistered domain does not count against it.
- The table is from the newest run. The one before gave the same results in the first four rows. The number of requests of nuclei and the seconds change a little.
- The time is no fair race. nuclei checks each name against all of its templates, and baddns starts anew for each name.
- [subzy](https://github.com/PentestPad/subzy) is missing, because it loads its rules from the internet when it starts.

**What this supports:** on these cases CyberEye had no false alarms, like baddns and unlike nuclei, and found more of nuclei's list than baddns did. It does not support "finds more takeovers".

## Everything else

|                                         | CyberEye                        | [Detectify](https://docs.detectify.com/attack-surface-management/how-it-works) | [subfinder](https://pkg.go.dev/github.com/projectdiscovery/subfinder/v2) | nuclei                      | baddns                     |
| --------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------- | -------------------------- |
| Asks for proof of control               | yes                             | [yes](https://docs.detectify.com/getting-started/asset-verification)           | no                                                                       | no                          | no                         |
| Reads the proof again before every scan | yes                             | no, the record may be removed after the check                                  | -                                                                        | -                           | -                          |
| Sources for names                       | 2 certificate logs, a word list | certificate logs, DNS, a word list                                             | more than 50 source packages                                             | -                           | zone walking and transfers |
| Repeats by itself                       | **no**                          | takeover checks every 8 hours                                                  | no                                                                       | no                          | no                         |
| Tests for vulnerabilities               | **no**                          | yes                                                                            | no                                                                       | yes, thousands of templates | no                         |
| NS, MX and wildcard takeovers           | **no**                          | not stated                                                                     | -                                                                        | no                          | yes                        |
| Several users, each with their own data | yes                             | yes                                                                            | no                                                                       | no                          | no                         |
| Runs on your own server, open source    | yes                             | no                                                                             | yes                                                                      | yes                         | yes                        |

**Use something else if** you need the longest list of names (subfinder), vulnerability tests (nuclei), takeovers through name servers or mail records (baddns), or regular checks by a company that answers the phone (Detectify).

**CyberEye fits if** several people should be able to check domains, and none of them should be able to point it at a domain that is not theirs.

The claims about Detectify and subfinder come from the linked pages and were not tested.

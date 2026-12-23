# Security policy

## Report a fault

Use [Report a vulnerability](https://github.com/Mrutyunjaya98Gouda/CyberEye/security/advisories/new). If that page is not available, open an issue that says only that you want to report a fault, without any detail. Please do not describe the fault in public. Include the version, the steps, and what an attacker gains.

This is a small project without a team on call. There is no promised time for an answer and no reward.

## Versions

Only the newest version gets fixes.

## What counts

The promises in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) are the measure. Examples of faults: a scan of a domain without proof, a request to a private address or to a name outside the verified domain, and access to another user's data.

## Rules for testing

Test against your own installation. `e2e/stack.sh up` starts one that cannot reach the internet. Do not test installations of other people.

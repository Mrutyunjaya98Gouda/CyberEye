"""Builds the test cases from the rule lists of the other two tools.

usage: cases.py NUCLEI_TEMPLATES BADDNS_SIGNATURES OUTPUT

For each rule there is one name whose alias leads to the service and whose page holds
exactly the signs that the rule looks for. So each tool plays one half on its home ground.
The negative cases and a few positive ones are written by hand, below.
"""
import json
import pathlib
import re
import sys

import yaml

templates, signatures, output = map(pathlib.Path, sys.argv[1:])
cases, zone, pages = [], {}, {}
WEB = "11.77.0.10"


def case(group, label, records, page=None, takeover=True, note=""):
    name = f"{re.sub(r'[^a-z0-9]+', '-', f'{group}-{label}'.lower()).strip('-')[:60]}.bench.test"
    zone[name] = records
    if page:
        pages[name] = page
    cases.append({"name": name, "group": group, "takeover": takeover, "note": note})


def matchers_of(rule):
    """Status, header and body that satisfy the first request of a rule, or None."""
    status, headers, body = 404, {}, []
    for m in rule.get("matchers", []):
        if m.get("negative") or m["type"] == "dsl":
            text = " ".join(m.get("dsl", []))
            if "wasabis3" in text and not m.get("negative"):
                headers["Server"] = "WasabiS3/7"
            if "Unable to redirect" in text:
                body.append("Unable to redirect redirect.pizza")
            continue
        if m["type"] == "status":
            status = m["status"] if isinstance(m["status"], int) else m["status"][0]
        elif m["type"] == "word":
            words = m["words"] if m.get("condition") == "and" else m["words"][:1]
            if m.get("part") == "header":
                for word in words:
                    key, _, value = word.partition(": ")
                    if value:
                        headers[key] = value
                    elif "ghost.org" in word:
                        headers["Location"] = f"https://{word}/"
                    else:
                        headers["Content-Type"] = word
            elif m.get("part") == "content_type":
                headers["Content-Type"] = words[0]
            else:
                body += [str(w) for w in words]
        elif m["type"] == "regex":
            if m.get("part") != "body" and "page not found" in str(m):
                body.append("page not found")
            else:
                return None
    if status in (301, 302):
        headers.setdefault("Location", "/")
    return {"status": status, "headers": headers, "body": "\n".join(body)} if body or headers else None


# --- baddns: the signatures name the alias, the address or the missing name.
aliases = {}
for path in sorted(p for p in signatures.glob("*.yml") if not p.stem.startswith("negative_")):
    signature = yaml.safe_load(path.read_text())
    service = signature["service_name"]
    names = [c["value"] for c in signature["identifiers"].get("cnames") or [] if c.get("type") == "word"]
    if not names or signature["mode"] not in ("http", "dns_nxdomain"):
        print(f"left out: baddns {path.stem} ({signature['mode']}, needs more than an alias)")
        continue
    alias = "customer." + names[0].strip(".")
    aliases[re.sub(r"[^a-z0-9]", "", service.lower())] = alias
    if signature["mode"] == "dns_nxdomain":
        case("baddns", path.stem.removeprefix("baddns_"), [["CNAME", alias]])
        continue
    page = matchers_of(signature["matcher_rule"])
    if page is None:
        print(f"left out: baddns {path.stem} (no fixed text)")
        continue
    case("baddns", path.stem.removeprefix("baddns_"), [["CNAME", alias]], page)
    zone[alias] = [["A", WEB]]

# --- nuclei: the templates do not name the alias, so it comes from baddns, or from this list.
KNOWN = {
    "aws-bucket": "customer.s3.amazonaws.com",
    "github": "customer.github.io",
    "ghost": "customer.ghost.io",
    "framer": "sites.framer.app",
    "announcekit": "cname.announcekit.app",
    "bitbucket": "customer.bitbucket.io",
    "canny": "cname.canny.io",
    "hubspot": "customer.sites.hubspot.net",
    "kinsta": "customer.hosting.kinsta.cloud",
    "leadpages": "custom-proxy.leadpages.net",
    "pantheon": "live-customer.pantheonsite.io",
    "readme": "customer.readme.io",
    "smartjob": "customer.mysmartjobboard.com",
    "softr": "customer.softr.app",
    "worksites": "customer.worksites.net",
    "gitbook": "hosting.gitbook.io",
    "wasabi-bucket": "s3.wasabisys.com",
    "clever": "domain.par.clever-cloud.com",
    "redirect-pizza": "edge.redirect.pizza",
    "uptime": "statuspage.betteruptime.com",
    "gemfury": "customer.furyns.com",
    "hatenablog": "hatenablog.com",
    "jetbrains": "customer.myjetbrains.com",
    "short-io": "cname.short.io",
    "wix": "cdn1.wixdns.net",
}
for path in sorted([*templates.glob("http/takeovers/*.yaml")]):
    label = path.stem.removesuffix("-takeover")
    if label == "godaddy-parked-domain":
        continue  # A parked domain is not a takeover.
    template = yaml.safe_load(path.read_text())
    page = matchers_of(template["http"][0])
    if page is None:
        print(f"left out: nuclei {label} (no fixed text)")
        continue
    key = re.sub(r"[^a-z0-9]", "", label)
    alias = KNOWN.get(label) or next((a for k, a in aliases.items() if k.startswith(key)), f"customer.{label}.com")
    case("nuclei", label, [["CNAME", alias]], page)
    zone.setdefault(alias, [["A", WEB]])

# --- By hand: takeovers that both lists describe only in part.
GITHUB = {"status": 404, "headers": {}, "body": "<title>Site not found &middot; GitHub Pages</title> There isn't a GitHub Pages site here."}
zone["customer.github.io"] = [["A", WEB]]
zone["cdn.partner.test"] = [["CNAME", "customer.github.io"]]
case("more", "second-alias", [["CNAME", "cdn.partner.test"]], GITHUB, note="the alias of an alias leads to GitHub Pages")
case("more", "github-by-address", [["A", "185.199.108.153"]], GITHUB, note="GitHub Pages without an alias")
case("more", "azure-web-app", [["CNAME", "gone-shop.azurewebsites.net"]], note="the Azure name does not exist")
case("more", "azure-traffic-manager", [["CNAME", "gone-shop.trafficmanager.net"]], note="the Azure name does not exist")
case("more", "beanstalk", [["CNAME", "gone-shop.us-east-1.elasticbeanstalk.com"]], note="the name does not exist")
case("more", "lapsed-domain", [["CNAME", "www.lapsed-domain.test"]], note="the domain at the end is not registered")

# --- By hand: names that nobody can take over.
def safe(label, records, page=None, note=""):
    case("safe", label, records, page, False, note)

ok = lambda body, status=200: {"status": status, "headers": {}, "body": body}
safe("claimed-github", [["CNAME", "customer.github.io"]], ok("<h1>Our documentation</h1>"), "a GitHub Pages site in use")
safe("claimed-s3", [["CNAME", "customer.s3.amazonaws.com"]], ok("<h1>Files</h1>"), "a bucket in use")
safe("claimed-s3-denied", [["CNAME", "customer.s3.amazonaws.com"]], ok("<Code>AccessDenied</Code>", 403), "a private bucket in use")
safe("article-github", [["A", WEB]], ok("<h1>What does \"There isn't a GitHub Pages site here.\" mean?</h1>"), "an article that quotes the text")
safe("article-s3", [["A", WEB]], ok("<pre>The specified bucket does not exist BucketName</pre>"), "documentation that quotes the text")
safe("article-wordpress", [["A", WEB]], ok("Do you want to register shop.wordpress.com</em> doesn&#8217;t&nbsp;exist"), "documentation that quotes the text")
safe("own-git-server", [["A", WEB]], {"status": 404, "headers": {"Content-Type": "text/plain"}, "body": "Repository not found"}, "a git server of the owner")
safe("own-deploy-tool", [["A", WEB]], ok("project not found", 404), "an API of the owner")
safe("own-help-desk", [["A", WEB]], ok("We could not find what you're looking for."), "a help page of the owner")
safe("own-career-page", [["A", WEB]], ok("This account no longer active"), "a page of the owner")
safe("own-landing-page", [["A", WEB]], ok("The page you're looking for may have moved.", 404), "a not-found page of the owner")
safe("own-shop", [["A", WEB]], ok("Sorry, this page is no longer available.", 404), "a not-found page of the owner")
safe("own-missing-name", [["CNAME", "removed.bench.test"]], note="an alias to a removed name of the same owner")
safe("redirect-away", [["A", WEB]], {"status": 302, "headers": {"Location": "http://victim.test/"}, "body": ""}, "a redirect to another owner")

output.write_text(json.dumps({"cases": cases, "zone": zone, "pages": pages}, ensure_ascii=False, indent=1))
print(f"{len(cases)} cases, {sum(c['takeover'] for c in cases)} of them takeovers")

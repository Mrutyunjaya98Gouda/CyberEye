// Everything outside CyberEye that a scan talks to, in one container without a
// way to the internet: two DNS-over-HTTPS services, the certificate log, the web
// archive and the web servers of the test domains.
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const WEB = "11.77.0.10";
const DEAD = "11.77.0.99";
const CODE = { A: 1, CNAME: 5, TXT: 16, AAAA: 28 };

/** name -> [type, value][]. Tests add records with POST /records. */
const base = {
  "shop.test": [["A", WEB]],
  "www.shop.test": [["A", WEB]],
  "api.shop.test": [["A", WEB]],
  "legacy-portal.shop.test": [["A", WEB]],
  "vpn.shop.test": [["A", "10.0.0.5"]],
  "ipv6.shop.test": [["AAAA", "2001:db8::1"]],
  "dead.shop.test": [["A", DEAD]],
  "old.shop.test": [["CNAME", "shop-old.azurewebsites.net"]],
  "docs.shop.test": [["CNAME", "shop.github.io"]],
  "away.shop.test": [["A", WEB]],
  "shop.github.io": [["A", WEB]],
  "azurewebsites.net": [["A", WEB]],
  "victim.test": [["A", WEB]],
  "slow.test": [["A", WEB]],
};
let zone = structuredClone(base);
let settings = { dnsDelayMs: 0, disagree: false };
let requests = [];

function lookup(name, type) {
  const Answer = [];
  let current = name.toLowerCase();
  for (let hop = 0; hop < 8; hop++) {
    const records = zone[current];
    if (!records) return { Status: 3, Answer };
    const alias = records.find(([t]) => t === "CNAME");
    if (!alias || type === "CNAME") {
      for (const [t, data] of records) {
        if (t === type) Answer.push({ name: current, type: CODE[t], TTL: 1, data });
      }
      return { Status: 0, Answer };
    }
    Answer.push({ name: current, type: CODE.CNAME, TTL: 1, data: alias[1] + "." });
    current = alias[1];
  }
  return { Status: 2 };
}

const services = {
  dns(url, res, host) {
    const [name, type] = [url.searchParams.get("name"), url.searchParams.get("type")];
    let reply = lookup(name, type);
    if (settings.disagree && host === "cloudflare-dns.com" && type === "TXT") reply = { Status: 3 };
    const delay = settings.dnsDelayMs;
    if (delay > 1_000) throw new Error("The lab waits for at most a second.");
    setTimeout(() => {
      res.setHeader("content-type", "application/dns-json");
      res.end(JSON.stringify(reply));
    }, delay);
  },
  certificates(url, res) {
    const domain = url.searchParams.get("q").replace("%.", "");
    res.setHeader("content-type", "application/json");
    const names = Object.keys(zone).filter((n) => n.endsWith("." + domain));
    res.end(
      JSON.stringify([
        { name_value: `*.${domain}\n${names.join("\n")}` },
        // Broken names in a certificate must not end a scan.
        { name_value: `gone.${domain}\nxn--xn--broken.${domain}\nwww.not-${domain}` },
      ])
    );
  },
  archive(_url, res) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([["original"], ["https://www.shop.test/old-page"]]));
  },
};

/** Every other host answers "hello". */
const sites = new Map(
  Object.entries({
    "docs.shop.test": {
      status: 404,
      body: "<h1>404</h1><p>There isn't a GitHub Pages site here.</p>",
    },
    "away.shop.test": { status: 302, headers: { location: "https://victim.test/secret" } },
    "legacy-portal.shop.test": {
      headers: { server: "Apache/2.2.3", "x-powered-by": `<img src=x onerror=alert(1)>` },
      body: "old",
    },
  })
);
const DEFAULT_SITE = { headers: { server: "nginx/1.31" }, body: "hello" };

function handle(req, res) {
  const host = (req.headers.host ?? "").split(":")[0];
  const url = new URL(req.url, `https://${host}`);
  if (host === "dns.google" || host === "cloudflare-dns.com") return services.dns(url, res, host);
  if (host === "crt.sh") return services.certificates(url, res);
  if (host === "web.archive.org") return services.archive(url, res);
  requests.push({ host, path: url.pathname });
  const { status = 200, headers = {}, body = "" } = sites.get(host) ?? DEFAULT_SITE;
  res.writeHead(status, headers);
  res.end(body);
}

const tls = { key: readFileSync("/certs/lab.key"), cert: readFileSync("/certs/lab.crt") };
https.createServer(tls, handle).listen(443, "0.0.0.0");
http.createServer(handle).listen(80, "0.0.0.0");

// For the tests only.
http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const data = body ? JSON.parse(body) : {};
      if (req.url === "/reset") {
        zone = structuredClone(base);
        settings = { dnsDelayMs: 0, disagree: false };
        requests = [];
      }
      if (req.url === "/records") Object.assign(zone, data);
      if (req.url === "/settings") Object.assign(settings, data);
      res.end(JSON.stringify(requests));
    });
  })
  .listen(8099, "0.0.0.0");

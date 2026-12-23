// The internet of the benchmark: DNS (also over HTTPS), a certificate log and all web
// servers. It counts the requests, so that the result shows who was contacted.
import dgram from "node:dgram";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const { zone, pages } = JSON.parse(readFileSync("/data/cases.json", "utf8"));
const CODE = { A: 1, CNAME: 5, TXT: 16, AAAA: 28 };
zone["victim.test"] = [["A", "11.77.0.10"]];
const requests = new Map();

function lookup(name, type) {
  const answers = [];
  let current = name.toLowerCase().replace(/\.$/, "");
  for (let hop = 0; hop < 8; hop++) {
    const records = zone[current];
    if (!records) {
      // Registered domains and everything above a known name exist, but have no address.
      const exists =
        (current.split(".").length <= 2 && current !== "lapsed-domain.test") ||
        Object.keys(zone).some((known) => known.endsWith("." + current));
      return { status: exists ? 0 : 3, answers };
    }
    const alias = records.find(([t]) => t === "CNAME");
    if (!alias || type === CODE.CNAME) {
      for (const [t, data] of records)
        if (CODE[t] === type) answers.push({ name: current, type, data });
      return { status: 0, answers };
    }
    answers.push({ name: current, type: CODE.CNAME, data: alias[1] });
    current = alias[1];
  }
  return { status: 2, answers };
}

const wireName = (name) =>
  Buffer.concat([
    ...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])),
    Buffer.from([0]),
  ]);

const dns = dgram.createSocket("udp4");
dns.on("message", (query, from) => {
  const labels = [];
  let at = 12;
  while (query[at]) {
    labels.push(query.toString("latin1", at + 1, at + 1 + query[at]));
    at += query[at] + 1;
  }
  const question = query.subarray(12, at + 5);
  const { status, answers } = lookup(labels.join("."), query.readUInt16BE(at + 1));
  const header = Buffer.alloc(12);
  query.copy(header, 0, 0, 2);
  header.writeUInt16BE(0x8180 | status, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(answers.length, 6);
  const records = answers.map(({ name, type, data }) => {
    const value = type === CODE.A ? Buffer.from(data.split(".").map(Number)) : wireName(data);
    const fixed = Buffer.alloc(10);
    fixed.writeUInt16BE(type, 0);
    fixed.writeUInt16BE(1, 2);
    fixed.writeUInt32BE(1, 4);
    fixed.writeUInt16BE(value.length, 8);
    return Buffer.concat([wireName(name), fixed, value]);
  });
  dns.send(Buffer.concat([header, question, ...records]), from.port, from.address);
});
dns.bind(53);

function handle(req, res) {
  const host = (req.headers.host ?? "").split(":")[0];
  const url = new URL(req.url, "http://lab");
  if (host === "dns.google" || host === "cloudflare-dns.com") {
    const { status, answers } = lookup(
      url.searchParams.get("name"),
      CODE[url.searchParams.get("type")]
    );
    res.setHeader("content-type", "application/dns-json");
    return res.end(JSON.stringify({ Status: status, Answer: answers }));
  }
  if (host === "crt.sh") {
    const names = Object.keys(zone).filter((n) => n.endsWith(".bench.test"));
    return res.end(JSON.stringify([{ name_value: names.join("\n") }]));
  }
  if (host === "web.archive.org") return res.end("[]");
  if (url.pathname === "/lab-requests") {
    res.end(JSON.stringify(Object.fromEntries(requests)));
    requests.clear();
    return;
  }
  requests.set(host, (requests.get(host) ?? 0) + 1);
  const page = pages[host];
  res.writeHead(page?.status ?? 200, page?.headers ?? {});
  res.end(page?.body ?? "hello");
}
const tls = { key: readFileSync("/data/lab.key"), cert: readFileSync("/data/lab.crt") };
https.createServer(tls, handle).listen(443);
http.createServer(handle).listen(80);

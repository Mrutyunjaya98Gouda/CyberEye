// Compares the answers of the tools with the test cases, and writes a table.
import { readFileSync } from "node:fs";

const dir = process.argv[2];
const read = (name) => readFileSync(`${dir}/${name}`, "utf8");
const { cases } = JSON.parse(read("cases.json"));
// Tools that ran side by side can write two results on one line.
const json = (text) =>
  text
    .split(/\n|(?<=\})(?=\{")/)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
const answers = {
  cybereye: () => read("cybereye.txt").trim().split("\n"),
  nuclei: () =>
    json(read("nuclei.txt")).map((r) => r.host.replace(/^https?:\/\//, "").split(":")[0]),
  baddns: () => json(read("baddns.txt")).map((r) => r.target),
};
const groups = {
  nuclei: "Takeovers from the rules of nuclei",
  baddns: "Takeovers from the rules of baddns",
  more: "Other takeovers",
  safe: "False alarms on safe names",
};
const rows = {};
const details = [];
for (const [tool, answer] of Object.entries(answers)) {
  const found = new Set(answer());
  rows[tool] = {};
  for (const [group, title] of Object.entries(groups)) {
    const all = cases.filter((c) => c.group === group);
    const hits = all.filter((c) => found.has(c.name));
    rows[tool][title] = `${hits.length} of ${all.length}`;
    const wrong = all.filter((c) => found.has(c.name) !== c.takeover);
    if (wrong.length)
      details.push(
        `${tool}, ${group}, ${group === "safe" ? "false alarms" : "missed"}: ` +
          wrong.map((c) => c.name.replace(".bench.test", "").replace(`${group}-`, "")).join(", ")
      );
  }
  const requests = JSON.parse(read(`${tool}.requests`));
  const outside = Object.entries(requests).filter(([host]) => !host.endsWith(".bench.test"));
  const sum = (list) => list.reduce((total, [, n]) => total + n, 0);
  rows[tool]["Web requests"] = sum(Object.entries(requests));
  rows[tool]["Web requests to names outside the domain"] = sum(outside);
  const [start, end] = read(`${tool}.time`).split(" ").map(Number);
  rows[tool]["Seconds"] = Math.round(end - start);
  if (outside.length)
    details.push(`${tool}, outside: ${outside.map(([h, n]) => `${h} (${n})`).join(", ")}`);
}
const tools = Object.keys(answers);
console.log(`| | ${tools.join(" | ")} |\n|---|${tools.map(() => "---:|").join("")}`);
for (const title of Object.keys(rows.cybereye))
  console.log(`| ${title} | ${tools.map((t) => rows[t][title]).join(" | ")} |`);
console.log("\n" + details.join("\n"));

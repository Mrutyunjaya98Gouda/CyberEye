// Reads the table of "deno coverage" and fails if a file has too little branch coverage.
const MINIMUM = 85;
const { stdout } = await new Deno.Command(Deno.execPath(), {
  args: ["coverage", "coverage"],
  env: { NO_COLOR: "1" },
}).output();
const table = new TextDecoder().decode(stdout);
const rows = [...table.matchAll(/^\| (\S+\.ts) +\| +([\d.]+)/gm)];
const low = rows.filter(([, , branch]) => Number(branch) < MINIMUM);
if (rows.length < 10 || low.length > 0) {
  console.error(
    `Below ${MINIMUM}% branches: ${low.map(([, file]) => file).join(", ") || "no data"}`
  );
  Deno.exit(1);
}

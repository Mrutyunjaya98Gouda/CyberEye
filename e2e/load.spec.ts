import { expect, test } from "@playwright/test";
import { cpus, totalmem } from "node:os";
import { fresh, lab, newUser, requestScan, sql, verifiedDomain } from "./helpers.ts";

const USERS = 20;

test("many users scan at the same time, and the limit holds", async () => {
  test.setTimeout(240_000);
  await fresh();
  const users = await Promise.all(Array.from({ length: USERS }, newUser));
  for (const [i, user] of users.entries()) {
    await verifiedDomain(user, `team${i}.shop.test`);
    await lab("records", { [`www.team${i}.shop.test`]: [["A", "11.77.0.10"]] });
  }

  const start = Date.now();
  const ids = await Promise.all(users.map((user, i) => requestScan(user, `team${i}.shop.test`)));
  let most = 0;
  await expect
    .poll(
      () => {
        const [running, done] = sql(
          "SELECT count(*) FILTER (WHERE status = 'running'), count(*) FILTER (WHERE status = 'completed') FROM scans"
        ).split("|");
        most = Math.max(most, Number(running));
        return Number(done);
      },
      { timeout: 200_000, intervals: [250] }
    )
    .toBe(USERS);
  const seconds = (Date.now() - start) / 1000;
  expect(most).toBeLessThanOrEqual(5);
  // Nobody lost a scan, got one twice, or got the names of somebody else.
  expect(ids).toHaveLength(new Set(ids).size);
  expect(
    sql(`SELECT count(*) FROM scans s JOIN subdomains d ON d.scan_id = s.id
         WHERE d.name = 'www.' || s.target_domain AND s.total_subdomains = 1 AND s.attempts = 1`)
  ).toBe(String(USERS));

  const machine = `${cpus()[0].model}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB`;
  console.log(`${USERS} scans in ${seconds.toFixed(1)} s, at most ${most} at once (${machine})`);
});

test("the queue stays fast with 100,000 old scans", async () => {
  await fresh();
  const user = await newUser();
  await verifiedDomain(user, "shop.test");
  sql(`INSERT INTO scans (user_id, target_domain, status, completed_at)
       SELECT '${user.id}', 'shop.test', 'completed', now() FROM generate_series(1, 100000);
       INSERT INTO scans (user_id, target_domain) VALUES ('${user.id}', 'shop.test'); ANALYZE scans`);
  const plan = (query: string) =>
    Number(/Execution Time: ([\d.]+)/.exec(sql(`EXPLAIN ANALYZE ${query}`))![1]);
  const claim = plan("SELECT * FROM claim_next_scan(60)");
  const maintenance = plan("SELECT run_maintenance()");
  console.log(`claim ${claim.toFixed(0)} ms, maintenance ${maintenance.toFixed(0)} ms`);
  expect(claim).toBeLessThan(500);
  expect(maintenance).toBeLessThan(2_000);
  await fresh();
});

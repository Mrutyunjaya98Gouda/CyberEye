import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import {
  admin,
  fresh,
  lab,
  newUser,
  requestScan,
  scanRow,
  sql,
  verifiedDomain,
} from "./helpers.ts";

const docker = (...args: string[]) => execFileSync("docker", args, { stdio: "ignore" });
const RUNTIME = "supabase_edge_runtime_cybereye";

test.beforeEach(fresh);

test("a scan survives a worker that is killed halfway", async () => {
  test.setTimeout(150_000);
  const user = await newUser();
  await verifiedDomain(user, "shop.test");
  await lab("settings", { dnsDelayMs: 200 });
  const id = await requestScan(user, "shop.test");
  await expect.poll(async () => (await scanRow(id)).progress).toBeGreaterThan(0);

  docker("kill", RUNTIME);
  docker("start", RUNTIME);
  await lab("settings", { dnsDelayMs: 0 });
  expect(await scanRow(id)).toMatchObject({ status: "running", attempts: 1 });
  expect((await admin.from("subdomains").select("id").eq("scan_id", id)).data).toEqual([]);

  // The lease of 60 seconds ends now instead of later. From here on, nobody but the
  // scheduler in the database acts. It runs every minute.
  sql(`UPDATE scans SET lease_expires_at = now() WHERE id = '${id}'`);
  await expect
    .poll(async () => (await scanRow(id)).status, { timeout: 100_000, intervals: [1_000] })
    .toBe("completed");
  expect(await scanRow(id)).toMatchObject({ attempts: 2, total_subdomains: 10 });
});

test("a domain with thousands of web servers does not use up the worker", async () => {
  test.setTimeout(150_000);
  const user = await newUser();
  await verifiedDomain(user, "shop.test");
  await lab(
    "records",
    Object.fromEntries(
      Array.from({ length: 2_500 }, (_, i) => [
        `h${i}.shop.test`,
        [["A", `11.77.0.${100 + (i % 20)}`]],
      ])
    )
  );
  const id = await requestScan(user, "shop.test");
  await expect
    .poll(async () => (await scanRow(id)).status, { timeout: 120_000, intervals: [1_000] })
    .toBe("completed");
  // The runtime stops a worker after 2 seconds of processor time. That must not cost a try.
  expect(await scanRow(id)).toMatchObject({
    attempts: 1,
    is_partial: true,
    total_subdomains: 2_000,
    error_message: expect.stringContaining("Only the first 2000"),
  });
});

test("a DNS failure is not read as a missing record", async () => {
  const user = await newUser();
  const domain = await verifiedDomain(user, "shop.test");
  await lab("settings", { disagree: true });
  const id = await requestScan(user, "shop.test");
  await expect.poll(async () => (await scanRow(id)).error_message).toContain("could not be read");
  // It waits for another try, the domain stays verified, and nothing was contacted.
  expect(await scanRow(id)).toMatchObject({ status: "pending", attempts: 1 });
  const { data } = await admin.from("domains").select("verified_at").eq("id", domain.id).single();
  expect(data!.verified_at).not.toBeNull();
  expect(await lab("requests")).toEqual([]);
});

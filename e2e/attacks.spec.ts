import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import {
  addDomain,
  call,
  fresh,
  lab,
  newUser,
  requestScan,
  scanRow,
  sql,
  status,
  verifiedDomain,
  visitor,
} from "./helpers.ts";

const PROOF = "_cybereye-challenge.shop.test";

test.beforeEach(fresh);

test("nobody can go around the proof of ownership", async () => {
  const [owner, attacker] = await Promise.all([newUser(), newUser()]);
  const domain = await verifiedDomain(owner, "shop.test");

  // The attacker adds the same domain. The record of the owner does not prove anything for them.
  const claim = await addDomain(attacker, "shop.test");
  expect(claim.token).not.toBe(domain.token);
  expect(await call(attacker, "domains", { action: "verify", id: claim.id })).toMatchObject({
    status: 409,
  });
  // They cannot use the entry of the owner either.
  expect(await call(attacker, "domains", { action: "verify", id: domain.id })).toMatchObject({
    status: 404,
  });

  const db = attacker.client;
  expect((await db.from("domains").select("*").eq("id", domain.id)).data).toEqual([]);
  const now = new Date().toISOString();
  const attempts = {
    "mark as verified": db.from("domains").update({ verified_at: now }).eq("id", claim.id),
    "add as verified": db
      .from("domains")
      .insert({ user_id: attacker.id, name: "victim.test", token: "x", verified_at: now }),
    "add a scan": db.from("scans").insert({ user_id: attacker.id, target_domain: "shop.test" }),
    "request a scan": db.rpc("request_scan", { p_domain: "shop.test" }),
    "act as a worker": db.rpc("claim_next_scan", {}),
    "request as a visitor": visitor().rpc("request_scan", { p_domain: "shop.test" }),
  };
  for (const [name, attempt] of Object.entries(attempts)) {
    const refusal = name === "request a scan" ? "domain_not_verified" : "permission denied";
    expect((await attempt).error?.message, name).toContain(refusal);
  }
  expect(sql("SELECT count(*) FROM scans")).toBe("0");
  expect(await lab("requests")).toEqual([]);
});

test("the server functions refuse strangers", async () => {
  for (const name of ["domains", "scan-worker", "account", "ai-predict"]) {
    expect((await call(null, name, { action: "delete" })).status, name).toBe(401);
  }
  for (const secret of ["", "wrong", "undefined"]) {
    const response = await fetch(`${status.API_URL}/functions/v1/scan-worker`, {
      method: "POST",
      headers: { apikey: status.PUBLISHABLE_KEY, "x-worker-secret": secret },
    });
    expect(response.status).toBe(401);
  }
});

test("a domain without its record is not scanned, although it was verified before", async () => {
  const user = await newUser();
  await verifiedDomain(user, "shop.test");
  await lab("records", { [PROOF]: [] });
  const id = await requestScan(user, "shop.test");
  await expect.poll(async () => (await scanRow(id)).status).toBe("failed");
  expect((await scanRow(id)).error_message).toContain("is gone");
  expect(await lab("requests")).toEqual([]);
  await expect(requestScan(user, "shop.test")).rejects.toThrow("domain_not_verified");
});

test("one user cannot fill the queue", async () => {
  const user = await newUser();
  await verifiedDomain(user, "shop.test");
  await lab("settings", { dnsDelayMs: 300 });
  const requests = await Promise.allSettled(
    Array.from({ length: 8 }, () => requestScan(user, "shop.test"))
  );
  expect(requests.filter((r) => r.status === "fulfilled")).toHaveLength(3);
  await expect.poll(() => sql("SELECT count(*) FROM scans WHERE status = 'running'")).toBe("1");
});

test("the web container does not start with a missing, broken or secret key", () => {
  const start = (url: string, key: string) =>
    spawnSync(
      "docker",
      ["run", "--rm", "-e", `SUPABASE_URL=${url}`, "-e", `SUPABASE_PUBLISHABLE_KEY=${key}`].concat(
        process.env.WEB_IMAGE ?? "cybereye:e2e",
        ["nginx", "-t"]
      ),
      { encoding: "utf8", timeout: 20_000 }
    );
  const url = "https://example.test";
  expect(start(url, status.PUBLISHABLE_KEY).status).toBe(0);
  expect(start(url, status.ANON_KEY).status).toBe(0);
  expect(start("", status.PUBLISHABLE_KEY).stderr).toContain("Set SUPABASE_URL");
  expect(start(`${url}; script-src *`, status.PUBLISHABLE_KEY).stderr).toContain("SUPABASE_URL");
  expect(start(`${url}\n"; script-src *`, status.PUBLISHABLE_KEY).stderr).toContain("SUPABASE_URL");
  expect(start(url, `${status.PUBLISHABLE_KEY}\n"; alert(1); "`).stderr).toContain(
    "Set SUPABASE_PUBLISHABLE_KEY"
  );
  expect(start(url, "").stderr).toContain("Set SUPABASE_PUBLISHABLE_KEY");
  expect(start(url, "sb_secret_abc").stderr).toContain("This is the secret key");
  expect(start(url, status.SERVICE_ROLE_KEY).stderr).toContain("This is the secret key");
});

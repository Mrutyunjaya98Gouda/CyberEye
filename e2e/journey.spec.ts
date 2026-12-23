import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { accessible, admin, fresh, lab, PASSWORD, status, visitor, watch } from "./helpers.ts";

test("from sign-up to a deleted account", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  const email = `${randomUUID()}@example.test`;
  await fresh();

  await test.step("sign up, with a confirmed email address", async () => {
    await page.goto("/");
    await accessible(page);
    await page.getByRole("link", { name: "Sign in" }).first().click();
    await accessible(page);
    await page.getByRole("tab", { name: "Sign Up" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toContainText("at least 12 characters");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByText("Check your email")).toBeVisible();
    // The account does not work before the link is opened.
    const early = await visitor().auth.signInWithPassword({ email, password: PASSWORD });
    expect(early.error?.code).toBe("email_not_confirmed");

    let link = "";
    await expect(async () => {
      const search = `${status.MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`;
      const { messages } = await (await fetch(search)).json();
      const mail = await (
        await fetch(`${status.MAILPIT_URL}/api/v1/message/${messages[0].ID}`)
      ).json();
      link = /https?:\/\/[^\s)"]+verify[^\s)"]+/.exec(mail.Text)![0];
    }).toPass();
    await page.goto(link);
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
  });

  await test.step("nothing can be scanned without a domain", async () => {
    await expect(page.getByText("prove that you control a domain")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start Scan" })).toBeDisabled();
  });

  await test.step("prove control of a domain through DNS", async () => {
    await page.getByRole("link", { name: "Domains", exact: true }).click();
    await page.getByLabel("Add a domain").fill("github.io");
    await page.getByRole("button", { name: "Add domain" }).click();
    await expect(page.getByText("Other people register names")).toBeVisible();
    await page.getByLabel("Add a domain").fill("https://Shop.test/");
    await page.getByRole("button", { name: "Add domain" }).click();
    await expect(page.getByRole("heading", { name: "shop.test" })).toBeVisible();
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("No matching TXT record")).toBeVisible();
    await page.getByRole("button", { name: "Copy value" }).click();
    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).toMatch(/^token=[0-9a-f]{64}$/);

    // Only one of the two DNS services sees the record.
    await lab("records", { "_cybereye-challenge.shop.test": [["TXT", `"${value}"`]] });
    await lab("settings", { disagree: true });
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("no clear answer")).toBeVisible();
    await expect(page.getByText("Not verified")).toBeVisible();
    await accessible(page);
    await lab("settings", { disagree: false });
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("Verified", { exact: true })).toBeVisible();
    await accessible(page);
  });

  await test.step("scan it", async () => {
    await page.getByRole("link", { name: "Scan", exact: true }).click();
    await expect(page.getByLabel("Domain to scan")).toHaveValue("shop.test");
    await page.getByRole("button", { name: "Start Scan" }).click();
    await expect(page.getByText("Scan in progress")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Names Found")).toBeVisible({ timeout: 40_000 });
  });

  await test.step("the results are what the lab contains", async () => {
    const names = await page.locator("tbody button[aria-expanded]").allTextContents();
    expect(names.sort()).toEqual(
      ["api", "away", "dead", "docs", "ipv6", "legacy-portal", "old", "vpn", "www"]
        .map((label) => `${label}.shop.test`)
        .concat("shop.test")
        .sort()
    );
    const { data: rows } = await admin.from("subdomains").select("*").like("name", "%.shop.test");
    const row = (label: string) => rows!.find((r) => r.name === `${label}.shop.test`)!;
    expect(row("www")).toMatchObject({ status: "active", https_status: 200, server: "nginx/1.31" });
    expect(row("docs")).toMatchObject({ takeover_vulnerable: true, takeover_type: "GitHub Pages" });
    expect(row("old")).toMatchObject({ takeover_vulnerable: true, takeover_type: "Azure" });
    expect(row("vpn")).toMatchObject({ status: "unknown", is_anomaly: true });
    expect(row("ipv6").dns_records).toMatchObject({ AAAA: ["2001:db8::1"] });
    expect(row("dead").status).toBe("inactive");
    expect(row("away").https_status).toBe(302);
  });

  await test.step("only names of the domain were contacted", async () => {
    const hosts = [...new Set((await lab("requests")).map((r) => r.host))].sort();
    expect(hosts).toEqual(
      ["api", "away", "docs", "legacy-portal", "www"]
        .map((label) => `${label}.shop.test`)
        .concat("shop.test")
        .sort()
    );
  });

  await test.step("every view works, also with hostile text", async () => {
    await page.getByRole("button", { name: "legacy-portal.shop.test" }).click();
    await expect(page.getByText("Apache/2.2.3")).toBeVisible();
    await accessible(page);
    await page.getByRole("tab", { name: "Raw JSON" }).click();
    await expect(page.getByText("<img src=x onerror=alert(1)>")).toBeVisible();
    await accessible(page);
    await page.getByRole("tab", { name: "Graph View" }).click();
    await expect(page.getByRole("img", { name: /Graph of 10 names/ })).toBeVisible();
    await accessible(page);

    for (const [button, start] of [
      ["PDF", "%PDF-"],
      ["HTML", "<!DOCTYPE html>"],
    ]) {
      await page.getByRole("button", { name: "Generate Report" }).click();
      await accessible(page);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: button, exact: true }).click();
      const file = readFileSync(await (await download).path(), "latin1");
      expect(file.startsWith(start)).toBe(true);
      expect(file).not.toContain("<img src=x");
      await expect(page.getByRole("dialog")).toBeHidden();
    }
  });

  await test.step("history, dashboard and status", async () => {
    await page.getByRole("link", { name: "History" }).click();
    await expect(page.getByRole("button", { name: "shop.test", exact: true })).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog").getByText("www.shop.test")).toBeVisible();
    await accessible(page);
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByRole("heading", { name: "Recent Scans" })).toBeVisible();
    await accessible(page);
    await page.goto("/status");
    await expect(page.getByText("Everything works")).toBeVisible();
    await accessible(page);
    await page.goto("/no-such-page");
    await accessible(page);
  });

  await test.step("delete the account", async () => {
    await page.goto("/settings");
    await expect(page.getByRole("cell", { name: "Scan requested" })).toBeVisible();
    await page.getByLabel("Delete scans after").fill("30");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
    await accessible(page);
    await page.getByLabel("Your password").fill("not the password");
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByText("The password is wrong")).toBeVisible();
    await page.getByLabel("Your password").fill(PASSWORD);
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByText("Your account was deleted")).toBeVisible();
    const again = await visitor().auth.signInWithPassword({ email, password: PASSWORD });
    expect(again.error?.code).toBe("invalid_credentials");
  });

  expect(problems).toEqual([]);
});

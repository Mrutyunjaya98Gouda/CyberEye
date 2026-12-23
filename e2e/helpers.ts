import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Database } from "../src/integrations/supabase/types.ts";

const setting = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Start the stack first: e2e/stack.sh up`);
  return value;
};
/** Written by stack.sh and loaded by playwright.config.ts. */
export const status = {
  API_URL: setting("API_URL"),
  ANON_KEY: setting("ANON_KEY"),
  PUBLISHABLE_KEY: setting("PUBLISHABLE_KEY"),
  SERVICE_ROLE_KEY: setting("SERVICE_ROLE_KEY"),
  DB_URL: setting("DB_URL"),
  MAILPIT_URL: setting("MAILPIT_URL"),
};
export const PASSWORD = "correct horse battery";

const options = { auth: { persistSession: false, autoRefreshToken: false } };
export const visitor = () =>
  createClient<Database>(status.API_URL, status.PUBLISHABLE_KEY, options);
export const admin = createClient<Database>(status.API_URL, status.SERVICE_ROLE_KEY, options);

export type User = { id: string; email: string; client: SupabaseClient<Database> };

/** A confirmed account, made without the sign-up page. */
export async function newUser(): Promise<User> {
  const email = `${randomUUID()}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  const client = visitor();
  const session = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (session.error) throw session.error;
  return { id: data.user.id, email, client };
}

/** Ends the work of earlier tests: an empty queue, unused limits and a clean lab. */
export async function fresh() {
  await lab("reset");
  sql("DELETE FROM scans; DELETE FROM usage_events");
}

/** Runs SQL as the database owner. */
export const sql = (query: string) =>
  execFileSync("psql", [status.DB_URL, "-qAtX", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8",
  }).trim();

/** Changes the lab, and returns the web requests that it has received. */
export async function lab(
  path: "reset" | "records" | "settings" | "requests",
  body: unknown = {}
): Promise<{ host: string; path: string }[]> {
  const response = await fetch(`http://127.0.0.1:8099/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return await response.json();
}

/** Calls a server function and returns the status and the reply. */
export async function call(user: User | null, name: string, body: unknown = {}) {
  const session = user && (await user.client.auth.getSession()).data.session;
  const response = await fetch(`${status.API_URL}/functions/v1/${name}`, {
    method: "POST",
    headers: {
      apikey: status.PUBLISHABLE_KEY,
      "content-type": "application/json",
      ...(session ? { authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

export async function addDomain(user: User, name: string) {
  const { body } = await call(user, "domains", { action: "add", name });
  const { data } = await user.client.from("domains").select("*").eq("id", body.id).single();
  return data!;
}

/** Adds a domain and proves control of it in the DNS of the lab. */
export async function verifiedDomain(user: User, name: string) {
  const domain = await addDomain(user, name);
  await lab("records", { [`_cybereye-challenge.${name}`]: [["TXT", `"token=${domain.token}"`]] });
  expect((await call(user, "domains", { action: "verify", id: domain.id })).status).toBe(200);
  return domain;
}

export async function requestScan(user: User, domain: string) {
  const { data, error } = await user.client.rpc("request_scan", { p_domain: domain });
  if (error) throw new Error(error.message);
  await call(user, "scan-worker");
  return data;
}

export async function scanRow(id: string) {
  const { data } = await admin.from("scans").select("*").eq("id", id).single();
  return data!;
}

export async function signIn(page: Page, user: User) {
  await page.goto("/auth");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

/** Fails the test for anything that the browser blocked or that broke. */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy|Trusted ?Type/i.test(message.text()))
      problems.push(message.text());
  });
  return problems;
}

/** WCAG 2.2 A and AA, as far as a program can check them. */
export async function accessible(page: Page) {
  await expect(page.locator("h1").first()).toBeAttached();
  // Colours are measured, so wait until animations have ended.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))
    )
  );
  // Names what makes the page wider than the window.
  const sideways = () => {
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth <= clientWidth) return [];
    return [...document.querySelectorAll("main *")]
      .filter((e) => !e.closest(".overflow-auto") && e.getBoundingClientRect().right > clientWidth)
      .map((e) => `${e.tagName} ${e.className} ${e.textContent?.slice(0, 30)}`);
  };
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect.soft(await page.evaluate(sideways), `${page.url()} at ${width} pixels`).toEqual([]);
  }
  // A message that fades out during the check would be measured half transparent.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  await page.emulateMedia({ reducedMotion: null });
  // Soft: the test fails, but only after it has reported the faults of every page.
  expect
    .soft(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 150)).join(" | ")}`),
      page.url()
    )
    .toEqual([]);
}

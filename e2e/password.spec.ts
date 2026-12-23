import { expect, test } from "@playwright/test";
import { accessible, fresh, newUser, PASSWORD, signIn, status, visitor, watch } from "./helpers.ts";

const works = async (email: string, password: string) =>
  !(await visitor().auth.signInWithPassword({ email, password })).error;

test("a stolen session cannot change the password", async () => {
  const user = await newUser();
  for (const attempt of [
    { password: "attacker password 1" },
    { password: "attacker password 1", current_password: "a wrong guess" },
  ]) {
    expect((await user.client.auth.updateUser(attempt)).error).not.toBeNull();
  }
  expect(await works(user.email, PASSWORD)).toBe(true);
  expect(await works(user.email, "attacker password 1")).toBe(false);
});

test("change a password, forget it, and set a new one with the mail", async ({ page }) => {
  await fresh();
  const problems = watch(page);
  const user = await newUser();
  await signIn(page, user);
  await page.goto("/settings");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password").fill("a second long password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password was changed")).toBeVisible();
  expect(await works(user.email, "a second long password")).toBe(true);
  expect(await works(user.email, PASSWORD)).toBe(false);
  // The other session of the user ended.
  expect((await user.client.auth.getUser()).error).not.toBeNull();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto("/auth");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByText("Enter your email address first")).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByText("a mail with a link is on its way")).toBeVisible();
  let link = "";
  await expect(async () => {
    const query = encodeURIComponent(`to:${user.email}`);
    const search = await fetch(`${status.MAILPIT_URL}/api/v1/search?query=${query}`);
    const { messages } = await search.json();
    const mail = await fetch(`${status.MAILPIT_URL}/api/v1/message/${messages[0].ID}`);
    link = /https?:\/\/[^\s)"]+verify[^\s)"]+/.exec((await mail.json()).Text)![0];
  }).toPass();
  await page.goto(link);
  await expect(page).toHaveURL(/\/settings#new-password$/);
  await expect(page.getByLabel("Current password")).toBeHidden();
  await accessible(page);
  await page.getByLabel("New password").fill("a third long password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password was changed")).toBeVisible();
  expect(await works(user.email, "a third long password")).toBe(true);
  expect(problems).toEqual([]);
});

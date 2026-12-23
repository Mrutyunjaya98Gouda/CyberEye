import assert from "node:assert/strict";
import { isPublicSuffix } from "../_shared/addresses.ts";
import { checkProof, resolveDNS, RESOLVERS, type Ask, type DohReply } from "../_shared/net.ts";

const TOKEN = "a".repeat(64);
const txt = (...data: string[]): DohReply => ({
  Status: 0,
  Answer: data.map((d) => ({ type: 16, data: d })),
});
/** Both resolvers give the same reply, or each one its own. */
const says = (first: DohReply | Error, second = first): Ask => {
  return (resolver) => {
    const reply = resolver === RESOLVERS[0] ? first : second;
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  };
};

Deno.test("accepts the token in the forms that resolvers use", async () => {
  for (const data of [
    `token=${TOKEN}`,
    `"token=${TOKEN}"`,
    `"token=${TOKEN.slice(0, 20)}" "${TOKEN.slice(20)}"`,
    `"TOKEN=${TOKEN} expiry=never"`,
  ]) {
    assert.equal(await checkProof("example.com", TOKEN, says(txt("other", data))), true, data);
  }
});

Deno.test("refuses anything that is not exactly this user's token", async () => {
  for (const data of [
    `token=${"b".repeat(64)}`,
    `token=${TOKEN}b`,
    `token=${TOKEN.slice(1)}`,
    `note token=${TOKEN}`,
    TOKEN,
    "token=",
    "",
  ]) {
    assert.equal(await checkProof("example.com", TOKEN, says(txt(data))), false, data);
  }
  assert.equal(await checkProof("example.com", TOKEN, says({ Status: 3 })), false);
});

Deno.test("refuses a record that is reached through an alias", async () => {
  // *.victim.com is an alias of a service where the attacker can add TXT records.
  const reply = txt(`token=${TOKEN}`);
  reply.Answer!.unshift({ type: 5, data: "attacker.service.example." });
  assert.equal(await checkProof("victim.com", TOKEN, says(reply)), false);
});

Deno.test("needs both resolvers, so one forged answer proves nothing", async () => {
  const good = txt(`token=${TOKEN}`);
  await assert.rejects(checkProof("example.com", TOKEN, says(good, { Status: 3 })), /do not agree/);
  await assert.rejects(checkProof("example.com", TOKEN, says(good, { Status: 2 })), /status 2/);
  await assert.rejects(checkProof("example.com", TOKEN, says(good, new Error("down"))), /down/);
});

Deno.test("asks for the challenge name and not for the domain itself", async () => {
  const asked: string[] = [];
  await checkProof("example.com", TOKEN, (_resolver, name, type) => {
    asked.push(`${type} ${name}`);
    return Promise.resolve({ Status: 3 });
  });
  assert.deepEqual([...new Set(asked)], ["TXT _cybereye-challenge.example.com"]);
});

Deno.test("knows domains under which other people register names", () => {
  for (const name of ["co.uk", "com", "github.io", "duckdns.org", "vercel.app", "s3.amazonaws.com"])
    assert.equal(isPublicSuffix(name), true, name);
  for (const name of ["example.com", "example.co.uk", "me.github.io", "deep.example.org"])
    assert.equal(isPublicSuffix(name), false, name);
});

Deno.test("uses the second resolver when the first one fails", async () => {
  const reply = { Status: 0, Answer: [{ type: 1, data: "8.8.8.8" }] };
  const result = await resolveDNS("a.example.com", undefined, says(new Error("down"), reply));
  assert.deepEqual(result.ips, ["8.8.8.8"]);
  await assert.rejects(resolveDNS("a.example.com", undefined, says({ Status: 2 })), /status 2/);
});

Deno.test("sees an alias of a name that does not exist", async () => {
  const reply = { Status: 3, Answer: [{ type: 5, data: "gone.azurewebsites.net." }] };
  const result = await resolveDNS("a.example.com", undefined, says(reply));
  assert.equal(result.dangling, true);
  assert.equal(result.cname, "gone.azurewebsites.net");
});

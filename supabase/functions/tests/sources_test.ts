import assert from "node:assert/strict";
import { certificateNames, waybackUrls } from "../_shared/sources.ts";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

Deno.test("a second certificate log is asked only if the first one fails", async () => {
  const asked: string[] = [];
  const names = (first: () => Response, second = () => reply({}, 500)) => {
    asked.length = 0;
    return certificateNames("example.com", undefined, (url) => {
      const host = new URL(url).hostname;
      asked.push(host);
      return Promise.resolve().then(host === "crt.sh" ? first : second);
    });
  };
  assert.deepEqual(await names(() => reply([{ name_value: "a.example.com\n*.example.com" }])), [
    "a.example.com",
  ]);
  assert.deepEqual(asked, ["crt.sh"]);

  const issued = () => reply([{ dns_names: ["B.example.com", "*.example.com"] }, {}]);
  for (const failure of [
    () => reply("busy", 502),
    () => new Response("<html>"),
    () => {
      throw new Error("timeout");
    },
  ]) {
    assert.deepEqual(await names(failure, issued), ["b.example.com"]);
  }
  await assert.rejects(
    names(() => reply("busy", 502)),
    /certspotter\.com returned 500/
  );
});

Deno.test("nothing more is asked after the scan was stopped", async () => {
  const stop = new AbortController();
  let calls = 0;
  await assert.rejects(
    certificateNames("example.com", stop.signal, () => {
      calls++;
      stop.abort();
      return Promise.reject(new Error("aborted"));
    })
  );
  assert.equal(calls, 1);
});

Deno.test("a reply that is too large is refused", async () => {
  const endless = () => {
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    return new Response(new ReadableStream({ pull: (c) => c.enqueue(chunk) }));
  };
  await assert.rejects(
    waybackUrls("example.com", undefined, () => Promise.resolve(endless())),
    /too much data/
  );
});

Deno.test("reads the addresses from the archive without the heading", async () => {
  const rows = [["original"], ["https://example.com/a"]];
  assert.deepEqual(
    await waybackUrls("example.com", undefined, () => Promise.resolve(reply(rows))),
    ["https://example.com/a"]
  );
});

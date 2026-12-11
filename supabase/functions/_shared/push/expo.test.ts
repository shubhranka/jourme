import assert from "node:assert/strict";
import { test } from "node:test";

import { chunk, fetchReceipts, nudgeMessage, type PushMessage, receiptsUrl, sendPush } from "./expo.ts";

type Call = { url: string; headers: Record<string, string>; body: unknown };

// A fetch that answers each call with the next reply: [status, json] or an Error to throw.
function fakeFetch(replies: ([number, unknown] | Error)[]) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected call");
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply[1]), { status: reply[0] });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const noSleep = { sleep: async () => {} };
const message = (n: number): PushMessage => ({ to: `ExponentPushToken[t${n}]`, title: "T", body: "B", data: {} });

test("nudgeMessage: the prompt, Today's link, the channel, and an expiry at the end of the journal day", () => {
  const m = nudgeMessage({ token: "ExponentPushToken[a]", prompt: "What made you smile?", expiresAt: "2026-12-10T22:30:00+00:00" });
  assert.equal(m.to, "ExponentPushToken[a]");
  assert.equal(m.title, "Time to write");
  assert.equal(m.body, "What made you smile?");
  assert.deepEqual(m.data, { url: "/", kind: "nudge" });
  assert.equal(m.channelId, "nudges");
  assert.equal(m.expiration, Date.UTC(2026, 11, 10, 22, 30) / 1000);
  assert.ok(nudgeMessage({ token: "x", prompt: null, expiresAt: "bad" }).body.length > 0, "a body even without a prompt");
  assert.equal(nudgeMessage({ token: "x", prompt: null, expiresAt: "bad" }).expiration, undefined);
});

test("chunk and receiptsUrl", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
  assert.equal(receiptsUrl("https://exp.host/--/api/v2/push/send"), "https://exp.host/--/api/v2/push/getReceipts");
  assert.equal(receiptsUrl("http://host.docker.internal:4011/--/api/v2/push/send"), "http://host.docker.internal:4011/--/api/v2/push/getReceipts");
});

test("sendPush: batches of 100, tickets in order, per-message errors", async () => {
  const messages = Array.from({ length: 101 }, (_, i) => message(i));
  const first = Array.from({ length: 100 }, (_, i) =>
    i === 1 ? { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } } : { status: "ok", id: `id-${i}` });
  const { fn, calls } = fakeFetch([[200, { data: first }], [200, { data: [{ status: "ok", id: "id-100" }] }]]);
  const results = await sendPush(messages, { fetch: fn, ...noSleep });

  assert.equal(calls.length, 2);
  assert.equal((calls[0].body as unknown[]).length, 100);
  assert.equal((calls[1].body as unknown[]).length, 1);
  assert.equal(calls[0].url, "https://exp.host/--/api/v2/push/send");
  assert.equal(calls[0].headers.authorization, undefined, "no access token unless configured");
  assert.equal(results.length, 101);
  assert.deepEqual(results[0], { ticketId: "id-0" });
  assert.deepEqual(results[1], { error: "DeviceNotRegistered" });
  assert.deepEqual(results[100], { ticketId: "id-100" });
});

test("sendPush: retries network errors, 429 and 5xx, then gives up with the last error", async () => {
  const ok = { data: [{ status: "ok", id: "x" }] };
  let f = fakeFetch([new Error("offline"), [503, {}], [200, ok]]);
  assert.deepEqual(await sendPush([message(1)], { fetch: f.fn, ...noSleep }), [{ ticketId: "x" }]);
  assert.equal(f.calls.length, 3);

  f = fakeFetch([[429, { errors: [{ code: "TOO_MANY_REQUESTS" }] }], [429, { errors: [{ code: "TOO_MANY_REQUESTS" }] }], [429, { errors: [{ code: "TOO_MANY_REQUESTS" }] }]]);
  assert.deepEqual(await sendPush([message(1), message(2)], { fetch: f.fn, ...noSleep }), [{ error: "TOO_MANY_REQUESTS" }, { error: "TOO_MANY_REQUESTS" }]);

  const waits: number[] = [];
  f = fakeFetch([new Error("a"), new Error("b"), new Error("c")]);
  assert.deepEqual(await sendPush([message(1)], { fetch: f.fn, sleep: async (ms) => void waits.push(ms) }), [{ error: "request_failed" }]);
  assert.deepEqual(waits, [1000, 2000], "backs off between tries");
});

test("sendPush: a refused request isn't retried, and one failed batch doesn't sink the next", async () => {
  const messages = Array.from({ length: 150 }, (_, i) => message(i));
  const { fn, calls } = fakeFetch([
    [401, { errors: [{ code: "UNAUTHORIZED", message: "access token required" }] }],
    [200, { data: Array.from({ length: 50 }, (_, i) => ({ status: "ok", id: `b${i}` })) }],
  ]);
  const results = await sendPush(messages, { fetch: fn, accessToken: "secret", ...noSleep });
  assert.equal(calls.length, 2, "no retry after a 401");
  assert.equal(calls[0].headers.authorization, "Bearer secret");
  assert.deepEqual(results[0], { error: "UNAUTHORIZED" });
  assert.deepEqual(results[99], { error: "UNAUTHORIZED" });
  assert.deepEqual(results[100], { ticketId: "b0" });
});

test("sendPush: a malformed reply counts as an error, not a ticket", async () => {
  const { fn } = fakeFetch([[200, { data: [{ status: "ok" }, null] }]]);
  assert.deepEqual(await sendPush([message(1), message(2)], { fetch: fn, ...noSleep }), [{ error: "bad_ticket" }, { error: "bad_ticket" }]);
});

test("fetchReceipts: ok, errors, and receipts not ready yet", async () => {
  const { fn, calls } = fakeFetch([
    [200, { data: { a: { status: "ok" }, b: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } } } }],
  ]);
  const receipts = await fetchReceipts(["a", "b", "c"], { fetch: fn, sendUrl: "http://mock/--/api/v2/push/send", ...noSleep });
  assert.equal(calls[0].url, "http://mock/--/api/v2/push/getReceipts");
  assert.deepEqual(calls[0].body, { ids: ["a", "b", "c"] });
  assert.deepEqual([...receipts], [["a", null], ["b", "DeviceNotRegistered"]]);
});

test("fetchReceipts: a failed request leaves its tickets for next time", async () => {
  const { fn } = fakeFetch([[500, {}], [500, {}], [500, {}]]);
  assert.equal((await fetchReceipts(["a"], { fetch: fn, ...noSleep })).size, 0);
});

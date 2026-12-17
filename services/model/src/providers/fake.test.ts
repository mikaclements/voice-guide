import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderEvent, ReplyRequest } from "../api.ts";
import { fakeProvider } from "./fake.ts";

const request: ReplyRequest = {
  model: "any",
  sessionId: "s1",
  stableLayers: ["x".repeat(400)],
  conversation: [],
  newWords: "y".repeat(40),
};

test("replies with the same words and the same pacing every time", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const provider = fakeProvider(
    { reply: "One two three.", firstTextMs: 300, charsPerSecond: 100 },
    sleep,
  );
  const events: ProviderEvent[] = [];
  for await (const e of provider.reply(request, new AbortController().signal)) events.push(e);

  assert.deepEqual(
    events.filter((e) => e.type === "text").map((e) => e.text),
    ["One ", "two ", "three."],
  );
  assert.deepEqual(waits, [300, 40, 60]);
  assert.deepEqual(events.at(-1), {
    type: "usage",
    usage: { inputTokens: 110, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 4 },
  });
});

test("stops as soon as the reply is cancelled", async () => {
  const cancel = new AbortController();
  const settings = { reply: "One two three.", firstTextMs: 0, charsPerSecond: 1000 };
  const events: ProviderEvent[] = [];
  for await (const e of fakeProvider(settings, async () => {}).reply(request, cancel.signal)) {
    events.push(e);
    cancel.abort();
  }
  assert.deepEqual(events, [{ type: "text", text: "One " }]);
});

test("an ask with a schema gets an answer voice's check always takes: the reply, no data", async () => {
  const provider = fakeProvider(
    { reply: "Kind.", firstTextMs: 0, charsPerSecond: 100 },
    async () => {},
  );
  const events: ProviderEvent[] = [];
  for await (const e of provider.reply(
    { ...request, schema: { type: "object" } },
    new AbortController().signal,
  ))
    events.push(e);
  const text = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  assert.deepEqual(JSON.parse(text), { summary: "Kind.", data: {} });
});

test("scripted replies come in order, starting over after the last", async () => {
  const provider = fakeProvider(
    { reply: "Unused.", replies: ["First one.", "Second."], firstTextMs: 0, charsPerSecond: 100 },
    async () => {},
  );
  const texts: string[] = [];
  for (let i = 0; i < 3; i++) {
    let text = "";
    for await (const e of provider.reply(request, new AbortController().signal))
      if (e.type === "text") text += e.text;
    texts.push(text);
  }
  assert.deepEqual(texts, ["First one.", "Second.", "First one."]);
});

test("an ask with a schema and a cancelled reply each leave the script in order", async () => {
  const provider = fakeProvider(
    {
      reply: "Unused.",
      replies: ["First.", "Second.", "Third."],
      firstTextMs: 0,
      charsPerSecond: 100,
    },
    async () => {},
  );
  const text = async (r: ReplyRequest, signal = new AbortController().signal) => {
    let out = "";
    for await (const e of provider.reply(r, signal)) if (e.type === "text") out += e.text;
    return out;
  };
  assert.equal(
    JSON.parse(await text({ ...request, schema: { type: "object" } })).summary,
    "Unused.",
  );
  assert.equal(await text(request), "First.");
  const cancelled = new AbortController();
  cancelled.abort();
  assert.equal(await text(request, cancelled.signal), "");
  assert.equal(await text(request), "Third.");
});

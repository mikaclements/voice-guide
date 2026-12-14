import assert from "node:assert/strict";
import { test } from "node:test";
import { kokoroAddresses, type Previews, previewRoute, previewSentence } from "./preview.ts";

const agentId = "01a1de84-fbfc-7758-9af4-3ced6d8a90cc";

function request(body: string, headers: Record<string, string> = {}) {
  return {
    url: "/preview",
    method: "POST",
    headers: { "content-type": "application/json", host: "127.0.0.1:5173", ...headers },
    on(event: string, cb: (chunk: string) => void) {
      if (event === "data") cb(body);
      if (event === "end") cb("");
    },
  };
}

function reply() {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: undefined as string | Uint8Array | undefined,
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    end(body: string | Uint8Array) {
      res.body = body;
    },
  };
  return res;
}

// Voice answering the agent, and Kokoro at the addresses given as up, recording what it was asked.
function previews(
  up: string[],
  agent = { name: "Mock interviewer", voice: "bf_emma", speed: 1.1 },
) {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const p: Previews = {
    call: async () => Response.json(agent),
    pass: async (res, to) => {
      to.statusCode = res.status;
      to.end(await res.text());
    },
    fail: (to, status, why) => {
      to.statusCode = status;
      to.end(why);
    },
    kokoro: ["http://mlx", "http://docker"],
    fetcher: (async (url: string, init?: RequestInit) => {
      if (!up.some((base) => url.startsWith(base))) throw new TypeError("fetch failed");
      asked.push({ url, body: JSON.parse(init?.body as string) });
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "audio/ogg" } });
    }) as typeof fetch,
    hosts: [],
  };
  return { p, asked };
}

test("Kokoro is looked for where run.sh starts it, unless VOICE_TTS_URL says where", () => {
  assert.deepEqual(kokoroAddresses({}), ["http://127.0.0.1:8882", "http://127.0.0.1:8880"]);
  assert.deepEqual(kokoroAddresses({ KOKORO_MLX_PORT: "9000" })[0], "http://127.0.0.1:9000");
  assert.deepEqual(kokoroAddresses({ VOICE_TTS_URL: "http://kokoro:8880/" }), [
    "http://kokoro:8880",
  ]);
});

test("a preview is the agent's own voice saying its name, at the agent's speed, as Ogg Opus", async () => {
  const { p, asked } = previews(["http://mlx"]);
  const res = reply();
  assert.equal(await previewRoute(p, request(JSON.stringify({ agent_id: agentId })), res), true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "audio/ogg");
  assert.deepEqual(res.body, new Uint8Array([1, 2, 3]));
  assert.equal(asked[0]?.url, "http://mlx/v1/audio/speech");
  assert.deepEqual(asked[0]?.body, {
    model: "kokoro",
    input: "Hello, my name is Emma.",
    voice: "bf_emma",
    response_format: "opus",
    stream: false,
    speed: 1.1,
  });
});

test("a voice says the name after its language", () => {
  assert.equal(previewSentence("af_kore"), "Hello, my name is Kore.");
  assert.equal(previewSentence("jf_alpha"), "Hello, my name is Alpha.");
});

test("the voice and speed chosen for the start win over the agent's", async () => {
  const { p, asked } = previews(["http://mlx"]);
  const body = JSON.stringify({ agent_id: agentId, voice: "af_heart", speed: 0.8 });
  await previewRoute(p, request(body), reply());
  assert.equal(asked[0]?.body.voice, "af_heart");
  assert.equal(asked[0]?.body.input, "Hello, my name is Heart.");
  assert.equal(asked[0]?.body.speed, 0.8);
});

test("an agent with no voice or speed is previewed in voice's default, at Kokoro's own pace", async () => {
  const { p, asked } = previews(["http://mlx"], {
    name: "Coach",
    voice: null,
    speed: null,
  } as never);
  await previewRoute(p, request(JSON.stringify({ agent_id: agentId })), reply());
  assert.equal(asked[0]?.body.voice, "af_heart");
  assert.equal("speed" in (asked[0]?.body ?? {}), false);
});

test("Kokoro not on MLX is asked in its container; on neither, the page is told where it looked", async () => {
  const docker = previews(["http://docker"]);
  const res = reply();
  await previewRoute(docker.p, request(JSON.stringify({ agent_id: agentId })), res);
  assert.equal(res.statusCode, 200);
  assert.equal(docker.asked[0]?.url, "http://docker/v1/audio/speech");

  const down = previews([]);
  const failed = reply();
  await previewRoute(down.p, request(JSON.stringify({ agent_id: agentId })), failed);
  assert.equal(failed.statusCode, 502);
  assert.match(String(failed.body), /isn't answering at http:\/\/mlx or http:\/\/docker/);
});

test("a preview needs an agent ID, and is refused from another site", async () => {
  const { p, asked } = previews(["http://mlx"]);
  const bad = reply();
  await previewRoute(p, request(JSON.stringify({ agent_id: "../secret" })), bad);
  assert.equal(bad.statusCode, 400);
  const elsewhere = reply();
  const from = { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" };
  await previewRoute(p, request(JSON.stringify({ agent_id: agentId }), from), elsewhere);
  assert.equal(elsewhere.statusCode, 403);
  assert.equal(asked.length, 0);
});

test("other routes are left to the rest of the product's server", async () => {
  const { p } = previews(["http://mlx"]);
  assert.equal(await previewRoute(p, { ...request("{}"), url: "/start" }, reply()), false);
});

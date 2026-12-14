import { fromElsewhere, readJSON } from "./agent-files.ts";
import type { Incoming, Reply } from "./product-server.ts";

// Where Kokoro answers: VOICE_TTS_URL when set, otherwise each place scripts/run.sh may have started
// it, Kokoro on this Mac through MLX first, then its container. The page's dev server runs apart from
// voice, so it doesn't know which one run.sh chose.
export function kokoroAddresses(env: Record<string, string | undefined> = process.env): string[] {
  if (env.VOICE_TTS_URL) return [env.VOICE_TTS_URL.replace(/\/$/, "")];
  return [`http://127.0.0.1:${env.KOKORO_MLX_PORT || "8882"}`, "http://127.0.0.1:8880"];
}

// The sentence a preview says: the voice saying its own name, the part after the language, so
// af_kore says "Hello, my name is Kore." and voices are told apart by ear.
export function previewSentence(voice: string): string {
  const name = voice.slice(voice.indexOf("_") + 1).replace(/_/g, " ");
  return `Hello, my name is ${name.charAt(0).toUpperCase()}${name.slice(1)}.`;
}

// Voice's default when neither the start nor the agent names a voice, as voice reads it.
const defaultVoice = process.env.VOICE_TTS_VOICE || "af_heart";

// One sentence takes Kokoro well under a second on this machine; 15 s is a round guess that also
// covers its first call, which loads the model.
const kokoroTimeoutMs = 15_000;

export type Previews = {
  call(path: string, init?: RequestInit): Promise<Response>;
  pass(res: Response, to: Reply): Promise<unknown>;
  fail(to: Reply, status: number, why: string): unknown;
  kokoro: string[];
  fetcher: typeof fetch;
  hosts: readonly string[];
};

// POST /preview with the agent and, as a start would send them, the voice and speed: the voice
// saying its name, as Ogg Opus, the format voice asks both of its Kokoros for (the MLX one
// answers no other). It reads the agent from voice for its own voice and speed, and asks Kokoro
// straight, since voice speaks only inside a session.
export async function previewRoute(p: Previews, req: Incoming, to: Reply): Promise<boolean> {
  if (req.url !== "/preview" || req.method !== "POST") return false;
  const refusal = fromElsewhere(req, p.hosts);
  if (refusal) {
    p.fail(to, ...refusal);
    return true;
  }
  const asked = await readJSON(req, 1024, false).catch(() => undefined);
  const id = asked?.agent_id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) {
    p.fail(to, 400, "the body must be a small JSON object with the agent_id");
    return true;
  }
  const read = await p.call(`/v1/agents/${id}`);
  if (!read.ok) {
    await p.pass(read, to);
    return true;
  }
  const agent = (await read.json()) as { voice: string | null; speed: number | null };
  const voice =
    (typeof asked?.voice === "string" && asked.voice ? asked.voice : agent.voice) || defaultVoice;
  const speed = typeof asked?.speed === "number" ? asked.speed : agent.speed;
  const body = JSON.stringify({
    model: "kokoro",
    input: previewSentence(voice),
    voice,
    response_format: "opus",
    stream: false,
    ...(speed && { speed }),
  });
  for (const base of p.kokoro) {
    let said: Response;
    try {
      said = await p.fetcher(`${base}/v1/audio/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(kokoroTimeoutMs),
      });
    } catch {
      continue; // Not running there: the next place run.sh may have started it.
    }
    if (!said.ok) {
      p.fail(to, 502, `Kokoro refused the preview (${said.status}): ${await said.text()}`);
      return true;
    }
    to.statusCode = 200;
    to.setHeader("Content-Type", "audio/ogg");
    to.setHeader("Cache-Control", "no-store");
    to.end(new Uint8Array(await said.arrayBuffer()));
    return true;
  }
  p.fail(
    to,
    502,
    `Kokoro isn't answering at ${p.kokoro.join(" or ")}; start it with scripts/run.sh`,
  );
  return true;
}

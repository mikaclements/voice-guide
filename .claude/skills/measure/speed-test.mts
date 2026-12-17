// The speed test: for each effort, model and prompt size (a setup), conversations through voice's
// own API, the setups taking turns, each an opening then the typed turns in speed-test.json; waits
// and cache shares come from the turns' stages. Then the memory test (memory-test.mts). The results
// file is rewritten after every conversation, so a stopped run keeps what finished. performance-test.sh
// writes the agents first.
//   node speed-test.mts [--count N] [--effort default|low] [--quick] [--sizes small,...] [--turns N] [--budget DOLLARS]
//     [--speed-only | --memory-only] [--memory-count N] [--questions N] [--check-marker FILE]
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  checkCarry,
  checkMarker,
  conversationChars,
  type Known,
  liveMemory,
  loadMemoryFiles,
  type MemoryConversation,
  markerAsk,
  memoryAgentFor,
  memoryDir,
  Refused,
  renderMemory,
  runMemoryTest,
  scriptedReplies,
  WITHOUT_PERSONA,
} from "./memory-test.mts";

export const MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];
export const EFFORTS = ["default", "low"];

// Dollars per million tokens: Anthropic first-party pricing, 2026-11. Haiku 5.5 charges its long
// prices for a prompt past 100,000 tokens; a cache write costs 1.25 times the input price.
type Price = { input: number; output: number; cacheRead: number };
const PRICES: Record<string, Price & { long?: Price }> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    long: { input: 0.5, output: 2.5, cacheRead: 0.05 },
  },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
};
const CACHE_WRITE = 1.25;
// The cap on a reply performance-test.sh gives the model services, which bounds what one call can cost.
const MAX_OUTPUT_TOKENS = 1024;
// The API route adds this room for thinking to the cap of a model whose thinking stays on.
const THINKING_ROOM: Record<string, number> = { "claude-opus-5-5": 4_000 };
// voice's publish route takes an agent file of at most 256 KiB, so a test agent stays within it.
const MAX_AGENT_BYTES = 256 << 10;

export type Usage = {
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
};
export type Setup = { model: string; size: string; effort: string };
// promptMs is voice's prompt stage; with firstTextMs, the model's first text, it makes the wait
// from the words reaching voice to the first text.
export type Call = { opening: boolean; promptMs: number; firstTextMs: number; usage: Usage | null };
export type Conversation = { setup: Setup; index: number; calls: Call[]; failed?: string };
export type Converse = (setup: Setup, user: string) => Promise<Call[]>;

const promptOf = (u: Usage) => u.input_tokens + u.cached_input_tokens + u.cache_write_tokens;

function priceOf(model: string, promptTokens: number): Price {
  const p = PRICES[model];
  if (!p) throw new Error(`no price for ${model}`);
  return promptTokens > 100_000 && p.long ? p.long : p;
}

export function callCost(model: string, u: Usage): number {
  const p = priceOf(model, promptOf(u));
  const write = u.cache_write_tokens * p.input * CACHE_WRITE;
  return (
    (u.input_tokens * p.input +
      u.cached_input_tokens * p.cacheRead +
      write +
      u.output_tokens * p.output) /
    1e6
  );
}

// The most a call can cost: nothing from cache, the whole prompt written to it, the longest reply.
export function worstCost(
  model: string,
  promptTokens: number,
  outputTokens = MAX_OUTPUT_TOKENS + (THINKING_ROOM[model] ?? 0),
) {
  const p = priceOf(model, promptTokens);
  return (promptTokens * p.input * CACHE_WRITE + outputTokens * p.output) / 1e6;
}

// Why a conversation failed: the model service's kind where voice logged one.
export class Failure extends Error {
  readonly kind: string;
  constructor(kind: string) {
    super(kind);
    this.kind = kind;
  }
}
// A usage limit or a failed login clears only with a reset or a new login, and a spent budget not
// at all, so each ends the run rather than failing every conversation after it.
export const STOPS = new Set(["quota", "auth", "budget"]);

export class Budget {
  spent = 0;
  readonly dollars: number;
  constructor(dollars: number) {
    this.dollars = dollars;
  }
  before(model: string, promptTokens: number, outputTokens?: number) {
    if (this.spent + worstCost(model, promptTokens, outputTokens) > this.dollars)
      throw new Failure("budget");
  }
  // A call with no usage reported, a failed one say, may still be billed: counted at its worst.
  after(model: string, usage: Usage | null, promptTokens: number, outputTokens?: number) {
    this.spent += usage ? callCost(model, usage) : worstCost(model, promptTokens, outputTokens);
  }
}

// The API route bills the API key, so it runs only with a budget to stop at.
export function skipped(provider: string, budget?: Budget): string | undefined {
  if (provider === "claude-api" && !budget) {
    return "the API route is skipped without a budget: give --budget DOLLARS to run it";
  }
}

// One call within a budget: refused when its largest possible cost would pass what is left, and
// counted from its usage once made, or at its worst when it failed or reported none.
export async function budgeted<T extends { usage: Usage | null }>(
  budget: Budget | undefined,
  model: string,
  promptTokens: number,
  call: () => Promise<T>,
  outputTokens?: number,
): Promise<T> {
  budget?.before(model, promptTokens, outputTokens);
  const made = await call().catch((e) => {
    budget?.after(model, null, promptTokens, outputTokens);
    throw e;
  });
  budget?.after(model, made.usage, promptTokens, outputTokens);
  return made;
}

// The kind of the newest model failure voice logged after a byte offset in its log: the turn
// that just ended lost, since conversations run one at a time.
export function failureKind(log: string, from: number): string {
  const kinds = readFileSync(log)
    .subarray(from)
    .toString()
    .split("\n")
    .filter((l) => l.includes("the model's reply failed"))
    .map((l) => JSON.parse(l).kind);
  return kinds.at(-1) ?? "unknown";
}

export const setupName = (c: Setup) => `${c.model} ${c.effort} ${c.size}`;

// Round robin: one conversation of each setup, then the next round, so a slow period of the
// provider falls on every setup alike. Each conversation has a user of its own, so no start ends
// another conversation's session or carries its turns.
export async function runSpeedTest(
  setups: Setup[],
  count: number,
  converse: Converse,
  onDone: (done: Conversation[], stopped?: string) => void,
): Promise<void> {
  const run = randomUUID().slice(0, 8);
  const done: Conversation[] = [];
  for (let index = 0; index < count; index++) {
    for (const setup of setups) {
      const c: Conversation = { setup, index, calls: [] };
      try {
        c.calls = await converse(
          setup,
          `performance-test-${run}-${setupName(setup).replaceAll(" ", "-")}-${index}`,
        );
      } catch (e) {
        c.failed = e instanceof Failure ? e.kind : "error";
        if (!(e instanceof Failure)) console.error(e);
      }
      done.push(c);
      console.log(`${setupName(setup)} #${index + 1}: ${c.failed ?? c.calls.map(wait).join(" ")}`);
      const stopped = c.failed && STOPS.has(c.failed) ? c.failed : undefined;
      onDone(done, stopped);
      if (stopped) return;
    }
  }
}

const wait = (c: Call) => c.promptMs + c.firstTextMs;

// Linear between ranks, as PostgreSQL's percentile_cont, which the other measure scripts use.
function percentile(xs: number[], p: number): number | string {
  if (!xs.length) return "-";
  const s = [...xs].sort((a, b) => a - b);
  const at = (s.length - 1) * p;
  const lo = Math.floor(at);
  return Math.round(s[lo] + (s[Math.ceil(at)] - s[lo]) * (at - lo));
}
const spread = (xs: number[]) =>
  xs.length ? `${percentile(xs, 0.5)} / ${percentile(xs, 0.9)}` : "-";
const median = (xs: number[]) => percentile(xs, 0.5) as number;
function sd(xs: number[]): number {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((n, x) => n + (x - mean) ** 2, 0) / (xs.length - 1));
}
function cacheShare(calls: Call[]): string {
  const usages = calls.flatMap((x) => (x.usage ? [x.usage] : []));
  const prompt = usages.reduce((n, u) => n + promptOf(u), 0);
  const cached = usages.reduce((n, u) => n + u.cached_input_tokens, 0);
  return prompt ? `${Math.round((100 * cached) / prompt)}%` : "-";
}
const openingTokens = (calls: Call[]) =>
  calls.filter((x) => x.opening && x.usage).map((x) => promptOf(x.usage as Usage));

type Text = "started" | "hardware" | "commit" | "provider";
export type Meta = Record<Text, string> & { count: number; turns: number };

// Numbers only: no reply's text reaches the file.
export function renderResults(
  meta: Meta,
  setups: Setup[],
  done: Conversation[],
  stopped?: string,
  budget?: Budget,
  memory: string[] = [],
): string {
  const head = [
    "# Performance test",
    "",
    `- Started: ${meta.started}`,
    `- Hardware: ${meta.hardware}`,
    `- Commit: ${meta.commit}`,
    `- Provider: ${meta.provider}`,
    ...(stopped ? [`- Stopped early: ${stopped}`] : []),
    ...(budget ? [`- Cost counted: $${budget.spent.toFixed(4)} of $${budget.dollars}`] : []),
  ];
  if (!setups.length) return `${[...head, ...memory].join("\n")}\n`;
  const lines = [
    ...head,
    "",
    "## Speed test",
    "",
    `- Conversations per setup: ${meta.count}, each an opening and ${meta.turns} typed turns`,
    `- Sizes, by their openings' median prompt tokens: ${[...new Set(setups.map((c) => c.size))].map((size) => `${size} ${percentile(openingTokens(done.filter((c) => c.setup.size === size && !c.failed).flatMap((c) => c.calls)), 0.5)}`).join(", ")}`,
    "",
    "Wait: ms from the words reaching voice to the model's first text (voice's prompt stage and the model's first text), median / 90th percentile; the prompt stage alone in its own column. An opening is warm when it read part of its prompt from cache, cold otherwise. Count: the conversations a comparison needs to show a 0.3 s change, 16 x (sd / 300 ms)^2, from one value per conversation (its opening, its later turns' median), the larger, at least 2.",
    "",
    "| Setup | Prompt tokens | Cold openings | Cold wait | Cold cache | Warm openings | Warm wait | Warm cache | Later wait | Later cache | Prompt stage | Count | Done | Failed |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const setup of setups) {
    const ok = done.filter((c) => c.setup === setup && !c.failed);
    const calls = ok.flatMap((c) => c.calls);
    const warm = calls.filter((x) => x.opening && (x.usage?.cached_input_tokens ?? 0) > 0);
    const cold = calls.filter((x) => x.opening && !warm.includes(x));
    const later = calls.filter((x) => !x.opening);
    const spreads = [
      ok.flatMap((c) => c.calls.filter((x) => x.opening).map(wait)),
      ok
        .filter((c) => c.calls.some((x) => !x.opening))
        .map((c) => median(c.calls.filter((x) => !x.opening).map(wait))),
    ].map((xs) => (xs.length > 1 ? sd(xs) : 0));
    const count =
      ok.length > 1 ? Math.max(2, Math.ceil(16 * (Math.max(...spreads) / 300) ** 2)) : "-";
    lines.push(
      `| ${setupName(setup)} | ${percentile(openingTokens(calls), 0.5)} | ${cold.length} | ${spread(cold.map(wait))} | ${cacheShare(cold)} | ${warm.length} | ${spread(warm.map(wait))} | ${cacheShare(warm)} | ${spread(later.map(wait))} | ${cacheShare(later)} | ${spread(calls.map((x) => x.promptMs))} | ${count} | ${ok.length} | ${done.filter((c) => c.setup === setup).length - ok.length} |`,
    );
  }
  const failed = done.filter((c) => c.failed);
  if (failed.length) lines.push("", "Failed conversations:", "");
  for (const c of failed)
    lines.push(`- ${setupName(c.setup)}, conversation ${c.index + 1}: ${c.failed}`);
  return `${[...lines, ...memory].join("\n")}\n`;
}

// A new file for each run, never one written before: the name holds the start's date and time,
// with a number added when a file of that name exists.
export function createResultsFile(dir: string, stamp: string): string {
  mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const path = `${dir}/performance-test-${stamp}${n > 1 ? `-${n}` : ""}.md`;
    try {
      closeSync(openSync(path, "wx"));
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

// The event a turn's stream ended with and its turn's ID; the reply's text is read past, not kept.
export function parseTurn(body: string): { event: string; turnId?: string } {
  let event = "";
  let ended: { event: string; turnId?: string } = { event: "none" };
  for (const line of body.split("\n")) {
    if (line.startsWith("event: ")) event = line.slice(7);
    else if (line.startsWith("data: ") && (event === "done" || event === "lost")) {
      ended = { event, turnId: JSON.parse(line.slice(6)).turn_id };
    }
  }
  return ended;
}

type Size = { name: string; agent_chars: number; continues: boolean };

// Each setup's agent ID, the same whichever setups a run picks, in the UUIDv7 form voice takes.
export function agentId(setup: Setup): string {
  const h = createHash("sha256").update(setupName(setup)).digest("hex");
  const variant = "89ab"[Number.parseInt(h[16], 16) % 4];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// The mock interviewer as one setup's agent. A first line of its own keeps any setup from reading
// another's agent layer from cache. Without a summary instruction, ending a session starts no
// summary call; without a model line, the voice's model answers. A large size adds the filler
// after the persona, up to the size's characters.
export function agentFor(mock: string, setup: Setup, size: Size, filler: string): string {
  const [, settings, persona] = mock.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) as RegExpMatchArray;
  const kept = settings
    .replace(/^summary:.*\n(?:[ \t].*\n?)*/m, "")
    .replace(/^model:.*\n?/m, "")
    .replace(/^id: .*/m, `id: ${agentId(setup)}`)
    .replace(/^name: .*/m, `name: Speed test ${setupName(setup)}`);
  const file = `---\n${kept.trimEnd()}\n---\nSpeed test setup: ${setupName(setup)}.\n\n${persona}`;
  const full = `${file}\nReference documents:\n\n${filler}`.slice(0, size.agent_chars);
  const out = size.agent_chars > file.length ? full : file;
  if (Buffer.byteLength(out) > MAX_AGENT_BYTES) throw new Error(`${size.name}: over voice's cap`);
  return out;
}
type Session = { id: string; ticket: string; addr: string; log: string };

// Voice's limit on a turn's words unless set is 4,000 characters; each earlier turn stays under it.
const FILL_WORDS = 3_900;

const env = process.env as Record<string, string>;

export async function post(
  addr: string,
  path: string,
  bearer: string,
  body: object,
): Promise<Response> {
  const res = await fetch(`http://${addr}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Failure("voice_unreachable");
  });
  if (!res.ok) throw new Failure(`refused_${res.status}`);
  return res;
}

// A session on the voice at a port, started as a product's server would; log names its voice's log.
export async function startSession(port: number, log: string, body: object): Promise<Session> {
  const addr = `127.0.0.1:${port}`;
  const res = await post(addr, "/v1/sessions", env.VOICE_DEV_PRODUCT_KEY, body);
  return { ...(await res.json()), addr, log };
}

// Ends with the turn's ID and its stream, or fails with the kind voice logged when it ended the
// reply lost.
export async function turn(s: Session, words?: string): Promise<{ id: string; body: string }> {
  const log = `${env.WORK}/${s.log}.log`;
  const from = statSync(log).size;
  const request = {
    request_id: randomUUID(),
    ...(words === undefined ? { opening: true } : { words }),
  };
  const body = await (await post(s.addr, `/v1/sessions/${s.id}/turns`, s.ticket, request)).text();
  const ended = parseTurn(body);
  if (ended.event === "done") return { id: ended.turnId as string, body };
  throw new Failure(failureKind(log, from));
}

// A turn's stages are written once its reply has reached the caller, so they may land just after.
export async function stages(turnId: string, opening: boolean): Promise<Call> {
  const sql = `SELECT json_build_object('prompt', p.duration_ms, 'first', f.duration_ms, 'usage', r.details->'usage')
    FROM turn_stages r
    LEFT JOIN turn_stages f ON f.turn_id = r.turn_id AND f.stage = 'model_first_text'
    LEFT JOIN turn_stages p ON p.turn_id = r.turn_id AND p.stage = 'prompt'
    WHERE r.turn_id = :'t' AND r.stage = 'model_reply'`;
  const psql = "compose exec -T postgres psql -qAt -U voice -v".split(" ");
  psql.push(`t=${turnId}`, "-d", env.DB);
  for (let i = 0; i < 50; i++) {
    const out = execFileSync("docker", psql, { input: sql, encoding: "utf8" }).trim();
    if (out) {
      const row = JSON.parse(out) as {
        prompt: number | null;
        first: number | null;
        usage: Usage | null;
      };
      if (row.prompt === null || row.first === null) throw new Failure("no_first_text");
      return { opening, promptMs: row.prompt, firstTextMs: row.first, usage: row.usage };
    }
    await sleep(100);
  }
  throw new Failure("no_stages");
}

// The voice for each effort and model listens on its own port, counted up from the one filling
// earlier sessions, in the order performance-test.sh starts them.
export const voicePort = (setup: Setup) =>
  Number(env.VOICE_ADDR.split(":")[1]) +
  1 +
  EFFORTS.indexOf(setup.effort) * MODELS.length +
  MODELS.indexOf(setup.model);

// Conversations as a product's server and the user's browser hold them, each turn's numbers then
// read from the run's database.
function liveConverse(o: {
  sizes: Size[];
  turns: string[];
  carried: number;
  mock: string;
  filler: string;
  budget?: Budget;
}): Converse {
  const base = Number(env.VOICE_ADDR.split(":")[1]);
  const resume = readFileSync("seed/placeholder-user/resume.md", "utf8");
  const openingBound = new Map<string, number>();

  return async (setup, user) => {
    const size = o.sizes.find((s) => s.name === setup.size) as Size;
    const agent = agentId(setup);
    // Each conversation's context opens with a line of its own, as each user's own context would,
    // so no conversation reads another's from cache; only the agent's layer is shared.
    const context = `Notes for ${user}.\n\n${resume}`;
    const start = (port: number, log: string, continues?: string) =>
      startSession(port, log, {
        agent_id: agent,
        request_id: randomUUID(),
        user,
        continues,
        session_context: [{ name: "resume", content: context }],
      });
    let continues: string | undefined;
    if (size.continues) {
      // The earlier session, recorded on the fake model, its turns filling the carry's limit.
      const fill = await start(base, "voice-fill");
      for (let i = 0; i < Math.ceil(o.carried / FILL_WORDS) + 2; i++) {
        const at = (i * FILL_WORDS) % (o.filler.length - FILL_WORDS);
        await turn(fill, o.filler.slice(at, at + FILL_WORDS));
      }
      await post(fill.addr, `/v1/sessions/${fill.id}/end`, fill.ticket, {});
      continues = fill.id;
    }
    const s = await start(voicePort(setup), `voice-${setup.effort}-${setup.model}`, continues);
    // Until a call's usage is known its prompt is bounded by its characters, since in this ASCII
    // text a token holds at least one.
    const chars = agentFor(o.mock, setup, size, o.filler).length + context.length;
    let bound = openingBound.get(setupName(setup)) ?? chars + (continues ? o.carried : 0) + 2_000;
    const calls: Call[] = [];
    for (const words of [undefined, ...o.turns]) {
      const call = await budgeted(o.budget, setup.model, bound, () =>
        turn(s, words).then((t) => stages(t.id, words === undefined)),
      );
      calls.push(call);
      if (call.usage) {
        const next = o.turns[calls.length - 1]?.length ?? 0;
        bound = promptOf(call.usage) + call.usage.output_tokens + next + 500;
        if (call.opening) openingBound.set(setupName(setup), promptOf(call.usage) + 500);
      }
    }
    await post(s.addr, `/v1/sessions/${s.id}/end`, s.ticket, {});
    return calls;
  };
}

// The memory test's setups are each effort and model; their agent answers about the conversation.
const MEMORY: Size = { name: "memory", agent_chars: 0, continues: true };
const WITHOUT: Size = { name: "without", agent_chars: 0, continues: false };

const allSetups = (efforts: string[], models: string[], sizes: Size[]): Setup[] =>
  efforts.flatMap((effort) =>
    models.flatMap((model) => sizes.map((s) => ({ model, size: s.name, effort }))),
  );

// The output of a command, or nothing when it is missing or fails.
const quiet = (cmd: string, args: string[]) =>
  spawnSync(cmd, args, { encoding: "utf8" }).stdout?.trim() ?? "";

async function main() {
  const { values: f } = parseArgs({
    options: {
      count: { type: "string", default: "5" },
      effort: { type: "string" },
      quick: { type: "boolean", default: false },
      sizes: { type: "string" },
      turns: { type: "string" },
      budget: { type: "string" },
      agents: { type: "string" },
      replies: { type: "string" },
      "speed-only": { type: "boolean", default: false },
      "memory-only": { type: "boolean", default: false },
      "memory-count": { type: "string", default: "1" },
      conversation: { type: "string" },
      "questions-file": { type: "string" },
      questions: { type: "string" },
      "check-marker": { type: "string" },
    },
  });
  const data = JSON.parse(readFileSync(".claude/skills/measure/speed-test.json", "utf8"));
  const mock = readFileSync("agents/mock-interviewer.md", "utf8");
  const filler = data.filler.map((p: string) => readFileSync(p, "utf8")).join("\n\n");
  if (f.agents) {
    // performance-test.sh publishes every setup's agent once, whichever setups a run then picks.
    for (const setup of allSetups(EFFORTS, MODELS, data.sizes)) {
      const size = data.sizes.find((s: Size) => s.name === setup.size);
      writeFileSync(`${f.agents}/${agentId(setup)}.md`, agentFor(mock, setup, size, filler));
    }
    for (const setup of allSetups(EFFORTS, MODELS, [MEMORY])) {
      writeFileSync(`${f.agents}/${agentId(setup)}.md`, memoryAgentFor(mock, setup));
    }
    for (const setup of allSetups(EFFORTS, MODELS, [WITHOUT])) {
      writeFileSync(
        `${f.agents}/${agentId(setup)}.md`,
        memoryAgentFor(mock, setup, WITHOUT_PERSONA),
      );
    }
    return;
  }
  // The two files the memory test reads; another conversation is another pair of files.
  const dir = memoryDir(process.env);
  const memoryFiles = () => {
    const files = loadMemoryFiles(
      f.conversation ?? `${dir}/conversation.json`,
      f["questions-file"] ?? `${dir}/questions.json`,
    );
    checkCarry(files.conversation, data.carried_chars);
    return files;
  };
  if (f.replies) {
    // performance-test.sh starts the recording's fake model service on these, before the run.
    return writeFileSync(f.replies, JSON.stringify(scriptedReplies(memoryFiles().conversation)));
  }
  const provider = process.env.MODEL_PROVIDER ?? "claude-subscription";
  const budget = f.budget === undefined ? undefined : new Budget(Number(f.budget));
  const skip = skipped(provider, budget);
  if (skip) return console.log(skip);
  const count = Number(f.count);
  if (!(Number.isInteger(count) && count >= 1))
    throw new Error(`--count must be a whole number from 1, got ${f.count}`);
  if (budget && !(budget.dollars >= 0))
    throw new Error(`--budget must be dollars, got ${f.budget}`);
  if (f.effort && !EFFORTS.includes(f.effort))
    throw new Error(`--effort must be one of ${EFFORTS.join(", ")}`);
  const sizes: Size[] = data.sizes.filter(
    (s: Size) => !f.sizes || f.sizes.split(",").includes(s.name),
  );
  if (!sizes.length)
    throw new Error(`--sizes names none of ${data.sizes.map((s: Size) => s.name).join(", ")}`);
  const turns: string[] = data.turns.slice(0, f.turns === undefined ? undefined : Number(f.turns));
  const models = f.quick ? MODELS.slice(0, 1) : MODELS;
  const setups = allSetups(f.effort ? [f.effort] : EFFORTS, models, sizes);
  const memoryCount = Number(f["memory-count"]);
  if (!(Number.isInteger(memoryCount) && memoryCount >= 1))
    throw new Error(`--memory-count must be a whole number from 1, got ${f["memory-count"]}`);
  const memorySetups = f["speed-only"]
    ? []
    : allSetups(f.effort ? [f.effort] : EFFORTS, models, [MEMORY]);
  const files = memorySetups.length ? memoryFiles() : undefined;
  const questions = (files?.questions ?? []).slice(
    0,
    f.questions === undefined ? undefined : Number(f.questions),
  );
  if (f["check-marker"]) {
    const marks = JSON.parse(readFileSync(f["check-marker"], "utf8"));
    return console.log((await checkMarker(questions, marks, markerAsk(budget))).join("\n"));
  }

  const now = new Date();
  const meta: Meta = {
    started: now.toString().replace(/ \(.*\)$/, ""),
    hardware:
      [quiet("sysctl", ["-n", "hw.model"]), quiet("sysctl", ["-n", "machdep.cpu.brand_string"])]
        .filter(Boolean)
        .join(", ") || "unknown",
    commit:
      quiet("git", ["rev-parse", "--short", "HEAD"]) +
      (quiet("git", ["status", "--porcelain", "--untracked-files=no"])
        ? " with uncommitted changes"
        : ""),
    provider,
    count,
    turns: turns.length,
  };
  const path = createResultsFile(
    "docs/measurements",
    now.toISOString().replace(/[-:]/g, "").slice(0, 15),
  );
  const speedSetups = f["memory-only"] ? [] : setups;
  let speedDone: Conversation[] = [];
  let memoryDone: MemoryConversation[] = [];
  let known: Known = new Map();
  let stopped: string | undefined;
  const about = files && {
    source: files.conversation.source.name,
    conversationSha: files.conversationSha,
    questionsSha: files.questionsSha,
    sessions: files.conversation.sessions.length,
    chars: conversationChars(files.conversation),
    count: memoryCount,
  };
  const write = () => {
    const memory = about ? renderMemory(memorySetups, questions, memoryDone, known, about) : [];
    writeFileSync(path, renderResults(meta, speedSetups, speedDone, stopped, budget, memory));
  };
  write();
  const conversations = { sizes, turns, carried: data.carried_chars, mock, filler, budget };
  await runSpeedTest(speedSetups, count, liveConverse(conversations), (done, stop) => {
    speedDone = done;
    stopped = stop;
    write();
  });
  if (files && !stopped) {
    // The recording's voice listens on the port after the last setup's.
    const recordPort = voicePort({ model: MODELS[2], effort: EFFORTS[1], size: "" }) + 1;
    const effort = memorySetups[0]?.effort ?? EFFORTS[0];
    const { conversation } = files;
    const calls = liveMemory({ conversation, mock, effort, recordPort, budget });
    await runMemoryTest(memorySetups, memoryCount, questions, calls, (done, k, stop) => {
      memoryDone = done;
      known = k;
      stopped = stop;
      write();
    });
  }
  console.log(`${readFileSync(path, "utf8")}\nwritten to ${path}`);
}

if (import.meta.main) {
  await main().catch((e) => {
    if (!(e instanceof Refused)) throw e;
    console.error(
      `the memory test won't run: ${e.message}; --speed-only runs the speed test alone`,
    );
    process.exit(1);
  });
}

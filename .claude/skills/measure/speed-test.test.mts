import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  agentFor,
  agentId,
  Budget,
  budgeted,
  type Call,
  type Conversation,
  type Converse,
  callCost,
  createResultsFile,
  Failure,
  failureKind,
  parseTurn,
  renderResults,
  runSpeedTest,
  type Setup,
  skipped,
  type Usage,
  worstCost,
} from "./speed-test.mts";

const [haiku, opus]: Setup[] = [
  { model: "claude-haiku-5-5", size: "small", effort: "default" },
  { model: "claude-opus-5-5", size: "carried", effort: "low" },
];
const setups = [haiku, opus];
const meta = { started: "", hardware: "", commit: "", provider: "fake", count: 2, turns: 2 };
const use = (input: number, cached: number, write: number): Usage => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_tokens: write,
  output_tokens: 40,
});
const call = (opening: boolean, promptMs: number, firstTextMs: number, usage: Usage | null) =>
  ({ opening, promptMs, firstTextMs, usage }) as Call;
// A cold opening (nothing from cache) waiting 1200 ms, then later turns waiting 900 and 1000 ms.
const coldCalls = () => [
  call(true, 100, 1100, use(500, 0, 1500)),
  call(false, 50, 850, use(100, 1900, 0)),
  call(false, 50, 950, use(100, 1900, 0)),
];
// A warm opening (three quarters from cache) waiting 800 ms, then later turns of 900 and 1100 ms.
const warmCalls = () => [
  call(true, 100, 700, use(500, 1500, 0)),
  call(false, 50, 850, use(100, 1900, 0)),
  call(false, 50, 1050, use(100, 1900, 0)),
];
const tempDir = () => mkdtempSync(join(tmpdir(), "speed-test-"));
const row = (text: string, setup: Setup) =>
  text.split("\n").find((l) => l.startsWith(`| ${setup.model} ${setup.effort} ${setup.size} |`));
const coldRow = (setup: Setup, failed: number) =>
  `| ${setup.model} ${setup.effort} ${setup.size} | 2000 | 1 | 1200 / 1200 | 0% | 0 | - | - | 950 / 990 | 95% | 50 / 90 | - | 1 | ${failed} |`;

// Runs the speed test on a fake, writing the results file after each conversation as the program does.
async function speedTest(cs: Setup[], count: number, converse: Converse) {
  const path = createResultsFile(tempDir(), "20261217T000000");
  const out = { done: [] as Conversation[], stopped: undefined as string | undefined, path };
  await runSpeedTest(cs, count, converse, (done, stopped) => {
    out.done = [...done];
    out.stopped = stopped;
    writeFileSync(path, renderResults(meta, cs, done, stopped));
  });
  return out;
}

test("the setups take turns, each conversation with a user of its own", async () => {
  const order: string[] = [];
  const users = new Set<string>();
  await speedTest(setups, 3, async (setup, user) => {
    order.push(setup.size);
    users.add(user);
    return coldCalls();
  });
  assert.deepEqual(order, ["small", "carried", "small", "carried", "small", "carried"]);
  assert.equal(users.size, 6);
});

test("each setup's columns: openings classed cold or warm by their cache, waits, count", () => {
  const done: Conversation[] = [
    { setup: haiku, index: 0, calls: coldCalls() },
    { setup: haiku, index: 1, calls: warmCalls() },
  ];
  assert.equal(
    row(renderResults(meta, setups, done), haiku),
    "| claude-haiku-5-5 default small | 2000 | 1 | 1200 / 1200 | 0% | 1 | 800 / 800 | 75% | 950 / 1070 | 95% | 50 / 100 | 15 | 2 | 0 |",
  );
});

test("a failed conversation is recorded with its kind and the run goes on", async () => {
  let n = 0;
  const run = await speedTest(setups, 2, async () => {
    if (n++ === 1) throw new Failure("overloaded");
    return coldCalls();
  });
  assert.equal(run.done.length, 4);
  assert.match(
    readFileSync(run.path, "utf8"),
    /claude-opus-5-5 low carried, conversation 1: overloaded/,
  );
});

for (const kind of ["quota", "auth"]) {
  test(`${kind} stops the run, and the results file keeps what finished`, async () => {
    let n = 0;
    const run = await speedTest(setups, 5, async () => {
      if (n++ === 2) throw new Failure(kind);
      return coldCalls();
    });
    assert.equal(n, 3);
    const text = readFileSync(run.path, "utf8");
    assert.match(text, new RegExp(`Stopped early: ${kind}`));
    assert.equal(row(text, haiku), coldRow(haiku, 1));
    assert.equal(row(text, opus), coldRow(opus, 0));
  });
}

test("a failure's kind is read from the lines voice logged after the turn began", async () => {
  const log = join(tempDir(), "voice.log");
  const line = (fields: object) =>
    `${JSON.stringify({ msg: "the model's reply failed", ...fields })}\n`;
  writeFileSync(log, line({ kind: "quota" }));
  let from = statSync(log).size;
  assert.equal(failureKind(log, from), "unknown");
  appendFileSync(log, line({}));
  assert.equal(failureKind(log, from), "unknown");
  from = statSync(log).size;
  appendFileSync(log, line({ kind: "quota" }));
  const run = await speedTest(setups, 3, async () => {
    throw new Failure(failureKind(log, from));
  });
  assert.equal(run.done.length, 1);
  assert.equal(run.stopped, "quota");
});

test("the API route is skipped without a budget, the subscription route never", () => {
  assert.match(skipped("claude-api") ?? "", /skipped without a budget/);
  assert.equal(skipped("claude-api", new Budget(5)), undefined);
  assert.equal(skipped("claude-subscription"), undefined);
});

test("the budget stops the run before a call whose largest cost would pass it", async () => {
  const budget = new Budget(worstCost(opus.model, 100_000) * 2.5);
  let made = 0;
  const unreported = async () => {
    made++;
    return call(true, 0, 0, null);
  };
  const run = await speedTest([opus], 5, async (setup) => [
    await budgeted(budget, setup.model, 100_000, unreported),
    await budgeted(budget, setup.model, 100_000, unreported),
  ]);
  assert.equal(made, 2);
  assert.equal(run.stopped, "budget");
  assert.ok(budget.spent <= budget.dollars);
  await assert.rejects(budgeted(new Budget(0), opus.model, 1, unreported), Failure);
});

test("a failed call is counted at its worst, so the budget still holds", async () => {
  const budget = new Budget(worstCost(opus.model, 100_000) * 1.5);
  let made = 0;
  const run = await speedTest([opus], 3, async (setup) => [
    await budgeted(budget, setup.model, 100_000, async () => {
      made++;
      throw new Failure("overloaded");
    }),
  ]);
  assert.deepEqual(
    run.done.map((c) => c.failed),
    ["overloaded", "budget"],
  );
  assert.equal(made, 1);
});

test("a cost is counted at Haiku's long prices past 100,000 tokens of prompt", () => {
  const long = { ...use(0, 0, 200_000), output_tokens: 0 };
  assert.equal(callCost(haiku.model, long).toFixed(4), (0.2 * 0.5 * 1.25).toFixed(4));
  const expected = (10 * 4 + 2000 * 0.2 + 40 * 20) / 1e6;
  assert.equal(callCost(opus.model, use(10, 2000, 0)).toFixed(6), expected.toFixed(6));
});

test("each setup's agent has its own ID and first line, no summary or model, within the cap", () => {
  const mock = readFileSync(
    new URL("../../../agents/mock-interviewer.md", import.meta.url),
    "utf8",
  );
  const filler = "Plain filler text. ".repeat(20_000);
  const size = (agent_chars: number) => ({ name: "s", agent_chars, continues: false });
  const small = agentFor(mock, haiku, size(0), filler);
  assert.notEqual(agentId(haiku), agentId(opus));
  assert.match(small, new RegExp(`^id: ${agentId(haiku)}$`, "m"));
  assert.match(small, /^---\nSpeed test setup: claude-haiku-5-5 default small\.$/m);
  assert.doesNotMatch(small, /^(summary|model):/m);
  assert.equal(agentFor(mock, opus, size(260_000), filler).length, 260_000);
  assert.throws(() => agentFor(mock, opus, size(300_000), filler));
});

test("each run writes a new file and never overwrites one", () => {
  const dir = tempDir();
  const first = createResultsFile(dir, "20261217T000000");
  writeFileSync(first, "an earlier run");
  assert.notEqual(createResultsFile(dir, "20261217T000000"), first);
  assert.equal(readFileSync(first, "utf8"), "an earlier run");
});

test("no reply's text is kept from a turn's stream", () => {
  const text = 'event: text\ndata: {"text":"Tell me about the rebuild."}\n\n';
  assert.equal(parseTurn(`${text}event: done\ndata: {"turn_id":"t1"}\n\n`).turnId, "t1");
  assert.equal(parseTurn(`${text}event: lost\ndata: {}\n\n`).event, "lost");
});

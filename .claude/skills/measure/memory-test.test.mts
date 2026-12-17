import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  type Conversation,
  checkCarry,
  checkMarker,
  conversationChars,
  type Known,
  loadMemoryFiles,
  type MemoryConversation,
  mark,
  markerAsk,
  memoryAgentFor,
  type Question,
  Refused,
  recordConversation,
  renderMemory,
  runMemoryTest,
  scriptedReplies,
  sha256,
} from "./memory-test.mts";
import { Budget, Failure, type Setup } from "./speed-test.mts";

const example = (name: string) => new URL(`memory-example/${name}.json`, import.meta.url).pathname;
const exampleConversation = readFileSync(example("conversation"), "utf8");
const exampleQuestions = readFileSync(example("questions"), "utf8");
const temps: string[] = [];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
// Writes a conversation file and a questions file written for it into a folder of their own.
function files(conversation: object, questions?: object) {
  temps.push(mkdtempSync(join(tmpdir(), "memory-test-")));
  const dir = temps.at(-1) as string;
  const text = JSON.stringify(conversation);
  writeFileSync(join(dir, "conversation.json"), text);
  const q = questions ?? { ...JSON.parse(exampleQuestions), conversation: sha256(text) };
  writeFileSync(join(dir, "questions.json"), JSON.stringify(q));
  return [join(dir, "conversation.json"), join(dir, "questions.json")] as const;
}
const conversation = () => JSON.parse(exampleConversation) as Conversation;

test("the example files load, each named in the results by its sha256", () => {
  const loaded = loadMemoryFiles(example("conversation"), example("questions"));
  assert.equal(loaded.conversation.sessions.length, 2);
  assert.equal(loaded.questions.length, 2);
  assert.equal(loaded.conversationSha, sha256(exampleConversation));
  assert.equal(loaded.questionsSha, sha256(exampleQuestions));
});

test("a missing file, or questions written for another conversation, refuse the memory test", () => {
  assert.throws(() => loadMemoryFiles("/nowhere/conversation.json", example("questions")), Refused);
  assert.throws(() => loadMemoryFiles(example("conversation"), "/nowhere/q.json"), /is missing/);
  const changed = conversation();
  changed.sessions[0][1].content = "I started at Bramley in 1972.";
  const [c] = files(changed);
  assert.throws(() => loadMemoryFiles(c, example("questions")), /another conversation/);
});

test("a turn's role is only user or agent, and turns alternate", () => {
  for (const role of ["narrator", "assistant", "agent"]) {
    const bad = conversation();
    bad.sessions[0][1].role = role as "user";
    assert.throws(() => loadMemoryFiles(...files(bad)), /role must be user or agent|same role/);
  }
  const noSession = { ...conversation(), sessions: [[]] };
  assert.throws(() => loadMemoryFiles(...files(noSession)), /has no turns/);
  const outOfRange = JSON.parse(exampleQuestions);
  outOfRange.conversation = sha256(JSON.stringify(conversation()));
  outOfRange.questions[1].session = 3;
  assert.throws(() => loadMemoryFiles(...files(conversation(), outOfRange)), /a session of/);
});

test("the fake's script: each session's opening, then the agent's reply to each user turn", () => {
  assert.deepEqual(scriptedReplies(conversation()), [
    "Tell me how you started at the canal.",
    "What did a day look like?",
    "Thank you.",
    "Shall we pick up where we stopped?",
    "Who made them?",
    "Thank you.",
  ]);
});

test("a conversation longer than the carry is refused", () => {
  const c = conversation();
  checkCarry(c, conversationChars(c));
  assert.throws(() => checkCarry(c, conversationChars(c) - 1), /longer than the carry/);
});

test("a memory agent drops the mock interviewer's summary, model and documents", () => {
  const mock = readFileSync(
    new URL("../../../agents/mock-interviewer.md", import.meta.url),
    "utf8",
  );
  const agent = memoryAgentFor(mock, { model: "claude-haiku-5-5", effort: "low", size: "memory" });
  assert.match(mock, /^summary:/m);
  assert.doesNotMatch(agent, /^(summary|model|session_context):/m);
  assert.match(agent, /^opens: agent$/m);
});

test("a recorded reply off the script fails the recording", async () => {
  const setup: Setup = { model: "claude-haiku-5-5", effort: "default", size: "memory" };
  const voice = (replies: string[]) => ({
    startSession: async () => ({ id: "s1", ticket: "t", addr: "a", log: "l" }),
    turn: async () => ({
      id: "t1",
      body: `event: text\ndata: ${JSON.stringify({ text: replies.shift() })}\n\nevent: done\ndata: {}\n\n`,
    }),
    post: async () => new Response(),
  });
  const play = (replies: string[]) =>
    recordConversation(0, setup, "u", conversation(), voice(replies));
  const script = scriptedReplies(conversation());
  assert.equal(await play(script.map((r) => ` ${r} `)), "s1");
  await assert.rejects(play(["Tell me how you started at the canal.", "Another line."]), (e) => {
    return e instanceof Failure && e.kind === "recording_out_of_step";
  });
});

const haiku: Setup = { model: "claude-haiku-5-5", effort: "default", size: "memory" };
const opus: Setup = { model: "claude-opus-5-5", effort: "low", size: "memory" };
const question = (id: string, labels: string[]): Question => ({
  id,
  question: `Question text ${id}?`,
  answer: `Expected answer ${id}.`,
  session: 1,
  passage: `Passage text ${id}.`,
  labels,
});
const qs = {
  questions: [
    question("q1", ["early", "once", "detail", "one fact"]),
    question("q2", ["early", "repeated", "gist", "one fact"]),
    question("q3", ["late", "repeated", "detail", "two facts"]),
  ],
};

// A run on fakes: grades[model][question] marks the answers with the conversation, known[model]
// lists the questions each model answers correctly without it.
async function memoryTest(
  setups: Setup[],
  grades: Record<string, Record<string, string>>,
  known: Record<string, string[]> = {},
) {
  const kept: object[][] = [];
  const out = { done: [] as MemoryConversation[], known: new Map() as Known, stopped: "" };
  await runMemoryTest(
    setups,
    1,
    qs.questions,
    {
      without: async (model, _user, words) =>
        known[model]?.some((id) => words.endsWith(`Question text ${id}?`))
          ? `Answer without ${model}: known`
          : "Answer without: not known",
      converse: async (setup, _user, questions) =>
        questions.map((q) => ({ text: `Answer ${setup.model} ${q.id}`, waitMs: 1000 })),
      mark: async (q, answer) => {
        if (answer.startsWith("Answer without"))
          return answer.endsWith("known") && !answer.endsWith("not known") ? "correct" : "missing";
        const model = answer.split(" ")[1];
        return grades[model]?.[q.id] ?? "unmarked";
      },
      keep: (_name, answers) => kept.push(answers),
    },
    (done, k, stopped) => {
      out.done = [...done];
      out.known = k;
      out.stopped = stopped ?? "";
    },
  );
  const text = renderMemory(setups, qs.questions, out.done, out.known, {
    source: "A made-up source",
    conversationSha: "c".repeat(64),
    questionsSha: "d".repeat(64),
    sessions: 3,
    chars: 1000,
    count: 1,
  }).join("\n");
  return { ...out, kept, text };
}
const memoryRow = (text: string, name: string) =>
  text.split("\n").find((l) => l.startsWith(`| ${name} | `) && !l.includes(" wrong"));
const labelRow = (text: string, name: string) =>
  text.split("\n").find((l) => l.startsWith(`| ${name} | `) && l.includes(" wrong"));

test("a question a model answers correctly without the conversation is left out of its scores", async () => {
  const all = { q1: "correct", q2: "correct", q3: "wrong" };
  const run = await memoryTest(
    [haiku, opus],
    { "claude-haiku-5-5": all, "claude-opus-5-5": all },
    {
      "claude-opus-5-5": ["q1"],
    },
  );
  assert.equal(
    memoryRow(run.text, "claude-haiku-5-5 default"),
    "| claude-haiku-5-5 default | 3 | 2 | 1 | 0 | 0 | 0 | 0 | 1000 / 1000 | 1 | 0 |",
  );
  assert.equal(
    memoryRow(run.text, "claude-opus-5-5 low"),
    "| claude-opus-5-5 low | 2 | 1 | 1 | 0 | 0 | 1 | 0 | 1000 / 1000 | 1 | 0 |",
  );
});

test("scores are given per label, of the counted answers", async () => {
  const run = await memoryTest([haiku], {
    "claude-haiku-5-5": { q1: "correct", q2: "partial", q3: "wrong" },
  });
  assert.equal(
    labelRow(run.text, "claude-haiku-5-5 default"),
    "| claude-haiku-5-5 default | 2 / 2, 0 wrong | 0 / 1, 1 wrong | 1 / 1, 0 wrong | 1 / 2, 1 wrong | 1 / 1, 0 wrong | 1 / 2, 1 wrong | 2 / 2, 0 wrong | 0 / 1, 1 wrong |",
  );
});

test("an answer the marker can't mark is unmarked, never correct", async () => {
  const q = qs.questions[0];
  const replies = ['{"grade":"excellent"}', "not JSON", "{}", '"correct"'];
  for (const reply of replies)
    assert.equal(await mark(async () => reply, q, "An answer."), "unmarked");
  assert.equal(
    await mark(
      async () => {
        throw new Failure("overloaded");
      },
      q,
      "An answer.",
    ),
    "unmarked",
  );
  assert.equal(await mark(async () => '{"grade":"partial"}', q, "An answer."), "partial");
  await assert.rejects(
    mark(
      async () => {
        throw new Failure("quota");
      },
      q,
      "An answer.",
    ),
    Failure,
  );
  const run = await memoryTest([haiku], {});
  assert.equal(
    memoryRow(run.text, "claude-haiku-5-5 default"),
    "| claude-haiku-5-5 default | 3 | 0 | 0 | 0 | 3 | 0 | 0 | 1000 / 1000 | 1 | 0 |",
  );
});

test("the results hold no question's or answer's text, which is kept outside only", async () => {
  const run = await memoryTest(
    [haiku, opus],
    { "claude-haiku-5-5": { q1: "correct" } },
    {
      "claude-haiku-5-5": ["q2"],
    },
  );
  for (const word of ["Question text", "Expected answer", "Passage text", "Answer ", "q1", "q2"])
    assert.ok(!run.text.includes(word), word);
  assert.match(run.text, /A made-up source, 3 sessions.*\n.*sha256 c{64}, questions sha256 d{64}/);
  assert.ok(JSON.stringify(run.kept).includes("Answer claude-haiku-5-5 q1"));
});

test("the marker check counts the hand marks it agrees with", async () => {
  const lines = await checkMarker(
    qs.questions,
    [
      { question: "q1", answer: "One.", grade: "correct" },
      { question: "q2", answer: "Two.", grade: "wrong" },
    ],
    async () => '{"grade":"correct"}',
  );
  assert.equal(lines[0], "The marker agrees with 1 of 2 hand marks.");
  assert.equal(lines[1], "- hand mark 2 (q2): by hand wrong, marker correct");
});

// A run on fakes whose check without the conversation and memory conversations fail as given.
async function failingRun(without: () => Promise<string>, converse: () => Promise<never>) {
  const run = { stopped: "", conversed: 0, known: new Map() as Known };
  await runMemoryTest(
    [haiku, opus],
    2,
    qs.questions,
    {
      without,
      converse: async () => {
        run.conversed++;
        return converse();
      },
      mark: async () => "missing",
      keep: () => {},
    },
    (_done, known, stopped) => {
      run.known = known;
      run.stopped = stopped ?? "";
    },
  );
  return run;
}

test("a usage limit, a failed login or a spent budget in the check without the conversation stops the run", async () => {
  for (const kind of ["quota", "auth", "budget"]) {
    const run = await failingRun(
      async () => {
        throw new Failure(kind);
      },
      async () => {
        throw new Failure("overloaded");
      },
    );
    assert.equal(run.stopped, kind);
    assert.equal(run.conversed, 0);
  }
  const run = await failingRun(
    async () => {
      throw new Failure("overloaded");
    },
    async () => {
      throw new Failure("overloaded");
    },
  );
  assert.equal(run.known.get(haiku.model)?.unsure, 3);
  assert.equal(run.conversed, 4);
});

test("a failed recording stops the memory part at the first memory conversation", async () => {
  const run = await failingRun(
    async () => "Not known.",
    async () => {
      throw new Failure("recording_out_of_step");
    },
  );
  assert.equal(run.stopped, "recording_out_of_step");
  assert.equal(run.conversed, 1);
});

test("a marking call is refused before it is made when the budget can't cover it", async () => {
  await assert.rejects(markerAsk(new Budget(0))("Instructions.", "Words.", {}), (e) => {
    return e instanceof Failure && e.kind === "budget";
  });
});

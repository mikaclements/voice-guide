import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  type Conversation,
  checkCarry,
  conversationChars,
  loadMemoryFiles,
  memoryAgentFor,
  Refused,
  recordConversation,
  scriptedReplies,
  sha256,
} from "./memory-test.mts";
import { Failure, type Setup } from "./speed-test.mts";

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

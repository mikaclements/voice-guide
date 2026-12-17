// The memory test's files and recording: a conversation file, a long conversation that really
// happened, and a questions file written for it, both kept in a folder outside the repository; the
// conversation is played into voice as a user's earlier sessions, the user's turns typed and the
// agent's read by a fake model service from a file of scripted replies.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  agentId,
  type Budget,
  budgeted,
  Failure,
  post,
  type Setup,
  STOPS,
  stages,
  startSession,
  turn,
  type Usage,
  voicePort,
} from "./speed-test.mts";

export type Turn = { role: "user" | "agent"; content: string };
// A conversation file: where it came from, who the user is in it, and each session's turns.
export type Conversation = {
  source: { name: string; url: string };
  narrator: string;
  sessions: Turn[][];
};
// How hard a question is: said early or late, once or more than once, the gist or an exact detail,
// one fact or two from far apart.
export const LABELS = [
  "early",
  "late",
  "once",
  "repeated",
  "gist",
  "detail",
  "one fact",
  "two facts",
];
// session is the session of the conversation the answer comes from, counted from 1.
export type Question = {
  id: string;
  question: string;
  answer: string;
  session: number;
  passage: string;
  labels: string[];
};
// A questions file names the conversation file it was written for by that file's sha256.
export type Questions = { conversation: string; questions: Question[] };
export type MemoryFiles = {
  conversation: Conversation;
  questions: Question[];
  conversationSha: string;
  questionsSha: string;
};

// Why the memory test won't run: a file missing, malformed or written for another conversation.
export class Refused extends Error {}

const env = process.env as Record<string, string>;

export const memoryDir = (env: Record<string, string | undefined>) =>
  env.VOICE_GUIDE_MEMORY_DIR ||
  join(homedir(), "Library/Application Support/voice-guide/memory-test");

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function readJson(path: string): { data: unknown; sha: string } {
  if (!existsSync(path)) throw new Refused(`${path} is missing`);
  const text = readFileSync(path, "utf8");
  try {
    return { data: JSON.parse(text), sha: sha256(text) };
  } catch {
    throw new Refused(`${path} is not JSON`);
  }
}

// Both files, refused unless the conversation's turns alternate between the user and the agent and
// the questions were written for this very conversation.
export function loadMemoryFiles(conversationPath: string, questionsPath: string): MemoryFiles {
  const c = readJson(conversationPath);
  const q = readJson(questionsPath);
  const conversation = c.data as Conversation;
  const bad = (why: string) => new Refused(`${conversationPath}: ${why}`);
  const { source, narrator, sessions } = conversation ?? {};
  if (typeof source?.name !== "string" || typeof source.url !== "string" || !narrator)
    throw bad("needs a source with a name and a url, and a narrator");
  if (!Array.isArray(sessions) || !sessions.length) throw bad("has no sessions");
  for (const [i, turns] of sessions.entries()) {
    if (!Array.isArray(turns) || !turns.length) throw bad(`session ${i + 1} has no turns`);
    for (const [j, t] of turns.entries()) {
      const at = `session ${i + 1}, turn ${j + 1}`;
      if (t?.role !== "user" && t?.role !== "agent") throw bad(`${at}: role must be user or agent`);
      if (typeof t.content !== "string" || !t.content.trim()) throw bad(`${at} has no content`);
      if (turns[j - 1]?.role === t.role) throw bad(`${at} has the same role as the turn before`);
    }
  }
  const questions = q.data as Questions;
  if (questions?.conversation !== c.sha)
    throw new Refused(
      `${questionsPath} was written for another conversation than ${conversationPath}`,
    );
  if (!Array.isArray(questions.questions) || !questions.questions.length)
    throw new Refused(`${questionsPath} has no questions`);
  const fields = ["id", "question", "answer", "passage"] as const;
  for (const x of questions.questions) {
    const inRange = Number.isInteger(x.session) && x.session >= 1 && x.session <= sessions.length;
    if (
      !fields.every((f) => typeof x[f] === "string" && x[f]) ||
      !inRange ||
      !x.labels?.length ||
      !x.labels.every((l) => LABELS.includes(l))
    )
      throw new Refused(
        `${questionsPath}: ${x.id ?? "a question"} needs an id, question, answer, passage, a session of the conversation and labels from ${LABELS.join(", ")}`,
      );
  }
  return {
    conversation,
    questions: questions.questions,
    conversationSha: c.sha,
    questionsSha: q.sha,
  };
}

// For a session that starts with the user or ends with them, which the fake must still answer.
const OPENING = "Shall we pick up where we stopped?";
const CLOSING = "Thank you.";

// A session as voice plays it: the agent's opening, then each user turn with the agent's reply.
function voiceTurns(turns: Turn[]) {
  const opening = turns[0].role === "agent" ? turns[0].content : OPENING;
  const played = turns.flatMap((t, i) =>
    t.role === "user" ? [{ words: t.content, reply: turns[i + 1]?.content ?? CLOSING }] : [],
  );
  return { opening, turns: played };
}

// The fake's replies in the order the recording asks for them: each session's opening, then the
// reply to each user turn.
export const scriptedReplies = (c: Conversation) =>
  c.sessions.map(voiceTurns).flatMap((s) => [s.opening, ...s.turns.map((t) => t.reply)]);

// Characters the whole conversation takes in a continued session's carry.
export const conversationChars = (c: Conversation) =>
  c.sessions
    .map(voiceTurns)
    .reduce(
      (n, s) =>
        n + s.opening.length + s.turns.reduce((m, t) => m + t.words.length + t.reply.length, 0),
      0,
    );

// Refuses a conversation that the carry would cut, since a question about a turn left out would
// score the limit rather than the model.
export function checkCarry(c: Conversation, carried: number) {
  if (conversationChars(c) > carried)
    throw new Refused(`the conversation is longer than the carry of ${carried} characters`);
}

export const memoryName = (setup: Setup) => `${setup.model} ${setup.effort}`;

const PERSONA = `You are an oral historian. Over earlier sessions you recorded an interview with the user about their work and career, and those sessions come with this conversation. The user now asks about what they said in it. Answer each question in one or two plain sentences, from the interview where it covers the question; if you can't tell, say so.`;

// The check without the conversation asks an agent that claims no interview, so a model can show
// what it already knows.
export const WITHOUT_PERSONA = "Answer from what you know. If you don't know, say so.";

// The mock interviewer's settings with a persona that answers questions about the interview. It
// opens, so the recording's opening turns take the agent's first line of each session.
export function memoryAgentFor(mock: string, setup: Setup, persona = PERSONA): string {
  const [, settings] = mock.match(/^---\n([\s\S]*?)\n---\n/) as RegExpMatchArray;
  const kept = settings
    .replace(/^summary:.*\n(?:[ \t].*\n?)*/m, "")
    .replace(/^(model|session_context):.*\n?/gm, "")
    .replace(/^id: .*/m, `id: ${agentId(setup)}`)
    .replace(/^name: .*/m, `name: Memory test ${memoryName(setup)}`)
    .replace(
      /^description: .*/m,
      "description: Answers questions about an interview recorded earlier.",
    );
  return `---\n${kept.trimEnd()}\n---\nMemory test setup: ${memoryName(setup)}.\n\n${persona}\n`;
}

// The text of a turn's stream, for checking the recording against the script.
export function replyText(body: string): string {
  let event = "";
  let text = "";
  for (const line of body.split("\n")) {
    if (line.startsWith("event: ")) event = line.slice(7);
    else if (line.startsWith("data: ") && event === "text") text += JSON.parse(line.slice(6)).text;
  }
  return text;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

// Plays the conversation into the recording voice, each session continuing the one before, and
// returns the newest session's ID. A reply off the script fails the recording, since every later
// turn would then be answered with the wrong line.
export async function recordConversation(
  port: number,
  setup: Setup,
  user: string,
  conversation: Conversation,
  voice = { startSession, turn, post },
): Promise<string> {
  let continues: string | undefined;
  for (const session of conversation.sessions.map(voiceTurns)) {
    const s = await voice.startSession(port, "voice-record", {
      agent_id: agentId(setup),
      request_id: randomUUID(),
      user,
      continues,
    });
    const replies = [session.opening, ...session.turns.map((t) => t.reply)];
    for (const [i, words] of [undefined, ...session.turns.map((t) => t.words)].entries()) {
      const { body } = await voice.turn(s, words);
      if (collapse(replyText(body)) !== collapse(replies[i]))
        throw new Failure("recording_out_of_step");
    }
    await voice.post(s.addr, `/v1/sessions/${s.id}/end`, s.ticket, {});
    continues = s.id;
  }
  return continues as string;
}

export const GRADES = ["correct", "partial", "wrong", "missing"];
export type Answer = { id: string; grade: string; waitMs: number };
export type MemoryConversation = {
  setup: Setup;
  index: number;
  answers: Answer[];
  failed?: string;
};
// Per model, the questions it answered correctly with no conversation, left out of its scores, and
// how many of those checks failed or stayed unmarked, which could hide a question it knows.
export type Known = Map<string, { correct: Set<string>; unsure: number }>;
// A usage limit, a failed login or a spent budget ends the run; a failed recording ends the memory
// part, since each later memory conversation records the same way.
const stops = (kind: string) => STOPS.has(kind) || kind.startsWith("recording_");

// An ask outside any session with a JSON schema, as the marking model service takes it.
export type Ask = (instructions: string, words: string, schema: object) => Promise<string>;

const MARKING = `You mark one answer to a question about an interview. You get the question, the expected answer, the passage of the interview it comes from, and the answer given. Grade it: correct when it holds what the expected answer says, in any words, extra true detail allowed; partial when it holds some of it, or is right but vague; wrong when it says something the passage or the expected answer contradicts; missing when it gives no answer, such as saying it doesn't know or wasn't told.`;
const MARK_SCHEMA = {
  type: "object",
  properties: { grade: { type: "string", enum: GRADES } },
  required: ["grade"],
  additionalProperties: false,
};

// The marker's grade, or unmarked when its reply isn't one: an answer is never counted correct
// without a grade saying so. A usage limit, a failed login or a spent budget still stops the run.
export async function mark(ask: Ask, q: Question, answer: string): Promise<string> {
  const words = `Question: ${q.question}\n\nExpected answer: ${q.answer}\n\nPassage: ${q.passage}\n\nAnswer given: ${answer}`;
  try {
    const grade = JSON.parse(await ask(MARKING, words, MARK_SCHEMA))?.grade;
    return GRADES.includes(grade) ? grade : "unmarked";
  } catch (e) {
    if (e instanceof Failure && STOPS.has(e.kind)) throw e;
    return "unmarked";
  }
}

export type HandMark = { question: string; answer: string; grade: string };

// How often the marker gives the grade a person gave, so its scores are trusted only once it agrees.
export async function checkMarker(
  questions: Question[],
  marks: HandMark[],
  ask: Ask,
): Promise<string[]> {
  const lines: string[] = [];
  let agreed = 0;
  for (const [i, m] of marks.entries()) {
    const q = questions.find((x) => x.id === m.question);
    if (!q) throw new Refused(`hand mark ${i + 1} names no question: ${m.question}`);
    const grade = await mark(ask, q, m.answer);
    if (grade === m.grade) agreed++;
    else lines.push(`- hand mark ${i + 1} (${m.question}): by hand ${m.grade}, marker ${grade}`);
  }
  return [`The marker agrees with ${agreed} of ${marks.length} hand marks.`, ...lines];
}

export type MemoryCalls = {
  // A question asked of a model by a fresh user in a fresh session, with no conversation.
  without(model: string, user: string, words: string): Promise<string>;
  // The conversation recorded under the user and continued on the setup's voice, then each question
  // asked; each answer's text and wait.
  converse(
    setup: Setup,
    user: string,
    questions: Question[],
  ): Promise<{ text: string; waitMs: number }[]>;
  mark(q: Question, answer: string): Promise<string>;
  // Writes answers to the folder outside the repository, never to the results file.
  keep(name: string, answers: object[]): void;
};

// First each question once per model without the conversation, then the memory conversations,
// the setups taking turns as the speed test's do.
export async function runMemoryTest(
  setups: Setup[],
  count: number,
  questions: Question[],
  calls: MemoryCalls,
  onDone: (done: MemoryConversation[], known: Known, stopped?: string) => void,
): Promise<void> {
  const run = randomUUID().slice(0, 8);
  const known: Known = new Map();
  const done: MemoryConversation[] = [];
  const stop = (e: unknown) => {
    if (!(e instanceof Failure && STOPS.has(e.kind))) return false;
    onDone(done, known, e.kind);
    return true;
  };
  for (const model of [...new Set(setups.map((s) => s.model))]) {
    const check = { correct: new Set<string>(), unsure: 0 };
    known.set(model, check);
    const kept: object[] = [];
    for (const q of questions) {
      try {
        const text = await calls.without(
          model,
          `memory-test-${run}-without-${model}-${q.id}`,
          q.question,
        );
        const grade = await calls.mark(q, text);
        if (grade === "correct") check.correct.add(q.id);
        if (grade === "unmarked") check.unsure++;
        kept.push({ id: q.id, answer: text, grade });
      } catch (e) {
        if (stop(e)) return;
        check.unsure++;
        kept.push({ id: q.id, failed: e instanceof Failure ? e.kind : "error" });
      }
    }
    calls.keep(`${run}-without-${model}`, kept);
    console.log(
      `${model} without the conversation: ${check.correct.size} of ${questions.length} correct, ${check.unsure} failed or unmarked`,
    );
  }
  onDone(done, known);
  for (let index = 0; index < count; index++) {
    for (const setup of setups) {
      const c: MemoryConversation = { setup, index, answers: [] };
      const name = `${run}-${memoryName(setup).replaceAll(" ", "-")}-${index}`;
      try {
        const replies = await calls.converse(setup, `memory-test-${name}`, questions);
        const kept: object[] = [];
        for (const [i, r] of replies.entries()) {
          const q = questions[i];
          const grade = await calls.mark(q, r.text);
          c.answers.push({ id: q.id, grade, waitMs: r.waitMs });
          kept.push({ id: q.id, answer: r.text, grade, wait_ms: r.waitMs });
        }
        calls.keep(name, kept);
      } catch (e) {
        c.failed = e instanceof Failure ? e.kind : "error";
        if (!(e instanceof Failure)) console.error(e);
      }
      done.push(c);
      console.log(
        `${memoryName(setup)} #${index + 1}: ${c.failed ?? c.answers.map((a) => a.grade).join(" ")}`,
      );
      const stopped = c.failed && stops(c.failed) ? c.failed : undefined;
      if (stopped?.startsWith("recording_"))
        console.log(`the memory test stopped: recording the conversation failed (${stopped})`);
      onDone(done, known, stopped);
      if (stopped) return;
    }
  }
}

// Linear between ranks, as the speed test's.
function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const at = (s.length - 1) * p;
  const lo = Math.floor(at);
  return Math.round(s[lo] + (s[Math.ceil(at)] - s[lo]) * (at - lo));
}

// Scores and counts only: no question's or answer's text reaches the results file.
export function renderMemory(
  setups: Setup[],
  questions: Question[],
  done: MemoryConversation[],
  known: Known,
  about: {
    source: string;
    conversationSha: string;
    questionsSha: string;
    sessions: number;
    chars: number;
    count: number;
  },
): string[] {
  const lines = [
    "",
    "## Memory test",
    "",
    `- Conversation: ${about.source}, ${about.sessions} sessions, ${about.chars} characters, continued in a new session; ${questions.length} questions, each a typed turn`,
    `- Files: conversation sha256 ${about.conversationSha}, questions sha256 ${about.questionsSha}`,
    `- Memory conversations per setup: ${about.count}`,
    "",
    "Counted: the answers to questions the setup's model didn't answer correctly without the conversation; left out: those it did; checks unsure: those checks that failed or stayed unmarked. Opus 5.5 marks each answer correct, partial, wrong or missing, or it stays unmarked. Wait: ms from the words reaching voice to the model's first text, median / 90th percentile.",
    "",
    "| Setup | Counted | Correct or partial | Wrong | Missing | Unmarked | Left out | Checks unsure | Wait | Done | Failed |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  const byLabel = [
    `| Setup | ${LABELS.join(" | ")} |`,
    `|---|${LABELS.map(() => "---|").join("")}`,
  ];
  for (const setup of setups) {
    const ok = done.filter((c) => c.setup === setup && !c.failed);
    const check = known.get(setup.model);
    const left = check?.correct ?? new Set();
    const counted = ok.flatMap((c) => c.answers).filter((a) => !left.has(a.id));
    const n = (grades: string[], as = counted) => as.filter((a) => grades.includes(a.grade)).length;
    const waits = ok.flatMap((c) => c.answers.map((a) => a.waitMs));
    const wait = waits.length ? `${percentile(waits, 0.5)} / ${percentile(waits, 0.9)}` : "-";
    lines.push(
      `| ${memoryName(setup)} | ${counted.length} | ${n(["correct", "partial"])} | ${n(["wrong"])} | ${n(["missing"])} | ${n(["unmarked"])} | ${check ? left.size : "-"} | ${check?.unsure ?? "-"} | ${wait} | ${ok.length} | ${done.filter((c) => c.setup === setup).length - ok.length} |`,
    );
    const cells = LABELS.map((label) => {
      const ids = new Set(questions.filter((q) => q.labels.includes(label)).map((q) => q.id));
      const as = counted.filter((a) => ids.has(a.id));
      return as.length
        ? `${n(["correct", "partial"], as)} / ${as.length}, ${n(["wrong"], as)} wrong`
        : "-";
    });
    byLabel.push(`| ${memoryName(setup)} | ${cells.join(" | ")} |`);
  }
  lines.push(
    "",
    "Correct or partial of the counted answers per label, and the wrong ones:",
    "",
    ...byLabel,
  );
  const failed = done.filter((c) => c.failed);
  if (failed.length) lines.push("", "Failed memory conversations:", "");
  for (const c of failed)
    lines.push(`- ${memoryName(c.setup)}, conversation ${c.index + 1}: ${c.failed}`);
  return lines;
}

// The marker, on the default effort's model service, as performance-test.sh starts it.
const MARKER = "claude-opus-5-5";
// The model service's cap on an answer outside any session, which bounds what a marking can cost.
const MARK_OUTPUT_TOKENS = 16_000;

// One ask outside any session, read from the model service's stream of events.
async function askService(model: string, instructions: string, words: string, schema: object) {
  const url = new URL(env.VOICE_MODEL_URL);
  url.port = String(Number(url.port) + 1);
  const body = { model, stable_layers: [instructions], conversation: [], new_words: words, schema };
  const res = await fetch(new URL("/v1/replies", url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Failure("model_unreachable");
  });
  if (!res.ok) throw new Failure(`refused_${res.status}`);
  let text = "";
  let usage: Usage | null = null;
  for (const line of (await res.text()).split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.type === "text") text += event.text;
    else if (event.type === "error") throw new Failure(event.kind);
    else if (event.type === "done") usage = event.usage;
  }
  return { text, usage };
}

// Until a call's usage is known its prompt is bounded by its characters, as the speed test's are.
export const markerAsk =
  (budget?: Budget): Ask =>
  (instructions, words, schema) =>
    budgeted(
      budget,
      MARKER,
      instructions.length + words.length + 500,
      () => askService(MARKER, instructions, words, schema),
      MARK_OUTPUT_TOKENS,
    ).then((r) => r.text);

// Memory conversations as a product's server and the user's browser hold them, through voice's API.
export function liveMemory(o: {
  conversation: Conversation;
  mock: string;
  effort: string;
  recordPort: number;
  budget?: Budget;
}): MemoryCalls {
  const end = (s: { addr: string; id: string; ticket: string }) =>
    post(s.addr, `/v1/sessions/${s.id}/end`, s.ticket, {});
  // A typed turn's answer and its numbers from the turn's stages.
  const ask = async (s: Awaited<ReturnType<typeof startSession>>, words: string) => {
    const { id, body } = await turn(s, words);
    return { ...(await stages(id, false)), text: replyText(body) };
  };
  return {
    async without(model, user, words) {
      const setup = { model, effort: o.effort, size: "without" };
      const s = await startSession(voicePort(setup), `voice-${o.effort}-${model}`, {
        agent_id: agentId(setup),
        request_id: randomUUID(),
        user,
      });
      const bound = memoryAgentFor(o.mock, setup, WITHOUT_PERSONA).length + words.length + 2_000;
      try {
        return (await budgeted(o.budget, model, bound, () => ask(s, words))).text;
      } finally {
        await end(s);
      }
    },
    async converse(setup, user, questions) {
      const continues = await recordConversation(o.recordPort, setup, user, o.conversation).catch(
        (e) => {
          const kind = e instanceof Failure ? e.kind : "error";
          throw new Failure(kind.startsWith("recording_") ? kind : `recording_${kind}`);
        },
      );
      const s = await startSession(voicePort(setup), `voice-${setup.effort}-${setup.model}`, {
        agent_id: agentId(setup),
        request_id: randomUUID(),
        user,
        continues,
      });
      // Each carried turn adds a line of JSON around its words and reply.
      const turns = o.conversation.sessions.flat().length;
      const chars = conversationChars(o.conversation);
      let bound = memoryAgentFor(o.mock, setup).length + chars + 200 * turns;
      const answers: { text: string; waitMs: number }[] = [];
      try {
        for (const [i, q] of questions.entries()) {
          const a = await budgeted(o.budget, setup.model, bound, () => ask(s, q.question));
          answers.push({ text: a.text, waitMs: a.promptMs + a.firstTextMs });
          const u = a.usage;
          if (u) {
            const prompt = u.input_tokens + u.cached_input_tokens + u.cache_write_tokens;
            bound = prompt + u.output_tokens + (questions[i + 1]?.question.length ?? 0) + 500;
          }
        }
      } finally {
        await end(s);
      }
      return answers;
    },
    mark: (q, answer) => mark(markerAsk(o.budget), q, answer),
    keep(name, answers) {
      const dir = join(memoryDir(env), "answers");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(answers, null, 2));
    },
  };
}

// The memory test's files and recording: a conversation file, a long conversation that really
// happened, and a questions file written for it, both kept in a folder outside the repository; the
// conversation is played into voice as a user's earlier sessions, the user's turns typed and the
// agent's read by a fake model service from a file of scripted replies.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { agentId, Failure, post, type Setup, startSession, turn } from "./speed-test.mts";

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

// The mock interviewer's settings with a persona that answers questions about the interview. It
// opens, so the recording's opening turns take the agent's first line of each session.
export function memoryAgentFor(mock: string, setup: Setup): string {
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
  return `---\n${kept.trimEnd()}\n---\nMemory test setup: ${memoryName(setup)}.\n\n${PERSONA}\n`;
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

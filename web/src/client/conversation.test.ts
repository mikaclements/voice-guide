import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { at } from "./api.ts";
import { fakeVoice } from "./fakes.ts";
import { JoinedSession, type Shown } from "./joined.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

const joinedSessions: JoinedSession[] = [];
afterEach(() => {
  for (const j of joinedSessions.splice(0)) j.leave();
});

// A session joined on voice f, its audio left unopened so turns go over HTTP.
function joining(f = fakeVoice()) {
  const shown: Shown[] = [];
  const told: string[] = [];
  const joined = new JoinedSession(
    {
      session: "s1",
      ticket: "tk1",
      fetcher: at("https://voice.example", f.fetcher),
      show: (s) => shown.push(s),
      giveBack: (words) => told.push(`back ${words}`),
      ended: (reason) => told.push(`ended ${reason}`),
      refused: (r) => told.push(`refused ${r.message}`),
    },
    f.open,
    f.play,
  );
  joined.join(true);
  joinedSessions.push(joined);
  const lines = () =>
    (shown.at(-1) as Shown).lines.map((l) => `${l.earlier ? "earlier " : ""}${l.who} ${l.text}`);
  return { f, joined, told, lines, last: () => shown.at(-1) as Shown };
}

const session = (id: string, turns: object[], ended: string | null = null) => ({
  id,
  started_at: "2026-11-15T10:00:00Z",
  ended_at: ended,
  turns,
});
const read =
  (...sessions: object[]) =>
  async () =>
    Response.json({ sessions });
// A typed turn's reply, voice having saved it as turn seq.
const reply = (text: string, seq: number) => async () =>
  new Response(
    `event: text\ndata: {"text":"${text}"}\n\nevent: done\ndata: {"turn_id":"t${seq}","seq":${seq}}\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );

test("joining shows the earlier sessions' turns, marked, above the session's own", async () => {
  const f = fakeVoice();
  f.conversation = read(
    session(
      "s0",
      [
        { seq: 1, words: "", reply: "Welcome back.", cut: false },
        { seq: 2, words: "Where were we?", reply: "At the second question", cut: true },
      ],
      "2026-11-15T09:00:00Z",
    ),
    session("s1", []),
  );
  const s = joining(f);
  await settle();
  f.turn = reply("Go on.", 1);
  await s.joined.send("Next one");
  assert.deepEqual(s.f.reads, ["GET https://voice.example/v1/sessions/s1/conversation Bearer tk1"]);
  assert.deepEqual(s.lines(), [
    "earlier agent Welcome back.",
    "earlier you Where were we?",
    "earlier agent At the second question (interrupted)",
    "you Next one",
    "agent Go on.",
  ]);
});

// After a reload the read holds the session's own turns; one that finished while it was read
// arrives on the live stream too, and shows once, matched by its number, not its words.
test("after a reload each turn shows once though a turn finishes between the read and the live stream", async () => {
  const f = fakeVoice();
  let answerRead: (r: Response) => void = () => {};
  f.conversation = () => new Promise<Response>((resolve) => (answerRead = resolve));
  const s = joining(f);
  f.turn = reply("Same again.", 3);
  await s.joined.send("Again?");
  answerRead(
    Response.json({
      sessions: [
        session("s1", [
          { seq: 1, words: "Again?", reply: "Yes.", cut: false },
          { seq: 2, words: "Ready", reply: "Begin.", cut: false },
          { seq: 3, words: "Again?", reply: "Same again.", cut: false },
        ]),
      ],
    }),
  );
  await settle();
  assert.deepEqual(s.lines(), [
    "you Again?",
    "agent Yes.",
    "you Ready",
    "agent Begin.",
    "you Again?",
    "agent Same again.",
  ]);
  assert.equal(s.f.reads.length, 1, "no turn is missing, so the conversation isn't read again");
});

// A turn in flight when the page reloaded finishes on voice, its stream gone with the old page; the
// next live turn's number shows the gap, and a second read fills it.
test("after a reload mid-turn the turn in flight shows once the next turn's done shows the gap", async () => {
  const f = fakeVoice();
  const turns = [
    { seq: 1, words: "Ready", reply: "Begin.", cut: false },
    { seq: 2, words: "First answer", reply: "Noted.", cut: false },
    { seq: 3, words: "Mid-reload", reply: "Heard you.", cut: false },
    { seq: 4, words: "Next", reply: "Go on.", cut: false },
  ];
  f.conversation = read(session("s1", turns.slice(0, 2)));
  const s = joining(f);
  await settle();
  f.conversation = read(session("s1", turns));
  f.turn = reply("Go on.", 4);
  await s.joined.send("Next");
  await settle();
  assert.equal(s.f.reads.length, 2);
  assert.deepEqual(s.lines(), [
    "you Ready",
    "agent Begin.",
    "you First answer",
    "agent Noted.",
    "you Mid-reload",
    "agent Heard you.",
    "you Next",
    "agent Go on.",
  ]);
});

test("a read that fails leaves the session working, with a console warning and nothing in the user's way", async (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  const f = fakeVoice();
  f.conversation = async () =>
    Response.json(
      { type: "about:blank", title: "Internal Server Error", status: 500 },
      { status: 500, headers: { "Content-Type": "application/problem+json" } },
    );
  const s = joining(f);
  await settle();
  assert.equal(warned.mock.callCount(), 1);
  await s.joined.send("Hi");
  assert.deepEqual(
    [s.lines(), s.last().notes, s.last().over, s.told],
    [["you Hi", "agent Hello"], [], "", []],
  );
});

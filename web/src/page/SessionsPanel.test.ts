import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { ProblemError } from "../client/api.ts";
import type { PastSession } from "./product.ts";

// Node runs TypeScript but not JSX, so the panel is loaded through Vite, as the page's server does.
const { module: panel } = await runnerImport<typeof import("./SessionsPanel.tsx")>(
  resolve(import.meta.dirname, "SessionsPanel.tsx"),
  { configFile: false, logLevel: "silent" },
);

const none = () => {};
// A start form with an agent picked and every setting set.
const startProps: Parameters<typeof panel.StartForm>[0] = {
  agents: [
    {
      id: "a1",
      name: "Mock interviewer",
      description: "Asks about lamps.",
      session_context: [],
    },
    { id: "a2", name: "Coach", description: "", session_context: [] },
  ],
  agentId: "a1",
  conversations: [],
  conversation: "",
  continuing: false,
  listing: false,
  session: "none",
  starting: false,
  previewing: false,
  voices: ["en_us", "ja_jp"],
  voice: "ja_jp",
  speed: "1.25",
  documents: [{ name: "resume", content: "Ten years of lamps." }],
  busy: false,
  errors: [],
  on: {
    agent: none,
    conversation: none,
    voice: none,
    speed: none,
    document: none,
    preview: none,
    start: none,
  },
};
const form = (rest: Partial<Parameters<typeof panel.StartForm>[0]> = {}) =>
  renderToStaticMarkup(createElement(panel.StartForm, { ...startProps, ...rest }));

test("the start form draws the agent to pick at its top with what it does, the settings folded beneath saying what they are set to, and one Start under them", () => {
  const html = form();
  assert.match(
    html,
    /^<form id="start-session" class="start card" aria-label="Start a session"><div class="field"><label class="label" for="start-agent">Agent<\/label><div class="with-button"><select id="start-agent">/,
  );
  assert.match(html, /"a1" selected="">Mock interviewer<\/option><option value="a2">Coach</);
  assert.match(
    html,
    /<\/select><button type="button" title="[^"]*">Preview voice<\/button><\/div><\/div><p class="hint agent-note">Asks about lamps\.<\/p><div class="field"><label class="label" for="start-conversation">Conversation<\/label><select id="start-conversation"><option value="" selected="">New conversation<\/option><\/select><\/div><details class="settings">/,
  );
  assert.doesNotMatch(form({ agentId: "a2" }), /agent-note/, "an agent with no description");
  assert.match(
    form({ agents: [], agentId: "", listing: true }),
    /<select id="start-agent" disabled=""><option value="" selected="">Loading agents…<\/option><\/select>/,
  );
  assert.match(form({ agents: [], agentId: "" }), /selected="">No agents to start<\/option>/);
  assert.match(
    html,
    /<summary>Settings<span class="hint">ja_jp · speed 1.25 · resume<\/span><\/summary>/,
  );
  assert.match(
    form({ voice: "", speed: "", documents: [] }),
    /<span class="hint">agent&#x27;s voice · agent&#x27;s speed<\/span>/,
  );
  assert.match(html, /<option value="">The agent&#x27;s<\/option>/);
  assert.match(html, /value="ja_jp" selected="">ja_jp</);
  assert.match(html, /value="1.25"/);
  assert.match(
    html,
    /<label class="label" for="start-document-resume">resume<\/label><textarea id="start-document-resume"[^>]*>Ten years of lamps\.<\/textarea>/,
  );
  assert.match(html, /<\/details><button type="submit" class="primary">Start<\/button><\/form>$/);
});

test("once there is a session, Start again steps back from the conversation's controls, and a start on its way says so", () => {
  for (const session of ["live", "over"] as const) {
    assert.match(
      form({ session }),
      /<button type="submit">Start again<\/button><\/form>$/,
      session,
    );
  }
  assert.match(form({ starting: true, busy: true }), /disabled="">Starting…<\/button>/);
});

test("a speed out of voice's range says so beside Start, folded settings or not, and can't be sent, and a problem shows as it came", () => {
  for (const speed of ["3", "0.1", "fast"]) {
    const html = form({ speed });
    assert.match(html, /<\/details><p class="error">Speed is a number from 0.5 to 2/, speed);
    assert.match(html, /<button type="submit" class="primary" disabled="">/, speed);
  }
  assert.doesNotMatch(form({ speed: "" }), /Speed is a number/, "empty is the agent's own");
  assert.match(form({ errors: ["Unprocessable (422): resume is empty"] }), /resume is empty/);
  assert.match(form({ busy: true }), /<button type="submit" class="primary" disabled="">/);
});

test("sending the form with a bad speed starts nothing and opens the settings at the speed, as when the conversation's Start again sends it", () => {
  const starts: string[] = [];
  const opened: string[] = [];
  for (const speed of ["3", "1.25"]) {
    const on = { ...startProps.on, start: () => starts.push(speed) };
    // The form uses no hooks, so it is called as a function and its handler pressed directly.
    const el = panel.StartForm({ ...startProps, speed, on });
    el.props.onSubmit({
      preventDefault() {},
      currentTarget: {
        querySelector: (selector: string) => ({
          setAttribute: (name: string) => opened.push(`${speed} ${selector} ${name}`),
          focus: () => opened.push(`${speed} ${selector} focus`),
        }),
      },
    });
  }
  assert.deepEqual(starts, ["1.25"]);
  assert.deepEqual(opened, ["3 details open", "3 #start-speed focus"]);
});

const past = (rest: Partial<PastSession>): PastSession => ({
  id: "s1",
  agent_id: "a1",
  agent_version: 1,
  agent_name: "Mock interviewer",
  started_at: "2026-11-21T10:00:00.123Z",
  ended_at: "2026-11-21T10:05:00Z",
  summary: "Covered the resume.",
  summary_status: "written",
  conversation: rest.id ?? "s1",
  continues: null,
  continued_by: null,
  ...rest,
});

const pastOn = { continue: none, delete: none, confirmDelete: none, cancelDelete: none };
const list = (
  sessions: PastSession[],
  rest: Partial<Parameters<typeof panel.PastSessions>[0]> = {},
) =>
  renderToStaticMarkup(
    createElement(panel.PastSessions, {
      sessions,
      agentName: (s: PastSession) => (s.agent_id === "a1" ? "Mock interviewer" : s.agent_id),
      loading: false,
      error: "",
      refresh: none,
      confirming: "",
      deleting: false,
      busy: false,
      continuable: (id: string) => id === "a1",
      on: pastOn,
      ...rest,
    }),
  );

test("a past session names its agent as listed now, and by the name it ran under once its agent is no longer listed", () => {
  const agents = [{ id: "a1", name: "Mock interviewer", description: "", session_context: [] }];
  assert.equal(panel.agentNameOf(agents, past({ agent_name: "Interviewer" })), "Mock interviewer");
  assert.equal(
    panel.agentNameOf(agents, past({ agent_id: "a9", agent_name: "Retired coach" })),
    "Retired coach",
  );
});

test("past sessions list the agent, when each started on the page's clock, to the second in UTC on hover, how long it ran, and the summary, which a press opens whole", () => {
  const html = list([past({})]);
  assert.match(
    html,
    new RegExp(
      `<button type="button" class="past-head" aria-expanded="false"><span class="who">Mock interviewer</span><span class="when"><time dateTime="2026-11-21T10:00:00.123Z" title="Started 2026-11-21 10:00:00 UTC">${panel.shortWhen("2026-11-21T10:00:00.123Z")}</time> · 5 min</span></button><div class="summary">Covered the resume\\.</div>`,
    ),
  );
  assert.match(html, />Refresh<\/button>/);
});

test("a past session still live, or whose summary is coming or won't come, has a badge saying so, and one with no summary shows nothing until pressed", () => {
  const badge = (rest: Partial<PastSession>) =>
    list([past(rest)]).match(/class="badge[^"]*">[^<]*/)?.[0];
  assert.equal(
    badge({ ended_at: null, summary: null, summary_status: null }),
    'class="badge live">Live',
  );
  assert.equal(badge({ summary: null, summary_status: "pending" }), 'class="badge">Summary coming');
  assert.equal(badge({ summary: null, summary_status: "none" }), 'class="badge">No summary');
  assert.equal(badge({}), undefined);
  const live = list([past({ ended_at: null, summary: null, summary_status: null })]);
  assert.match(
    live,
    /<button type="button" class="past-head" aria-expanded="false"><span class="who">/,
  );
  assert.doesNotMatch(live, /class="summary"|· \d/);
});

test("a past session's time is the time alone today, the day this year, the date before, on the clock where the page is read", () => {
  const now = new Date("2026-12-09T01:00:00Z");
  assert.deepEqual(
    [
      "2026-12-08T16:00:00Z",
      "2026-12-07T05:03:00Z",
      "2025-12-31T14:59:00Z",
      "2025-12-31T15:00:00Z",
    ].map((t) => panel.shortWhen(t, now, "Asia/Tokyo")),
    ["Today 01:00", "7 Dec 14:03", "31 Dec 2025 23:59", "1 Jan 00:00"],
  );
  assert.equal(panel.shortWhen("2026-12-08T16:00:00Z", now, "UTC"), "8 Dec 16:00");
});

test("how long a session ran reads to the second under a minute, to the minute after", () => {
  const from = "2026-11-21T10:00:00Z";
  const after = (s: number) => new Date(Date.parse(from) + s * 1000).toISOString();
  assert.deepEqual(
    [0, 12, 59.4, 59.6, 299.9, 3540, 3599, 3600, 3900, -5].map((s) => panel.length(from, after(s))),
    ["0 s", "12 s", "59 s", "1 min", "5 min", "59 min", "1 h", "1 h", "1 h 5 min", "0 s"],
  );
});

test("each past session is a block of its own, its summary beneath with its paragraphs and line breaks as written", () => {
  const summary = "Where we got to.\n\nThe story:\n- the bug\n- the fix\n";
  const html = list([past({ summary }), past({ id: "s2", summary: null })]);
  assert.equal(html.match(/<li class="past">/g)?.length, 2);
  assert.match(html, /<li class="past"><button[^>]*>.*?<\/button><div class="summary">/);
  assert.match(
    html,
    /<div class="summary">Where we got to\.\n\nThe story:\n- the bug\n- the fix<\/div>/,
  );
});

test("Preview voice sits beside the agent, held back while playing, with no agent, or at a bad speed", () => {
  assert.match(form(), /<button type="button" title="[^"]*">Preview voice<\/button>/);
  assert.match(form({ previewing: true }), /disabled="" title="[^"]*">Playing…<\/button>/);
  assert.match(form({ agentId: "" }), /disabled="" title="[^"]*">Preview voice<\/button>/);
  assert.match(form({ speed: "9" }), /disabled="" title="[^"]*">Preview voice<\/button>/);
});

test("the conversation comes first, then the start form above the past sessions, the layout marked with whether there is a session", () => {
  const html = renderToStaticMarkup(
    createElement(panel.SessionsPanel, {
      agents: [{ id: "a1", name: "Mock interviewer", description: "", session_context: [] }],
      agentId: "a1",
      listing: false,
      onAgent: none,
      session: "live",
      starting: false,
      busy: false,
      start: async () => {},
      error: "",
      children: () => createElement("p", null, "The session"),
    }),
  );
  assert.match(
    html,
    /^<div class="test-layout" data-session="live"><p>The session<\/p><div class="setup"><form id="start-session".*<\/form><section class="past-sessions card" aria-labelledby="past-sessions"><div class="card-head"><h2 id="past-sessions">Past sessions<\/h2>.*<\/section><\/div><\/div>$/,
  );
});

test("no past sessions says so, and a failed list shows why", () => {
  assert.match(list([]), /No past sessions yet/);
  const down = list([], { error: "the product's server couldn't reach voice: fetch failed" });
  assert.match(down, /couldn&#x27;t reach voice: fetch failed/);
  assert.doesNotMatch(down, /No past sessions yet/);
});

// A conversation of three sessions with the mock interviewer, one with the coach between, and a
// new one with the mock interviewer, as voice lists them, newest first.
const listed = [
  past({ id: "s5", conversation: "s5", started_at: "2026-11-23T09:00:00Z", ended_at: null }),
  past({
    id: "s4",
    conversation: "s1",
    continues: "s3",
    started_at: "2026-11-22T10:00:00Z",
    ended_at: "2026-11-22T10:20:00Z",
    summary: null,
    summary_status: "none",
  }),
  past({ id: "c1", agent_id: "a2", conversation: "c1", started_at: "2026-11-22T08:00:00Z" }),
  past({
    id: "s3",
    conversation: "s1",
    continues: "s2",
    continued_by: "s4",
    started_at: "2026-11-21T12:00:00Z",
    ended_at: "2026-11-21T12:30:00Z",
    summary: "Two questions in.",
  }),
  past({ id: "s2", conversation: "s1", continues: "s1", continued_by: "s3", summary: "Early." }),
  past({ id: "s1", conversation: "s1", continued_by: "s2", summary: "Earliest." }),
];

test("the picker offers only the chosen agent's conversations, each once by its newest session, newest first", () => {
  const ids = (cs: PastSession[][]) => cs.map((c) => c.map((s) => s.id).join(" "));
  assert.deepEqual(ids(panel.pickable(listed, "a1")), ["s5", "s4 s3 s2 s1"]);
  assert.deepEqual(ids(panel.pickable(listed, "a2")), ["c1"]);
  assert.equal(panel.continuesFor(panel.pickable(listed, "a1"), "s1"), "s4");
  assert.equal(
    panel.continuesFor(panel.pickable(listed, "a2"), "s1"),
    undefined,
    "another agent's",
  );
  assert.equal(panel.continuesFor(panel.pickable(listed, "a1"), ""), undefined, "a new one");
});

test("the picker says New conversation first, then when each conversation was last talked in and for how long in all", () => {
  const html = form({ conversations: panel.pickable(listed, "a1") });
  const options = [...html.matchAll(/<option value="(s\d?)"[^>]*>([^<]*)</g)].map(
    (m) => `${m[1]}: ${m[2]}`,
  );
  assert.deepEqual(options, [
    `s5: ${panel.shortWhen("2026-11-23T09:00:00Z")} · still live`,
    // 20 min, 30 min and two sessions of 5 min.
    `s1: ${panel.shortWhen("2026-11-22T10:00:00Z")} · 1 h`,
  ]);
  assert.match(
    html,
    /<select id="start-conversation"><option value="" selected="">New conversation</,
  );
});

test("a picked conversation makes the button Continue, and choosing another agent goes back to New conversation", () => {
  const conversations = panel.pickable(listed, "a1");
  const picked = form({ conversations, conversation: "s1", continuing: true });
  assert.match(picked, /<option value="s1" selected="">/);
  assert.match(picked, /<button type="submit" class="primary">Continue<\/button><\/form>$/);
  assert.match(
    form({ conversations, conversation: "s1", continuing: true, session: "over" }),
    />Continue<\/button>/,
  );
  assert.match(
    form({ conversations, conversation: "s1", continuing: true, starting: true }),
    />Starting…<\/button>/,
  );
  // A pick that isn't being continued, as one of another agent's, shows New conversation and Start.
  assert.match(
    form({ conversation: "s1" }),
    /<option value="" selected="">New conversation.*>Start<\/button>/s,
  );

  const said: string[] = [];
  const on = {
    ...startProps.on,
    agent: (id: string) => said.push(`agent ${id}`),
    conversation: (id: string) => said.push(`conversation ${id}`),
  };
  const el = panel.StartForm({
    ...startProps,
    conversations,
    conversation: "s1",
    continuing: true,
    on,
  });
  const select = (function find(node: unknown): { props: { onChange(e: unknown): void } } {
    const n = node as { props?: { id?: string; children?: unknown } } | null;
    if (!n || typeof n !== "object") return undefined as never;
    if (Array.isArray(n)) return n.map(find).find(Boolean) as never;
    if (n.props?.id === "start-agent") return n as never;
    return find(n.props?.children);
  })(el);
  select.props.onChange({ target: { value: "a2" } });
  assert.deepEqual(said, ["agent a2", "conversation "]);
});

test("a refused continue shows why in the form, the conversation still picked", () => {
  const why =
    "Session continued already (409): only a conversation's newest session can be continued";
  const html = form({
    conversations: panel.pickable(listed, "a1"),
    conversation: "s1",
    continuing: true,
    errors: [why],
  });
  assert.match(
    html,
    /<p class="error">Session continued already \(409\): only a conversation&#x27;s newest/,
  );
  assert.match(html, />Continue<\/button><\/form>$/);
});

test("past sessions show each conversation once by its newest session, how many sessions it holds, and its newest written summary", () => {
  const html = list(listed);
  assert.equal(html.match(/<li class="past">/g)?.length, 3);
  assert.match(
    html,
    /<span class="who">Mock interviewer<\/span><span class="badge live">Live<\/span>/,
  );
  // The newest session wrote no summary, so the one before it stands, with no badge saying none.
  assert.match(
    html,
    /<span class="who">Mock interviewer<\/span><span class="when"><time [^>]*>[^<]*<\/time> · 20 min · 4 sessions<\/span><\/button><div class="summary">Two questions in\.<\/div>/,
  );
  assert.doesNotMatch(html, /Early|No summary/);
  assert.doesNotMatch(html, /· 1 sessions/);
  assert.match(list([past({ summary: null, summary_status: "none" })]), /No summary/);
});

test("a press continues the picked conversation's newest session only while it is the chosen agent's, and the form, the conversation's Start again and the start sent all go by that", () => {
  assert.deepEqual(
    (({ continues, continuing }) => ({ continues, continuing }))(
      panel.pressFor(listed, "a1", "s1"),
    ),
    { continues: "s4", continuing: true },
  );
  for (const [agent, picked] of [
    ["a2", "s1"],
    ["a1", ""],
    ["a1", "gone"],
  ]) {
    const press = panel.pressFor(listed, agent, picked);
    assert.equal(press.continues, undefined, `${agent} ${picked}`);
    assert.equal(press.continuing, false, `${agent} ${picked}`);
  }
  assert.deepEqual(
    [
      panel.startLabel("none", false, false),
      panel.startLabel("over", false, false),
      panel.startLabel("over", true, false),
      panel.startLabel("none", true, true),
    ],
    ["Start", "Start again", "Continue", "Starting…"],
  );
});

test("the past sessions are read again after a start voice answered with its session or a 409, and once the session is over, never after a start with no answer", () => {
  const problem = (status: number, type = "about:blank", fromVoice = true) =>
    new ProblemError(status, type, "T", "", fromVoice);
  assert.equal(panel.relistAfter(undefined), true, "started");
  assert.equal(panel.relistAfter(problem(409, "/v1/problems/continued-already")), true, "409");
  for (const [failure, what] of [
    [problem(502, "about:blank", false), "the dev server couldn't reach voice"],
    [problem(503), "voice unavailable"],
    [problem(500), "voice failed"],
    [new TypeError("fetch failed"), "the network"],
  ] as const) {
    assert.equal(panel.relistAfter(failure), false, what);
  }
  assert.deepEqual((["none", "live", "over"] as const).map(panel.relistOn), [false, false, true]);
});

test("each past conversation has Continue while its agent is listed, waiting while a start is on its way, and Delete", () => {
  const actions = (html: string) => html.match(/<div class="past-actions">.*?<\/div>/)?.[0];
  assert.equal(
    actions(list([past({})])),
    '<div class="past-actions"><button type="button" class="quiet">Continue</button><button type="button" class="quiet">Delete</button></div>',
  );
  assert.match(actions(list([past({})], { busy: true })) ?? "", /disabled="">Continue</);
  assert.doesNotMatch(actions(list([past({ agent_id: "gone" })])) ?? "", /Continue/);
  // After the summary, so the head and its summary read in order; the layout puts the presses beside the head.
  assert.match(list([past({})]), /<div class="summary">[^<]*<\/div><div class="past-actions">/);
});

test("Continue hands on the conversation's newest session and Delete its conversation", () => {
  const said: string[] = [];
  const on = {
    ...pastOn,
    continue: (s: PastSession) => said.push(`continue ${s.id} of ${s.conversation}`),
    delete: (c: string) => said.push(`delete ${c}`),
  };
  const conversation = panel.conversations(listed).find((c) => c[0].conversation === "s1");
  assert.ok(conversation);
  // The presses use no hooks, so they are called as a function and their handlers pressed directly.
  const props = {
    conversation,
    continuable: true,
    busy: false,
    confirming: false,
    deleting: false,
  };
  const el = panel.PastActions({ ...props, on });
  for (const button of el.props.children) button?.props.onClick();
  assert.deepEqual(said, ["continue s4 of s1", "delete s1"]);
});

test("Delete asks first beneath its conversation, saying what goes and what stays, and holds both presses while it runs", () => {
  const asked = list([past({})], { confirming: "s1" });
  assert.match(
    asked,
    /<button type="button" class="quiet" disabled="">Delete<\/button><\/div><div class="confirm" role="alertdialog" aria-label="Delete this conversation"><p>Delete this conversation\? It&#x27;s gone from every browser, and a session still running in it ends\. voice-guide keeps its record\.<\/p><div class="row"><button type="button" class="danger">Delete conversation<\/button><button type="button">Keep it<\/button><\/div><\/div><\/li>/,
  );
  assert.doesNotMatch(list([past({})]), /alertdialog/);
  assert.doesNotMatch(list([past({})], { confirming: "other" }), /alertdialog/);
  assert.match(
    list([past({})], { confirming: "s1", deleting: true }),
    /class="danger" disabled="">Delete conversation<\/button><button type="button" disabled="">Keep it/,
  );
});

test("every past conversation can be pressed, and one with no summary says why", () => {
  assert.match(
    list([past({ summary: null, summary_status: "none" })]),
    /<button type="button" class="past-head" aria-expanded="false">/,
  );
  assert.equal(
    panel.noSummary(past({ ended_at: null, summary_status: null })),
    "Live: its summary comes once it ends.",
  );
  assert.equal(
    panel.noSummary(past({ summary: null, summary_status: "pending" })),
    "Its summary is being written; press Refresh in a few seconds.",
  );
  assert.equal(
    panel.noSummary(past({ summary: null, summary_status: "none" })),
    "No summary: the agent asks for none, nothing was said, or writing it failed.",
  );
});

import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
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
  listing: false,
  session: "none",
  starting: false,
  voices: ["en_us", "ja_jp"],
  voice: "ja_jp",
  speed: "1.25",
  documents: [{ name: "resume", content: "Ten years of lamps." }],
  busy: false,
  errors: [],
  on: { agent: none, voice: none, speed: none, document: none, start: none },
};
const form = (rest: Partial<Parameters<typeof panel.StartForm>[0]> = {}) =>
  renderToStaticMarkup(createElement(panel.StartForm, { ...startProps, ...rest }));

test("the start form draws the agent to pick at its top with what it does, the settings folded beneath saying what they are set to, and one Start under them", () => {
  const html = form();
  assert.match(
    html,
    /^<form id="start-session" class="start card" aria-label="Start a session"><div class="field"><label class="label" for="start-agent">Agent<\/label><select id="start-agent">/,
  );
  assert.match(html, /"a1" selected="">Mock interviewer<\/option><option value="a2">Coach</);
  assert.match(
    html,
    /<\/select><\/div><p class="hint agent-note">Asks about lamps\.<\/p><details class="settings">/,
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
  started_at: "2026-11-21T10:00:00.123Z",
  ended_at: "2026-11-21T10:05:00Z",
  summary: "Covered the resume.",
  summary_status: "written",
  ...rest,
});

const list = (sessions: PastSession[], rest: { loading?: boolean; error?: string } = {}) =>
  renderToStaticMarkup(
    createElement(panel.PastSessions, {
      sessions,
      agentName: (id: string) => (id === "a1" ? "Mock interviewer" : id),
      loading: false,
      error: "",
      refresh: none,
      ...rest,
    }),
  );

test("past sessions list the agent, when each started and ended, the summary's status and text", () => {
  const html = list([
    past({}),
    past({ id: "s2", agent_id: "a2", ended_at: null, summary: null, summary_status: null }),
  ]);
  assert.match(html, /"who">Mock interviewer<\/span>/);
  assert.match(
    html,
    /started 2026-11-21 10:00:00 UTC, ended 2026-11-21 10:05:00 UTC · summary written/,
  );
  assert.match(html, /<div class="summary">Covered the resume\.<\/div>/);
  assert.match(html, /"who">a2<\/span><span class="meta">started [^<]*, still live</);
  assert.match(html, />Refresh<\/button>/);
});

test("each past session is a block of its own, its summary beneath with its paragraphs and line breaks as written", () => {
  const summary = "Where we got to.\n\nThe story:\n- the bug\n- the fix\n";
  const html = list([past({ summary }), past({ id: "s2", summary: null })]);
  assert.equal(html.match(/<article class="past">/g)?.length, 2);
  assert.match(
    html,
    /<article class="past"><div><span class="who">Mock interviewer<\/span><span class="meta">[^<]*<\/span><\/div><div class="summary">/,
  );
  assert.match(
    html,
    /<div class="summary">Where we got to\.\n\nThe story:\n- the bug\n- the fix<\/div>/,
  );
});

test("the conversation comes first, then the start form above the past sessions, the layout marked with whether there is a session", () => {
  const html = renderToStaticMarkup(
    createElement(
      panel.SessionsPanel,
      {
        agents: [{ id: "a1", name: "Mock interviewer", description: "", session_context: [] }],
        agentId: "a1",
        listing: false,
        onAgent: none,
        session: "live",
        starting: false,
        busy: false,
        start: none,
        error: "",
      },
      createElement("p", null, "The session"),
    ),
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

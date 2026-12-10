import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import type { Shown } from "../client/joined.ts";

// Node runs TypeScript but not JSX, so the page is loaded through Vite, as its dev server does.
const { module: app } = await runnerImport<typeof import("./App.tsx")>(
  resolve(import.meta.dirname, "App.tsx"),
  { configFile: false, logLevel: "silent" },
);

const agent = (id: string, name: string) => ({ id, name, description: "", session_context: [] });
const none = () => {};
// A live session, with the microphone on, waiting for the user.
const settled = { blocked: false, over: "", locked: false, busy: false };

// The page drawing a session that shows these lines, and the rest as given.
const page = (
  lines: Shown["lines"],
  rest: Partial<Shown> = {},
  props: Partial<Parameters<typeof app.SessionView>[0]> = {},
) =>
  renderToStaticMarkup(
    createElement(app.SessionView, {
      agents: [agent("a1", "Mock interviewer"), agent("a2", "Coach")],
      listing: false,
      session: { id: "s1", agent_id: "a1", agent_version: 3, started_at: "" },
      shown: { lines, notes: [], status: "Listening", mute: "Mute", ...settled, ...rest },
      words: "",
      starting: false,
      error: "",
      on: {
        end: none,
        mute: none,
        playAfterPress: none,
        words: none,
        send: none,
      },
      ...props,
    }),
  );

test("the page draws the transcript, beneath each reply what answered and how long the user waited, and a press to hear an agent the browser won't play", () => {
  const html = page([
    { id: "1", who: "you", text: "Hi" },
    { id: "2", who: "agent", text: "Hello", meta: { model: "m", firstTextMs: 400 } },
    { id: "3", who: "agent", text: "Go", meta: { firstSoundMs: 1234, stoppedMs: 96.4 } },
    { id: "4", who: "agent", text: "So", meta: { finishedToSoundMs: 820, lost: true } },
    { id: "5", who: "agent", text: "On", meta: { audioFailed: true } },
  ]);
  assert.match(html, /"turn you"><span class="who sr-only">You<\/span><div class="text">Hi<\/div>/);
  assert.match(
    html,
    /"turn agent"><span class="who sr-only">Mock interviewer<\/span><div class="text">Hello</,
  );
  assert.deepEqual(
    [...html.matchAll(/<div class="meta">([^<]*)</g)].map((m) => m[1]),
    [
      "m · first text 0.40s",
      "first sound 1.23s · stopped 96 ms after sending",
      "finished speaking to first sound 0.82s · the reply was lost",
      "the audio stopped",
    ],
  );
  assert.match(html, /<span class="status ready">Listening<\/span>/);
  assert.match(
    html,
    /<button type="button">Mute<\/button><button type="button" class="danger">End</,
  );
  assert.match(page([], { blocked: true }), />Tap to hear the agent<\/button>/);
});

test("the conversation's panel has the agent, the session's state and controls in its head, the transcript between, and the box to type in at its foot", () => {
  const html = page([{ id: "1", who: "you", text: "Hi" }]);
  assert.match(
    html,
    /^<section class="conversation card" aria-label="Conversation"><div class="conversation-head"><div class="title"><strong>Mock interviewer<\/strong>.*Version 3 · session s1<\/span><\/div><\/div><div class="actions">.*End<\/button><\/div><\/div><div class="transcript"><section class="lines" aria-label="Transcript"><div class="turn you">.*Hi<\/div><\/div><\/section><\/div><form class="composer">.*Send<\/button><\/form><\/section>$/,
  );
});

test("once the session is over, its head says so with no controls, and the box to type in gives way to why, with Start again sending the start form", () => {
  const over = "The session ended. Start again for a new one.";
  const html = page([{ id: "1", who: "you", text: "Hi" }], { over, locked: true });
  assert.match(html, /<span class="status off">Ended<\/span>/);
  assert.doesNotMatch(html, />End<\/button>|>Mute<\/button>|<form/);
  assert.match(
    html,
    /<div class="composer over"><p>The session ended\. Start again for a new one\.<\/p><button type="submit" form="start-session" class="primary">Start again<\/button><\/div><\/section>$/,
  );
  // A start from here that failed says why here, where a phone shows it.
  assert.match(
    page([], { over, locked: true }, { error: "voice is down" }),
    /<div class="composer over"><p class="error">voice is down<\/p><p>The session ended/,
  );
  assert.match(
    page([], { over, locked: true, busy: true }),
    /form="start-session" class="primary" disabled="">Start again</,
  );
});

test("the head's badge says the session's state in a word or two: over, muted, or what the microphone is doing, and nothing with no microphone", () => {
  const shown = (rest: Partial<Shown>): Shown => ({
    lines: [],
    notes: [],
    status: "Listening",
    mute: "Mute",
    ...settled,
    ...rest,
  });
  assert.deepEqual(
    [
      shown({ over: "The session ended." }),
      shown({ status: "", mute: "" }),
      shown({ status: "Microphone muted: type, or unmute to talk", mute: "Unmute" }),
      shown({}),
      shown({ status: "Answering" }),
      shown({ status: "Getting ready…" }),
    ].map(app.statusOf),
    [
      { text: "Ended", tone: "off" },
      undefined,
      { text: "Muted", tone: "off" },
      { text: "Listening", tone: "ready" },
      { text: "Answering", tone: "busy" },
      { text: "Getting ready…", tone: "waiting" },
    ],
  );
});

test("before a session, the panel has no head and says how to start one, that the agents are loading or there are none, or that one is starting, with nothing to type in", () => {
  const before = (rest: Partial<Parameters<typeof app.SessionView>[0]>) =>
    renderToStaticMarkup(
      createElement(app.SessionView, {
        agents: [agent("a1", "Mock interviewer")],
        listing: false,
        words: "",
        starting: false,
        error: "",
        on: { end: none, mute: none, playAfterPress: none, words: none, send: none },
        ...rest,
      }),
    );
  const html = before({});
  assert.match(
    html,
    /^<section class="conversation card" aria-label="Conversation"><div class="transcript"><section class="lines"[^>]*><div class="empty"><strong>No session yet<\/strong><span>Pick an agent and press Start, then talk or type\.<\/span><\/div><\/section>/,
  );
  assert.doesNotMatch(html, /<form|composer/);
  assert.match(before({ agents: [], listing: true }), /<strong>Loading agents…<\/strong>/);
  assert.match(
    before({ agents: [] }),
    /<strong>No agents to start<\/strong><span>Publish one in the Agents tab\.<\/span>/,
  );
  assert.match(
    before({ agents: [], error: "voice is down" }),
    /<strong>No agents to start<\/strong><span>Listing them failed; the start form says why\.<\/span>/,
  );
  assert.match(before({ starting: true }), /<strong>Starting…<\/strong>/);
});

test("while the browser won't keep the display on, the session says so quietly, beneath its own notes", () => {
  const html = page([], { notes: ["Microphone blocked"] }, { wakeNote: "Display may turn off" });
  assert.match(
    html,
    /<p class="notice">Microphone blocked<\/p><p class="notice quiet">Display may turn off<\/p>/,
  );
  assert.doesNotMatch(page([]), /Display may turn off/);
});

test("the tab is the one the URL's hash names, Test unless it names Agents, and the tab bar marks it", () => {
  assert.deepEqual(["", "#test", "#agents", "#elsewhere"].map(app.tabFrom), [
    "test",
    "test",
    "agents",
    "test",
  ]);
  assert.match(
    renderToStaticMarkup(createElement(app.Tabs, { tab: "agents" })),
    /<a href="#test">Test<\/a><a href="#agents" aria-current="page">Agents<\/a>/,
  );
});

test("both tabs are drawn, the one the hash doesn't name hidden, so a session and the agent form outlive a switch", () => {
  const drawnAt = (hash: string) => {
    // Only the hash is read while drawing; Node has no window.
    Object.assign(globalThis, { window: { location: { hash } } });
    try {
      return renderToStaticMarkup(createElement(app.App));
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  };
  // The Test tab opens with its layout, the conversation first, the Agents tab with its section.
  const panels = (html: string) =>
    [
      ...html.matchAll(
        /<div( hidden="")?>(<div class="test-layout" data-session="none"><section class="conversation card" aria-label="Conversation">)|<div( hidden="")? class="agents"><section>/g,
      ),
    ].map((m) =>
      m[2] ? ["test", m[1] ? "hidden" : "shown"] : ["agents", m[3] ? "hidden" : "shown"],
    );
  assert.deepEqual(panels(drawnAt("#agents")), [
    ["test", "hidden"],
    ["agents", "shown"],
  ]);
  assert.deepEqual(panels(drawnAt("")), [
    ["test", "shown"],
    ["agents", "hidden"],
  ]);
});

test("the earlier sessions' turns are drawn quiet above a rule, the session's own below it", () => {
  const html = page([
    { id: "e1", who: "agent", text: "Tell me about the lamp.", earlier: true },
    { id: "e2", who: "you", text: "It stayed lit.", earlier: true },
    { id: "1", who: "agent", text: "We stopped at the lamp." },
  ]);
  assert.match(
    html,
    /<div class="turn agent earlier"><span class="who sr-only">Mock interviewer, earlier<\/span><div class="text">Tell me about the lamp\.<\/div><\/div><div class="turn you earlier"><span class="who sr-only">You, earlier<\/span><div class="text">It stayed lit\.<\/div><\/div><hr class="divider"\/><div class="turn agent"><span class="who sr-only">Mock interviewer<\/span><div class="text">We stopped at the lamp\.<\/div><\/div>/,
  );
  assert.doesNotMatch(page([{ id: "1", who: "you", text: "Hi" }]), /divider|earlier/);
});

test("with a conversation picked in the start form, the over footer's press says Continue, and sends the form as Start again does", () => {
  const html = page([], { over: "The session ended." }, { continuing: true });
  assert.match(
    html,
    /<button type="submit" form="start-session" class="primary">Continue<\/button>/,
  );
});

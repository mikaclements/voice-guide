import { readFile } from "node:fs/promises";
import { fromAnotherHost, fromElsewhere, hostRefused, readJSON } from "./agent-files.ts";
import type { Incoming } from "./product-server.ts";
import { seedFile } from "./seed.ts";

// What the session routes need of the product's server: its calls to voice (which carry the key,
// so nothing here sees it), how it answers, and where the placeholder user's files are.
export type Sessions = {
  call(path: string, init?: RequestInit): Promise<Response>;
  pass(res: Response, to: Reply): Promise<unknown>;
  fail(to: Reply, status: number, why: string): unknown;
  // A document of session context by name, or undefined when the placeholder user has none.
  block(name: string): Promise<string | undefined>;
  // The folder the placeholder user's files are in, as the page may be told of it.
  folder: string;
  user: string;
  local?: string;
  // The names besides this machine's own that the dev server answers to, behind an HTTPS proxy.
  hosts: readonly string[];
};

type Reply = {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body: string): unknown;
};

type Document = { name: string; content: string };

// A start's body holds documents, which voice allows 280,000 characters of by default: 840,000
// bytes at the most UTF-8 takes for a character in the languages voice speaks, and the rest of the
// body is small, so 1 MiB leaves room. Voice's own limit still decides what it takes.
export const startWithDocumentsLimit = 1_048_576;

type Overrides = {
  voice?: string;
  speed?: number;
  session_context?: Document[];
  // The newest session of the conversation the start continues.
  continues?: string;
};

// What a start may override, as the page sent it, or why it can't be read. Only what voice
// wouldn't say plainly is checked here; voice checks the rest, and its problem is shown as it is.
export function overrides(asked: Record<string, unknown>): Overrides | string {
  const out: Overrides = {};
  if (asked.voice !== undefined && asked.voice !== "") {
    if (typeof asked.voice !== "string") return "voice must be a string";
    out.voice = asked.voice;
  }
  if (asked.speed !== undefined) {
    if (typeof asked.speed !== "number" || !Number.isFinite(asked.speed)) {
      return "speed must be a number";
    }
    out.speed = asked.speed;
  }
  if (asked.session_context !== undefined) {
    const docs = asked.session_context;
    const shaped =
      Array.isArray(docs) &&
      docs.every(
        (d) =>
          d !== null &&
          typeof d === "object" &&
          typeof d.name === "string" &&
          typeof d.content === "string",
      );
    if (!shaped) return "session_context must be a list of {name, content} strings";
    out.session_context = docs.map((d: Document) => ({ name: d.name, content: d.content }));
  }
  if (asked.continues !== undefined) {
    if (typeof asked.continues !== "string") return "continues must be a session ID";
    out.continues = asked.continues;
  }
  return out;
}

// The documents a start sends for the agent: the placeholder user's file for each name the agent
// asks for at its start, and a refusal that says why when one can't be had. A document the page
// gives takes the place of the file of its name, even empty, so voice says what it makes of it.
export async function documentsFor(
  s: Sessions,
  agent: string,
  given: Document[] = [],
): Promise<{ documents: Document[] } | { status: number; why: string }> {
  const list = await s.call("/v1/agents");
  if (!list.ok) {
    // Voice refused the list, not the start: the page must not take that for voice's answer to its
    // request ID, which voice hasn't seen.
    return { status: 502, why: `voice refused the agent list (${list.status}); try again` };
  }
  const offered: { id: string; session_context: string[] }[] = (await list.json()).agents;
  const wanted = offered.find((a) => a.id === agent)?.session_context ?? [];
  const documents: Document[] = [];
  for (const name of wanted) {
    const own = given.find((d) => d.name === name);
    if (own) {
      documents.push(own);
      continue;
    }
    const content = await s.block(name);
    if (content === undefined) {
      return { status: 404, why: `the placeholder user has no "${name}" in ${s.folder}/` };
    }
    documents.push({ name, content });
  }
  // Documents the agent doesn't ask at its start (a summary's, say) go as given.
  documents.push(...given.filter((d) => !wanted.includes(d.name)));
  return { documents };
}

// The placeholder user's reference, which a start names the user by.
export async function userReference(s: Sessions): Promise<string> {
  return (await readFile(seedFile(s.user, s.local, "reference.txt"), "utf8")).trim();
}

// POST /delete-conversation with the conversation's ID: voice deletes it for the placeholder user,
// named as the list names them, and its answer passes through. A write, so the other-site check
// applies, as on the start.
export async function deleteRoute(s: Sessions, req: Incoming, to: Reply): Promise<boolean> {
  if (req.url !== "/delete-conversation" || req.method !== "POST") return false;
  const refusal = fromElsewhere(req, s.hosts);
  if (refusal) {
    s.fail(to, ...refusal);
    return true;
  }
  const asked = await readJSON(req, 1024, false).catch(() => undefined);
  const id = asked?.conversation;
  if (typeof id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    s.fail(to, 400, "the body must be a small JSON object with the conversation's ID");
    return true;
  }
  const user = encodeURIComponent(await userReference(s));
  await s.pass(await s.call(`/v1/users/${user}/conversations/${id}`, { method: "DELETE" }), to);
  return true;
}

// The routes the sessions panel uses besides the start: GET /voices, GET /sessions and GET
// /context?agent=. Returns whether the request was one of them.
export async function sessionRoutes(s: Sessions, req: Incoming, to: Reply): Promise<boolean> {
  if (req.method !== "GET" || !req.url) return false;
  const url = new URL(req.url, "http://page");
  if (!["/voices", "/sessions", "/context"].includes(url.pathname)) return false;
  // These read what the page shows, so, as for every route here, only the machine's own names.
  if (fromAnotherHost(req, s.hosts)) {
    s.fail(to, 403, hostRefused);
    return true;
  }
  if (url.pathname === "/voices") {
    await s.pass(await s.call("/v1/voices"), to);
    return true;
  }
  if (url.pathname === "/sessions") {
    await listAll(s, to);
    return true;
  }
  if (url.pathname === "/context") {
    const found = await documentsFor(s, url.searchParams.get("agent") ?? "");
    if ("why" in found) {
      s.fail(to, found.status, found.why);
    } else {
      to.statusCode = 200;
      to.setHeader("Content-Type", "application/json");
      to.end(JSON.stringify({ session_context: found.documents }));
    }
    return true;
  }
  return false;
}

// Voice's largest page of a user's sessions.
const pageSize = 100;
// At most this many of the user's sessions are read for the page, the newest. Each test start is a
// session, so the developer's own run into the hundreds; 2,000 is a round guess well past that which
// still bounds a list at 20 calls to voice and a few megabytes of summaries.
export const listedMax = 2_000;

// The user's sessions, newest first, page by page up to listedMax, so the page groups each
// conversation with all its sessions and none drops off past the first page; the user is read as a
// start reads it. A page voice refuses passes through as it is.
async function listAll(s: Sessions, to: Reply) {
  const user = encodeURIComponent(await userReference(s));
  const sessions: { id: string }[] = [];
  let before = "";
  while (sessions.length < listedMax) {
    const res = await s.call(`/v1/users/${user}/sessions?limit=${pageSize}${before}`);
    if (!res.ok) {
      await s.pass(res, to);
      return;
    }
    const page: { id: string }[] = (await res.json()).sessions;
    sessions.push(...page);
    if (page.length < pageSize) break;
    before = `&before=${encodeURIComponent(page[page.length - 1].id)}`;
  }
  to.statusCode = 200;
  to.setHeader("Content-Type", "application/json");
  to.end(JSON.stringify({ sessions: sessions.slice(0, listedMax) }));
}

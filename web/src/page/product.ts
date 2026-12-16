// The product's calls, served by the page's dev server: it lists the agents and starts sessions
// with the product key, which never reaches the page. Only this page has them; a product's page
// has its own server for the same.
import { problemFrom, type Session } from "../client/api.ts";

export type Agent = { id: string; name: string; description: string; session_context: string[] };
// A started session with the ticket for it: the product's server starts it and hands both over.
export type Started = Session & { ticket: string };

// A document of session context: what the product knows about the user, by name.
export type Document = { name: string; content: string };
// What a start may set beyond the agent: the voice and speed the replies are spoken in, the
// documents to send in place of the placeholder user's files of the same names, and the newest
// session of the conversation it continues.
export type StartOptions = {
  voice?: string;
  speed?: number;
  session_context?: Document[];
  continues?: string;
};
// A session as voice lists it afterwards.
export type PastSession = {
  id: string;
  agent_id: string;
  agent_version: number;
  // The name in the version the session ran on, which a session whose agent was deleted still has.
  agent_name: string;
  started_at: string;
  ended_at: string | null;
  summary: string | null;
  // Null while the session is live.
  summary_status: "pending" | "written" | "none" | null;
  // The conversation, named by its first session, and the sessions before and after this one in it.
  conversation: string;
  continues: string | null;
  continued_by: string | null;
};

export async function listAgents(fetcher: typeof fetch = fetch): Promise<Agent[]> {
  return (await product<{ agents: Agent[] }>(fetcher, "/product/agents")).agents;
}

// Asks the product's server to start a session with the agent for the user; it sends voice the
// user's reference and session context, with its key. A start repeated with the same request ID
// gets the same session back, with a new ticket.
export function startSession(
  agentId: string,
  requestId: string,
  fetcher: typeof fetch = fetch,
  options: StartOptions = {},
): Promise<Started> {
  return product<Started>(fetcher, "/product/start", {
    agent_id: agentId,
    request_id: requestId,
    ...options,
  });
}

// The options a start sends from the form: a voice or speed left empty is left out, so the agent's
// own applies, the speed, typed as text, is a number, and continues only when a conversation is
// picked.
export function startOptions(
  voice: string,
  speed: string,
  documents: Document[],
  continues = "",
): StartOptions {
  return {
    ...(voice && { voice }),
    ...(speed.trim() && { speed: Number(speed) }),
    session_context: documents,
    ...(continues && { continues }),
  };
}

// The voice a start with these options would use saying its name, at that speed, as Ogg Opus.
export async function previewVoice(
  agentId: string,
  options: Pick<StartOptions, "voice" | "speed">,
  fetcher: typeof fetch = fetch,
): Promise<Blob> {
  const res = await fetcher("/product/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id: agentId, ...options }),
  });
  if (!res.ok) throw await problemFrom(res);
  return res.blob();
}

// Deletes one of the user's conversations, named by its ID, through the product's server; voice
// keeps its rows and shows it to no one.
export async function deleteConversation(
  conversation: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const res = await fetcher("/product/delete-conversation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversation }),
  });
  if (!res.ok) throw await problemFrom(res);
}

// The voices a session may speak in.
export async function listVoices(fetcher: typeof fetch = fetch): Promise<string[]> {
  return (await product<{ voices: string[] }>(fetcher, "/product/voices")).voices;
}

// The documents a start for the agent would send, so the page can show them to change.
export async function contextFor(agentId: string, fetcher: typeof fetch = fetch) {
  const path = `/product/context?agent=${encodeURIComponent(agentId)}`;
  return (await product<{ session_context: Document[] }>(fetcher, path)).session_context;
}

// The placeholder user's newest past sessions.
export async function listSessions(fetcher: typeof fetch = fetch): Promise<PastSession[]> {
  return (await product<{ sessions: PastSession[] }>(fetcher, "/product/sessions")).sessions;
}

// Calls the product's server, which answers with problems the way voice does.
async function product<T>(fetcher: typeof fetch, path: string, body?: unknown): Promise<T> {
  const res = await fetcher(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await problemFrom(res);
  return res.json();
}

import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  type Agent,
  contextFor,
  type Document,
  listSessions,
  listVoices,
  type PastSession,
  type StartOptions,
  startOptions,
} from "./product.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Voice's range for a session's speed.
const slowest = 0.5;
const fastest = 2;

// A time as voice gives it, in UTC and to the second, so the list reads the same anywhere.
const when = (t: string) => `${t.replace("T", " ").slice(0, 19)} UTC`;

// The id of the start form, so a button elsewhere, the conversation's Start again, sends it.
export const startFormId = "start-session";

type StartFormProps = {
  agents: Agent[];
  agentId: string;
  // Whether the agents are being listed.
  listing: boolean;
  // Whether there is a session on the page, so Start starts another, and whether it is over.
  session: "none" | "live" | "over";
  // Whether a start is on its way.
  starting: boolean;
  voices: string[];
  voice: string;
  speed: string;
  documents: Document[];
  busy: boolean;
  // What loading the voices or the documents failed with, and what the last start failed with.
  errors: string[];
  on: {
    agent(id: string): void;
    voice(voice: string): void;
    speed(speed: string): void;
    document(name: string, content: string): void;
    start(): void;
  };
};

// What a start carries: the agent, and folded beneath it, since they are changed now and then, the
// voice and speed it speaks in and the documents of session context, which start as the placeholder
// user's files, a line saying what they are set to; one Start sends them. Once there is a session,
// Start again steps back, as the conversation holds what to do next.
export function StartForm(props: StartFormProps) {
  const {
    agents,
    agentId,
    listing,
    session,
    starting,
    voices,
    voice,
    speed,
    documents,
    busy,
    errors,
    on,
  } = props;
  const n = Number(speed);
  const badSpeed = speed.trim() !== "" && !(n >= slowest && n <= fastest);
  const agent = agents.find((a) => a.id === agentId);
  const settings = [
    voice || "agent's voice",
    speed.trim() ? `speed ${speed.trim()}` : "agent's speed",
    ...documents.map((d) => d.name),
  ].join(" · ");
  return (
    <form
      id={startFormId}
      className="start card"
      aria-label="Start a session"
      onSubmit={(e) => {
        e.preventDefault();
        // A bad speed holds the start back: the press, from Enter in a field or from the
        // conversation's Start again, opens the settings at the speed to fix.
        if (badSpeed) {
          e.currentTarget.querySelector("details")?.setAttribute("open", "");
          e.currentTarget.querySelector<HTMLInputElement>("#start-speed")?.focus();
          return;
        }
        on.start();
      }}
    >
      <div className="field">
        <label className="label" htmlFor="start-agent">
          Agent
        </label>
        <select
          id="start-agent"
          value={agentId}
          onChange={(e) => on.agent(e.target.value)}
          disabled={busy || !agents.length}
        >
          {!agents.length && (
            <option value="">{listing ? "Loading agents…" : "No agents to start"}</option>
          )}
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      {agent?.description && <p className="hint agent-note">{agent.description}</p>}
      <details className="settings">
        <summary>
          Settings<span className="hint">{settings}</span>
        </summary>
        <div className="settings-body">
          <div className="pair">
            <div className="field">
              <label className="label" htmlFor="start-voice">
                Voice
              </label>
              <select
                id="start-voice"
                value={voice}
                onChange={(e) => on.voice(e.target.value)}
                disabled={busy}
              >
                <option value="">The agent's</option>
                {voices.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="start-speed">
                Speed{" "}
                <span className="hint">
                  {slowest} to {fastest}
                </span>
              </label>
              <input
                id="start-speed"
                value={speed}
                onChange={(e) => on.speed(e.target.value)}
                placeholder="The agent's"
                inputMode="decimal"
                disabled={busy}
              />
            </div>
          </div>
          {documents.map((d) => (
            <div className="field" key={d.name}>
              <label className="label" htmlFor={`start-document-${d.name}`}>
                {d.name}
              </label>
              <textarea
                id={`start-document-${d.name}`}
                value={d.content}
                onChange={(e) => on.document(d.name, e.target.value)}
                rows={6}
                disabled={busy}
              />
            </div>
          ))}
        </div>
      </details>
      {/* Outside the settings, so it shows with them folded, beside the Start it holds back. */}
      {badSpeed && (
        <p className="error">
          Speed is a number from {slowest} to {fastest}.
        </p>
      )}
      {errors.filter(Boolean).map((e) => (
        <p className="error" key={e}>
          {e}
        </p>
      ))}
      <button
        type="submit"
        className={session === "none" ? "primary" : undefined}
        disabled={busy || badSpeed || !agentId}
      >
        {starting ? "Starting…" : session === "none" ? "Start" : "Start again"}
      </button>
    </form>
  );
}

type PastSessionsProps = {
  sessions: PastSession[];
  agentName(id: string): string;
  loading: boolean;
  // What listing the sessions failed with.
  error: string;
  refresh(): void;
};

// The placeholder user's past sessions, newest first, each a block of its own: what it was, and its
// summary beneath with the summary's own paragraphs and line breaks.
export function PastSessions(props: PastSessionsProps) {
  const { sessions, agentName, loading, error, refresh } = props;
  return (
    <section className="past-sessions card" aria-labelledby="past-sessions">
      <div className="card-head">
        <h2 id="past-sessions">Past sessions</h2>
        <button type="button" className="quiet" onClick={refresh} disabled={loading}>
          Refresh
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!error && !loading && !sessions.length && <p className="hint">No past sessions yet.</p>}
      {sessions.map((s) => (
        <article className="past" key={s.id}>
          <div>
            <span className="who">{agentName(s.agent_id)}</span>
            <span className="meta">
              started {when(s.started_at)}
              {s.ended_at ? `, ended ${when(s.ended_at)}` : ", still live"}
              {s.summary_status && ` · summary ${s.summary_status}`}
            </span>
          </div>
          {s.summary && <div className="summary">{s.summary.trim()}</div>}
        </article>
      ))}
    </section>
  );
}

// The sessions panel: it loads the voices, the documents the chosen agent asks for and the past
// sessions from the page's dev server, and hands a start with the settings to the page's own start.
// children, the conversation, come first: to the right of the start form and the past sessions on a
// wide screen, above them on a narrow one, and only once there is a session.
export function SessionsPanel(props: {
  agents: Agent[];
  agentId: string;
  // Whether the agents are being listed.
  listing: boolean;
  onAgent(id: string): void;
  // Whether there is a session on the page, and whether it is over.
  session: "none" | "live" | "over";
  starting: boolean;
  busy: boolean;
  start(options: StartOptions): void;
  // What the last start failed with, shown here beside the form that sent it.
  error: string;
  children?: ReactNode;
}) {
  const { agents, agentId, listing, onAgent, session, starting, busy, start, error, children } =
    props;
  const [voices, setVoices] = useState<string[]>([]);
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState("");
  const [documents, setDocuments] = useState<Document[]>([]);
  const [voicesError, setVoicesError] = useState("");
  const [documentsError, setDocumentsError] = useState("");
  const [sessions, setSessions] = useState<PastSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");

  const refresh = useCallback(() => {
    setLoading(true);
    listSessions()
      .then(
        (list) => {
          setSessions(list);
          setListError("");
        },
        (e: unknown) => setListError(message(e)),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(refresh, [refresh]);
  useEffect(() => {
    listVoices().then(setVoices, (e: unknown) => setVoicesError(message(e)));
  }, []);
  // The documents are the agent's to ask for, so choosing another agent shows its own, and so does
  // a new version of it that asks for others.
  const asks = agents.find((a) => a.id === agentId)?.session_context.join("\n");
  useEffect(() => {
    if (!agentId) return;
    let current = true;
    setDocuments([]);
    contextFor(agentId).then(
      (docs) => {
        if (!current) return;
        setDocuments(docs);
        setDocumentsError("");
      },
      (e: unknown) => current && setDocumentsError(message(e)),
    );
    return () => {
      current = false;
    };
  }, [agentId, asks]);

  return (
    <div className="test-layout" data-session={session}>
      {children}
      <div className="setup">
        <StartForm
          {...{
            agents,
            agentId,
            listing,
            session,
            starting,
            voices,
            voice,
            speed,
            documents,
            busy,
          }}
          errors={[voicesError, documentsError, error]}
          on={{
            agent: onAgent,
            voice: setVoice,
            speed: setSpeed,
            document: (name, content) =>
              setDocuments((docs) => docs.map((d) => (d.name === name ? { ...d, content } : d))),
            start: () => start(startOptions(voice, speed, documents)),
          }}
        />
        <PastSessions
          {...{ sessions, loading, error: listError, refresh }}
          agentName={(id) => agents.find((a) => a.id === id)?.name ?? id}
        />
      </div>
    </div>
  );
}

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { ProblemError } from "../client/api.ts";
import {
  type Agent,
  contextFor,
  type Document,
  deleteConversation,
  listSessions,
  listVoices,
  type PastSession,
  previewVoice,
  type StartOptions,
  startOptions,
} from "./product.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Voice's range for a session's speed.
const slowest = 0.5;
const fastest = 2;

// A time as voice gives it, in UTC and to the second, as logs and the database show it.
const utc = (t: string) => `${t.replace("T", " ").slice(0, 19)} UTC`;

// A time as the list shows it, on the clock where the page is read (or timeZone's): the time alone
// today, the day and time this year, the date and time before that.
export function shortWhen(t: string, now = new Date(), timeZone?: string): string {
  const at = new Date(t);
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const time = at.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  if (day(at) === day(now)) return `Today ${time}`;
  const thisYear = day(at).slice(0, 4) === day(now).slice(0, 4);
  const date = at.toLocaleDateString("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(!thisYear && { year: "numeric" }),
  });
  return `${date} ${time}`;
}

// How long a session ran, to the second under a minute and to the minute after.
export function length(from: string, to: string): string {
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

// The listed sessions as conversations, each its sessions newest first, the conversations ordered
// by their newest session, as voice lists sessions newest first.
export function conversations(sessions: PastSession[]): PastSession[][] {
  const by = new Map<string, PastSession[]>();
  for (const s of sessions) {
    const group = by.get(s.conversation);
    if (group) group.push(s);
    else by.set(s.conversation, [s]);
  }
  return [...by.values()];
}

// Who a past session was with: the agent's name as listed now, or, for an agent no longer listed,
// such as a deleted one, the name in the version the session ran on.
export const agentNameOf = (agents: Agent[], session: PastSession) =>
  agents.find((a) => a.id === session.agent_id)?.name ?? session.agent_name;

// The conversations a start with the agent can continue: only its own, since voice refuses
// another agent's.
export const pickable = (sessions: PastSession[], agentId: string) =>
  conversations(sessions).filter((c) => c[0].agent_id === agentId);

// The session a start continues: the picked conversation's newest, or none for a new one.
export const continuesFor = (offered: PastSession[][], conversation: string) =>
  offered.find((c) => c[0].conversation === conversation)?.[0].id;

// What a press of Start continues, from the listed sessions and the pick: the picked conversation's
// newest session while it is one of the chosen agent's, else none, a new conversation. The form's
// button, the conversation's own Start again and the start sent all go by this one answer.
export function pressFor(sessions: PastSession[], agentId: string, conversation: string) {
  const offered = pickable(sessions, agentId);
  const continues = continuesFor(offered, conversation);
  return { offered, continues, continuing: continues !== undefined };
}

// What the press that starts says: on its way, Continue for a picked conversation, else Start, or
// Start again once there is a session.
export function startLabel(
  session: "none" | "live" | "over",
  continuing: boolean,
  starting: boolean,
) {
  if (starting) return "Starting…";
  if (continuing) return "Continue";
  return session === "none" ? "Start" : "Start again";
}

// Whether the past sessions are read again after a start, given what it failed with, if anything.
// A session started is its conversation's newest, and a 409 names a newer one to continue. A start
// with no answer from voice, a 5xx or the network, may still have started its session: the list
// stays, so the next press repeats the same start under the same request ID and gets that session
// back, rather than continuing it under a new one.
export function relistAfter(failure: unknown): boolean {
  if (failure === undefined) return true;
  // Read by its type, not its class, so a copy of the client module loaded apart, as the page's
  // tests load it, still matches.
  const type = (failure as Partial<ProblemError> | null)?.type;
  return type === "/v1/problems/continued-already";
}

// Whether the past sessions are read again as the session on the page changes: once it is over, its
// end and summary status have changed.
export const relistOn = (session: "none" | "live" | "over") => session === "over";

// The conversation's newest summary that was written: a newest session in which the user said
// nothing writes none, and the one before it stays the conversation's.
const newestWritten = (c: PastSession[]) =>
  c.find((s) => s.summary_status === "written" && s.summary?.trim());

// A conversation in the picker: when it was last talked in, and for how long in all, its sessions'
// lengths added up and read as one span from the epoch.
function pickerLabel(c: PastSession[]): string {
  const ran = c.reduce(
    (ms, s) => ms + (s.ended_at ? Date.parse(s.ended_at) - Date.parse(s.started_at) : 0),
    0,
  );
  const total = length(new Date(0).toISOString(), new Date(ran).toISOString());
  return `${shortWhen(c[0].started_at)} · ${c[0].ended_at ? total : "still live"}`;
}

// The id of the start form, so a button elsewhere, the conversation's Start again, sends it.
export const startFormId = "start-session";

type StartFormProps = {
  agents: Agent[];
  agentId: string;
  // The chosen agent's conversations to continue, and the one picked, empty for a new one.
  conversations: PastSession[][];
  conversation: string;
  // Whether a start continues the picked conversation.
  continuing: boolean;
  // Whether the agents are being listed.
  listing: boolean;
  // Whether there is a session on the page, so Start starts another, and whether it is over.
  session: "none" | "live" | "over";
  // Whether a start is on its way.
  starting: boolean;
  // Whether a preview of the agent's voice is being fetched or played.
  previewing: boolean;
  voices: string[];
  voice: string;
  speed: string;
  documents: Document[];
  busy: boolean;
  // What loading the voices or the documents failed with, and what the last start failed with.
  errors: string[];
  on: {
    agent(id: string): void;
    conversation(id: string): void;
    voice(voice: string): void;
    speed(speed: string): void;
    document(name: string, content: string): void;
    // Plays the voice a start would use saying its name, at the speed a start would use.
    preview(): void;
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
    conversations,
    conversation,
    continuing,
    listing,
    session,
    starting,
    previewing,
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
        <div className="with-button">
          <select
            id="start-agent"
            value={agentId}
            onChange={(e) => {
              on.agent(e.target.value);
              // Another agent's conversations aren't its to continue.
              on.conversation("");
            }}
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
          <button
            type="button"
            onClick={on.preview}
            disabled={!agentId || previewing || badSpeed}
            title="Plays the voice saying its name, as the agent would speak with the settings below"
          >
            {previewing ? "Playing…" : "Preview voice"}
          </button>
        </div>
      </div>
      {agent?.description && <p className="hint agent-note">{agent.description}</p>}
      <div className="field">
        <label className="label" htmlFor="start-conversation">
          Conversation
        </label>
        <select
          id="start-conversation"
          value={continuing ? conversation : ""}
          onChange={(e) => on.conversation(e.target.value)}
          disabled={busy || !agentId}
        >
          <option value="">New conversation</option>
          {conversations.map((c) => (
            <option key={c[0].conversation} value={c[0].conversation}>
              {pickerLabel(c)}
            </option>
          ))}
        </select>
      </div>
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
        {startLabel(session, continuing, starting)}
      </button>
    </form>
  );
}

type PastSessionsProps = {
  sessions: PastSession[];
  agentName(session: PastSession): string;
  loading: boolean;
  // What listing the sessions failed with.
  error: string;
  refresh(): void;
  // The conversation whose Delete waits for its confirm, by its ID, and whether a delete is on its way.
  confirming: string;
  deleting: boolean;
  // Whether a start is on its way or the session on the page holds the controls, so Continue waits.
  busy: boolean;
  // Whether a conversation with the agent can be continued: only an agent still listed.
  continuable(agentId: string): boolean;
  on: PastOn;
};

type PastOn = {
  continue(newest: PastSession): void;
  delete(conversation: string): void;
  confirmDelete(): void;
  cancelDelete(): void;
};

// The placeholder user's conversations, each once by its newest session, newest first: for each, the
// agent, when that session started and how long it ran, how many sessions the conversation holds when
// more than one, a badge while it is live or its summary isn't written, and the conversation's newest
// written summary's first lines, which a press opens whole, and beside each, Continue and Delete.
export function PastSessions(props: PastSessionsProps) {
  const { sessions, agentName, loading, error, refresh, confirming, deleting, busy, continuable } =
    props;
  const { on } = props;
  return (
    <section className="past-sessions card" aria-labelledby="past-sessions">
      <div className="card-head">
        <h2 id="past-sessions">Past sessions</h2>
        <div className="card-actions">
          <button type="button" className="quiet" onClick={refresh} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!error && !loading && !sessions.length && <p className="hint">No past sessions yet.</p>}
      {sessions.length > 0 && (
        <ul className="past-list">
          {conversations(sessions).map((c) => (
            <Past key={c[0].conversation} conversation={c} agent={agentName(c[0])}>
              <PastActions
                conversation={c}
                continuable={continuable(c[0].agent_id)}
                confirming={confirming === c[0].conversation}
                {...{ busy, deleting, on }}
              />
              {confirming === c[0].conversation && <ConfirmDelete deleting={deleting} on={on} />}
            </Past>
          ))}
        </ul>
      )}
    </section>
  );
}

// A conversation's presses: Continue, while its agent is listed, starts the start form with the
// agent and the conversation picked; Delete asks first, beneath.
export function PastActions(props: {
  conversation: PastSession[];
  continuable: boolean;
  busy: boolean;
  confirming: boolean;
  deleting: boolean;
  on: PastOn;
}) {
  const { conversation: c, continuable, busy, confirming, deleting, on } = props;
  return (
    <div className="past-actions">
      {continuable && (
        <button type="button" className="quiet" onClick={() => on.continue(c[0])} disabled={busy}>
          Continue
        </button>
      )}
      <button
        type="button"
        className="quiet"
        onClick={() => on.delete(c[0].conversation)}
        disabled={confirming || deleting}
      >
        Delete
      </button>
    </div>
  );
}

// Delete's confirm, in the page rather than window.confirm, which holds the whole page until
// answered. Keep it takes the focus as it opens, which also scrolls the confirm into view, so Enter
// keeps the conversation.
function ConfirmDelete(props: { deleting: boolean; on: PastOn }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keep.current?.focus();
  }, []);
  return (
    <div className="confirm" role="alertdialog" aria-label="Delete this conversation">
      <p>
        Delete this conversation? It's gone from every browser, and a session still running in it
        ends. voice-guide keeps its record.
      </p>
      <div className="row">
        <button
          type="button"
          className="danger"
          onClick={props.on.confirmDelete}
          disabled={props.deleting}
        >
          Delete conversation
        </button>
        <button type="button" ref={keep} onClick={props.on.cancelDelete} disabled={props.deleting}>
          Keep it
        </button>
      </div>
    </div>
  );
}

// A summary's state, when it says more than the summary itself.
const badges = { pending: "Summary coming", none: "No summary" } as const;

function Past(props: { conversation: PastSession[]; agent: string; children: ReactNode }) {
  const { conversation: c, agent, children } = props;
  const [open, setOpen] = useState(false);
  const [s] = c;
  const written = newestWritten(c);
  // No summary from the newest session leaves the one before it standing, so only a conversation
  // with none at all says so.
  const status = s.summary_status === "none" && written ? null : s.summary_status;
  const badge = !s.ended_at ? "Live" : status && status !== "written" && badges[status];
  const head = (
    <>
      <span className="who">{agent}</span>
      {badge && <span className={badge === "Live" ? "badge live" : "badge"}>{badge}</span>}
      <span className="when">
        <time dateTime={s.started_at} title={`Started ${utc(s.started_at)}`}>
          {shortWhen(s.started_at)}
        </time>
        {s.ended_at && ` · ${length(s.started_at, s.ended_at)}`}
        {c.length > 1 && ` · ${c.length} sessions`}
      </span>
    </>
  );
  const summary = written?.summary?.trim();
  return (
    <li className={open ? "past open" : "past"}>
      <button
        type="button"
        className="past-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {head}
      </button>
      {summary && <div className="summary">{summary}</div>}
      {!summary && open && <div className="summary">{noSummary(s)}</div>}
      {children}
    </li>
  );
}

// Why a conversation shows no summary, from its newest session, said when its row is pressed.
export function noSummary(newest: PastSession): string {
  if (!newest.ended_at) return "Live: its summary comes once it ends.";
  if (newest.summary_status === "pending")
    return "Its summary is being written; press Refresh in a few seconds.";
  return "No summary: the agent asks for none, nothing was said, or writing it failed.";
}

// The sessions panel: it loads the voices, the documents the chosen agent asks for and the past
// sessions from the page's dev server, and hands a start with the settings to the page's own start.
// children, the conversation, come first: to the right of the start form and the past sessions on a
// wide screen, above them on a narrow one, and only once there is a session; it is told whether a
// start continues the picked conversation, so its own Start again says so.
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
  // Starts a session, resolving with what the start failed with, if anything.
  start(options: StartOptions): Promise<unknown>;
  // What the last start failed with, shown here beside the form that sent it.
  error: string;
  children?(continuing: boolean): ReactNode;
}) {
  const { agents, agentId, listing, onAgent, session, starting, busy, start, error, children } =
    props;
  const [voices, setVoices] = useState<string[]>([]);
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState("");
  const [documents, setDocuments] = useState<Document[]>([]);
  const [voicesError, setVoicesError] = useState("");
  const [documentsError, setDocumentsError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [sessions, setSessions] = useState<PastSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  // The conversation picked to continue, by its ID, so a list read again has its newest session.
  const [conversation, setConversation] = useState("");
  // The conversation whose Delete waits for its confirm, and whether its delete is on its way.
  const [confirming, setConfirming] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  // The agent whose documents are in, so a Continue pressed on a past conversation sends the start
  // form only once its agent's documents are, as a press of the form's own Continue would.
  const [documentsFor, setDocumentsFor] = useState("");
  const [continuePressed, setContinuePressed] = useState(false);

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
    if (relistOn(session)) refresh();
  }, [session, refresh]);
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
    setDocumentsFor("");
    contextFor(agentId).then(
      (docs) => {
        if (!current) return;
        setDocuments(docs);
        setDocumentsError("");
        setDocumentsFor(agentId);
      },
      (e: unknown) => {
        if (!current) return;
        setDocumentsError(message(e));
        setDocumentsFor(agentId);
      },
    );
    return () => {
      current = false;
    };
  }, [agentId, asks]);
  // Sent through the form, so a bad speed holds it back there, as with any other press that starts.
  useEffect(() => {
    if (!continuePressed || documentsFor !== agentId) return;
    setContinuePressed(false);
    document.querySelector<HTMLFormElement>(`#${startFormId}`)?.requestSubmit();
  }, [continuePressed, documentsFor, agentId]);
  const { offered, continues, continuing } = pressFor(sessions, agentId, conversation);
  const preview = () => {
    const { voice: v, speed: n } = startOptions(voice, speed, []);
    setPreviewing(true);
    setPreviewError("");
    previewVoice(agentId, { voice: v, speed: n })
      .then((said) => {
        const url = URL.createObjectURL(said);
        const audio = new Audio(url);
        return new Promise<void>((done, failed) => {
          audio.onended = () => done();
          audio.onerror = () => failed(new Error("the preview couldn't be played"));
          audio.play().catch(failed);
        }).finally(() => URL.revokeObjectURL(url));
      })
      .catch((e: unknown) => setPreviewError(message(e)))
      .finally(() => setPreviewing(false));
  };
  // The list is read again whether the delete went or not, so it shows what voice holds.
  const confirmDelete = () => {
    setDeleting(true);
    setDeleteError("");
    deleteConversation(confirming)
      .then(
        () => setConfirming(""),
        (e: unknown) => setDeleteError(`The conversation couldn't be deleted: ${message(e)}`),
      )
      .finally(() => {
        setDeleting(false);
        refresh();
      });
  };

  return (
    <div className="test-layout" data-session={session}>
      {children?.(continuing)}
      <div className="setup">
        <StartForm
          {...{
            agents,
            agentId,
            conversation,
            continuing,
            listing,
            session,
            starting,
            previewing,
            voices,
            voice,
            speed,
            documents,
            busy,
          }}
          conversations={offered}
          errors={[voicesError, documentsError, previewError, error]}
          on={{
            agent: onAgent,
            conversation: setConversation,
            voice: setVoice,
            speed: setSpeed,
            preview,
            document: (name, content) =>
              setDocuments((docs) => docs.map((d) => (d.name === name ? { ...d, content } : d))),
            start: () =>
              start(startOptions(voice, speed, documents, continues)).then((failure) => {
                if (relistAfter(failure)) refresh();
              }),
          }}
        />
        <PastSessions
          {...{ sessions, loading, refresh, busy, confirming, deleting }}
          error={[deleteError, listError].filter(Boolean).join("\n")}
          agentName={(s) => agentNameOf(agents, s)}
          continuable={(id) => agents.some((a) => a.id === id)}
          on={{
            continue: (newest) => {
              onAgent(newest.agent_id);
              setConversation(newest.conversation);
              setContinuePressed(true);
            },
            delete: (c) => {
              setDeleteError("");
              setConfirming(c);
            },
            confirmDelete,
            cancelDelete: () => setConfirming(""),
          }}
        />
      </div>
    </div>
  );
}

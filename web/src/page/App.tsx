import { type FormEvent, Fragment, useCallback, useEffect, useRef, useState } from "react";
import { at, type Session } from "../client/api.ts";
import { JoinedSession, type ReplyMeta, type Shown } from "../client/joined.ts";
import { AgentsTab } from "./AgentsTab.tsx";
import { StayAwake } from "./awake.ts";
import { useFollow } from "./follow.ts";
import { type Agent, listAgents, type StartOptions, startSession } from "./product.ts";
import { SessionsPanel, startFormId, startLabel } from "./SessionsPanel.tsx";
import { Starter } from "./starting.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

type Tab = "test" | "agents";

// The tab a URL's hash names, Test unless it names Agents, so a reload stays on its tab.
export const tabFrom = (hash: string): Tab => (hash === "#agents" ? "agents" : "test");

function useTab(): Tab {
  const [tab, setTab] = useState(() => tabFrom(window.location.hash));
  useEffect(() => {
    const changed = () => setTab(tabFrom(window.location.hash));
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return tab;
}

// The page's title and its two tabs: Test, to talk to an agent, and Agents, to edit them.
export function Tabs({ tab }: { tab: Tab }) {
  const current = (t: Tab) => (t === tab ? "page" : undefined);
  return (
    <header className="top">
      <div className="top-inner">
        <h1>voice-guide</h1>
        <nav className="tabs">
          <a href="#test" aria-current={current("test")}>
            Test
          </a>
          <a href="#agents" aria-current={current("agents")}>
            Agents
          </a>
        </nav>
      </div>
    </header>
  );
}

// voice-guide's own page: it lists the agents and has its dev server start a session, as a
// product's server would, then holds the session as the drop-in element does, with JoinedSession,
// and draws what that shows. Both tabs stay mounted, so a session and the agent form outlive a
// switch between them.
export function App() {
  const tab = useTab();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState("");
  const [session, setSession] = useState<Session>();
  const [shown, setShown] = useState<Shown>();
  const [words, setWords] = useState("");
  const [starting, setStarting] = useState(false);
  // Whether the agents are being listed, so an empty list reads as loading, not as none.
  const [listing, setListing] = useState(true);
  // What listing the agents or a start failed with; the session's own notes are in shown.
  const [error, setError] = useState("");
  // Why the display may turn off during the session, when it may.
  const [wakeNote, setWakeNote] = useState("");
  const joined = useRef<JoinedSession>(undefined);
  // Made at the first session, since the page is also drawn where there is no browser.
  const awake = useRef<StayAwake>(undefined);
  const starter = useRef(new Starter((a, r, o) => startSession(a, r, fetch, o)));

  // Listed again after an agent is published, which may add one or change what it asks for, and
  // after one is deleted, which takes it out of the picker, the picked one included.
  const loadAgents = useCallback(() => {
    setListing(true);
    listAgents()
      .then(
        (list) => {
          setAgents(list);
          setAgentId((id) => (list.some((a) => a.id === id) ? id : list[0]?.id || ""));
        },
        (e: unknown) => setError(message(e)),
      )
      .finally(() => setListing(false));
  }, []);
  useEffect(loadAgents, [loadAgents]);
  // The display stays on from the session's first show, and each change it shows after keeps it on
  // longer, until it is over; one ended idle, which the page hears of only at its next turn, goes
  // quiet, and the display is let go of after a while.
  useEffect(() => {
    if (!shown || shown.over) return;
    awake.current ??= new StayAwake(navigator, document, setWakeNote);
    awake.current.hold();
  }, [shown]);
  // Leaving the page lets the session go, so voice lets its audio connection go at once.
  useEffect(
    () => () => {
      joined.current?.leave();
      awake.current?.letGo();
    },
    [],
  );

  // Resolves with what the start failed with, if anything, so the panel knows whether to list the
  // past sessions again.
  async function start(options?: StartOptions): Promise<unknown> {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent) return;
    setStarting(true);
    setError("");
    try {
      const { ticket, ...s } = await starter.current.start(agent, options);
      // The session before is let go, not ended: it ends after it sits idle.
      joined.current?.leave();
      joined.current = new JoinedSession({
        session: s.id,
        ticket,
        // voice through the dev server's proxy, on the page's own origin.
        fetcher: at(""),
        show: setShown,
        giveBack: (said) => setWords((w) => (w.trim() ? w : said)),
        // What it shows says the session is over, and why; the display may turn off again.
        ended: () => awake.current?.letGo(),
        refused: () => {},
      });
      setSession(s);
      setWords("");
      joined.current.join(window.isSecureContext);
    } catch (e) {
      setError(message(e));
      return e;
    } finally {
      setStarting(false);
    }
  }

  // A start that failed is told until the user carries on in the session they have.
  const act = (then: () => unknown) => () => {
    setError("");
    then();
  };
  return (
    <main>
      <Tabs tab={tab} />
      <div hidden={tab !== "test"}>
        <SessionsPanel
          {...{ agents, agentId, listing, starting }}
          onAgent={setAgentId}
          session={!session ? "none" : shown?.over ? "over" : "live"}
          busy={starting || Boolean(shown?.busy)}
          start={start}
          error={error}
        >
          {(continuing) => (
            <SessionView
              {...{ agents, listing, session, shown, words, starting, error, wakeNote, continuing }}
              on={{
                // A failed End shows in the session's notes, and leaves it live to press again.
                end: act(() => joined.current?.end().catch(() => {})),
                mute: act(() => joined.current?.mute()),
                playAfterPress: act(() => joined.current?.playAfterPress()),
                words: setWords,
                send: (e) => {
                  e.preventDefault();
                  setError("");
                  if (joined.current?.send(words)) setWords("");
                },
              }}
            />
          )}
        </SessionsPanel>
      </div>
      <div hidden={tab !== "agents"} className="agents">
        <AgentsTab onChanged={loadAgents} />
      </div>
    </main>
  );
}

// What the page says beneath a reply.
function beneath(m: ReplyMeta): string {
  return [
    // What answered, so a fake model's fixed reply isn't taken for a broken agent.
    m.model,
    m.firstTextMs !== undefined && `first text ${seconds(m.firstTextMs)}`,
    m.firstSoundMs !== undefined && `first sound ${seconds(m.firstSoundMs)}`,
    m.finishedToSoundMs !== undefined &&
      `finished speaking to first sound ${seconds(m.finishedToSoundMs)}`,
    m.stoppedMs !== undefined && `stopped ${Math.round(m.stoppedMs)} ms after sending`,
    m.lost && "the reply was lost",
    m.audioFailed && "the audio stopped",
  ]
    .filter(Boolean)
    .join(" · ");
}

// What the page draws, and the presses it hands on.
type SessionViewProps = {
  agents: Agent[];
  // Whether the agents are being listed.
  listing: boolean;
  session?: Session;
  shown?: Shown;
  words: string;
  starting: boolean;
  // What listing the agents or the last start failed with.
  error: string;
  // Whether the start form continues a conversation, so Start again says Continue.
  continuing?: boolean;
  // Why the display may turn off during the session, when it may.
  wakeNote?: string;
  on: Record<"end" | "mute" | "playAfterPress", () => void> & {
    words(words: string): void;
    send(e: FormEvent): void;
  };
};

type Tone = "ready" | "busy" | "waiting" | "off";

// The session's state in a word or two, for the badge in the conversation's head: over, muted, or
// what the microphone is doing; none while there is no microphone, whose notes say why.
export function statusOf(s: Shown): { text: string; tone: Tone } | undefined {
  if (s.over) return { text: "Ended", tone: "off" };
  if (!s.status) return undefined;
  if (s.mute === "Unmute") return { text: "Muted", tone: "off" };
  const tone = s.status === "Listening" ? "ready" : s.status === "Answering" ? "busy" : "waiting";
  return { text: s.status, tone };
}

// The conversation's panel: its head names the agent and holds the session's state and controls,
// notes beneath it, the transcript scrolling between, kept at its newest line, and at its foot the
// box to type in, or once the session is over, why, with Start again. With no session yet, it says
// how to start one.
export function SessionView(props: SessionViewProps) {
  const { agents, listing, session, shown, words, starting, error, wakeNote, continuing, on } =
    props;
  const busy = starting || Boolean(shown?.busy);
  const locked = shown?.locked ?? true;
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const { box, paused, jump } = useFollow(shown);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // A session started brings the panel into view, as on a phone, where Start is below it.
  const sessionId = session?.id;
  useEffect(() => {
    if (sessionId) panel.current?.scrollIntoView({ block: "nearest" });
  }, [sessionId]);
  const live = Boolean(session && !shown?.over);
  const status = shown && statusOf(shown);
  const notes = [...(shown?.notes ?? []), ...(wakeNote ? [wakeNote] : [])];
  const lastEarlier = shown?.lines.findLastIndex((l) => l.earlier) ?? -1;
  return (
    <section className="conversation card" aria-label="Conversation" ref={panel}>
      {session && (
        <div className="conversation-head">
          <div className="title">
            <strong>{agentName(session.agent_id)}</strong>
            <div className="state">
              {status && <span className={`status ${status.tone}`}>{status.text}</span>}
              <span className="meta" title={`Session ${session.id}`}>
                Version {session.agent_version} · session {session.id}
              </span>
            </div>
          </div>
          {live && shown && (
            <div className="actions">
              {shown.mute && (
                <button type="button" onClick={on.mute}>
                  {shown.mute}
                </button>
              )}
              <button type="button" className="danger" onClick={on.end} disabled={busy}>
                End
              </button>
            </div>
          )}
        </div>
      )}
      {(notes.length > 0 || shown?.blocked) && (
        <div className="notices">
          {shown?.blocked && (
            <p className="notice">
              The browser plays the agent only after a press on the page.
              <button type="button" className="primary" onClick={on.playAfterPress}>
                Tap to hear the agent
              </button>
            </p>
          )}
          {notes.map((n) => (
            <p className={n === wakeNote ? "notice quiet" : "notice"} key={n}>
              {n}
            </p>
          ))}
        </div>
      )}
      <div className="transcript">
        <section className="lines" ref={box} aria-label="Transcript">
          {!session && (
            <div className="empty">
              {starting ? (
                <strong>Starting…</strong>
              ) : !agents.length && listing ? (
                <strong>Loading agents…</strong>
              ) : !agents.length ? (
                <>
                  <strong>No agents to start</strong>
                  <span>
                    {error
                      ? "Listing them failed; the start form says why."
                      : "Publish one in the Agents tab."}
                  </span>
                </>
              ) : (
                <>
                  <strong>No session yet</strong>
                  <span>Pick an agent and press Start, then talk or type.</span>
                </>
              )}
            </div>
          )}
          {shown?.lines.map((l, i) => (
            <Fragment key={l.id}>
              <div className={l.earlier ? `turn ${l.who} earlier` : `turn ${l.who}`}>
                <span className="who sr-only">
                  {l.who === "you" ? "You" : agentName(session?.agent_id ?? "")}
                  {l.earlier && ", earlier"}
                </span>
                <div className="text">{l.text}</div>
                {l.meta && <div className="meta">{beneath(l.meta)}</div>}
              </div>
              {/* A rule under the earlier sessions' turns, where this session's own start. */}
              {i === lastEarlier && <hr className="divider" />}
            </Fragment>
          ))}
        </section>
        {paused && (
          <button
            type="button"
            className="latest"
            onClick={() => {
              jump();
              // The button goes once pressed, so the focus goes to the box to type in, not lost.
              input.current?.focus({ preventScroll: true });
            }}
          >
            Jump to latest
          </button>
        )}
      </div>
      {live && (
        <form className="composer" onSubmit={on.send}>
          <input
            ref={input}
            className="words"
            aria-label="Words to send"
            value={words}
            onChange={(e) => on.words(e.target.value)}
            placeholder={status?.tone === "ready" ? "Talk, or type here" : "Type here"}
            disabled={locked}
          />
          <button type="submit" className="primary" disabled={locked || !words.trim()}>
            Send
          </button>
        </form>
      )}
      {session && shown?.over && (
        <div className="composer over">
          {/* What a start from here failed with, which a phone would otherwise show below the
              screen, beside the start form. */}
          {error && <p className="error">{error}</p>}
          <p>{shown.over}</p>
          {/* Sends the start form, wherever it is on the screen, with its settings and the
              conversation it continues, if one is picked. */}
          <button type="submit" form={startFormId} className="primary" disabled={busy}>
            {startLabel("over", Boolean(continuing), false)}
          </button>
        </div>
      )}
    </section>
  );
}

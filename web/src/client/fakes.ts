// voice and the browser's audio as the drop-in client's tests meet them: each audio offer waits for
// the test to open or fail it, each request is recorded with its credential, a typed turn is
// answered "Hello", End with the session, and the read of the conversation with the session alone
// and no turns, unless the test answers them otherwise; reads are recorded on their own.
import {
  type Audio,
  type AudioOptions,
  ChannelTurns,
  type Closing,
  type playAgent,
} from "./audio.ts";

type Level = Parameters<typeof playAgent>[1];

type Opened = {
  audio: Audio;
  sent: { words: string; request_id: string }[];
  closed: number[];
  muted: boolean[];
  give(given: boolean): void;
  // voice says the session is ready on this connection, as it does at once unless the test opened
  // it waiting for this.
  ready(): void;
};

const hello = () =>
  new Response('event: text\ndata: {"text":"Hello"}\n\nevent: done\ndata: {}\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });

export function fakeVoice() {
  const offers: {
    ticket: string;
    closing: (why: Closing) => void;
    options?: AudioOptions;
    fail(err: unknown): void;
    open(waitForReady?: boolean): Opened;
  }[] = [];
  const requests: string[] = [];
  // Each playback started, with how it tells the session the browser refused to play, and how it
  // passes on a reading of the agent's sound.
  const played: { blocked: (blocked: boolean) => void; level: Level; plays: number }[] = [];
  const v = {
    offers,
    requests,
    played,
    signals: [] as (AbortSignal | undefined)[],
    turn: async (): Promise<Response> => hello(),
    end: async (): Promise<Response> => Response.json({ id: "s1" }),
    reads: [] as string[],
    conversation: async (): Promise<Response> =>
      Response.json({
        sessions: [{ id: "s1", started_at: "2026-11-15T10:00:00Z", ended_at: null, turns: [] }],
      }),
  };
  const fetcher = (async (url: string, init?: RequestInit) => {
    const request = `${init?.method} ${url} ${new Headers(init?.headers).get("Authorization")}`;
    if (url.endsWith("/conversation")) {
      v.reads.push(request);
      return v.conversation();
    }
    requests.push(request);
    if (url.endsWith("/end")) return v.end();
    v.signals.push(init?.signal ?? undefined);
    return v.turn();
  }) as typeof fetch;
  const open = ((
    _session: string,
    ticket: string,
    closing: (why: Closing) => void,
    options?: AudioOptions,
  ) =>
    new Promise<Audio>((resolve, reject) =>
      offers.push({
        ticket,
        closing,
        options,
        fail: reject,
        open(waitForReady = false) {
          const sent: Opened["sent"] = [];
          const ready = Promise.withResolvers<void>();
          if (!waitForReady) ready.resolve();
          const closed: number[] = [];
          const muted: boolean[] = [];
          let give = (_given: boolean) => {};
          const audio: Audio = {
            turns: new ChannelTurns((m) => sent.push(JSON.parse(m)), undefined, options?.screen),
            stream: Promise.resolve({} as MediaStream),
            ready: ready.promise,
            microphone: {
              stop() {},
              mute: (on) => muted.push(on),
              given: new Promise<boolean>((r) => {
                give = r;
              }),
            },
            // As the real connection does, closing settles the turns still waiting.
            close: async () => {
              closed.push(1);
              audio.turns.closed();
            },
          };
          audio.turns.opened();
          resolve(audio);
          return {
            audio,
            sent,
            closed,
            muted,
            give: (given: boolean) => give(given),
            ready: ready.resolve,
          };
        },
      }),
    )) as never;
  const play = ((_stream: MediaStream, level: Level, blocked: (b: boolean) => void) => {
    const p = { blocked, level, plays: 0 };
    played.push(p);
    return {
      stop() {},
      mute() {},
      play() {
        p.plays++;
        blocked(false);
      },
    };
  }) as typeof playAgent;
  return Object.assign(v, { fetcher, open, play });
}

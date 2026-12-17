# Architecture

How voice-guide works, in plain words. The design, [docs/reference/architecture.md](docs/reference/architecture.md), has the same sections with every decision, failure mode and open question, and wins where the two differ.

## 1. Overview

voice-guide is a platform that products embed to give their users AI agents they can talk to. One service, voice, holds:
- conversation and speech, which give an agent a voice: they listen, decide when the user has finished, get the agent's answer, speak it, and time every step;
- user context, which gives the agent what it may know about the user and saves each session's summary;
- agents: who each agent is, how its sessions run, what it reads and how it sounds.

## 2. Purpose

voice-guide lets any product give its users AI agents they can talk to out loud, as naturally as with a person, and that remember them. The product defines its agents and what is on its screen; voice-guide handles the rest, which each product would otherwise rebuild on its own.

What it is:
- Embeddable: a product adds it to its own pages through a public API.
- Conversational: replies start quickly, the user can interrupt, and it knows when they've finished.
- Continuous: an agent knows the user from earlier sessions and from other agents.
- Private by default: an agent sees only what it declares.
- Agent-neutral: it decides how a conversation flows, never what is said.
- Measured: every turn is timed, and speed work goes where the time goes.
- Replaceable parts: no model or speech vendor is built in.
- Grows without rework: one machine today, and nothing blocks many users.

What it isn't:
- An agent: it has no subject or persona of its own.
- A text chat with voice added: speech comes first, typing is the fallback.

## 3. Scope

Included:
- Starting and ending sessions, and continuing a conversation in a new session that carries the earlier ones.
- Speaking and interrupting.
- Switching agents and being known.
- For the product's server: reading past sessions back, and deleting a conversation on its user's behalf, after which nothing shows or uses it, though every row stays.
- Publishing and deleting agents through the API, with a key that may publish. A deleted agent is offered to no one, and every row stays.
- Putting an agent on a product: the product's server starts each session with its key, the user's browser talks, and the product's server hears each session once it has ended.
- Per-stage timing, and measuring how each model performs through voice.

Excluded for now, where it grows next:
- Load tests that simulate many users.
- Embedding for anonymous visitors, with a public key in the product's page.
- Screen activities: the agent acting on the product's screen.
- Connectors that fetch a business's knowledge or a user's data from other systems; until then the product sends what it holds.
- More agents, Japanese, logins, and an agent builder for members.
- Sharing context with another workspace.
- Seeing, correcting and deleting what voice-guide knows about the user.

Further out, when measurements call for them: a different store for turns, text-to-speech in the browser, and the [other paths in the design](docs/reference/architecture.md#excluded).

## 4. How it works

The product's server and the user's browser talk to one service, voice. The product's server starts and ends sessions with its product key, and hears each ended session through a signed webhook; the browser takes turns with a ticket for one session. Speech-to-text, text-to-speech and the model each run as a service of their own, and PostgreSQL holds everything that must survive. A box's last lines name the settings that switch it, in `.env` or the agent file:

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart LR
    P[Product's server] <-- "product key: start, end<br/>signed webhook" --> G
    B[Browser: drop-in client] <-- "ticket: turns<br/>WebRTC audio" --> G[voice: conversation, speech,<br/>user context, agents]
    G <--> STT["Speech-to-text<br/>Moonshine, Smart Turn<br/>STT_MODEL: tiny, small or medium"]
    G <--> TTS["Text-to-speech<br/>Kokoro<br/>KOKORO: unset (Docker) or mlx"]
    G <--> M["Model service<br/>MODEL_PROVIDER: claude-api, claude-subscription or fake<br/>model: in the agent file, else VOICE_MODEL"]
    G <--> DB[(PostgreSQL)]
```

Voice's four modules have walls between them, checked on every push ([D1](docs/reference/architecture.md#d1)). Conversation runs sessions and their turns in text. Speech handles the audio: it turns the user's speech into words for conversation and the reply into sound, and tells conversation how much of the reply the user heard. User context owns what is known about users, and only it touches its tables. Agents holds the agent definitions. Arrows point from the calling module to the one it calls; nothing calls back, so a product without audio can use conversation alone. The API's router, which checks every request's ticket or product key, depends on no module.

```mermaid
flowchart LR
    subgraph voice
        S[speech] -- words heard, how much of the reply was heard --> C[conversation]
    end
    C -- loads and saves context --> U[user context]
    C -- reads agent versions --> A[agents]
```

Inside each module the shape is hexagonal ([D31](docs/reference/architecture.md#d31)): the core holds the rules, and the HTTP API, WebRTC, speech, the model and the database plug in as adapters, so swapping one touches only that adapter.

A spoken turn. Every step streams, so the steps overlap; the user waits only for the pause, the model's first word and the first phrase's audio:

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as voice
    participant S as Speech-to-text
    participant M as Model
    participant T as Text-to-speech
    B->>V: the user's audio, streamed over WebRTC
    V->>S: speech, streamed
    S-->>V: rough text while the user talks
    Note over B,V: the user pauses
    par speech-to-text finishes
        S-->>V: final text
    and end-of-turn check
        V->>V: finished? judged from the audio
    end
    V->>M: the user's words, once both answer
    Note over M: earlier layers read from the provider's cache
    M-->>V: reply, word by word
    V->>T: reply, streamed as it arrives
    T-->>V: audio in 20 ms packets, starting with a short first phrase
    V-->>B: audio, over WebRTC
    Note over V: turn saved and timed, off to the side
```

## 5. Qualities

Speed is measured per step, as median and 90th percentile, with no target until there is evidence of where it feels slow. Besides growing without rework, keeping an agent to what it declares and letting products embed it unchanged, voice-guide must:
- Keep each workspace's data apart.
- Answer a repeated request once.
- Keep going in a reduced form when a provider fails.
- Lose nothing on a restart.

## 6. Platform

Go for voice, PostgreSQL 18 as the only store at first, React with TypeScript in the browser ([technology](docs/reference/architecture.md#technology)). `scripts/up.sh` runs every part in a container; for development, `scripts/run.sh` runs voice and the model service on the machine, and with `KOKORO=mlx` text-to-speech too. Speech, the model and storage each swap by replacing one adapter, and each swap point has a test fake from its first day. The big rules:
1. No server keeps a conversation in memory, so any instance serves any turn ([D14](docs/reference/architecture.md#d14)). A session's audio connection lives on the server that answered it; a newer one replaces it, and the replaced tab is told so and stays closed. A dropped one reconnects to any server.
2. Every record carries its workspace, and every record about a user carries the user too. Every query filters by workspace, except a few system sweeps such as ending idle sessions ([D12](docs/reference/architecture.md#d12)).
3. Slow work runs as a background job, never inside a turn: one queue in PostgreSQL, each job queued in the same write as what calls for it and retried after a growing wait ([D15](docs/reference/architecture.md#d15)). Summaries and deliveries to products run apart, so a slow product never holds up a summary.
4. Every turn records how long each step took ([D13](docs/reference/architecture.md#d13)).

A product's server starts each session with its product key, its own ID for the user, the agent, and what it knows about the user, so the product decides who may start a session and what the agent is told ([D32](docs/reference/architecture.md#d32)). A key is shown once and kept only as a hash; it holds permissions fixed when it is made, and each route names the one it needs. The user's browser holds only a ticket voice-guide signed for that one session, which works until the session ends or for four hours at most, its audio connection included; a product key sent from a page is refused ([D41](docs/reference/architecture.md#d41)). Errors are standard problem details, and every path starts with `/v1/` ([D33](docs/reference/architecture.md#d33)).

## 7. Agents

The first agent is a mock interviewer: one question at a time, given only the resume the product sends when a session starts ([D16](docs/reference/architecture.md#d16)). An agent's versions live in the database and never change, so a running session keeps its version on any server ([D17](docs/reference/architecture.md#d17)). Until members get a builder, a workspace keeps one file per agent and publishes it as the next version, by a script or through the API with a key that may publish; both run the same checks. The same key reads an agent's newest version back, or deletes the agent, which only marks it deleted: running sessions finish, users keep their conversations with it, and publishing its file again brings it back ([D44](docs/reference/architecture.md#d44)).

An agent's file can name the model that answers, else voice's setting decides. It can also name the model that writes its summaries, a schema for a structured part of the summary, and documents only the summary reads, which the agent never sees ([D39](docs/reference/architecture.md#d39)).

A product puts an agent on its page with the drop-in client ([D29](docs/reference/architecture.md#d29)): a script from voice defining a `<voice-guide-session>` element. The product's page hands it the session and ticket by a call, not an attribute, since session-replay scripts copy attributes to their own servers. It runs in the product's page, not a frame, so the microphone prompt names the product's site and the product can restyle it, and it holds the session with the test page's code, written without React. It takes no product key and starts no session. Its events say when the session can take the user's words, so the product can show its own loading screen until then, and when the session is over, and why.

## 8. Sessions

Context comes from three places, by who holds the truth ([D35](docs/reference/architecture.md#d35)): what the product knows about the user, sent as documents when a session starts; what the user is doing on the product's screen, sent with each change ahead of their next turn; and what voice-guide learns in conversations, kept by user context.

An agent can speak first, and its opening warms the model's cache, so the user's first turn isn't the slow one ([D18](docs/reference/architecture.md#d18)). Until the greeting starts, the browser keeps the microphone muted, since speech before its first word would cut it off unheard.

A session ends when the product ends it, or after five minutes with no turn, no speech and no screen change, since a closed tab never presses End ([D38](docs/reference/architecture.md#d38)). Ending while the agent speaks cuts the reply where the user stopped hearing it. A background job then writes the session's summary with the agent's own instruction ([D39](docs/reference/architecture.md#d39)); an agent that reads its summaries opens the next session knowing what was covered.

A user has one live session per agent: starting another ends the live one, and until its summary is written, the new session carries its most recent half hour or so word for word ([D42](docs/reference/architecture.md#d42)). Continuing a conversation later starts a new session that carries every earlier session's turns, so the agent picks up the half-answered question, and the browser shows them above the new turns ([D43](docs/reference/architecture.md#d43)). Only a conversation's newest session can be continued, once. The summary at its end covers the whole conversation, and later sessions load only that one.

When the product has set a webhook, voice-guide posts each ended session to it once its summary is ready: the product's ID for the user, the turns as the user heard them, the summary, and its data when the agent's summary has a schema ([D40](docs/reference/architecture.md#d40)). Each post is signed, retried for hours while the product's server is down, and keeps one ID, so the product can drop repeats.

## 9. Turns

Audio travels over WebRTC, because the browser removes the agent's echo from the microphone only for audio arriving that way, and interrupting needs the microphone open while the agent speaks ([D19](docs/reference/architecture.md#d19)). The browser opens the connection with one HTTP request, as the WHIP standard does ([D11](docs/reference/architecture.md#d11)); without a microphone, the user types. The stages:
- Speech detection finds speech on the server, with Silero's model run in Go ([D20](docs/reference/architecture.md#d20)).
- Moonshine turns it into text ([D21](docs/reference/architecture.md#d21)).
- The end-of-turn check (Smart Turn) is asked after 0.2 s of quiet; after 3 s the turn is taken anyway ([D22](docs/reference/architecture.md#d22)).
- The model is called once the check says the user has finished, or the wait is up. Calling it sooner would save almost nothing, since the check almost always answers before the final text ([D30](docs/reference/architecture.md#d30)).
- Kokoro speaks the reply a phrase at a time, the first short so speech starts soon, each next made while the one before plays ([D23](docs/reference/architecture.md#d23)).

Talking on after the turn is taken, before any of the reply is heard, takes the turn back: the agent answers all the user's words as one ([D26](docs/reference/architecture.md#d26)).

Sending a message while the agent speaks, or talking over it for a fifth of a second, interrupts it ([D37](docs/reference/architecture.md#d37)). The audio stops, and the reply is saved as far as the user heard it, worked out from the audio sent, so the agent never builds on words the user didn't hear ([D36](docs/reference/architecture.md#d36)). The agent is told it was interrupted, and what the user says is their next turn. Anything shorter, a click or a breath, lets the agent speak on. One turn's speech runs to two minutes at most, then is answered with what was heard.

The prompt is built in layers, stable parts first, so the model reads most of it from cache ([D24](docs/reference/architecture.md#d24)). What the screen shows comes after the cached part, only as it is now, so a screen that changes every turn never makes the model read the conversation again. Each stage swaps by one setting, and each turn records the model that answered ([D25](docs/reference/architecture.md#d25)). The voice and its speed come from the session's start, else the agent's file, else voice's setting, and stay fixed for the session.

A typed turn skips the speech stages. The words are saved while the model starts, and the reply streams back and is saved as it ended:

```mermaid
sequenceDiagram
    participant P as Product
    participant C as conversation
    participant D as PostgreSQL
    participant M as Model service
    P->>C: POST /v1/sessions/ID/turns (words, screen input)
    par
        C->>D: save the words as the next turn, in flight
    and
        C->>M: POST /v1/replies (layers, conversation, new words)
    end
    M-->>C: text as it is written, then usage and timing
    C-->>P: text events, then done or lost
    C->>D: save the reply as answered, or lost with the text so far
    Note over C,M: the reply stops at 15s and the turn at 20s, leaving 5s to save how it ended
```

## 10. User context

User context loads only the context kinds an agent declares, in the agent's order and newest first, as whole items up to a limit ([D27](docs/reference/architecture.md#d27), [D34](docs/reference/architecture.md#d34)). It holds one kind: past-session summaries. What a workspace learns about a user stays in that workspace unless the user shares it. Items are never edited: a correction, once users can make one, is saved beside the old item and replaces it; a running conversation keeps what it loaded.

## 11. History

A product's server reads back its users' past sessions with its key ([U6](docs/reference/architecture.md#u6)): a list of a user's sessions, newest first, each with its start, end, summary, the summary's data and whether a summary is still coming, and any one session with its turns as the user heard them. Another workspace's session is answered as one that doesn't exist.

A user deletes a conversation through the product's server ([D45](docs/reference/architecture.md#d45)). Every session of it is marked deleted in one write, which also ends a live one. From then it is left out of lists, reads, continues and later sessions, and no summary or webhook post is made for it. Its rows stay, as a deleted agent's do.

## 12. Timing and load

Every turn records how long each stage took ([D13](docs/reference/architecture.md#d13)), and the `measure` skill's scripts reproduce the numbers against the real model and services. With the Claude API and Kokoro on MLX, a spoken reply's first audio goes out a median 1.6 s after the user stops speaking: about 0.4 s to decide the turn is over, 0.6 to 0.8 s more to the model's first words, and about 0.25 s each to ready the first phrase and to make its audio. Load tests, when they come, use fakes for the model and speech, so they cost nothing ([D28](docs/reference/architecture.md#d28)).

The performance test measures each model through voice, on demand on a maintainer's machine, never in CI ([D46](docs/reference/architecture.md#d46), [D47](docs/reference/architecture.md#d47)). It starts its own voice-guide and talks to it as a product would, so voice builds every prompt itself. The speed test times each model's first text at the prompt sizes voice sends, with enough repeats to tell a change from noise. The memory test plays a real conversation, kept outside the repository, into voice, continues it, and has a model mark the answers to questions about it. Each run's scores go in a dated file under `docs/measurements/`, and set each model's settings, one list in the model service ([D48](docs/reference/architecture.md#d48)).

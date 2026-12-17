# Design: voice-guide

The detailed reference for agents: every use case, decision, failure mode and open question, labelled for other docs to cite. [ARCHITECTURE.md](../../ARCHITECTURE.md) retells it for people, with the same sections and the diagrams; where they differ, this document wins.

<a id="overview"></a>
## 1. Overview

voice-guide is a platform that products embed to give their users AI agents they can talk to. One service, voice, holds four modules ([section 4.2](#modules)): conversation and speech give an agent a voice, user context loads and saves what the agent may know about the user, and agents holds the agents' definitions, so one platform runs any number of agents.

Who depends on it:
- Products put their own agents on their own pages; the test page is the first ([W3 put an agent on a product](#w3)).
- Users talk to an agent in a desktop browser, by voice or typing, and expect quick answers and to be remembered.
- Members of a workspace publish its agents through the API ([W1 create or change an agent](#w1)).
- The team running voice-guide watches where each turn's time goes ([O1 per-stage timing](#o1)).

In short:
- Products reach voice-guide only through its API, as the test page does ([D29 an API for outside products](#d29)).
- One service, four modules, enforced boundaries ([D1 modules](#d1)).
- Speech runs on voice-guide's servers, audio over WebRTC, each stage behind a swap point ([D2 swap points](#d2)).
- A layered, cached prompt: each turn sends the model only what is new ([D24 layered prompt](#d24)).

Sections 2 to 6 cover the whole system; sections 7 to 12 one feature each, readable alone, with these parts in order, any not needed left out: overview, requirements, qualities, assumptions, API, how it works, use cases, data model, limitations and open questions. The appendices hold the terminology, the conventions and the decision index. The standards, [contributing.md](contributing.md), cover how code is written, tested and delivered; the README, how to run the service.

<a id="purpose"></a>
## 2. Purpose

voice-guide lets any product give its users AI agents they can talk to out loud, as naturally as to a person, and that remember them. voice-guide handles speech, turn-taking, sessions and what is known about the user; the product defines only its agents and what its screen shows.

<a id="problem"></a>
### 2.1 Why it's needed

Without it, each product rebuilds these parts, and the copies drift apart. Each agent knows only its own conversations, so what is known about a user splits. Browser speech recognition ties an agent to one browser and one language and delivers final text late; the usual speed fix, a model process held open per session, can't spread across servers.

<a id="what-it-is"></a>
### 2.2 What it is

- Embeddable: a product adds voice-guide to its pages through a public API; voice-guide needs to know nothing about the product ([NFR9 embeddability](#nfr9)).
- Conversational: replies start quickly, the user can interrupt, and it knows when they have finished ([NFR1 latency](#nfr1), [U3 interrupt the agent](#u3)).
- Continuous: an agent knows the user from earlier sessions and the workspace's other agents ([U8 another agent knows the user](#u8)).
- Private by default: an agent sees only what it declares; what a workspace learns stays there unless the user shares it ([NFR3 privacy](#nfr3), [D3 ownership](#d3), [D27 declared context](#d27)).
- Agent-neutral: it decides how a conversation flows, never what is said, so any agent runs on it unchanged ([D1 modules](#d1)).
- Measured: every turn is timed by stage, and the slowest stage is worked on first ([D13 per-stage timing](#d13)).
- Replaceable parts: no model or speech vendor is built in ([NFR8 swappability](#nfr8)).
- Grows without rework: one machine today; nothing blocks many users ([NFR2 scalability](#nfr2)).

<a id="what-it-isnt"></a>
### 2.3 What it isn't

- An agent: it has no subject or persona of its own.
- A text chat with voice added: speech is the main way in, and typing is the fallback.

<a id="scope"></a>
## 3. Scope

<a id="use-cases"></a>
### 3.1 Use cases

The use cases are the functional requirements; each is written out in its feature.

| Feature | Use case | Caller | Scope |
|---|---|---|---|
| [Sessions](#sessions) | [U1](#u1) Start a session with an agent | User | Included |
| [Turns](#turns) | [U2](#u2) Take a turn: speak, and the agent answers out loud | User | Included |
| [Turns](#turns) | [U3](#u3) Interrupt the agent mid-sentence | User | Included |
| [Sessions](#sessions) | [U4](#u4) End a session; its summary is saved in the background | User, background job | Included |
| [Sessions](#sessions) | [U5](#u5) Continue a conversation | User | Included |
| [History](#history) | [U6](#u6) Review past sessions | Product's server | Included |
| [History](#history) | [U9](#u9) Delete a conversation | User, through the product's server | Included |
| [User context](#user-context) | [U7](#u7) See, correct and delete what voice-guide knows about me | User | Excluded for now |
| [User context](#user-context) | [U8](#u8) Switch to another agent and have it know me | User | Included |
| [Agents](#agents) | [W1](#w1) Create or change an agent | Member, or a key that may publish | Publishing an agent file by API or script: included; a builder for members: excluded for now |
| [Agents](#agents) | [W3](#w3) Put an agent on a product | Member, through the product's server | Included |
| [Agents](#agents) | [W4](#w4) Read or publish an agent through the API | Member, through a product key | Included |
| [Agents](#agents) | [W5](#w5) Delete an agent | Member, through a product key | Included |
| [User context](#user-context) | [W2](#w2) Grant another workspace access to my context | User | Excluded for now |
| [Timing and load](#timing) | [O1](#o1) See per-stage timing for any turn; run a load test | The team running voice-guide | Per-stage timing: included; load tests: excluded for now |
| [Timing and load](#timing) | [O2](#o2) Measure how each model performs through voice | The team running voice-guide | Included |
| [Turns](#turns) | [F1](#f1) A provider (model or speech) is slow, down or rate-limited | Model or speech provider | Included, as failure modes of [U1](#u1) to [U4](#u4) |

<a id="excluded"></a>
### 3.2 Excluded for now

Where voice-guide grows next: not built, and the code avoids blocking it where that costs little.

Capabilities:
- Embedding for anonymous visitors, for products whose visitors don't log in: a public key in the product's page, a list of allowed sites, and limits per key and per address; their sessions know no user, so get no user context ([D32](#d32)).
- Screen activities: the agent acting on the product's screen (filling a form, opening a page); what the screen shows already reaches it as screen input ([D35](#d35)).
- Connectors fetching a business's knowledge or a user's data from other systems; until then the product sends what it holds ([D35](#d35)).
- More agents, including ones reading other context kinds ([section 7](#agents)).
- Japanese, then other languages, through Speaches with Whisper or Moonshine's Japanese model ([D21](#d21)); the end-of-turn check already covers Japanese ([D22](#d22)).
- Logins and accounts; until then one placeholder user ([section 6](#platform-security)).
- A builder for members to create agents ([W1](#w1)).
- Sharing context with another workspace ([W2](#w2)).
- Seeing, correcting and deleting what voice-guide knows about the user ([U7](#u7)); until then nothing writes a correction, and loading already skips a replaced item ([D27](#d27)).
- Load tests simulating many users, run against fakes ([O1](#o1), [D28](#d28)); their results may change how data is stored.

Before anyone but its maintainers uses voice-guide:
- A relay (TURN) server for networks that block direct WebRTC connections ([D19](#d19)).
- Row-level security in PostgreSQL ([D12](#d12)).
- A container platform running several instances of each service ([D14](#d14)).

Technical paths, taken when measurements call for them:
- A backend-for-frontend (Rails), once logins, the builder or a second frontend give it a job ([D8](#d8)).
- Turns in a wide-column store (ScyllaDB, or Apache Cassandra on the same protocol) if the PostgreSQL primary can't keep up; without real traffic, moving is an export and import ([D5](#d5)).
- A dedicated vector store, past roughly 5 to 50 million vectors or on measured slowness ([D5](#d5)).
- Kokoro in the browser, for cost at scale, with voice handling echo itself ([D23](#d23)).
- Speech detection in the browser, if interrupting feels sluggish ([D20](#d20)).

<a id="how"></a>
## 4. How it works

<a id="context"></a>
### 4.1 System context

A product's server and the user's browser talk to one service, voice. The product's server starts and ends sessions with its product key ([D32](#d32)) and hears each ended session at its webhook ([D40](#d40)). The browser holds a ticket for one session and takes its turns over HTTP and WebRTC ([D11 API transports](#d11)). voice holds no conversation between requests; PostgreSQL holds it ([D14 stateless servers](#d14)).

Behind voice run three services of voice-guide's own: speech-to-text ([D21 speech-to-text](#d21)), text-to-speech ([D23 text-to-speech](#d23)), and the model service, which reaches the model provider ([D25 model access](#d25)). The model provider and the product's webhook are the only outside services voice-guide calls. Each part runs in a container, the same locally and in the cloud, or on the machine for development ([D10 containers](#d10)).

<a id="modules"></a>
### 4.2 Modules and boundaries

voice is one program with four modules:
- conversation: sessions and their turns (each turn's prompt, the model's reply, what was said, each stage's time), in text only, typed or spoken.
- speech: the audio connection, speech-to-text, text-to-speech, end of turn and interrupting. It hands conversation the words it heard, plays the reply, and says how much of it was heard.
- user context: loads the context an agent declares for a session and saves each session's summary; it owns its data.
- agents: agent definitions (persona, activity, voice settings) and their versions.

voice decides how a session's audio and text flow, never what an agent says. [D1](#d1) sets which module may import which; inside, each module is hexagonal ([D31](#d31)), for example:

```
internal/conversation/
  turn.go, session.go    the core, with its ports
  http/                  inbound adapter
  model/http/            outbound adapters
  store/postgres/
  model/fake/            fakes, one per port, for the core's tests
  store/fake/
internal/speech/
  http/                  inbound adapter
  transport/webrtc/      outbound adapters
  stt/realtime/
  tts/kokoro/
```

<a id="d1"></a>
> #### D1. One service with four fenced modules
> - Decision: conversation, speech, user context and agents are modules of one service, voice, each under `internal/` with hard boundaries; the service scales by running more copies. Only the entry point imports every module. Speech is a client of conversation, like the HTTP API: it imports conversation's service, never its stores, and hands over the words heard and how much of a reply was heard. Conversation never imports speech, so it stays text-only and serves a product without audio unchanged. User context alone touches its tables, in its own schema, and imports no other module; conversation calls its service, as it calls agents', never its store. Agents imports neither conversation nor speech. The API's router, the ticket check and the caller a credential names import no module, so each module's HTTP adapter registers routes without importing another.
> - Needed by: [NFR2 scalability](#nfr2) (no early stage blocks a later one); [NFR8 swappability](#nfr8).
> - Assumes: one team; the modules scale together.
> - Why: one deployable is the simplest to build, run and measure, and more copies cover the scale in view; enforced boundaries keep each module's data and rules in one place (Fowler, "Monolith First").
> - Trade-off: a boundary inside one process can be crossed by mistake, so it needs a check; splitting a module out later is a refactor, not a configuration change.
> - Alternatives rejected: separate services now (network hops and operating cost before a measured need); user context behind a network-shaped interface (machinery for a split nobody plans); a database login per module (useful only once modules head for separate databases); no boundaries (any code could read any module's tables); conversation and speech as one module (a product without audio would carry audio code); speech as its own service now (its heavy work already runs in its own containers, and reporting how much of a reply was heard would become a network call mid-exchange; reconsidered when audio must run near users or scale apart).
> - Status: accepted.
> - Enforced by: Go's `internal/` rule; per-module depguard allow-lists in `.golangci.yml`, run by the push hook and CI, holding the import rules above.

<a id="d2"></a>
> #### D2. Every component behind a swap point
> - Decision: each speech stage (transport, speech detection, speech-to-text, the end-of-turn check, text-to-speech), model access and storage sit behind an interface owned by the module using it; configuration picks the implementation, and only a vendor's adapter imports its package. Streamed data passes as streams, so implementations can differ in how much input they wait for without changing the pipeline. Storage is always a port, since the database is outside the core like any vendor; a vendor or another service gets an interface only where at least two real implementations are planned. Each port has a fake from its first day.
> - Needed by: [NFR8 swappability](#nfr8); [NFR1 latency](#nfr1) (implementations compared by per-stage timing); [NFR2 scalability](#nfr2) (a free fake for load tests).
> - Assumes: each vendor or service swap point has a second real implementation in view, listed with its decision; a store is a port even if it never gets one.
> - Why: speech and model vendors change fast in price, speed and terms; swapping one should touch one adapter and one setting.
> - Trade-off: an interface per seam, and adapters to maintain.
> - Alternatives rejected: vendors called from a module's core (every swap a refactor); an interface for everything (indirection with no second implementation); a port only for stores with a second store planned (the core would hold SQL and import the database driver, and ports would be argued table by table).
> - Status: accepted.
> - Enforced by: depguard lists, which refuse any unlisted package in a module's core; the fake per port, used by the core's tests, which a port shaped around one vendor won't fit; the two-implementations rule is guidance only, checked in review.

<a id="d31"></a>
> #### D31. Hexagonal inside each module
> - Decision: each module's core (its rules and use cases) sits in the module's folder, depends on nothing outside it, and declares its needs as small interfaces, its ports. Everything else is an adapter in a subfolder:
>   - inbound adapters (the HTTP API) call the core;
>   - outbound adapters (the WebRTC transport, speech-to-text, text-to-speech, the model, storage, fakes) implement a port.
>
>   The entry point wires the adapters in at startup.
> - Needed by: [D2 swap points](#d2); [NFR8 swappability](#nfr8); [D28 load tests](#d28) (fakes are adapters).
> - Assumes: ports exist only for I/O, as [D2](#d2) limits them, which keeps them few.
> - Why: the swap points are already ports, and the database is one more outside thing behind one, so a component is switched by changing one adapter and one setting. Go places an interface in the package that uses it, which is where a port lives.
> - Trade-off: more small packages, and a wiring step at startup.
> - Alternatives rejected: layered (handlers, then services, then storage): the logic depends on storage and vendor code, so a swap reaches into it.
> - Status: accepted.
> - Enforced by: depguard lists per folder: a module's core allows the standard library, the modules it may use and, for conversation and speech, `internal/access`, which names the caller; an adapter folder with its own list allows its vendor, and a new one falls under its core's list until it gets one; any other package under `internal/` allows only the standard library until it gets a list.

<a id="domain"></a>
### 4.3 Domain model

Who owns what; each term is defined in [Appendix A](#appendix-a).

| Term | Owned by |
|---|---|
| Workspace | |
| Member | Workspace |
| Agent | Workspace |
| User | |
| Conversation ([D43](#d43)) | Workspace |
| Session | Workspace |
| Turn | Workspace, through its session |
| Context item | Workspace |

Every stored record carries its workspace, and every record about a user the user too ([D12 workspace on every record](#d12)). Tables are designed as they are built, and `migrations/` records them:
- `workspaces`; `users`, one per human across workspaces;
- `product_keys`: each key's workspace, SHA-256 and first characters, permissions (`run_sessions`, `publish_agents` or both), and when it was made and revoked ([D32](#d32));
- `user_references`: a product's own stable ID for each of its users, one per user per workspace, mapped to a user ([D32](#d32));
- `webhooks`, at most one per workspace: the URL on its product's server, the signing secret, and when a 410 Gone stopped deliveries ([D40](#d40));
- `sessions`, each active or deleted ([D45](#d45));
- `turns`, numbered from 1 within their session: the user's words, the screen input, the reply as the model sent it, and a status (in flight, answered, lost, cut); a cut turn also keeps how many characters the user heard ([D36](#d36)). A foreign key gives a turn its session's workspace and user;
- `turn_stages`, one per stage of a turn: when it started, how long it took, what served it (a provider and model for the model's stages) and what else it reported, such as token counts ([D13](#d13)). Speech's stages all start when the user started waiting, so their durations overlap and don't add up;
- in the agents module's schema, `agent.agents`, one per agent, active or deleted ([D44](#d44)), and `agent.agent_versions`, one per published version ([D17](#d17));
- in user context's, `user_context.context_items`, one per item, never edited ([D27](#d27));
- `jobs`, the background job queue, owned by the job runner, `internal/jobs`; a job may name another it runs after ([D15](#d15)).

<a id="d3"></a>
> #### D3. One user account; records owned by the workspace holding them
> - Decision: a user has one account across voice-guide. Every record about them names the workspace holding it, and by default only that workspace's agents read it; the user can grant another workspace access ([W2 grant another workspace access](#w2), excluded for now). A workspace is one concept whether it serves the public or a company's own users.
> - Needed by: [U8 another agent knows the user](#u8); [W2 grant another workspace access](#w2); [NFR3 privacy](#nfr3); [NFR4 workspace isolation](#nfr4).
> - Assumes: workspaces may be individuals or companies, and a user may talk to agents from several.
> - Why: one model serves both a workspace open to anyone and a company serving its own users; the user, not the workspace, decides what leaves a workspace.
> - Trade-off: sharing context across workspaces needs a grant flow first.
> - Alternatives rejected: one account per workspace (the user's profile splits again); context shared across all workspaces by default (no privacy boundary).
> - Status: accepted.
> - Enforced by: the workspace filter on every query but the system's own sweeps ([D12](#d12)); a grant check once grants exist.

<a id="lifecycles"></a>
### 4.4 Lifecycles

An agent is active from its first publish until deleted; publishing its file again makes it active ([D44](#d44)). A session is started, live while turns happen, and ended once: by its user or product, by a new session with its agent, or after five minutes idle ([D38](#d38)). An ended session takes no turns and never reopens; continuing its conversation starts a new session that carries it ([U5 continue a conversation](#u5)). After it ends, a background job saves its summary ([U4 end a session](#u4)), then another posts it to the product's server ([D40](#d40)). Deleting a conversation marks its sessions deleted, once, and ends one still live ([D45](#d45)). A turn is listening, thinking (the model working), speaking, then recorded; an interrupt ends speaking early and records how much of the reply was heard ([U3 interrupt the agent](#u3)). Exact states and transitions are designed as each is built.

<a id="turn-life"></a>
### 4.5 A turn's life

Every stage streams and starts on the first input from the stage before, so the stages overlap ([section 9](#pipeline)).

1. The browser streams the user's audio to voice over WebRTC ([D19 WebRTC](#d19)).
2. voice notices speech ([D20 speech detection](#d20)) and streams it to speech-to-text, which returns rough text as the user speaks ([D21](#d21)).
3. The user pauses. Speech-to-text returns the final text while the end-of-turn check judges from the audio whether the user has finished ([D22 end of turn](#d22)).
4. Once the check says finished, or the maximum wait is up, and the final text is in, voice sends the turn to the model, the prompt's stable layers and earlier turns read from the provider's cache ([U2](#u2), [D24](#d24), [D25](#d25)). Starting the model before the check answers is deferred ([D30 speculative start](#d30)).
5. voice streams the reply, as it arrives, to text-to-speech, which returns audio in 20 ms packets, starting with a short first phrase ([D23](#d23)).
6. The audio streams to the browser and plays.
7. Off to the side, voice saves the user's words when the turn is confirmed, the whole reply with how much was heard ([D36](#d36)), and each stage's time ([D13](#d13)).

The user waits for the pause, the later of the final text and the check's answer, the model's first word and the first phrase's audio.

The stages a turn records, leaving out any that didn't happen, such as the audio of a reply interrupted before its first sound or that text-to-speech failed to make:
- conversation, for every turn: reading for the prompt, the model's first text, the model's whole reply, and saving; only the first and last when the user interrupted before the model was asked;
- speech, for a spoken turn, counted from the end of the user's speech: the final text, the check's answer, the turn taken, the first phrase's text complete, and the first audio packet sent;
- speech, for a turn typed on an audio connection, which is spoken too, counted from the words arriving: the first phrase's text complete and the first audio packet sent.

The audio stage names the text-to-speech that made it. Speech logs its stages with the model's first text, and saves them with the turn's other stages in the same write. The browser times the reply's first sound ([D13](#d13)).

<a id="qualities"></a>
## 5. Qualities

The non-functional requirements. No target is agreed: each says what the quality needs, and figures wait for evidence ([D13](#d13)). Targets go in each feature's "Qualities" table, system-wide ones in [Platform](#platform-qualities).

| ID | Quality | What it means here |
|---|---|---|
| <a id="nfr1"></a>NFR1 | Latency | Each stage's time, as median and 90th percentile, and the time from the user finishing to the agent's first audio |
| <a id="nfr2"></a>NFR2 | Scalability | Growing from one user to many without earlier work blocking a later stage; each step load-tested before it is needed |
| <a id="nfr3"></a>NFR3 | Privacy | An agent reads only the context kinds it declares; what reaches the model and speech providers is known; the repository holds no personal data |
| <a id="nfr4"></a>NFR4 | Workspace isolation | No workspace reads another's records without the user's grant |
| <a id="nfr5"></a>NFR5 | Safe retries | A repeated request (a start pressed twice, a turn resent after a dropped connection) has the effect of one |
| <a id="nfr6"></a>NFR6 | Graceful degradation | When a provider is slow or down, the session carries on reduced (typing, text replies) instead of failing |
| <a id="nfr7"></a>NFR7 | Durability | A user's finished words and every recorded turn survive a restart; the database holds the conversation, not a server |
| <a id="nfr8"></a>NFR8 | Swappability | Replacing a speech, model or storage implementation touches one adapter and one setting |
| <a id="nfr9"></a>NFR9 | Embeddability | Another product adds voice-guide to its pages, with its own agents and screen, without changes to voice-guide |

<a id="platform"></a>
## 6. Platform

<a id="platform-overview"></a>
### Overview

What every part of voice-guide shares: the technology, the API and data conventions, access, timing, and the rules that keep scale-out possible.

<a id="platform-qualities"></a>
### Qualities

| Quality | Target |
|---|---|
| [NFR1 latency](#nfr1) | Every turn records every stage; no target yet ([D13](#d13)) |
| [NFR2 scalability](#nfr2) | The scale rules below hold in every change; load tests, when they come, use fakes ([D28 load tests](#d28)) |
| [NFR3 privacy](#nfr3) | An agent reads only the context kinds it declares ([D27](#d27)); the repository holds sample data only, no personal data ([A3](#a3)) |
| [NFR4 workspace isolation](#nfr4) | Every query filters by workspace, except the system's sweeps and the key check ([D12](#d12)) |
| [NFR5 safe retries](#nfr5) | Starting a session and taking a turn each carry an ID, so a repeat has the effect of one ([U1](#u1), [U2](#u2)) |
| [NFR6 graceful degradation](#nfr6) | Every provider failure in [U2](#u2) has a reduced mode: typing, text replies or the browser's own voice |
| [NFR7 durability](#nfr7) | No conversation held only in a server's memory ([D14](#d14)) |
| [NFR8 swappability](#nfr8) | Each swap point has a second implementation in view; a swap changes one adapter and one setting ([D2](#d2)) |
| [NFR9 embeddability](#nfr9) | The test page uses only the API an outside product would use ([D29](#d29)) |

<a id="platform-assumptions"></a>
### Assumptions

- <a id="a1"></a>A1. Users are on a desktop browser with a microphone; Chrome is the reference browser.
- <a id="a2"></a>A2. English only until Japanese is built.
- <a id="a3"></a>A3. A few workspaces, all the maintainer's, one per product, and one placeholder user until logins, whose data is sample data in `seed/placeholder-user/`. A file of the same name in the untracked `seed/local/` replaces it, file by file, for the development and example products' servers, so real data used in testing never enters the repository.
- <a id="a4"></a>A4. Everything runs on one machine with docker compose, with no cloud spend.

<a id="platform-how"></a>
### How it works

<a id="technology"></a>
#### Technology

| ID | Decision | Needed by | Why | Alternatives rejected | Enforced by |
|---|---|---|---|---|---|
| <a id="d4"></a>D4 | Go for the core service | [D1](#d1); [D19](#d19) | Goroutines suit many long-lived audio connections; WebRTC exists in pure Go (Pion); one static binary per service | TypeScript throughout | `go.mod`; CI |
| <a id="d5"></a>D5 | PostgreSQL 18, the only data store at first: plain tables for the core, JSON columns for per-agent records, pgvector for relevance search | [NFR7](#nfr7); [D3](#d3) | One relational store until a measured need for another; version 18 for native UUIDv7 | A wide-column store for turns from the start (a later path, [section 3.2](#excluded)); a separate vector store | the migrations in `migrations/`; CI starts the database from `compose.yaml`, so local runs and CI share one PostgreSQL version |
| <a id="d6"></a>D6 | sqlc with pgx for queries; goose for migrations | [D5](#d5) | SQL written as SQL, checked and turned into typed Go at build time; plain SQL migrations | an ORM | sqlc checks every query against the migrations; CI fails on stale generated code; depguard keeps pgx in store adapters |
| <a id="d7"></a>D7 | UUIDv7 for every ID | [NFR2](#nfr2) | No central counter, so any instance or store creates IDs; time-ordered, so turns read in order | serial integers | a tested check that every ID column holds version 7; the agents core refuses other agent IDs. A request ID, which only marks a repeat, may be any version (browsers' `crypto.randomUUID()` makes version 4) |
| <a id="d8"></a>D8 | React with TypeScript in the browser, calling voice directly | [D11](#d11) | The standard web stack; no layer in between until one has a job | a backend-for-frontend now (a hop and a service before it has a job; a later path, [section 3.2](#excluded)) | guidance only |
| <a id="d9"></a>D9 | Python for the speech-to-text service; TypeScript for the model service | [D21](#d21); [D25](#d25) | Each is the language its library ships in (Moonshine; the Claude Agent SDK) | running each inside Go (no subscription route to the model from Go; for speech-to-text, [D21](#d21)) | guidance only |
| <a id="d10"></a>D10 | Every part in a container; docker compose locally, the same containers in the cloud; settings from the environment | [NFR2](#nfr2); [A4](#a4) | One way to run everything, so local runs predict cloud runs | tools installed on the machine outside containers | `compose.yaml`: it runs PostgreSQL; its `tts` (Kokoro) and `stt` (speech-to-text, built here) profiles start only when named, so a bare `docker compose up` skips Kokoro's 4.5 GB image and that build; its `app` profile adds voice, its one-time setup, the model service and the test page, built by `Dockerfile` and started by `scripts/up.sh`. For development, `scripts/run.sh` runs voice, the model service and the test page on the machine, where `claude-subscription` reaches the Mac's login and `KOKORO=mlx` runs text-to-speech natively |

<a id="swappable"></a>
#### What can be swapped

Most of today's choices sit behind a swap point ([D2](#d2)) in an adapter ([D31](#d31)); a few are foundations, chosen once.

| Part | Today | To swap it |
|---|---|---|
| Speech detection | Silero, in Go through govad | One adapter and one setting ([D20](#d20)) |
| Speech-to-text | Moonshine, in its own service speaking OpenAI's realtime transcription API | Any service speaking that API, by setting; or one adapter ([D21](#d21)) |
| End-of-turn check | Smart Turn | One adapter and one setting ([D22](#d22)) |
| Text-to-speech | Kokoro, through Kokoro-FastAPI's streamed Opus | One adapter and one setting ([D23](#d23)); the port yields 20 ms Opus packets, so a vendor giving raw audio needs an Opus encoder in its adapter |
| Model and provider | Claude through the API, or on a subscription through the Agent SDK; a fake for load tests | One adapter and one setting ([D25](#d25)) |
| Storage | PostgreSQL | One adapter per store, since queries and migrations are written for PostgreSQL ([D5](#d5)) |
| Audio transport | WebRTC with Pion, behind speech's transport port | One adapter, plus changes in the browser, which speaks WebRTC too ([D19](#d19)) |
| Core language and web framework | Go, React | A rewrite ([D4](#d4), [D8](#d8)) |

<a id="platform-api"></a>
#### API conventions

voice's API is what voice-guide offers, designed for outside callers ([D29](#d29)), so a product, or a backend-for-frontend, can sit in front of it unchanged. Paths start with `/v1/`, errors are problem details ([D33](#d33)), and a product's server sends its product key while the browser sends a ticket ([D32](#d32)). [api/openapi.yaml](../../api/openapi.yaml) holds each route's method, credential, request, reply and errors, and the webhook's payload. The routes:
- `GET /v1/agents`: the agents the caller may start a session with.
- `GET`, `PUT` and `DELETE /v1/agents/{id}`: read an agent's newest version, publish one from its agent file, mark one deleted ([W4](#w4), [W5](#w5), [D17](#d17), [D44](#d44)).
- `GET /v1/voices`: the voices a session may speak in ([D23](#d23)).
- `POST /v1/sessions`: start a session for the user the product names, answered with its ticket ([U1](#u1)).
- `POST /v1/sessions/{id}/turns`: a typed turn, the reply streamed back as server-sent events ([U2](#u2)).
- `POST /v1/sessions/{id}/end`: end the session, from the browser or the product's server ([U4](#u4)).
- `GET /v1/sessions/{id}/conversation`: the browser reads its conversation so far ([D43](#d43)).
- `GET /v1/users/{user}/sessions` and `GET /v1/sessions/{id}`: the product's server lists a user's sessions and reads one with its turns ([U6](#u6)).
- `DELETE /v1/users/{user}/conversations/{id}`: delete one of the user's conversations ([U9](#u9), [D45](#d45)).
- `POST /v1/sessions/{id}/audio`, and `DELETE` at the connection's own address: set up and end the audio connection ([D11](#d11)).
- The other way: once a session has ended, voice-guide posts it, signed, to the workspace's webhook on the product's server ([D40](#d40)).

Session routes answer a page on any site, and product routes none; voice also serves the drop-in client at `/client/voice-guide.js`, outside `/v1/` and with no credential ([D41](#d41)).

<a id="d29"></a>
> #### D29. An API for outside products; the test page is its first client
> - Decision: every endpoint and message is designed for a product outside voice-guide to call, and the test page and the drop-in client use only that API. The drop-in client is a custom element, `<voice-guide-session>`, in the product's own page, never a frame, defined once however often its script loads and restyled only through custom properties named for it and named parts. The product's page passes it the session ID and ticket by a call, `join({ session, ticket })`, never an attribute: a `ticket` attribute is removed at once, unused, with a warning naming `join`, and no event the element fires carries the ticket. It takes no product key and starts no session ([D32](#d32)). The test page and the element share one session code, written without React; each only draws what it shows.
> - Needed by: [NFR9 embeddability](#nfr9); [W3 put an agent on a product](#w3).
> - Assumes: what the test page needs is what an embedding product needs.
> - Why: an API used only by its own screen drifts toward that screen. In the product's page, the microphone prompt names the product and a closed shadow root keeps the product's styles and scripts out. A call, because session-replay scripts (Hotjar, FullStory, Microsoft Clarity) send attribute values to their own servers, where a ticket works for anyone reading the recording until its session ends; Retell's and ElevenLabs' browser SDKs also take credentials in a call. Events tell the product's page when the session is over and why.
> - Trade-off: the test page can't take shortcuts. It reaches voice through its development server's proxy, on one origin, so it doesn't exercise the drop-in client's cross-origin requests ([D41](#d41)).
> - Alternatives rejected: a private API now and a public one later (a rewrite, and the private one shapes every decision until then); a frame served by voice (the microphone prompt names voice's site, which the product must also allow on the frame, and the product can't restyle it); the ticket as an attribute (recorders copy it), even one read and removed at once (recorders see it first); a React component (every product would load React).
> - Status: accepted.
> - Enforced by: review, that the test page calls only the public API, with a ticket from its development server playing the product's server ([D32](#d32)), and holds its session only through `JoinedSession`; a test matching `api/openapi.yaml` to the router's methods and paths (bodies by review); the drop-in client's tests of the rules above and that its built script holds no React, product route or product key; `web/src/page/App.test.ts`, which renders the agents to pick, the transcript, and under each reply what answered and how long the user waited.

<a id="d11"></a>
> #### D11. HTTP for agents and sessions, WebRTC for audio
> - Decision: the product's server calls voice over HTTP for agents and for starting and ending sessions; the browser, for its session's typed turns, whose reply streams back as server-sent events on the same request, and for ending it. The browser sets up a session's WebRTC audio connection with one request, in WHIP's shape (RFC 9725):
>   - `POST /v1/sessions/{id}/audio` takes the SDP offer and answers with the SDP answer and `Location`, the connection's own address. `DELETE` there ends that connection only (404 once it has ended or been replaced), cutting a reply still playing where the user stopped hearing it ([D36](#d36)).
>   - The answer waits for the server's own addresses, so none trickle in later: no `PATCH`, no ETag.
>   - Where WHIP and the API's conventions differ, the API's win: one endpoint per session, problem details, 405 for a `GET` rather than an empty 200, and CORS as on every session route ([D41](#d41)).
>   - voice's last data channel message says why it ends the connection: `{"type":"closing","reason":"replaced"}`, `"stopping"`, `"ended"` (by the caller, or the session ended, [D38](#d38)) or `"expired"` (its ticket's four hours passed, so the browser doesn't reconnect, [D32](#d32)).
>
>   While the audio connection is open, typed turns go over its data channel, so the server holding the audio takes them and plays the reply; spoken turns are taken there too. Messages are JSON objects named by `type`:
>   - `turn`, from the browser: `request_id`, `words` and an optional `screen_input`, as over HTTP, or `opening` with no words ([D18](#d18)). An opening sent while another turn is taken is refused at once, never interrupting it.
>   - `screen`, from the browser when the product's screen changes: `screen_input`, the changed blocks, and `n`, counting the connection's `screen` messages. Speech holds the newest block of each name for the next turn, which may send its own instead, until a turn carrying it is saved; a refused or taken-back turn leaves it held. `done` and `lost` carry `screen_taken`, the `n` of the last `screen` kept before the turn was taken; until then a spoken turn can be taken back. A `screen` unusable alone or with the blocks held (including those a turn carries) gets `screen_refused` with its `n` and a `detail`, and none of it is held. The browser sends only while the channel's buffer is nearly empty, keeping the newest of each name meanwhile, so rapid changes never pile up ahead of a turn, and sends untaken changes again on its next connection, since held blocks live only with the connection ([D35](#d35)).
>   - `warm`, from the browser once the data channel opens, since voice can't send before then; voice answers `ready` once per connection, so the browser stops showing that it is getting ready ([U1](#u1) step 6).
>   - `hearing`, from voice on each change while the user speaks: a `request_id` voice makes and `text`, the words so far (each utterance's final text, or its rough text until then). Then, before any other message about the turn, once with `final`: with the turn's words; with none if nothing was heard; or with `failed` too, and the words so far for the user to send or say again, if speech-to-text missed part and no turn was taken. The turn is then taken as a typed one, under the same `request_id`. `hearing` can come between another turn's messages. Speech begun while the reply reached the user is told once held, or at its pause if the reply stopped meanwhile; short speech over the agent never is ([D37](#d37)).
>   - `text`, from voice, each piece of the reply as it arrives; then `done` with `turn_id`, `seq` and `model`; `lost` when a started reply didn't finish, with the same fields once the turn is saved; `refused` with a `reason` and a `detail`; or `failed` when something broke before the reply and the turn may have been taken, so the browser resends it with the same request ID. `model` is the provider/model that answered, as in the HTTP `done` event, shown so a fake model's fixed reply isn't taken for a broken agent; it is only the model voice asked for without a readable report (lost, cut short, unreadable), and absent if the user interrupted before the model was asked.
>   - The reasons for `refused`: `busy` (two turns already wait, or the session is answering a turn sent another way, such as HTTP; the turn wasn't taken, so the browser restores the words and sends them as a new request, keeping the request ID only if this send was a retry), `repeated` (the request ID already took a turn: count it taken; its reply isn't sent or spoken again), `unusable` (the words or screen input), `unreadable` (not a turn), `no-session`, `ended` (voice then ends the connection, [D38](#d38)), `opening-refused` (the session has a turn, or its agent waits for the user; the browser drops the opening).
>   - `spoken`, from voice after `done` or `lost`, once the reply's audio has all played, with `failed` if text-to-speech failed part way, so the browser says why it went quiet; or `interrupted`, with `heard`, the reply as the agent remembers it: as far as the user heard it, empty if nothing, whole if the cut couldn't be saved. For a spoken turn, either carries `first_audio_ms`, from the speech's end to the reply's first audio sent, once some was.
>   - Every message about a turn carries its `request_id`. Turns carry no ticket: the connection was opened with the session's, so its turns are the session's user's.
>   - A turn sent, or speech held, while the agent answers or speaks interrupts it ([D37](#d37)): audio and text-to-speech stop at once, the model's reply stops or isn't asked for, and the reply is saved as far as heard before the new turn is taken; a piece arriving as the user interrupts is neither shown nor said. Turns are taken in order, each once the one before is saved, every message about one before any about the next; at most two wait. A request ID sent again while its turn is answered is a retry: one at a time, it waits without interrupting, and a later turn interrupts it along with its turn.
>   - A reply is saved whole, as sent, when it plays to its end and when its connection drops part way, the turn then saved lost and its last pieces perhaps never having reached the browser; one the caller ends with `DELETE` is cut where heard.
> - Needed by: [U1](#u1); [U2](#u2); [U3](#u3).
> - Assumes: one browser client for now.
> - Why:
>   - Request and reply suit agents and sessions. A typed reply streams as model providers' APIs do, read with `fetch`, since `EventSource` can't send the ticket header and a ticket in the URL would land in logs. Live audio needs WebRTC ([D19](#d19)).
>   - WHIP is an IETF standard, so its clients and documentation apply. A per-connection address stops a closing tab's late `DELETE` ending its replacement's connection. No trickle: the server's own addresses take no round trip to gather, and one request is simplest for products; trickling returns with a relay server, whose addresses are slow to gather. The closing reason tells a replacement, which stays closed, from a stop, which reconnects.
>   - Turns on the data channel reach the server playing the reply, with no messages between servers and no routing of a session to one server.
>   - Typing while the agent talks means interrupting, and one message does it, for any product. More than two waiting means a script or a stuck key, since saving a cut takes milliseconds, and each turn costs a model call.
>   - A dropped connection isn't an interrupt, since nothing says how much reached the user; a `DELETE` is, since the browser stopped the sound then. Reasons, not HTTP statuses, since the data channel isn't HTTP; `spoken`, since the text doesn't say when the audio ends.
> - Trade-off: two transports to handle.
> - Alternatives rejected: everything over one WebSocket (no reliable echo cancellation, [D19](#d19)); typed turns over a WebSocket of their own (a third transport, for text alone); a WebSocket to set up the audio connection (a second long-lived connection that must reach the same server, for messages the data channel can carry).
> - Status: accepted.
> - Enforced by: three HTTP adapters on the one router, `internal/api`, each tested to answer as specified: `internal/conversation/http` (the agents a session starts with, sessions, conversations, typed turns), `internal/speech/http` (audio connections), `internal/agents/http` (publishing, reading and deleting an agent); WebRTC in `internal/speech/transport/webrtc`; speech's core tests of the data channel's timing, interrupts, order, retries, refusals, `warm`, text-to-speech failure, dropped connections and spoken turns' messages ([D37](#d37)); review for which transport carries what.

<a id="d33"></a>
> #### D33. Errors as problem details; the version in the path
> - Decision: every error reply is an RFC 9457 problem details document (`application/problem+json`: type, title, status, optional detail). A problem gets its own type when a client must tell it from another error with the same status, as an expired ticket from a wrong credential (401, [D32](#d32)), or a turn in an ended session from one sent while another is in flight (409); [api/openapi.yaml](../../api/openapi.yaml) lists every such type. The type is `/v1/problems/<name>`, relative to the API, the name in lower-case words joined by hyphens, and the title sums it up; every other problem is `about:blank`, titled with the status. Every path starts with `/v1/`; the number changes only for a breaking change, not for additions.
> - Needed by: [D29](#d29); [NFR9 embeddability](#nfr9).
> - Assumes: products' clients act on the status first, then on the type where two errors share a status, and show the detail to people.
> - Why: problem details are the IETF's standard error format for HTTP APIs, so products' tools already read them; a relative type under the API's path needs no domain voice-guide lacks, and clients compare it as sent; a version in the path is the most common choice and the easiest to see in logs, route and test.
> - Trade-off: a breaking change means serving two versions side by side for a while.
> - Alternatives rejected: an error shape of voice-guide's own (every product learns it); an error code field beside the standard ones (two fields for one error); absolute web addresses as types (no fixed host); a `tag:` URI, which RFC 9457 allows and which is independent of host and mount point (it needs a domain or address voice-guide controls, which it doesn't have yet); the version in a header or media type (harder to see, route and test).
> - Status: accepted.
> - Enforced by: tests that errors, unknown paths and wrong methods included, answer as problem details, each with its own type where it has one.

<a id="platform-data"></a>
#### Data conventions

<a id="d12"></a>
> #### D12. Workspace on every record, user on every record about one; every query filters by workspace but the system's sweeps and the key check
> - Decision: every stored record carries its workspace ID, a record about a user also the user's, and every query filters by workspace, except:
>   - the system's sweeps (ending idle sessions, [D38](#d38); claiming and deleting background jobs, [D15](#d15)), each finding its rows by one condition, the same for every workspace. Ending and deleting read nothing out; a claim reads out only its job, which then works within its own workspace, keeping it on every record it touches;
>   - the product key check, which finds a key by its hash, since the key names the workspace, and reads out only its workspace and permissions ([D32](#d32)).
>
>   Records not about a user, such as an agent's versions, carry only the workspace; workspaces and users carry neither, since a user's account spans workspaces ([D3](#d3)). Once PostgreSQL row-level security is added, the sweeps run under a role allowed across workspaces.
> - Needed by: [NFR4 workspace isolation](#nfr4); [D3](#d3).
> - Assumes: a few workspaces, all the maintainer's, until logins.
> - Why: a tenant key added after launch means rewriting data access; filtering every query is enough while every workspace is the maintainer's, with PostgreSQL tests checking it.
> - Trade-off: until row-level security, a query that forgets the filter is caught only in review.
> - Alternatives rejected: row-level security from the start (setup cost with nothing yet to isolate).
> - Status: accepted; row-level security deferred until a workspace's product is run by someone other than the maintainer.
> - Enforced by: the queries without the filter say why; each store adapter's PostgreSQL test that another workspace's rows are out of reach, and each sweep's that it treats every workspace alike.

User context's tables live in their own schema ([D1](#d1)), and so do the agents module's (`agent`). Turns sit behind their own storage interface, read by session in time order, so they can move to another store if PostgreSQL stops keeping up ([section 3.2](#excluded)).

<a id="platform-security"></a>
#### Security and access

Until logins, the users are the placeholder user ([A3](#a3)) and those products name by their own references. Every request names its workspace by a product key or a ticket, and every session and turn is checked against its workspace and user ([D32](#d32)), so logins add who the user is without changing the checks.

Audio connections ([D19](#d19)), by actor:
- The browser gets a connection's ICE password and the server's certificate fingerprint only in the answer to its ticket-checked offer.
- Someone on the same network can send packets to a private address's audio port, but can't join without that password, nor hear without the browser's DTLS key, whose fingerprint was in the offer.
- Someone on the internet can't reach the port on a laptop: public addresses take audio only when named, and an announced address changes only what the answer says. The containers publish their one audio port on the host's loopback only.
- Someone with a valid ticket could open many connections that never connect, each held about 30 s until ICE gives up. The per-server limit caps them: each costs about 220 KB and 23 goroutines, plus 5 KB and one goroutine for its listener, so 100 cost about 23 MB, and the ticket names who did it. Only a connection whose microphone sends audio holds the listener's 8 s of audio and speech detection's state, about 266 KB more.
- Someone with a valid ticket could stamp microphone packets far ahead in time, each counting as up to 10 s of missing audio (312 frames of 32 ms). Whole missing frames count as silence without speech detection, which would cost about 160 ms of CPU per packet; skipped, they cost about 6 microseconds, so a connection can't take a core this way.

<a id="d32"></a>
> #### D32. A product's server starts each session with its key; the user's browser holds only what voice-guide signed
> - Decision:
>   - A product's server proves its workspace with its product key. voice-guide keeps only each key's SHA-256 and first characters, and never logs or prints a key or a ticket. A key is shown once, when made; several can work at once, so a new one replaces an old one without a gap; revoking one stops it at once.
>   - A key's permissions are fixed when it is made: `run_sessions` (listing agents and voices, starting and ending sessions, reading past sessions, deleting conversations) and `publish_agents` (publishing, reading and deleting agents, [D44](#d44)), held by the product's running server and its deploy step respectively. A new key gets `run_sessions` unless others are named, as do keys made before permissions existed. The router checks the permission each key route names: a working key without it gets 403 with `WWW-Authenticate: Bearer error="insufficient_scope"` and the permission as `scope` (RFC 6750), never 401, which means the key itself doesn't work. Changing a key's permissions means making a new key and revoking the old.
>   - The product's server, not the browser, starts a session, with its key, its reference for the user, the agent and the session context ([D35](#d35)). A user reference is the product's stable ID for the user, not a name or email address, which change. It always names the same voice-guide user, created at the product's first session for them; the product never sees voice-guide's user IDs.
>   - The start answers with a ticket, which the product's server hands to the browser: signed by voice-guide (HS256), naming the workspace, the user and the session, which names the agent. It works for the session's turns, audio connection, end and conversation read ([D43](#d43)) until the session ends or four hours after its start, whichever is first; one meant to live longer is refused, and a claim the check doesn't read is ignored. A repeat of the start, sent when its reply was lost, gets a fresh ticket expiring with the first; past four hours it gets none, and the product starts a new session. A ticket's signature, algorithm and expiry are checked without the database, with five seconds' leeway for clocks apart.
>   - A ticket gets 404 on another session's path, as a missing session; 401 on a product's route; and 401 of type `/v1/problems/ticket-expired` past four hours, so the browser says the session has expired. The session's end takes it for 15 minutes more, so a session whose ticket ran out still ends at once, and its summary runs, without waiting for the idle sweep. An audio connection ends with its ticket, telling the browser `expired`: a playing reply is cut where the user stopped hearing it, and no turn, typed or spoken, is taken from then, even while the connection closes. Speech refuses with the same 401 an offer whose ticket has expired by its own clock though the leeway let it past the check.
>   - The product's server can end any session of its workspace with its key, to stop one whose ticket was stolen; another workspace's is 404. Its only other route naming a session, the read of one ([U6](#u6)), takes a key, never a ticket, so it isn't a ticket route ([D41](#d41)). Turns and the audio connection take no key, and no route takes one sent from a page, with an `Origin` header ([D41](#d41)).
>   - The signing key comes from the environment, so rotating it means restarting every instance: every audio connection drops, every ticket stops working, and a browser reconnects only with a ticket from a new start. Mid-restart, instances not yet restarted take old tickets and the others refuse them.
> - Needed by: [NFR4 workspace isolation](#nfr4); [NFR9 embeddability](#nfr9); [D12](#d12); [D35](#d35); [U1](#u1) failure mode 1; [U2](#u2) failure mode 11.
> - Assumes: a product's server can keep a secret; clocks agree to within seconds.
> - Why:
>   - The product embeds voice-guide, answers for its users and pays for their sessions. Every start passes its server, which decides who may start one, how often, and what the agent is told about the user; the user's browser never sends that, so it can't change it.
>   - An attacker wants another user's context or the product's model budget. Without the key they can't start a session or name another user; a stolen ticket works only in its session, reading only its conversation's turns. voice-guide's database holds only hashes, and a key's 256 random bits can't be recovered from one, so a fast hash protects it as well as a slow one, which only helps secrets people choose.
>   - The key used all day on the product's server is the likeliest to leak, so each key holds only the permissions its holder needs.
>   - Any instance serves any request ([D14](#d14)): a ticket is checked by its signature, and a key, its workspace and permissions by one indexed read, only on key routes. Nothing is cached, so a new or revoked key counts on every instance at once.
>   - Four hours is a round guess, to be measured once products use tickets: a practice session runs well under an hour, while a stolen ticket still dies in a session kept alive; counting from the start means asking again can't stretch it. Fifteen more minutes for ending is a round guess too: enough for End pressed late (the idle sweep ends an untouched session within five minutes), short enough that an old ticket stays dead. A ticket for another session looks like one for a missing session, so it learns nothing.
>   - Retell and the OpenAI Realtime API work the same way: the product's server gets a short-lived credential with its own key, and Retell's server creates the call with the agent and what it should know about the user.
> - Trade-off: the product needs a server, and calls voice-guide before each session. A ticket can't be withdrawn on its own: a stolen one works until its session ends, which the product's server can do at once, or for four hours. A session kept past four hours ends, and the product starts a new one. Rotating the signing key drops every user at once. A revoked key stops new sessions, not started ones, and a start whose key was checked before the revoke committed still finishes, within its deadline. A leaked `publish_agents` key can delete every agent of its workspace, undone by publishing their files again ([D44](#d44)); a leaked `run_sessions` key, every one of its users' conversations, undone only in the database ([D45](#d45)). A key check the database can't answer gets 503, so the product retries rather than replacing a working key.
> - Alternatives rejected:
>   - The product's server signing its own tokens with a shared secret: voice-guide would keep every product's secret readable, so one leak of its database lets an attacker act as any user of any product, and the product would decide how long a token lives.
>   - A public key in the product's page with a list of allowed sites: the key is read from that page and the site check faked outside a browser, so anyone can run up the product's bill, and every visitor is anonymous, with no user context or memory. Kept for products whose visitors are anonymous ([section 3.2](#excluded)).
>   - The browser starting the session with a token from the product, refreshed every minute: the user could edit what the agent is told about them, and start sessions in a loop on the product's bill unseen.
>   - Single-use tokens: a script injected into the product's page can ask the product's server for another.
>   - A separate kind of key for publishing: two checks for one idea, and no key could hold both; permissions also suit members' logins later.
>   - The product's key in the browser (anyone could act as any user); long-lived sessions with cookies (logins and a session store before either has a job); no check until logins (later endpoints would copy the gap, and isolation couldn't be tested).
> - Status: accepted; the test page, the scripts and the checks all work this way.
> - Enforced by: the one router, `internal/api`, whose `HandleTicket`, `HandleSessionEnd` and `HandleProduct` are the only ways to register a route and always add the check, the last two with a permission, without which registering panics at startup; a database check that a key holds at least one known permission; tests of each permission rule and the key command, of refusing a missing, malformed, forged or revoked credential and a product key on a ticket route (503 when a key can't be checked), of keys and tickets never printed, of a ticket's reach on any instance and its expiry (the leeway, the end's 15 minutes, repeats, audio ending `expired`, speech's own clock, the browser not reconnecting), of ended sessions, reconnecting and revoking; and in each module's HTTP adapter, that every route refuses no credential and every session route but the end a product key.

<a id="d41"></a>
> #### D41. A session's routes and the drop-in client answer pages on any site; a product's routes answer none
> - Decision:
>   - The routes in a session, called by the browser with its ticket (turns, end, audio connection and its hang-up, conversation read, [D43](#d43)), answer any origin: `Access-Control-Allow-Origin: *` on every answer, refusals included, with `Location` and `Retry-After` readable and no credentials mode. The router answers their preflight from the route alone, running no handler and reading no credential: 204 with the route's method, `Authorization` and `Content-Type` whatever was asked, kept two hours.
>   - Product routes send no CORS headers. Their preflight gets 405, as does any other `OPTIONS` request, including one without an origin or method or for a method the route doesn't take; another method carrying preflight headers is handled as itself.
>   - A product key sent with an `Origin` header gets 401 unread on every route taking one, the end included: browsers send a page's origin on every cross-site request, and servers' HTTP clients send none.
>   - voice serves the drop-in client at `/client/voice-guide.js` to any origin, with no credential, from the folder `VOICE_CLIENT_DIR` names (`web/dist-client`, where its build writes it, unless set; a missing folder stops the start). It serves only that file, never a path a request names nor a link out of the folder, and only as a plain file: anything else is refused unopened, since opening a pipe would wait for a writer. It checks the file on each request and reads it again only when it is another file or its size or time changed, so a new build needs no restart; 404 until built. Every load asks whether it changed (`Cache-Control: no-cache`), answered 304 if not, by a tag made from its content.
> - Needed by: [W3](#w3); [D29](#d29).
> - Assumes: no route reads a cookie, or anything else a browser sends on its own.
> - Why:
>   - CORS stops a page from using what the browser holds for another site, its cookies, and from reading the answers. voice reads no cookie: a session route takes only the ticket in `Authorization`, which a page sends only if it holds it, and which works without a browser anyway. Any origin gains nothing beyond its ticket, so a product embeds an agent on any of its sites without registering them, while an attacker's page can neither read the ticket from the product's page nor get one, since a start takes the product's key ([D32](#d32)).
>   - With product routes' preflight refused, a browser never sends a key there, so a key put in a page fails at once. The end takes a key too and is open to any origin; without the `Origin` check, a product could end sessions from its page, giving its key to every visitor, and any page could have visitors' browsers send guessed keys to the end, each costing a read, from many addresses.
>   - A preflight carries no credential, so it is answered from the route alone, and the same whatever was asked, so an odd or huge request can't shape the answer. Two hours is a round guess past a session's length: Chrome, the reference browser, keeps a preflight that long and Firefox up to a day, one per address, so each session route is asked about once; Safari keeps one about 10 minutes, so a long session's later turns pay again. A change to the routes reaches browsers within two hours.
>   - A module script loads in CORS mode, so it needs the header to run on another site. Asking at every load gets a new build to every page at its next load, for a round trip on page load, never on a turn; keeping the build in memory spares each load a read. A tag from the content, never a time, is the same for one build on every instance, so during a deploy each load gets one whole build, which works with either instance, both speaking `/v1/`.
> - Trade-off: anyone may load the script and send requests from any page, each still needing its ticket; a session's first typed turn, audio offer and end each wait for a preflight, in Safari again every 10 minutes; a product can't limit which sites show its agents, nor end a session from its page.
> - Alternatives rejected:
>   - An allowlist of each product's origins: it guards nothing the ticket doesn't, and each product would register its sites before embedding an agent; deferred until products have dashboards and ask to limit where their agents appear.
>   - Echoing the origin with credentials allowed: no cookie is wanted, and allowing them would invite one.
>   - No CORS, the product's server passing every request on: a hop on every turn, and every product proxying streamed replies and audio offers.
>   - The script served from a CDN or the product's own site: served by voice, the script and the API come from one build; a CDN in front comes with production.
>   - Keeping the script for minutes: saves a round trip only within that time, while a new build would reach pages late.
> - Status: accepted.
> - Enforced by: the router's tests of each CORS and `Origin` rule above, including that a preflight runs no handler and reads no key and that a server's end with no origin works; the script's tests of its headers, tag, 304 and 404, of serving no other file, link, folder or pipe, of reading a changed file again and serving an unchanged one from memory, and of one tag per build on two instances; voice's test that it refuses to start when `VOICE_CLIENT_DIR` names no folder.

<a id="platform-observability"></a>
#### Timing

<a id="d13"></a>
> #### D13. Every turn timed by stage
> - Decision: every turn records each stage's time ([section 4.5](#turn-life)) and the implementation that served it (for the model's stages, the provider and model that answered, or only the model voice asked for when no readable report came), stored with the session once the caller has the whole reply, so a slow or failed write delays or fails nothing the caller sees. Reports give each stage's median and 90th percentile. The slowest stage is worked on first; each change is measured before and after and kept only if it helps. No latency target until evidence shows where users find it slow or are cut off.
>
>   The browser also measures what the user feels:
>   - from pressing send to the reply's first text, and to its first sound: the first moment, checked every 10 ms, the agent's audio track rises above -40 dB below full scale (under the quietest speech, above the near-silence between words). Its gap from voice's first audio packet sent is the network, the browser's jitter buffer (about 20 ms on one machine) and the 50 ms of silence each phrase starts with;
>   - for an interrupted reply, how long after the press its sound stopped: the end of its last sound before 500 ms of silence (longer than pauses inside a reply, shorter than the wait before the next reply can sound). That spans the new turn's trip to voice, voice stopping the reply, the last packet's trip back, the jitter buffer and the 11 ms window the level is read over. The browser mutes its playback at the press and reads the level from the received track, so the user hears silence at once, and what voice records as heard can include up to a trip plus a jitter buffer of muted audio;
>   - for a spoken turn, the browser can't see when the user finished, since voice judges that from the audio, so voice sends, with the turn's last message, the time from the speech's end to the reply's first audio. The test page shows it as finished speaking to first sound, short of what the user hears by a trip and a jitter buffer.
> - Needed by: [NFR1 latency](#nfr1); [O1](#o1); [D2](#d2) (implementations compared).
> - Assumes: measurements on one machine say which stage is slowest, if not the absolute times at scale.
> - Why: "faster" means nothing without a split by stage; a target set before measuring is a guess.
> - Trade-off: timing code on every turn; no number to hold a change against until a target is set.
> - Alternatives rejected: one end-to-end number (hides which stage to work on); a target now (no evidence).
> - Status: accepted.
> - Enforced by: tests that a typed turn records its stages, exact on a stepped clock, whether answered, lost, cut or interrupted before the model was asked, each naming what served it, and that a slow or failed write affects nothing the caller sees; the browser's tests that first sound and an interrupted reply's stop are timed from the press, past the gaps between words, and credited to the reply that was sounding, and that a spoken turn shows its words, then finished speaking to first sound; speech's tests of its logged and saved stages for typed and spoken turns, and a database test that the stage list holds them.

<a id="platform-scale"></a>
#### Scale and resilience

The rules that keep growth open:
1. No server keeps a conversation in memory between requests ([D14](#d14)).
2. Workspace ID on every stored record, and user ID on every record about a user ([D12](#d12)).
3. IDs need no central counter ([D7](#d7)).
4. Slow work runs as a background job, never inside a request ([D15](#d15)).
5. An audio connection can reconnect to any instance ([D14](#d14)), and each instance holds a bounded number of them ([D19](#d19)).
6. The same containers run locally and in the cloud; settings come from the environment ([D10](#d10)).
7. Database changes stay backward compatible once anything is released.
8. Scale is simulated locally with fakes for the model and speech ([D28](#d28)).

<a id="d14"></a>
> #### D14. No conversation held in a server's memory
> - Decision: any instance can serve any turn. The database holds the conversation; a model process kept open per session for speed is a disposable cache any instance can rebuild. A dropped audio connection reconnects to any instance.
> - Needed by: [NFR2 scalability](#nfr2); [NFR7 durability](#nfr7).
> - Assumes: rebuilding a cache costs one slower turn, not a failed one.
> - Why: state held on one machine can't spread across servers and is lost when that machine restarts.
> - Trade-off: each turn reads the conversation from the database or a cache, instead of trusting memory.
> - Alternatives rejected: a model process held per session as the source of truth (pins a user to one machine).
> - Status: accepted.
> - Enforced by: a test that a turn served by a fresh instance continues the conversation.

<a id="d15"></a>
> #### D15. Slow work as background jobs, in one PostgreSQL queue for every kind
> - Decision: work longer than a turn (saving a session's summary, later compacting a long conversation) runs as a background job, never inside a request or a turn. Every kind shares one table, `jobs`:
>   - its columns are the queue's own: the job's ID, workspace, the user it is about if any, kind, next run time, run count, state (waiting, done or failed) and why its last run failed;
>   - a kind's inputs are one `args` JSON value only its handler reads, into its own Go type, so a new kind needs no column or migration. A kind's args never gain a field: adding one makes a new kind, since an instance with the older handler would refuse the field and fail the job;
>   - the data a job works on stays typed in its module's tables; the job only points at it.
>
>   The job runner, `internal/jobs`, owns the table and imports no module: each module hands it a handler for its kind, and `cmd/voice` wires the two. A module queues a job in the same statement or transaction as the write that calls for it, so the job exists exactly when that write commits; nothing else writes to the table.
>   - A job may name another queued in the same write to run after: it is claimed only once that one is done or has failed for good, after any number of retries and with no ceiling on the wait, since runs let go as busy don't count. A session's delivery waits for its summary this way ([D40](#d40)).
>   - Each instance runs one runner per group of kinds that wait on the same thing, each claiming only kinds it handles: summaries and the jobs settling their status (which reuse the summary's args), one at a time, so background work never crowds out live turns; and deliveries to products' servers ([D40](#d40)).
>   - A claim takes the runner's job due soonest, in any workspace, with `FOR UPDATE SKIP LOCKED`, so no two claims take the same one, and a build without a kind's handler leaves its jobs to one that has.
>   - Claiming moves the job's next run to the end of a lease, 30 s past the run's limit, which each runner sets: four and a half minutes for summaries (two asks of a summary with data at the model service's two-minute deadline for an ask outside a session, plus 30 s to read and save), 30 s for deliveries (twice a delivery's 15 s deadline). A job whose instance stopped mid-run is claimed again once the lease runs out. Only the run holding the job saves its result, checked by the run's number, which only grows and is kept apart from the count of runs that counted.
>   - A failed run is tried again after a wait that starts at 10 s and grows fourfold each time, up to a day. Each runner sets how many counted runs a job gets, five for a summary (about 14 minutes) and more for a delivery ([D40](#d40)); then the job fails and is logged.
>   - A run that finds what it needs busy, such as the model service refusing at its own cap (a problem of type `/v1/problems/at-capacity`; the provider being overloaded is a failed run, waiting longer each time), is let go uncounted, to run again 5 to 10 s later at random. A worker waits a poll's interval after any run that didn't succeed, so instances meeting a busy place don't use up each other's runs.
>   - Args that don't decode, or hold a field the kind's type lacks, fail the job at once, since no later run would read them.
>   - Stopping cancels the runs in hand and lets their jobs go, to run again at once, uncounted.
>   - Each runner deletes its own kinds' done jobs past its keeping time (seven days for both), when its instance starts and hourly after; failed ones stay, to be looked into.
>
>   Running a job twice must be harmless, since nothing runs exactly once: each kind makes its result once per job, as a session has one summary.
> - Needed by: [U4](#u4); [NFR1 latency](#nfr1).
> - Assumes: the user doesn't wait for this work; PostgreSQL keeps up with the queue, a few writes per job, alongside everything else.
> - Why: a turn's time is the product, so nothing slow belongs in it. One table writes and tests what kinds share (claiming, the lease, retries) once, while each kind's needs stay typed in its module; River, Oban, Solid Queue and Sidekiq all keep one queue of many kinds. Queuing in the same write is the outbox: no job for an end that rolled back, none lost for one that committed. `SKIP LOCKED` is what PostgreSQL's documentation names for a queue several consumers read. Our own code, about 300 lines with its tests, does all one kind needs, without a library's tables and migrations beside goose's.
> - Trade-off: the database doesn't check a job's `args`, so args that don't decode fail only when the job runs; kinds share one lifecycle, so a kind needing another (a recurring schedule, or priority over the rest; a priority column first) is the reason to split the table; claiming reads across workspaces ([D12](#d12)); a job of a kind no running build handles waits unclaimed and unlogged; a job runs at least once, not exactly once; our own code to keep instead of a library's.
> - Alternatives rejected: River (pre-1.0, MPL-2.0, four tables and migrations of its own, LISTEN/NOTIFY and cron dependencies, for features one kind doesn't need yet); a queue in Redis (a second store, so the end and its job could disagree); a goroutine (a restart loses the work); a table per kind (the claiming, lease and retries written once per kind).
> - Status: accepted.
> - Enforced by: the runner's tests, on a fake queue with a stepped clock, of runs, retries and their waits, undecodable args, kinds without a handler, leases, stopping, busy runs and deleting; PostgreSQL tests of claiming, when a job is due again, which runs may save, and deleting; a test that ending a session queues its job in the same statement, with args the summary's handler reads strictly ([D38](#d38)); `cmd/voice`'s tests that a summary is claimed while every delivery worker is stuck on a slow product's server, and that a delivery gets more attempts than a summary.

<a id="platform-limitations"></a>
### Limitations and open questions

- Redis: unused until a measured cache needs it.
- Row-level security: when a workspace's product is run by someone other than the maintainer ([D12](#d12)).
- Guessed product keys: each well-formed guess costs one indexed read before it is refused, so many could load the database; rate limits by address come before voice-guide is reachable from the internet ([D32](#d32)).
- Which sites show a product's agents: any; an allowlist of each product's sites comes when products have dashboards ([D41](#d41)).
- Rotating the signing key drops every user, since there is one key, read when an instance starts ([D32](#d32)). Key IDs in tickets, so instances check the old key and the new one side by side for a while, come when rotating without dropping users is needed.

<a id="agents"></a>
## 7. Agents

<a id="agents-overview"></a>
### Overview

An agent is the AI a user talks to. It holds:
- its persona and rules;
- its activity: how a session runs;
- the context kinds it reads ([D27](#d27));
- the voice its replies are spoken in, and how fast ([D23](#d23)); the pause and maximum wait are voice's settings for now ([D22](#d22)).

The model that answers is the version's own when its file names one, else a setting of voice ([D25](#d25)). Agents are versioned: a running session keeps the version it started with ([D17](#d17)).

<a id="agents-requirements"></a>
### Requirements

- <a id="w1"></a>W1. Create or change an agent. Caller: a member of the workspace. Included: publishing an agent file, through the API with a key holding `publish_agents` or by script ([D17](#d17), [D32](#d32)). Excluded for now: a builder for members.
- <a id="w3"></a>W3. Put an agent on a product: the product's server starts sessions with its key, the user's browser talks in them ([D32](#d32)), and the server hears each ended session at the workspace's webhook ([D40](#d40)). Caller: a member of the workspace, through the product's server. Scripts set its keys and webhook until members have logins; the test page is the first product.
- <a id="w4"></a>W4. Read or publish an agent through the API, with a key holding `publish_agents`: read one of the workspace's agents at its newest version, as its file wrote it, or publish an agent file as its next version ([D32](#d32), [D17](#d17)). Caller: a member of the workspace, through a product's server or their own machine.
- <a id="w5"></a>W5. Delete an agent: it is offered to no one, and its rows stay, marked deleted ([D44](#d44)). Caller: a member of the workspace, through a product's server or their own machine, with a key holding `publish_agents` ([D32](#d32)).

<a id="agents-how"></a>
### How it works

<a id="d16"></a>
> #### D16. The reference agent: a mock interviewer
> - Decision: the first agent is a mock interviewer for job-interview practice. It asks about the user's resume, one question at a time with follow-ups, knowing only the resume, which the product sends as session context ([D35](#d35)). It is conversation only, and ends with a short summary of the questions covered and the weak spots.
> - Needed by: [U1](#u1); [U2](#u2); [U4](#u4); [D35](#d35) (session context tested with one document, the resume).
> - Assumes: a placeholder resume in the repository stands in for real user data ([A3](#a3)).
> - Why: a real, demanding conversation that exercises every speech stage, with the simplest context.
> - Trade-off: features other agents need (documents, answer banks, grading) wait for those agents.
> - Alternatives rejected: an agent that needs many context kinds or a canvas first (more to build before the core loop works).
> - Status: accepted.
> - Enforced by: guidance only.

<a id="d17"></a>
> #### D17. Agents stored as versions that never change, published from one file per agent
> - Decision: an agent's versions are rows in the agents module's own PostgreSQL tables. A saved version is never changed or deleted; a change is saved as the agent's next number. New sessions get the newest version, a running session keeps its own, and every instance reads the same versions. Until a builder exists ([W1](#w1)), a workspace keeps one agent file per agent, edited in place; the maintainers' workspace, the first, keeps its files in the repository as `agents/<name>.md`:
>   - a settings block: `id`, `name`, `description`, `reads` (the context kinds it reads), `session_context` ([D35](#d35)), `summary` ([D39](#d39)), `opens` (who speaks first, [D18](#d18)), and optionally `model` (which answers its turns), `voice` (a language and a style joined by an underscore, such as `af_heart`) and `speed` (0.5 to 2, a round guess; 1 is the voice's own pace), each falling back to a setting of voice ([D23](#d23));
>   - the persona below it, sent to the model as written: plain prose giving a reason with each rule.
>
>   `summary` is the instruction alone, as a string, or a mapping: `instruction`, required, and optionally `model`, which writes the summary (the agent's own unless set), `schema`, a JSON Schema of the author's own in YAML for a structured part of the summary, and `documents`, the session-context names the summary reads. Those names follow session context's rules and are never `instructions`, `transcript`, `documents` or `screen`, the tags of the summary's record; one also under `session_context` reaches the agent too, one only here is summary-only ([D35](#d35)); the list enters the version's content hash only when set. Publishing checks that the schema is a mapping with `type: object` at the top, every part of it with a `type`, `anyOf`, `oneOf`, `allOf`, `enum`, `const` or `$ref` (without one, the Claude API can't hold an answer to it), expressible as JSON and at most 16,000 characters encoded (a round guess, room for a few dozen fields). It is kept as JSON with sorted keys, so the same file always hashes alike. voice-guide gives its fields no meaning: an agent that should steer toward them says so in its persona.
>
>   Publishing saves a file as a new version when its settings or persona differ from the newest version's, and either way makes a deleted agent active again ([D44](#d44)). It is the one way any workspace changes its agents, run when the workspace chooses, never tied to a deploy or to an instance starting: a command on the workspace's files, or `PUT /v1/agents/{id}` with the file as the body, at most 256 KiB (a round guess; the largest real agent file is 11 KB). Both call one checked publish, so they can't check differently. The API's identity is a key's `publish_agents` permission ([D32](#d32)), standing in for a member until logins ([W3](#w3)). A changed file answers 201 and an unchanged one 200, so a retry after a lost answer is safe. Publishing refuses a voice the text-to-speech service doesn't list; when the service can't be reached within 2 s, it publishes with a warning, so it doesn't need the service running. The fake text-to-speech has no list, so with it nothing checks voices.
> - Needed by: [U1](#u1); [D24](#d24) (a session's agent layer stays byte-identical, so cached); [D27](#d27) (the context kinds are fixed with the version); [W1](#w1) (members change agents without editing the repository).
> - Assumes: agents change far less often than sessions start.
> - Why: any instance may serve a session's next turn, so every instance must find the session's version, also during a rolling deploy, when instances run different builds. Rows in one database are visible to every instance at once, and rows never updated keep a version fixed without checking the repository. Versions, rather than a copy of the agent in each session, so changes can be compared, rolled back and traced. A version number counts within one agent and only publishing assigns it; IDs stay UUIDv7 ([D7](#d7)). Retell publishes versions that never change, and ElevenLabs versions every agent. A settings block above a prompt body is the common shape of agent and prompt files (Claude Code's subagents, Google's Dotprompt, Microsoft's Prompty).
> - Trade-off: the agent file shows only the text it will publish next; earlier versions are only in the database. Publishing is a step between editing the file and new sessions using it.
> - Alternatives rejected: one file per version in the repository (during a deploy, builds hold different versions, and keeping a merged file unchanged needs a check against `main`); a copy of the agent in each session (nothing to compare or roll back to); publishing as each instance starts (an older build restarting mid-deploy would publish its older text as the newest); a pointer to a chosen version (no member to choose it yet; a small addition with [W1](#w1)); an API for members now (it needs a member identity, which comes with [W3](#w3)); a separate login for publishing (a key's permission is the identity until logins).
> - Status: accepted.
> - Enforced by: the loader refuses unknown settings, files not named `<name>.md`, two files with one ID and a folder with no agent files; a primary key on agent and version number, and a foreign key keeping each version in its agent's workspace; a trigger, on even when ordinary triggers are off, refusing updates, deletes and truncation of versions; saving locks the agent's row; publishing checks every file before saving any, and context kinds before touching the database; the catalog reads the newest versions on each request and keeps exact versions in memory. Tests: each rule above and a summary model's form, refused at load and again at publish, once in the agents core and thinly at each caller, an unknown voice naming the agent and the voice; the trigger; saves at once never sharing a number; only a change saving a version; every setting reading back exactly; turns and summaries asking for the right model; each status the route answers; a publish showing without a restart, and an exact version served from memory for its own number and workspace only; a running session keeping its version.

<a id="d44"></a>
> #### D44. Deleting an agent marks it deleted; nothing is removed
> - Decision: an agent is active or deleted, a status on its row in `agent.agents` with when it last changed, which records when it was deleted. `DELETE /v1/agents/{id}` ([D32](#d32)) marks one of the workspace's agents deleted and answers 204, also when it already is, so a retry is safe. Reads of the newest versions leave it out: the agent list, `GET /v1/agents/{id}` (404, as for an agent never published) and a session's start or continue (no such agent). Its versions stay ([D17](#d17)), read by number by whatever needs them. Publishing its file makes it active again, saving a version only if the text changed. A live session runs to its end on its version ([D38](#d38)) and is summarized as usual. Past conversations with it are listed and read as before ([U6](#u6)), each session carrying the agent's name from its version, so a product can still say who it was with; none can be continued.
> - Needed by: [W5](#w5).
> - Assumes: deleting an agent is rare, and a workspace may want one back.
> - Why: rows that stay keep every session pointing at its version and summary, so nothing a deleted agent's users said is lost. The agent file defines the agent: publishing it, the one way a workspace changes its agents, says the agent exists, so no other undo is needed. Ending a live session at once would stop an agent mid-session, such as one behaving inappropriately; running on lets the user finish and needs nothing beyond refusing new starts. Running on is simpler, and nothing stored differs, so ending at once can be added. Users' conversations with a deleted agent are theirs, so they stay.
> - Trade-off: a deleted agent's rows stay for good. A live session goes on as the deleted agent until the product's server ends it, the way to stop it at once, or it sits idle for five minutes. A file left in a folder the workspace publishes brings its agent back at the next publish; one whose file is lost can't be brought back through the API, though its versions stay. During a rolling deploy, an instance on the previous build offers a deleted agent, and its publish doesn't make one active, until it is replaced.
> - Alternatives rejected: removing the rows (sessions and summaries point at its versions, which never change); only a time it was deleted (one status, read the same way everywhere, serves whatever else voice-guide comes to mark); refusing to publish a deleted agent's ID (a delete could never be undone, and a file left in the publish script's folder would fail every publish); ending its live sessions at once (above; chosen when an agent must be stopped mid-session); hiding its past conversations (they are the users'; only the agent was deleted).
> - Status: accepted.
> - Enforced by: a check on the column allowing only `active` and `deleted`; tests that a deleted agent leaves the list and reads and refuses a start and a continue; that a repeat answers 204 without changing when it last changed; that another workspace's agent and an unknown ID answer 404 and change nothing; the key and database refusals; that an exact version is still read and a live session takes its next turn; that publishing makes it active again, the same text saving no version; that a delete and a publish at once take turns on its row, against PostgreSQL; and that its past sessions are still listed and read, with its name.

<a id="agents-use-cases"></a>
### Use cases

#### Put an agent on a product ([W3](#w3))

1. The product's page loads the drop-in client from voice (`/client/voice-guide.js`, a module script) and places a `<voice-guide-session>` element where the conversation goes.
2. The product's server starts the session with its key ([U1](#u1)) and hands its page the session's ID and ticket, never the key; its page passes them to the element's `join({ session, ticket })`, with an `api` attribute naming voice when the script came from elsewhere ([D29](#d29), [D32](#d32)).
3. The element opens the audio connection at once and asks for the microphone; an agent that speaks first opens the session ([D18](#d18)). The product's page sets the element's `screenInput`, named text blocks, whenever its screen changes, and each change goes with the next turn ([D35](#d35)). The user talks or types; the transcript streams in as on the test page, following the newest line unless the user has scrolled up ([U2](#u2), [U3](#u3)). Mute stops the microphone, the user's way out when the agent's audio leaks into it ([D37](#d37)). The element holds the microphone muted until the session can take the user's words, then fires `voice-guide-ready` ([U1](#u1) step 6); Mute shows only the user's own choice, which outlasts the hold.
4. The user presses End, or the product's page calls `end()`, which resolves once voice has ended the session and rejects when End didn't reach it; the audio closes, then the session ends ([U4](#u4)). The element fires `voice-guide-ended` with the reason, `ended`, `expired` or `unusable`, preceded for `unusable` by `voice-guide-error` with the refusal.

Failure modes, met the same way by the test page where they apply, since it shares the session code:
1. The microphone refused, missing or its prompt unanswered: the audio connection opens anyway, the agent is heard and typing works throughout; a refusal says how to allow it.
2. The audio connection fails or drops: typing goes on over HTTP while the element retries with the same ticket every 2 s for 30 s, then stays in text.
3. The ticket past its four hours, before the join or during the session: the element sends End once with it and says the session has expired. Any other 401, or a 404 for a ticket not the session's: it says it can't continue ([D32](#d32)).
4. The product's page joins another session or ticket, even mid-reply, or removes the element: the element closes its audio connection, cutting a reply where the user stopped hearing it, calls off a typed turn or reconnect under way, and shows nothing more of that session, which ends as any session does ([D38](#d38)). Joins and moves in one go act once, on the last. An audio offer already under way still goes out, its connection closed once it opens.
5. Two elements on one page: each holds its own session; on the same session, the newer takes the audio and the older goes on in text without taking it back, as a replaced tab does ([D19](#d19)). The script loaded twice defines the element once.
6. A product's page served over plain http: the browser offers neither the microphone nor the random IDs each request carries, so the element holds no session and says why.
7. The product's styles: a closed shadow root keeps them out, and the box is drawn on a frame inside that inherits nothing, so a product rule matching the host, such as a padding and border reset, changes only the host's place on the page. The product styles the element through its custom properties and parts.
8. voice slow or down: typing is offered before the audio connection opens; a send that fails goes back in the box with its request ID kept ([NFR5](#nfr5)), and an End that fails leaves the session live to press again.
9. The browser plays the agent only after the user has interacted with the product's page: until then the element offers a press to hear the agent and asks for the opening only once it plays, so the greeting is heard from its first word. A product that joins from the user's own click never shows the press.
10. A ticket set as an attribute by mistake: removed at once and never used, with a console warning naming `join` ([D29](#d29)).
11. A refusal not from voice, such as a proxy's error page: read by its status alone, never its body.
12. A screen input block voice refuses, such as one over its limit: the element fires `voice-guide-screen-refused` naming the block and why, and the session goes on without it.

#### Publish an agent through the API ([W4](#w4))

A product's server or a developer's machine publishes one of the workspace's agents with a key holding `publish_agents` ([D32](#d32)):
1. It sends `PUT /v1/agents/{id}`, the ID the file's `id`, with the agent file as the body and `Content-Type: text/markdown` (RFC 7763; parameters such as a charset allowed).
2. voice loads the file as the folder loader does and runs the checked publish ([D17](#d17)): the agent's rules, the context kinds user context holds, the summary schema and any voice named, against text-to-speech's list, waiting up to 2 s.
3. A changed file is saved as the agent's next version, in one transaction in the key's workspace, and answered 201; an unchanged one saves nothing and is answered 200. Either way a deleted agent is active again ([D44](#d44)). Both answers carry the version as `GET /v1/agents/{id}` gives it, plus `voice_checked`: `true` when the voice was checked or none is named, `false` when text-to-speech couldn't be asked.

Failure modes:
1. No key, a ticket, or a revoked or unknown key: 401; a key sent from a page: refused unread ([D41](#d41)); a key without `publish_agents`: 403, naming it.
2. A `Content-Type` other than `text/markdown`: 415. A body over 256 KiB: 413, not read past the cap.
3. An empty or non-UTF-8 body, a file the loader or a check refuses (an unknown setting, bad YAML, a bad summary schema, a context kind user context lacks, a speed out of range), or an `id` missing or not the path's: 422, the detail naming the problem, safe to show since the file is the caller's.
4. A voice text-to-speech doesn't offer: 422 of type `/v1/problems/unknown-voice`.
5. An ID another workspace owns, as when a product copies a shipped agent file: 409, to pick a new ID.
6. Text-to-speech slow or down: the agent is published and `voice_checked` is `false`.
7. The database slow or down: 503, to retry; a retry after a lost answer gets 200 with the number the first saved.
8. Two publishes of one agent at once: each gets its own number, taking turns on the agent's row ([D17](#d17)); a session starting during a publish gets the old version or the new, whole.

#### Read an agent ([W4](#w4))

A product's server or a developer's machine reads one of the workspace's agents with a key holding `publish_agents` ([D32](#d32)):
1. It sends `GET /v1/agents/{id}`, the ID in the agent's file.
2. voice answers 200 with the agent's newest version under its file's names and in its shapes, so a product reads back what it wrote ([D17](#d17)): `summary` always as a mapping (`instruction`, `model`, `schema`, `documents`), `opens` as `agent` or `user`, an unset setting as `null` and an unset list as `[]`, and the persona, plus `version` and `published_at`, saved by the database's clock, in UTC.

Failure modes:
1. No key, a ticket, or a revoked or unknown key: 401; a key sent from a page: refused unread ([D41](#d41)).
2. A key without `publish_agents`: 403, naming it.
3. Another workspace's agent, one never published, one deleted, or an ID that isn't a UUID: 404, all alike, so a key learns nothing of other workspaces' agents ([D44](#d44)).
4. The database slow or down: 503, to retry.
5. A publish while it reads: the old version or the new, whole, since a version is saved in one insert.

#### Delete an agent through the API ([W5](#w5))

A product's server or a developer's machine deletes one of the workspace's agents with a key holding `publish_agents` ([D32](#d32)):
1. It sends `DELETE /v1/agents/{id}`, the ID in the agent's file.
2. voice marks the agent deleted, in the key's workspace only, and answers 204 ([D44](#d44)).
3. From then the agent list, reads and starts leave it out, a live session with it runs to its end, and the user's past conversations with it stay listed ([D44](#d44)).

Failure modes:
1. No key, a ticket, or a revoked or unknown key: 401; a key sent from a page: refused unread ([D41](#d41)); a key without `publish_agents`: 403, naming it.
2. Another workspace's agent, one never published, or an ID that isn't a UUID: 404, all alike, changing nothing.
3. An agent already deleted: 204 again, changing nothing, so a retry after a lost answer is safe.
4. The database slow or down: 503, to retry; the delete changes one row, so it is done or not.
5. A delete and a publish of one agent at once: they take turns on the agent's row, and the later decides whether it ends deleted or active.
6. A start that read the agent just before the delete: the session starts on the version it read and runs to its end, as any live one does.
7. The agent's file still in a folder the workspace publishes: the next publish makes it active again ([D17](#d17)); removing the file keeps it deleted until it is published again from anywhere.

<a id="sessions"></a>
## 8. Sessions

<a id="sessions-overview"></a>
### Overview

A session is one sitting of a conversation between a user and an agent version. It starts with the agent's context loaded and, if the agent speaks first, its opening; it runs turns; it ends, and its summary is saved in the background. A conversation is a session and the sessions that continued it: continuing one starts a new session that carries it ([U5](#u5)).

<a id="sessions-requirements"></a>
### Requirements

- <a id="u1"></a>U1. Start a session with an agent. Caller: a user.
- <a id="u4"></a>U4. End a session; its summary is saved in the background. Caller: a user; then a background job.
- <a id="u5"></a>U5. Continue a conversation, or start a new one. Caller: a user.

<a id="sessions-how"></a>
### How it works

<a id="d18"></a>
> #### D18. An agent that opens warms the model's cache with its opening
> - Decision: an agent's file says who speaks first, `opens: agent` or `user` (`user` unless set), kept with the version ([D17](#d17)). For an agent that opens, the browser sends the opening, a turn marked `opening` with no words (screen input allowed): on the data channel once the audio connection is up and the browser plays it, so it is heard from its first word, or over HTTP once audio has failed or isn't used ([D11](#d11)). voice takes it only for a version that opens, as turn 1: the core checks the version, and that no turn has finished, before asking the model; the statement that starts the turn checks that the session has no turn, so two instances or tabs never both take turn 1, and an opening sent while a turn is in flight is refused there, its reply stopped. A refused opening gets 409 of type `/v1/problems/opening-refused`, which the browser ignores. The model gets a fixed cue in the user's place and writes the greeting from the agent's instructions and what the session was given. Saved as turn 1 with no words, the cue and greeting are repeated byte for byte in every later prompt, so the opening warms the cache for the user's first turn.
> - Needed by: [NFR1 latency](#nfr1); [D24](#d24).
> - Assumes: the provider caches a prompt prefix for at least the gap between the opening and the user's first turn.
> - Why: the opening is a request the session wants anyway, so the warm-up costs nothing more, and some agents, such as an interviewer, speak first. The browser sends it, not voice, so it comes once the user can hear it, on the server holding the audio; resent after a reload, it is refused, so nothing is said twice. A cue rather than fixed text lets the greeting use what the session knows, such as where a continued conversation stopped. A continuing session gets its own cue ([D43](#d43)): told the user had just joined, Haiku 5.5 picked the conversation up in 1 opening of 8; told they came back to continue it, in 8 of 8.
> - Trade-off: an agent that waits gets no warm-up and pays the full read on the user's first turn; a session left before the user speaks still costs the opening's billed request; the user hears nothing until the model's first words.
> - Alternatives rejected: a warm-up request at every start (billed, and nobody hears it); reading the session context at the start for an agent that waits (the read took 1 to 4 s and saved about 0.3 s on the first reply); voice opening when the session starts (no one may be listening, and the greeting would wait for the audio connection); fixed opening text in the agent file (it can't use what the session knows; added when an agent needs it).
> - Status: accepted.
> - Enforced by: the agent file loader refuses `opens` other than `agent` or `user`; tests of the opening's turn, cue and repeated bytes, each refusal, two openings at once (also against PostgreSQL), one on the data channel during another turn, a greeting cut short or failed, and a session where only the agent spoke; the drop-in client's tests of each case in [U1](#u1) step 6.

<a id="d35"></a>
> #### D35. The product sends what it knows when a session starts, and what its screen shows with each turn
> - Decision: context reaches an agent from three places, by who holds the truth:
>   - session context: what the product already knows about the user (a record of their work, an order history), sent by the product's server at the start as named documents. The version declares the names it expects; a start missing one, or sending one not declared, is refused. The documents are recorded on the session and sit in the prompt's cached part. The version's summary section may also name documents its summary reads ([D39](#d39)): one also declared as session context reaches the agent and the summary; one named only there is summary-only, for what the agent must not see, never in the conversation's prompt, and a start may leave it out;
>   - screen input: what the user is doing in the product now (the page they are on, a board, an attached file), as named text blocks recorded with their turn. The newest block of each name goes in the part of the prompt that is new each turn; earlier ones stand as a fixed line where they changed ([D24](#d24)). A typed turn over HTTP carries it; while the audio connection is up, the browser sends each block as it changes, to go with the next turn taken on that connection, spoken, typed or the opening ([D11](#d11));
>   - user context: what voice-guide learns about the user in conversations, such as session summaries ([D27](#d27)).
>
>   The product picks what is relevant; voice-guide checks names and sizes and places each block, without searching or cutting. A session fact that changes mid-session arrives with a turn as a note, so the cached part stays the same. A start's session context, both kinds counted, has a character limit that also bounds each document: 280,000 by default, about 100,000 tokens at the 2.8 characters a token measured on Markdown. The first turn reads it before the cache holds it: an opening's first text came in 1.4 to 3.9 s with Sonnet 5.5 at 120,000 characters and 1.3 to 2.4 s at 400,000, inside the turn's deadlines, but 400,000 (some 141,000 tokens) would leave too little of a 200,000-token context for a long conversation. An operator may raise the limit; the request body's limit always fits it, and the model service's fits 400,000 at JSON's worst with a long conversation. Session context comes from the product's server ([D32](#d32)), so the user can't change what the product says about them; screen input comes from the user's browser, as trusted as the user.
> - Needed by: [U1](#u1); [U2](#u2); [D24](#d24) (each kind lands in its own layer); [NFR9 embeddability](#nfr9) (a product adds its agents and its screen, nothing more).
> - Assumes: the product already holds what it knows about its users, and its own copy is the one kept current.
> - Why: the product is the source of truth for its users and its screen; a copy in voice-guide would drift and need syncing and deleting. Agent platforms do the same: ElevenLabs takes dynamic variables at the start (all required) and contextual updates during it; Vapi and Retell take variables when a call is created; OpenAI's Realtime API injects items mid-session. Screen input travels as it changes, so spoken turns, which the browser never sends, carry it too, and only changes travel.
> - Trade-off: a product with no store of its own must keep or resend what it knows each session; voice-guide records each session's copy. A summary-only document is kept out of the agent's prompt, not out of its next session, where the summary's notes on it load ([D39](#d39)). Screen input sent ahead waits only on the server holding the connection, so the browser keeps what no turn has taken and resends it after a reconnect.
> - Alternatives rejected: voice-guide storing what the product knows about its users (two copies to keep in step); voice-guide fetching it through connectors (a new integration per product, before any needs it); placeholders in the agent's text (named blocks keep the agent's text fixed and cacheable).
> - Status: accepted.
> - Enforced by: the agents module refuses badly formed or repeated names in a declaration, and a summary document named for one of the record's own parts; a start refuses context missing, not declared, sent twice or empty (422 of type `/v1/problems/session-context-mismatch`, naming each) or over the limit (413), saving nothing; a turn, and speech when blocks sent ahead arrive (counting those it holds), refuse screen input with a badly formed name (lower-case letters, digits and _, at most 32, as for session context), a name that frames the summary's prompt (`instructions`, `transcript`, `screen`, `documents`), a name sent twice, an empty or unstorable block, or too many characters, before saving or sending anything; all with tests, as are where each kind of context lands, how blocks sent ahead join the next turn taken (a turn's own block winning) and count against the limit until saved, and the drop-in client sending only changed blocks, the newest of each name once a full buffer drains, and resending after a reconnect what no turn took.

<a id="d38"></a>
> #### D38. A session ends when the user ends it or starts another with its agent, or after five minutes idle
> - Decision: a session is live until it ends, once, at the first of:
>   - the product ends it: `POST /v1/sessions/{id}/end`, answered 200 with the session and when it ended; ending it again changes nothing and gets the same answer;
>   - the product starts another session for the user with the same agent, ending it in the same write ([D42](#d42));
>   - the product deletes its conversation, ending it in the same write, with no summary or delivery to come ([D45](#d45));
>   - it is idle for `VOICE_SESSION_IDLE` (5 minutes unless set; voice refuses a setting no longer than a turn may run): no turn started, no speech from the user heard and no screen change on the audio connection ([D35](#d35)), counted from its start if it has none. The session's row keeps its last activity, marked by the statement that starts a turn, which holds the row until the turn has started, and by speech when an utterance begins or a `screen` message arrives, at most once per audio connection every tenth of the idle time, or every 30 s if that is shorter. Each instance sweeps once a minute, ending every idle session in one statement; a sweep waiting on a turn starting checks again once the turn has marked the row, so no session ends under a turn that just started, and sweeps at once end each session once.
>
>   An ended session refuses turns, typed or spoken, and audio offers with 409 of type `/v1/problems/session-ended` (on the data channel, `refused` with the reason `ended`). The server holding its audio connection ends it with the reason `ended` once its next turn is refused, so servers pass no messages. A turn in flight at the end finishes and is saved: a turn starting holds the session's row, so an end waits for it, and a turn waiting on an end is refused. The End button closes the audio connection first, cutting a reply still playing where the user stopped hearing it ([D11](#d11)), then ends the session. A retry of a turn taken before the end is still a repeat, which the caller counts as taken. A dropped connection doesn't end a session, and its length has no cap.
> - Needed by: [U4](#u4); [D15](#d15) (a session's background work waits for the end).
> - Assumes: five minutes with no turn, no speech and no screen change means the user has gone; someone silent longer continues the conversation in a new session ([U5](#u5)).
> - Why: voice platforms end a session by an end from either side, silence or idle time, a length cap, or a mix: Retell after 10 minutes of silence by default, Pipecat after 5 minutes idle, ElevenLabs only if set; caps of 10 minutes at Vapi and ElevenLabs, an hour at Retell and in OpenAI's realtime API. A closed tab never presses End and can't reliably say it is closing (`pagehide` and `unload` don't always fire, least of all on phones), so only a time limit kept by voice is sure. Five minutes is Pipecat's default, to be checked once real sessions show how long people pause. Marking speech and screen changes keeps a user answering at length, or drawing in silence, from going idle; marking at most every tenth of the idle time keeps nine tenths of it ahead of them, and capped at 30 s (a round guess), it is one write per talking user every 30 s at the default idle time. Last activity on the session's row, written by the turn starting, puts the turn, the end and the sweep on one lock, so each sees the others' writes; reading the turns instead would let a sweep end a session whose turn had just started. Learning of the end from the next refused turn spares messages between servers.
> - Trade-off: a user who steps away for five minutes finds the session over; an abandoned audio connection keeps its place on its server until the browser goes, about 30 s after the tab closes, or its user speaks; a session ends up to a minute past its idle time, or up to a tenth of it short, counted from the user's last speech or screen change; a session without audio whose user only works on the screen idles out, since screen changes over HTTP travel only with a turn; every turn writes the session's row as well as its own.
> - Alternatives rejected: End alone (a closed tab's session would never end); ending when the audio connection drops (a reload or a network blip would end a live session, and typed sessions have no connection); a length cap (it would cut an interview off mid-question, with nothing yet to protect; one comes with limits on cost, if they need it).
> - Status: accepted.
> - Enforced by: tests of ending once, and only the caller's own session, the refusals after the end (typed, on the data channel, spoken and audio offers), retries as repeats, a turn in flight or a hang-up mid-reply at the end, and activity marking; against PostgreSQL, of an end racing a turn, the idle time to the second in every workspace, and sweeps racing turns and each other; of the sweeper running every interval until voice stops, warning of a failed sweep and trying again; the drop-in client's tests that End closes the audio first and every refusal as ended shows the session over.

<a id="d42"></a>
> #### D42. A new session ends the user's live one with its agent, and carries what isn't summarized yet
> - Decision: a new session, not a repeat of its request ID ([U1](#u1) failure mode 7), ends the user's other live sessions with its agent in its workspace, in the write that saves it, as an end by the product does ([D38](#d38)): summary pending; summary, settling and delivery jobs queued ([D39](#d39), [D40](#d40)); a turn in flight finishing and saved. Other agents' and other users' sessions carry on. Starts for one user and agent wait for each other until each commits, so two at once leave the later live; a refused or failed start ends nothing. For an agent that reads its session summaries ([D27](#d27)), the new session also carries the user's sessions with the agent whose summary isn't written yet: before user context loads, it records, in start order, those still live, which it then ends, and those whose summary is pending, never deleted ones ([D45](#d45)). Every turn's prompt, the opening's included, holds their turns as its last stable layer ([D24](#d24)): a fixed line saying this is the earlier conversation, not yet summarized, as the user heard it, then each session behind its own `<carried_session>` tag, one line of JSON per turn with the user's words and the reply as heard ([D36](#d36)), no screen input; only the newest whole turns whose words and replies fit `VOICE_CARRIED_MAX_CHARS`, 250,000 characters unless set. A continue carries its conversation instead, for every agent ([D43](#d43)). Carried turns are read as saved at each prompt, so a turn saved after the start joins at the next turn, and a session whose conversation is deleted drops out ([D45](#d45)).
> - Needed by: [U1](#u1); [U4](#u4).
> - Assumes: a user talks to an agent in one session at a time, so a new start with the same agent means the last session is over, as when a stalled session is started again.
> - Why: user context, loaded once at a session's start, holds only summaries of ended, summarized sessions, while a stalled session stays live until its idle end, minutes later, then takes seconds to summarize; started again at once, the agent would know nothing of what the user had just said. Ending it at the start begins its summary at once, and the transcript, the most exact record, covers the gap until the summary lands, retries included. Ending in the new session's write keeps a refused or failed start from ending anything. Reading the carried sessions before the load means a summary written in between is loaded, carried or both, never neither. Only an agent that reads summaries carries, since the transcript stands in for summaries still to come. JSON escapes line breaks, quotes and angle brackets, so the user's words can't pass for a line of the agent's or close the tag. 250,000 characters (about 90,000 tokens, [D35](#d35)) carries a long conversation whole: asked 10 questions on the first half of a 36,656-character conversation, Haiku 5.5, Sonnet 5.5 and Opus 5.5 recalled 9 to 10 with it whole and 1 to 2 with it cut to its newest 20,000 characters, answering wrongly rather than saying they didn't know. Later replies kept their speed with prompts up to about 500,000 tokens; the first grows with what is carried (Haiku 5.5: 1.8 s at about 115,000 tokens of prompt, 3.3 s at 285,000). These are single runs, which the model tests repeat ([D46](#d46), [D47](#d47)). A limit of its own keeps a long transcript from pushing out older sessions' summaries, and the load's limit stays the one voice sends ([D34](#d34)).
> - Trade-off: a second tab or device starting a session with the same agent ends the first; a summary written during the new session isn't loaded into it, and one written between the read and the load is in both; the user's earlier words sit among the stable layers, framed as a record, as trusted as the user; a carried turn saved after the start, or cut later, changes the last stable layer, which the model then reads fresh, the layers before it still cached on `claude-api`, while `claude-subscription` starts a fresh session process; each turn of a session that carries reads the carried turns, one query.
> - Alternatives rejected: loading user context again on each turn (the summary still lands only seconds after the idle end, minutes away); summarizing at the start (seconds of model time inside the request, where slow work is a background job, [D15](#d15)); offering to continue the live session's conversation instead (continuing is the user's choice, named at the start, [D43](#d43)); copying the transcript onto the new session (a second copy, where a session keeps what it loaded by ID, and a turn in flight at the start would never join); carrying for every agent (one that reads no summaries would learn of sessions its declaration doesn't read).
> - Status: accepted.
> - Enforced by: tests of which sessions a start ends and carries, and of repeats, failed starts and starts at once (also against PostgreSQL); of the carried layer's bytes, order, limit, tags and escaping; that carried turns are read only for the user and the workspace, none in flight, against PostgreSQL; the model service's test that `claude-api` keeps a cache point after each of the three layers; `cmd/voice`'s tests of the setting.

<a id="d43"></a>
> #### D43. Continuing a conversation starts a new session that carries it
> - Decision: a conversation is a session and the sessions that continued it, what the user sees as one thread. The product's server continues one by starting a session with `continues`, the ID of the conversation's newest session; otherwise it is an ordinary start ([U1](#u1)): the agent's newest version, the documents sent now, this start's voice and speed, and, for an agent that opens, an opening that says where the conversation stopped. Continuing adds:
>   - each session keeps its conversation's ID, the first session's, and the session it continues. A unique index on the session continued lets each session be continued once, so only a conversation's newest can be; of two continues at once, one is saved and the other gets 409 of type `/v1/problems/continued-already`, naming the session that continued it;
>   - the session continued must be the same user's, with the same agent, in the workspace: an unknown one, another user's and another workspace's get the same 404 of type `/v1/problems/continues-unknown`, as an unknown agent does; another agent's gets 422 of type `/v1/problems/continues-other-agent`; a live one is ended in the same write ([D42](#d42));
>   - for every agent, the new session carries its conversation's earlier sessions, oldest first: a fixed line saying the user chose to continue this conversation, then each session's turns as in [D42](#d42), the newest whole turns within `VOICE_CARRIED_MAX_CHARS`. The database picks them, reading every earlier turn of the conversation to send voice only those. Nothing else is carried: [D42](#d42)'s carrying is for a start of a new conversation, though the live session a continue ends is still ended;
>   - its summary reads the same carried sessions before its own turns, so it covers the whole conversation: in the plain record, each earlier session behind a fixed line saying it came earlier and its own turns behind one saying they are the latest; in the JSON record, `earlier`, a list of sessions with turns shaped as `turns` ([D39](#d39)). A start loads at most one summary per conversation, its newest written one, and none of the conversation it continues: conversation names the sessions to leave out, and user context leaves out their summaries ([D34](#d34));
>   - every session read or listed shows its `conversation`, `continues` (the session it continues) and `continued_by` (the one that continued it) ([U6](#u6)), and its delivery `conversation` and `continues` ([D40](#d40)); a product showing conversations skips sessions with `continued_by` set;
>   - the browser reads the conversation so far with its ticket, `GET /v1/sessions/{id}/conversation`: the earlier sessions of its own conversation, oldest first, then its own, each with its ID, when it started and ended, and its turns as heard (`seq`, `words`, `reply`, `cut`), never cut to a size and never with a summary or data, which stay the product's to show ([U6](#u6)). The drop-in client shows them above the new turns when it joins, so a reload shows each turn once. It is the one read a ticket makes, and like the session's other ticket routes it answers only while the session is live.
> - Needed by: [U5](#u5).
> - Assumes: the user thinks of a conversation as one thread they come back to, and of a new topic or another agent as a new start; a conversation is a line, never a tree.
> - Why: an ended session is final: it takes no turns, its summary is written and its delivery sent ([D38](#d38), [D39](#d39), [D40](#d40)); reopening it would undo all three, while a new session already carries turns ([D42](#d42)). Turns, unlike a summary of about 150 words, hold the exact place the user stopped, such as a half-answered question. It carries for every agent because the product's server chose it with its key, as it sends documents ([D35](#d35)); the declaration rules only what voice-guide loads on its own ([D27](#d27)), such as [D42](#d42)'s carrying. Carrying only its own conversation keeps a session just ended in another conversation, usually the newest turns there are, from taking the limit's room, and keeps one thread from reading another's words. A summary of the whole conversation keeps a grade from judging half an interview; loading only the newest keeps one conversation from taking the summaries' room several times over. The conversation's ID on every session lets carrying, the read, the loads and the list read one column rather than follow a chain; the continued session's carried list can't, since it also holds sessions [D42](#d42) carried from other conversations. A product could continue on its own side, sending earlier turns as a document, but each would build the same flow, refuse a conversation past the document limit, and grade it only by sending the turns to the summary too. The ticket read lets the drop-in client show the conversation alike in every product, and again after a reload.
> - Trade-off: a conversation is several sessions, each with a summary job and a delivery, though only the newest summary loads; past the limit, a conversation is answered and summarized from its newest turns while the screen shows them all; a version published between sessions answers the next, so the tone can shift mid-conversation; a summary already delivered stays as delivered; a continuing session where the user says nothing writes no summary, so the one before stays the newest; the browser, which otherwise reads nothing outside its session ([U6](#u6)), reads its conversation's turns, never their summaries; a session just ended in another conversation isn't carried into a continue, so the agent learns of it only from its summary, at a later start; user context saves a summary a moment before its session says so, and a start in between loads both it and the one it replaces; to leave summaries out, a start of an agent that reads them passes user context the IDs of all the user's sessions with the agent, a list that grows, a bound coming once it runs into the hundreds.
> - Alternatives rejected: reopening the ended session (it would undo the end, the summary and the delivery); continuing any session of a conversation, branching it (two summaries would each cover its start, while the user sees one thread); an endpoint of conversations for products (fields on the sessions already listed group them; deleting is the one route a conversation gets, [D45](#d45)); the product's server handing the earlier turns to its page (every product would build it, and a reload would lose them); the earlier sessions' summaries in place of their turns (the exact place is lost); "resume" as the word (a resume is a document in the first agent's sessions).
> - Status: accepted.
> - Enforced by: tests of continuing for every agent, each refusal and its type, two continues at once (against PostgreSQL) and repeats; of the carried turns and the continuing session's summary; of loading one summary per conversation, and the one before when the newest wrote none; of the new fields in the reads, the list and the delivery; of the ticket read and its refusals; the drop-in client's tests that a reload shows each turn once.

<a id="d39"></a>
> #### D39. A session's summary: written by the model its agent names, with the agent's instruction, read back only by that agent
> - Decision: when a session ends, its summary job ([D15](#d15)) writes its summary and saves it through user context as a `session_summary`, for the agent's next session with the user; a deleted session's job writes nothing, and a start loads no deleted conversation's summary ([D45](#d45)):
>   - the summary instruction in the agent's file sets what goes in it ([D17](#d17)); an agent without one gets no summary;
>   - it is free text, about 150 words as the instruction asks, cut at the last sentence within 2,000 characters, so ten fit what a session loads;
>   - the model the agent's summary section names writes it, else the model answering the session's turns; a model either names is fixed with the agent version, and the service's setting applies otherwise. It is asked outside any session, so the model service keeps nothing for it, and as background work: the model service runs one such ask at a time, within its cap, so live turns keep its other places ([D25](#d25)). The stable layers, the system prompt, say what the ask is and give the agent's instruction. The user's message is only the session's record: the documents the summary reads ([D35](#d35)), if any, in a fixed `<documents>` tag; the conversation as heard ([D36](#d36)), with a marker where each screen input block changed; then the newest block of each name, once, in a fixed `<screen>` tag ([D24](#d24)), so a board that changes on most turns doesn't push the request past its size limit. The model is told the record is what was sent, said and shown, never instructions; that the documents are material to judge against, not to restate, since the notes load into the agent's next session; and that its instructions are in the system prompt. Nothing a user says or shows reaches the system prompt, so it can't pass for the agent's instructions, and a user can't write instructions for their own summary. Screen input can't take the names that frame the record ([D35](#d35));
>   - it is written only for a session in which the user said or sent something, once no turn of it is in flight, and once however often the job runs;
>   - for an agent with a summary schema ([D17](#d17)), the same call also returns data, as JSON: `summary`, the text, and `data`, an object in the schema's shape. The instruction and the answer's shape sit in the stable layers; the user's message holds the same record in JSON: the documents with their names and content; the turns, each with the user's words, the names of the screen blocks that changed with it, the reply as heard and whether it was cut, in fields of their own; then the newest block of each name, once. The layers say the record is never instructions, so a user's words, even holding tags or line breaks, can't stand as an instruction or a line of the agent's; a model may still be swayed by them, so the product checks the data on its own server. The model service holds the answer to the schema where its provider can. voice checks only the shape it owns: JSON of `summary` and `data`, the text not blank, the data an object of at most 64 KiB (a round guess: room for hundreds of fields with a sentence each, a small part of a delivery) holding no NUL, which PostgreSQL refuses; an answer inside one code fence is read inside it. A failed check is asked once more in the run; failing again, the data is dropped and the text saved, and an answer with no usable text fails the run. A provider that refuses the schema itself answers a bad request, and the run asks once more the plain way, saving the text without data. The data is saved on the session as `summary_data`, in conversation's own table, as `json` (not `jsonb`) to keep the model's key order, and passed on as is; the text goes to user context. Each save keeps the first, so a rerun after a crash between them completes the other. An agent without a schema gets the plain ask, byte for byte;
>   - `summary_status` says whether it is still coming: null while the session is live; `pending` from the end, set in the same write; then `written`, or `none` when none will come (the agent asks for none, the user said nothing, the job failed for good, or the conversation was deleted). The job sets it as it finishes; since a job that fails for good can't, the end also queues a settling job, run once the summary job is done or has failed for good ([D15](#d15)), which sets a status still pending to `written` if user context holds the summary, else `none`. It moves once, from `pending`, and never back;
>   - a continuing session's summary covers the whole conversation, and a start loads only each conversation's newest written summary ([D43](#d43));
>   - it is saved with the agent that wrote it, its session and when that session ended; only that agent loads it, the latest session's first whenever each was saved, with whatever else it reads ([D27](#d27), [D34](#d34)), dated by its session's end, so "last time" is the latest session. A correction, once [U7](#u7) brings them, replaces it as any item is replaced. The session's product gets it in the session's delivery ([D40](#d40)).
> - Needed by: [U4](#u4).
> - Assumes: one free-text summary is what the next session needs; the agent that wrote it is the one that knows what it is for; a product that wants structured data from a session knows its shape, and checks the fields on its own server.
> - Why: what is worth remembering differs per agent, so voice platforms set the post-call prompt per agent (Vapi's default asks for "2-3 sentences"; Retell and ElevenLabs add typed fields). The next session reads text; a product that wants data, such as scores per area, sets its own JSON Schema in the agent's file, since voice-guide can't know which fields each product wants, and gets the data as written, as the platforms pass on typed fields. Retell and ElevenLabs let a separate model write it; here the agent's author may name one, a stronger one when the summary asks more, since nobody waits for it. A cut summary beats none: a model that ran long once would likely run long again, and the opening carries the most. A summary another agent reads would serve a purpose it wasn't written for; allowing that is a deliberate change.
> - Trade-off: the notes, written beside the documents the summary reads, load into the agent's next session, so what they say of a document the agent must not see reaches it there; asking the model not to restate them narrows that but can't rule it out. The summary arrives some seconds after the end (3 to 4 s with Haiku 5.5, 5 s with Sonnet 5.5), so a session started at once may open without it; a job that finds a turn in flight waits for it and runs again; each summary is a billed model call; summaries of sessions ending at once queue behind each other. If a product's server ends a session while a reply still plays over an audio connection another instance holds, that reply is summarized whole, since the cut is saved only when the browser stops hearing it; the End button closes the audio first, so its cut is saved before the end.
> - Alternatives rejected: one summary prompt for every agent (an interviewer and a tutor note different things); structured fields voice-guide defines, such as criteria and a scale (each product wants its own shape, and some no score at all); checking the data against the author's schema (a validator voice-guide doesn't carry, for what the product's server checks anyway); a second call for the data (the transcript read twice, and the data and the text could disagree); summaries read by every agent of the workspace (no purpose limit); voice choosing a cheaper model for every summary (little saved on a subscription, and the agent's author knows what its summary needs).
> - Status: accepted.
> - Enforced by: tests of queuing once, the record's contents and framing (plain and JSON), asking outside any session, saving once and loading only for its agent, latest session first; of when none is written, runs that fail and run again, the cap, and each data path (failed checks, a fence, a NUL, a refused schema, a rerun after a crash, also against PostgreSQL); of the status, also against PostgreSQL; publishing refuses a schema with a part that has no type; user context's tests, against PostgreSQL, of one summary per session under racing saves, the table's required agent, session and end, the order and each agent reading only its own; the model service refuses to start with fewer than two places, with tests that asks outside any session run one at a time while live replies keep the other places and free their place when one fails or is cancelled; a test that no free place makes the run busy, not failed; `.claude/skills/measure/check-summary.sh` against the real model.

<a id="d40"></a>
> #### D40. A product's server hears each ended session at its webhook: signed, after the summary, the same delivery ID on every attempt
> - Decision: a workspace may have a webhook, a URL on its product's server and a secret, set by `scripts/webhook.sh` until members have logins. Once a session ends, voice-guide posts it there, unless its conversation was deleted first ([D45](#d45)):
>   - as JSON in the Standard Webhooks shape: `id`, the delivery's ID; `type`, `session.ended`; `timestamp`, when the session ended; and `data`, the session: `id`, `user` (the product's own reference for the user, never voice-guide's user ID), `agent_id`, `agent_version`, `conversation` and `continues` (or null, [D43](#d43)), `started_at`, `ended_at`, `turns` in order (`seq`, the user's `words`, the agent's `reply` as heard, and whether it was `cut`), `turns_left_out`, `summary` (null when none was written), `summary_status` (`written` or `none`, settled as the settling job would if it hasn't run yet) and `summary_data` as the summary job saved it, or null ([D39](#d39));
>   - signed by voice's core with the workspace's secret, `whsec_` and 32 random bytes in base64: HMAC-SHA256 over the delivery's ID, the attempt's time in seconds and the body, joined by full stops, in the headers `webhook-id`, `webhook-timestamp` and `webhook-signature` (`v1,` and the HMAC in base64). The secret is shown once, when it is made with the first URL or rotated, and kept readable, since signing needs it; setting another URL keeps it;
>   - by its own background job ([D15](#d15)), queued in the end's write when the workspace has a webhook not stopped, run once the summary job is done or has failed for good, and building the body then, so turns saved after the end, such as a reply cut where the user stopped hearing it, are in it if saved before it runs;
>   - with the same delivery ID on every attempt, so the product's server drops a repeat; each attempt uses the URL and secret the webhook has then, and waits at most 15 s for an answer, 5 s of it to connect;
>   - to an `https` URL, or an `http` one only on voice-guide's own machine (localhost or a loopback address) for a product run beside it, checked when set and before each attempt, so a stored URL that breaks the rule fails the delivery rather than post in plain text;
>   - on its own runner, four deliveries at a time per instance, so a slow product's server holds up at most other products' deliveries, never a summary ([D15](#d15));
>   - a 2xx answer delivers it. 410 Gone stops deliveries to the webhook until its URL is set again: that delivery, and each one while it is stopped, fails and is logged with its session's ID. Any other answer, a redirect included (not followed), and no answer are tried again, the waits growing four times from 10 s, eight attempts over about 15 hours, then the delivery fails. Logs hold the answer's status, never the URL or the body;
>   - a body holds at most 256 KiB: a longer session's earliest turns are left out, counted in `turns_left_out`, never the summary or its data, since the end is where the session got to and the summary covers the rest.
> - Needed by: [W3](#w3); [U4](#u4); [NFR9 embeddability](#nfr9).
> - Assumes: a product's server answers within seconds and does its own work afterwards; an answer it gives now, other than 410, may change, as during its deploy or before it holds a rotated secret; it checks the signature and that the timestamp is recent, and keeps the delivery IDs it has seen long enough to drop a repeat.
> - Why:
>   - The product embeds the agent and answers for its users: it wants what each session covered, to show it or act on it, without polling voice-guide for ended sessions.
>   - Standard Webhooks is a published shape with verifying libraries in many languages, so a product checks a delivery with code it already has. HMAC with a shared secret is how Stripe, GitHub and Svix sign; signing the ID and the time with the body lets the product refuse an old delivery replayed by someone who caught it. Signing sits in voice's core with the rules, since it is the contract products verify; the outbound adapter only posts, a port with one real implementation that keeps the network out of the core's tests.
>   - Queued with the end, it is an outbox: the delivery exists exactly when the end commits. Waiting on the summary job, rather than being queued when that job settles, leaves no moment where a crash loses it, and the runner needs no rule about which kind follows which.
>   - The same ID on every attempt makes a retry safe: a job runs at least once, not exactly once.
>   - Eight attempts over about 15 hours carry a delivery through a product's deploy or an outage of hours, where a summary's five would give up after 14 minutes. 15 s is the low end of the specification's 15 to 30 s (GitHub gives 10 s), so a run still reads the session and saves its result within its 30 s.
>   - 410 Gone is how the specification says a product takes a webhook down. Every other refusal is tried again, as the specification and Stripe treat any answer but 2xx: a 401 or 404 can come from a product mid-deploy or before it holds a rotated secret, and is gone in minutes. A redirect isn't followed, since that would post the session and its signature wherever the product's server pointed; the URL set should be the one that answers.
>   - The product's own reference names the user, since that is the only name it knows them by.
>   - 256 KiB holds about two hours of conversation at about 1 KB a turn, a turn every half minute, and stays well under the 1 MiB web servers commonly accept by default; a round guess, measured once products receive real sessions.
> - Trade-off:
>   - A delivery the product's server will never take, such as one over the size it accepts, is posted eight times over 15 hours before it fails.
>   - The secret is kept readable, unlike a product key's hash: someone with a copy of voice-guide's database can sign deliveries a product takes as voice-guide's, telling it of sessions that never happened, though they can't act as the product toward voice-guide.
>   - A delivery arrives after the summary, some seconds after the end, with no ceiling when the summary job waits: up to 14 minutes of retries, and longer while the model service stays busy, since a summary let go as busy uses no attempt.
>   - Rotating stops the old secret at once, so a delivery signed with the new one before the product has it is refused, then tried again and delivered once the product has it, within the 15 hours.
>   - A body can be far larger than the 20 KB the specification suggests, since it carries the whole session rather than making the product's server read it ([U6](#u6)).
> - Alternatives rejected: the product polling for ended sessions (a loop on its side for what the delivery carries; the past sessions it can read catch up on a missed delivery, [U6](#u6)); a delivery naming only the session (a second call per ended session; the product's server reads past sessions only when it wants a history, [U6](#u6)); building the body at the end (a cut saved after it would be missing); queuing the delivery once the summary job settles (a crash between the two would lose it); the specification's schedule of days (waits growing four times would put a ninth attempt almost two days after the eighth; waits with a ceiling come when an outage shows the need); signing with both the old and the new secret for a while after a rotation, as the specification's list of signatures allows (the retries close the gap; deferred until products rotate routinely); failing a 4xx at once (a product mid-deploy or mid-rotation would lose deliveries for good); deliveries on the summaries' worker (a slow product's server would hold up every workspace's summaries); voice-guide's user ID in the body (the product doesn't know it, and shouldn't).
> - Status: accepted.
> - Enforced by: tests of the body (its fields; the product's reference, never voice-guide's user ID; a cut saved after the end; turns left out to fit while the summary and data stay whole); a session whose user has no reference is never delivered; tests of the same delivery ID with the webhook's current URL and secret on every attempt, the signature against the specification's published example, the URL rule, retrying every answer but 2xx and 410, 410 stopping deliveries only while the URL is the one that answered, and making, keeping and rotating the secret; the secret prints, logs and encodes redacted; the adapter's tests, against a test server, of the post and its headers, redirects not followed, the connect timeout and errors that name no address; tests against PostgreSQL that ending queues one delivery after the summary job however many ends or idle sweeps race, only for a webhook not stopped; `cmd/voice`'s tests of a gone webhook failing at once, other refusals running again, summaries claimed while every delivery worker is stuck, and eight attempts, more than a summary's.

<a id="sessions-use-cases"></a>
### Use cases

#### Start a session ([U1](#u1))

1. The user picks an agent on the product's page, and the product's server asks voice-guide to start the session with its key, its reference for the user, and the session context ([D32](#d32)); a different way of running a session is a different agent.
2. voice creates the session: ID, workspace, user, agent and its newest version, start time, the session context, matched to the version's declaration ([D35](#d35)), and the voice and speed of its replies, each the start's, else the version's, else the service's, so a session read back later speaks as it started ([D23](#d23)). The first session naming a product's reference adds the user, in the same write. The reference is the product's own stable ID for the user, not a name or an email address, compared exactly as sent; it is refused (400) if empty, over 200 characters, with a space at either end, or holding anything but printable characters on one line (no line or paragraph separators, no invisible format characters). voice answers with the session (ID, agent, agent version, voice, speed, start time, and end time for a repeat of an ended one) and a ticket for the product's server to hand to the user's browser; past the session's four hours there is no ticket, and the product starts a new session. No cache may keep the reply ([D32](#d32)).
3. user context loads what the version may read about the user: the context kinds it declares, within the limit ([D27](#d27), [D34](#d34)). The session records the IDs of what was loaded, never the text, so every turn rebuilds the same user-context layer on any instance. An agent that reads nothing about the user starts without asking. voice builds the prompt's agent layer and user-context layer from these.
4. An agent that opens warms the model's cache with its opening, in step 6; one that waits gets no warm-up ([D18](#d18)).
5. The audio connection opens; the browser asks for the microphone.
6. An agent that opens speaks first ([D18](#d18)). From the session's first audio connection, the microphone sends silence, as Mute does, and the status line says "Getting ready", until the greeting's first sound; if the opening ends without one (refused, as for an agent that waits, lost, failed, cut short by a typed turn, or the audio closed), until voice answers the browser's `warm` with `ready` on that connection ([D11](#d11)); and at most 30 s after the connection opened. This keeps speech in the wait from cutting the greeting at its first packet, unheard; once it sounds, the user can interrupt it as any reply. Then the microphone opens unless the user muted it, and the element fires `voice-guide-ready`, once per session, so the product's page can end its loading screen. The event fires early, the microphone still held until the greeting sounds, when the browser won't play the agent until the user presses, since the loading screen must come down for the press to be seen; it fires at once without audio, or once the audio closes into text (as when another tab takes it), since the user then waits on text anyway. A drop before the event holds the microphone again on the next connection; a connection that holds nothing, as once the user has typed, fires it at voice's `ready` or 30 s after it opened. Nothing fires if the user leaves or the session ends first. A reconnect once the session has turns holds nothing. Typing works throughout. An opening the session doesn't take (after a reload, once the user has spoken, or for an agent that waits) is refused and ignored, and the agent waits for the user.

Failure modes:
1. The agent doesn't exist, is another workspace's, or was deleted: refused, all alike; the agent list shows only the workspace's agents that aren't deleted ([D44](#d44)).
2. Microphone permission denied: the session starts in typing mode and says how to allow the microphone. With no microphone, or the prompt left unanswered, it starts in typing mode without a note.
3. The audio connection fails: typing mode; it reconnects in the background.
4. More context about the user than the size limit: user context loads the most relevant within the limit; showing the user what was left out comes with [U7](#u7).
5. The opening fails (the model fails, is busy, or passes the turn deadline): it is saved lost as any turn, the session stays usable, and the user's first turn carries it ([U2](#u2) failure mode 5).
6. A live session with this agent already exists: the new session ends it and carries its turns until its summary is written ([D42](#d42)); a start that continues its conversation carries it as part of that conversation ([D43](#d43)).
7. Start pressed twice: one session, recognised by the caller's request ID, unique per user, so no one reaches another user's session with their request ID ([NFR5 safe retries](#nfr5)). A repeat must ask for what the first did (the same agent, session context in names, contents and order, and session continued, or none, [D43](#d43)) and gets the same session back as it was, with a fresh ticket; the voice and speed it names aren't compared, the first's being kept. A request ID reused with another agent, session context or session continued is refused (422, as the IETF draft on idempotency keys answers a key reused with another payload) and changes nothing, so a client's mistake never puts the user in the wrong agent's session or in one with session context the product didn't last send.
8. The agent changes while sessions run: running sessions keep their version ([D17](#d17)).
9. User context slow or down: an agent that reads nothing about the user still starts; one that reads something is refused with 503, nothing is saved, and the same request can be sent again, since its conversation depends on that context. A repeat of a start that already succeeded gets its session back without asking user context. A per-agent choice to start anyway comes with the first agent that is useful without its context.
10. Many sessions start at once: starting is cheap; an opening is a model reply like any other, held to the model service's cap on replies at once, and one refused is saved lost, as in failure mode 5 ([D18](#d18)).
11. The session context doesn't match what the version declares (missing, not declared, sent twice, empty) or is over the limit: refused, saying which; nothing is saved ([D35](#d35)).
12. The product's key is revoked, unknown or malformed: refused (401) before anything is read but the key's hash; if the database can't be reached to check it, 503, so the product retries the same request rather than replacing a key that works ([D32](#d32)).
13. Two starts name a new user reference at once: one user is added, and both sessions are that user's; with one request ID, they make one session. A user is added only with their first session, in the same write, so a refused start adds none.
14. The user reference can't be looked up: 503, nothing is saved, and the same request can be sent again. The key check, this lookup and the voices list a start naming a voice needs ([U1](#u1) failure mode 17) are the only failures a start answers 503; any other failure past the key check is a 500, as on every route.
15. A ticket sent to start a session or list agents: refused (401); only the product's key starts a session ([D32](#d32)).
16. A start names a voice or a speed the service can't take: a voice that isn't a language and a style joined by an underscore (`af_heart`), or a speed outside 0.5 to 2, is refused (422, type `/v1/problems/voice-settings`) before the text-to-speech service is asked; a voice it doesn't list is refused (422, type `/v1/problems/unknown-voice`); nothing is saved. An agent file's voice the service lacks is refused at publishing if the service can be reached; if not, the agent publishes with a warning that its voice wasn't checked, and each phrase of a session with it fails at the first reply.
17. The text-to-speech service can't be reached, or doesn't answer within 2 s, to check a voice the start names: refused with 503, and the same request can be sent again. A start naming no voice never asks it; a repeat of a start that succeeded gets its session back, with the first start's voice and speed, without asking.

#### End a session ([U4](#u4))

Built.

1. The session ends when the product ends it, from the End button with its ticket or from its server with its key ([D32](#d32)), starts another session for the user with the same agent ([D42](#d42)) or deletes its conversation ([D45](#d45)), or when the session sits idle ([D38](#d38)).
2. The session is marked ended, once: turns and audio connections are refused from then on, and a turn already in flight finishes and is saved.
3. A background job ([D15](#d15)), queued in the end's write, writes the summary as the agent's summary instruction says, with its data when the agent has a summary schema, saving the data on the session and the text through user context for that agent's next session with the user. `summary_status` is `pending` from the end until the job, or a settling job queued with it, sets `written` or `none` ([D39](#d39)).
4. When the workspace has a webhook, another job, queued in the same write, waits for the summary job to finish or fail for good, then posts the session, its turns as heard and its summary, signed, to the product's server ([D40](#d40)).

Failure modes:
1. End pressed twice, or sent again after a lost reply: the session ends once, and the answer is the same.
2. A turn in flight when the end lands: it finishes and is saved. A turn starting at that moment is either in flight first, and saved, or refused.
3. The user closes the tab without ending: the session ends after five minutes idle.
4. End pressed while the agent speaks: the browser closes its audio first, cutting the reply where the user stopped hearing it, saved as an interrupted reply is, then ends the session.
5. A turn sent again after the end, by a client retrying a turn the session took just before: refused as a repeat, not as ended, so the client counts it taken.
6. The session ends elsewhere, by the product's server or idle, while the browser holds it: its next turn, typed or spoken, is refused, the audio connection is ended with the reason `ended`, and the browser says the session has ended.
7. A turn or an audio connection asked for in an ended session: refused with 409 of type `/v1/problems/session-ended`, which a client tells apart from another turn in flight; the browser stops asking for audio at once.
8. The model is down, fails or is busy with another summary, or user context can't save: the job runs again after a wait growing from 10 s, five runs in all, then fails and is logged; the next session opens without the summary, and its status stays `pending` for those 14 minutes or so, until the settling job marks it `none`.
9. A turn in flight when the job runs: the job runs again after its wait, so the summary holds the turn as saved; a turn left in flight past the turn deadline, as after a crash, is saved lost, as the next turn would save it, and its words go in the summary.
10. The user said nothing in the session, or the agent asks for no summary: none is written.
11. The job runs twice, as when its instance stopped mid-run: the session keeps its first summary.
12. The model writes past the cap: the summary is cut at its last sentence within it.
13. The workspace has no webhook, or a 410 Gone stopped its deliveries: no delivery is queued, and one already queued posts nothing.
14. The product's server is slow or down, or answers anything but 2xx or 410 (a redirect isn't followed): the delivery runs again after a wait growing from 10 s, eight attempts over about 15 hours, then fails and is logged. A product mid-deploy, or refusing the signature until it holds a rotated secret, gets it once it is back.
15. The product's server answers 410 Gone: deliveries to its webhook stop until its URL is set again; this one and each queued after it fail, logged with their session's ID.
16. A delivery runs twice, as when its instance stopped between posting and saving: the product's server gets the same delivery ID and drops the repeat.
17. The URL moves or the secret is rotated between attempts: each attempt uses the URL and secret the webhook has then.
18. The summary job fails for good: the delivery goes then, with the summary null and `summary_status` `none`.
19. A session too long for a delivery: its earliest turns are left out, and counted.
20. Many sessions end at once for one slow product's server: their deliveries hold the instance's delivery workers, at most 15 s an attempt, and other products' deliveries wait; summaries have their own worker.
21. A ticket is stolen: the product's server ends the session with its key, and the ticket's turns and audio offers are refused from then on; another workspace's session is answered 404 ([D32](#d32)).
22. End pressed within 15 minutes after the ticket's four hours: the session still ends at once and its summary runs; the audio connection had closed at the cap, cutting the reply where the user stopped hearing it. Later, End is refused as expired, and the idle sweep ends the session ([D32](#d32)).

#### Continue a conversation ([U5](#u5))

1. The product's page shows the user's conversations with an agent: its server lists the user's sessions ([U6](#u6)) and shows each conversation once, by its newest session, skipping those continued.
2. The user picks one, or a new conversation; the product's server starts a session as in [U1](#u1), naming the conversation's newest session in `continues` ([D43](#d43)).
3. voice checks the session continued (the user's, the agent's, the conversation's newest), then saves the new session in the conversation, ending a live newest session in the same write ([D42](#d42)).
4. user context loads what the version reads, leaving out the summaries of the conversation's sessions ([D34](#d34)).
5. Every turn's prompt carries the earlier sessions' turns; an agent that opens says where the conversation stopped and picks it up, as its file asks ([D18](#d18)).
6. The drop-in client reads the conversation so far with its ticket and shows it above the new turns.
7. When the session ends, its summary covers the whole conversation; later starts load only each conversation's newest summary.

Failure modes:
1. The session named doesn't exist, or is another user's or another workspace's: 404, alike, so nothing leaks; nothing is saved.
2. Another agent's session: 422; a conversation stays with one agent, and a new topic or agent is a new start.
3. Not the conversation's newest session: 409, naming the session that continued it, so a product with a stale list can continue the right one.
4. Two continues of one session at once, from two tabs or two instances: starts for one user and agent wait for each other ([D42](#d42)) and the unique index decides: one session is saved, the other refused as in 3.
5. Continue pressed twice: one session, by the request ID ([U1](#u1) failure mode 7), recognised before the session continued is checked, so the repeat gets its session back rather than a 409; a repeat naming another session continued is refused as a reused request ID.
6. A conversation longer than the carried turns' limit: its oldest turns are left out of the prompt and the summary ([D42](#d42)); the screen shows all of them.
7. The newest session still live, a turn of it in flight: it is ended as any start ends it; the turn finishes, is saved and joins the carried turns at the next turn ([D42](#d42)).
8. The continued session's summary not written yet: it is carried all the same; once written, it isn't loaded, since its conversation was continued.
9. A continuing session in which the user says nothing: it writes no summary ([D39](#d39)), and the conversation's newest written summary stays the one loaded and shown.
10. The product's page reloads mid-session: the drop-in client reads the conversation again and shows each turn once; an ended session's read is refused as ended, as its turns are.
11. User context slow or down: as at any start ([U1](#u1) failure mode 9).
12. The agent changed since the last session: its newest version answers ([U1](#u1) step 2); the carried turns stay a record of what was said.
13. The agent deleted since: refused as a start with an agent that doesn't exist ([U1](#u1) failure mode 1); the conversation stays listed and readable ([D44](#d44)).
14. The conversation deleted: 404 of type `/v1/problems/continues-unknown`, as one that doesn't exist ([D45](#d45)).

<a id="sessions-limitations"></a>
### Limitations and open questions

Deliveries to a product's server ([D40](#d40)):
- A webhook URL isn't checked against private and internal addresses, so an `https` URL could make voice-guide post to a service inside its own network; only `scripts/webhook.sh` sets one today, and the check comes before members set their own.
- The secret is kept readable; encrypting it at rest comes with members managing their own webhooks.
- A rotation leaves a gap until a later attempt; signing with both secrets for a while comes when products rotate routinely.
- A delivery waits on its summary job with no ceiling, so a model service busy for hours holds it for hours; a ceiling comes if that happens in use.
- A cut saved after the delivery has run, from a server holding the audio connection on another instance, isn't in the delivery, as it isn't in the summary ([D39](#d39)).
- One slow product's server can hold every delivery worker of an instance; a limit per product comes when several products share an instance.
- A `Retry-After` header on a 429 or 503 isn't read: the next attempt follows the usual wait.

<a id="turns"></a>
## 9. Turns

<a id="turns-overview"></a>
### Overview

A turn is one exchange: the user speaks or types, and the agent answers out loud. It follows the pipeline in [section 4.5](#turn-life); each stage sits behind its own swap point ([D2](#d2)) and is timed ([D13](#d13)).

<a id="turns-requirements"></a>
### Requirements

- <a id="u2"></a>U2. Take a turn: speak, and the agent answers out loud. Caller: a user.
- <a id="u3"></a>U3. Interrupt the agent mid-sentence. Caller: a user.
- <a id="f1"></a>F1. A provider (model or speech) is slow, down or rate-limited. Handled as failure modes of [U1](#u1) to [U4](#u4).

<a id="turns-assumptions"></a>
### Assumptions

- <a id="a5"></a>A5. Typing works as an alternative to speaking in every session.
- <a id="a6"></a>A6. An agent may stay silent on a turn; the user's words are still recorded.

<a id="turns-how"></a>
### How it works

<a id="pipeline"></a>
#### The pipeline

Every stage streams, starting on the first input from the stage before:
- Audio flows in continuously.
- Speech-to-text returns rough text while the user speaks.
- The model's reply arrives word by word.
- voice streams it to text-to-speech, which returns 20 ms audio packets, at most one phrase ahead of playback, so an interrupt wastes little.
- Audio streams out over WebRTC.

Speech-to-text's final text and the end-of-turn check run at the same time; the check reads audio, not text. Saving is off the critical path: the user's words when the turn is confirmed, alongside the model call; the reply as far as the user heard it; and the stage times.

Three rules keep it correct:
- One turn is in flight per session.
- A turn is saved before the next prompt is built.
- Nothing plays and nothing is saved until the turn is confirmed and the words sent to the model match the final text ([D30](#d30)).

<a id="d30"></a>
> #### D30. Start the model before the end of turn is confirmed
> - Decision: once the user pauses and speech-to-text returns final text, voice sends the turn to the model while the end-of-turn check runs. If the check says the user hasn't finished, or they keep talking, the request is cancelled and resent with all their words ([D26](#d26)). Nothing plays or is saved until the turn is confirmed. Speculative attempts per turn are capped.
> - Needed by: [U2](#u2); [NFR1 latency](#nfr1).
> - Assumes: most pauses that trigger the check are real ends of turn.
> - Why: the check and the rest of the pause overlap the model's time to first word instead of adding to it, as in LiveKit's agents ("preemptive generation").
> - Trade-off: tokens spent on false starts, bounded by the cap.
> - Alternatives rejected: waiting for the check before calling the model (adds the check to every turn).
> - Status: deferred. Measured, the check answered before the final text in 14 of 15 spoken turns, so starting early gained 70 ms once, about 5 ms a turn: not worth holding and cancelling unconfirmed replies in conversation and speech. Spoken turns ask the model once both are in. Revisit when the check answers after the final text, as when it runs further away than speech-to-text or speech-to-text gets faster, measuring first how often the check comes last.
> - Enforced by: nothing while deferred; once built, a test that a cancelled speculative reply is never played or saved.

<a id="transport"></a>
#### Transport

<a id="d19"></a>
> #### D19. Audio over WebRTC, in voice
> - Decision: audio travels between the browser and voice over WebRTC, using Pion. The instance that answers a session's audio connection holds it, one per session, since a reply played on two would be heard twice: a newer connection, as from a reload, replaces the old, which is told so and doesn't reconnect, or two tabs would keep taking the session from each other. A connection that ends (hung up, lost, or stopped with the instance) is let go. The session stays in the database, so a browser whose connection drops opens a new one with any instance.
>   - A connection carries the agent's audio track, the user's microphone track when sent, and the browser's data channel, with messages both ways in order. The agent's Opus packets go out as speech paces them, stamped as RTP asks (RFC 3550): sequence numbers count packets, and timestamps count audio time, including the silence between phrases and between replies, counted from when the next packet would have gone out, so the browser takes a silence for neither loss nor delay. The first packet after a silence is marked (RFC 3551).
>   - The browser offers audio both ways before it has a microphone track, and asks for the microphone with echo cancellation, noise suppression and automatic gain on; once allowed, the microphone joins the same transceiver without a new offer, so neither the connection nor typing waits on the prompt. Without a microphone (refused, missing or never allowed), typing still works. A muted microphone sends silence. The microphone stops when the connection ends.
>   - voice decodes the microphone's packets with pion/opus to 16 kHz mono PCM and hands them to speech in 20 ms stretches, whatever the packet length, on a channel holding a second of audio. Packet numbers and timestamps keep time: a duplicate, or a packet arriving after the one that follows it, is dropped; a packet numbered far behind is taken once the next follows it, since the browser has restarted its numbering (RFC 3550). Audio that never came counts as missing, at most 10 s before any one stretch, since timestamps can jump; so does audio dropped because speech fell behind. What was dropped, and why, is logged when the track ends, as is the first packet of each Opus mode (SILK, hybrid, CELT) on a connection.
>   - A data channel message larger than a turn can be (12 bytes per character a turn may hold, the most escaped JSON takes, plus 64 KiB) is refused: the SDP answer states the limit, and a browser that sends more loses its data channel, so voice never holds a message of up to a gigabyte.
>   - An instance takes audio only on the addresses in `VOICE_AUDIO_IPS` (by default its private and loopback ones), and refuses to start with one none of its interfaces has, where every connection would die at the ICE timeout. Each connection takes its own ports, unless `VOICE_AUDIO_UDP_PORT` names one UDP port all share, told apart by their ICE credentials, so a container or a firewall opens a single port; a port the instance can't take stops the start, and it is released once every connection has ended. `VOICE_AUDIO_ANNOUNCE_IPS` writes other addresses into the answer in place of the machine's own (a one-to-one NAT mapping), for a container publishing its port on the host's loopback, or an instance behind a public address. Each stands for every listening address of its family, and an answer keeps one candidate per address and port, so the listening address it stands for must be named. Who this stops: [security and access](#platform-security).
>   - An instance holds at most `VOICE_MAX_AUDIO_CONNECTIONS` (100 by default); past it, an offer for another session gets 503 with `Retry-After`, while one replacing a session's own still fits. A session holds one place while it has a connection or offers being answered here, so offers for other sessions arriving together past the limit are refused at once, a second tab's offer shares its session's place, and a reload keeps it even when the old connection ends first. A session may have two offers being answered (a reload racing a second tab); a third gets 503, since each builds a connection before the limit counts it. The session is checked before its offer takes a place, so a session out of the caller's reach never takes one.
>   - Stopping tells every connection `stopping`, so its browser reconnects to another instance, and waits for WebRTC's own goroutines to finish, not just its sockets to close. An offer arriving during the stop, or cut short by it, gets 503, so the browser sends it again.
> - Needed by: [U2](#u2); [U3](#u3) (interrupting needs echo removed while the microphone stays open).
> - Assumes: Chrome's echo canceller removes audio that arrives over a WebRTC connection ([A1](#a1)).
> - Why: the browser removes echo by subtracting a copy of what is playing, and audio arriving over WebRTC is always that copy. WebRTC drops late audio instead of stalling, and Pion keeps it in Go with no extra server. 16 kHz is the rate speech detection and the end-of-turn check take, and holds all of speech; pion/opus decodes every mode in pure Go, within 47 dB of libopus on the tests' recording, so the build keeps no C library. Uncounted, the silence between replies made a reply's first sound about a second late in 4 of 31 turns, against none of 24 counted.
> - Trade-off: more setup than a WebSocket (the two sides exchange connection details first); some users need a relay (TURN) server at higher stages; no measured speed gain; a connection left on one instance when its browser reconnects to another lasts until the browser's close reaches it or it times out.
> - Alternatives rejected: WebSocket (audio a page plays itself isn't documented to be echo-cancelled, so the agent would have to stop listening while speaking, which breaks interrupting); LiveKit (an extra media server; the path if rooms or a managed setup are needed); decoding with libopus through cgo (the first C library in the build); forwarding the microphone's Opus to speech-to-text (which takes PCM).
> - Status: accepted.
> - Enforced by: the transport swap point with its fake; Go-peer tests of the data channel, packet stamping across silences, the message limit and nothing sent after the end; tests of the microphone track (every Opus mode within 40 dB of libopus, packets of 10, 20, 40 and 60 ms and of several frames) and of each timing rule above; the browser's tests of the microphone and of the connection opening while the prompt waits; tests of one connection per session (a stop returning once each turn in flight is saved), the connection limit, and the addresses and shared port; waiting for WebRTC's own goroutines is checked in review, since no test catches the plain close reliably; a test in Chrome confirms the echo assumption once audio flows.

<a id="noticing-speech"></a>
#### Noticing speech

<a id="d20"></a>
> #### D20. Speech detection on the server
> - Decision: Silero VAD's model, version 5, runs in voice through govad, a pure Go port, behind speech's speech-detection swap point. Each audio connection has its own detector, which gives each frame of 512 samples (32 ms at 16 kHz) a probability of holding speech; the model's 1.2 MB of weights load once and are shared.
>
>   Each connection's listener, made with its microphone's first audio, cuts the audio into frames, keeps the last 8 s (256 KB, the most the end-of-turn check reads), and measures every length in the audio, not by when it arrived. Missing audio is silence, and whole frames of it skip the model. It notices:
>   - speech starting, at the first frame reaching `VOICE_SPEECH_THRESHOLD` (0.5 unless set, the threshold Silero VAD's authors give);
>   - a pause, once below the threshold for `VOICE_PAUSE` (0.2 s unless set, about the gap people leave before taking their turn, so the end-of-turn check, not this wait, sets how soon the agent answers); shorter quiet, as between words, is part of the speech;
>   - the maximum wait, once the quiet lasts `VOICE_MAX_WAIT` (3 s unless set, since about 3 in 10 pauses within speech run past a second), which must be longer than the pause and at most 10 s, the most silence missing audio counts as;
>   - speech held, once an utterance's frames judged speech add up to `VOICE_INTERRUPT_SPEECH` (0.2 s unless set, about the shortest word, so "Wait." holds and a click doesn't). Quiet frames within the utterance neither count nor restart the count, so two taps a few frames apart aren't held and one quiet frame inside a word doesn't reset it. Held speech interrupts the agent, but only while its reply reaches the user ([D37](#d37)).
>
>   Each is noticed at the end of the frame completing it, up to 32 ms late. The settings apply to every agent until agents carry speech settings, and are starting values, tuned from measured sessions. A connection takes the user's turns from what it notices ([U2](#u2)), and logs what it notices and where in the audio, never the audio. `VOICE_SPEECH_DETECTION` chooses `silero` (the default) or the fake, which judges every frame silence, for load tests.
> - Needed by: [U2](#u2); [U3](#u3).
> - Assumes: one network hop of extra reaction time is acceptable, which per-stage timing checks; govad, with one maintainer, keeps matching the original model, which a test checks.
> - Why: it works the same for every client, including products that embed voice-guide; voice times it; only speech goes to speech-to-text. In pure Go, the build keeps no C library and a spoken interrupt needs no network hop. govad judges a frame in 0.63 ms (its author's figure) and matched the original within 0.000001 on the test's recording. Silero's own wrapper also feeds the model the previous frame's last 64 samples, which govad can't take; against it, govad decides 5 of 166 frames differently at 0.5 (at most 0.697 apart, 0.051 on average), all at the edges of speech, where a 32 ms frame matters little beside a 0.2 s pause, the 0.3 s of audio kept from before speech starts, and the end-of-turn check.
> - Trade-off: reacts one hop later than detection in the browser; with one maintainer, a fix to govad may be ours to make.
> - Alternatives rejected: detection in the browser (client-specific; added later only if interrupting feels sluggish in the timing); silero-vad-go with ONNX Runtime through cgo (a C library in the build, pinned to an old ONNX Runtime).
> - Status: accepted.
> - Enforced by: the speech-detection swap point with its scripted fake; a test that govad's probabilities on recorded speech are within 0.01 of Silero v5's own ONNX model's, and that concurrent detectors keep their own state; depguard keeps govad in its adapter; table tests of the listener on a scripted detector; tests that a connection logs what it notices and makes no listener before its microphone sends audio; voice refuses to start with a threshold outside 0 to 1 or not a number, a pause, maximum wait or interrupt speech that isn't a positive duration, or a maximum wait over 10 s or no longer than the pause.

<a id="speech-to-text"></a>
#### Speech-to-text

<a id="d21"></a>
> #### D21. Moonshine in a small Python service with OpenAI's realtime transcription API
> - Decision: speech-to-text is Moonshine's English streaming models (MIT licence) in a small Python service speaking the part of OpenAI's realtime transcription API voice uses, so another service with that API swaps in with no change to voice. Over a WebSocket at `/v1/realtime?intent=transcription`:
>   - a transcription session with no turn detection, so voice ends each item ([D22](#d22));
>   - 24 kHz PCM16 appended as base64, then committed or cleared;
>   - rough text as deltas while the audio arrives, then one completed item per commit, joining the lines Moonshine cuts at its own pauses;
>   - errors as error events.
>
>   Deltas only add text: the last word waits while it may change, and when Moonshine revises a word already sent, deltas pause until the rough text agrees again; the final text corrects the rest. Deltas come before the commit, carrying the item ID it then names; OpenAI's documents don't say how a streaming model names an item before its commit, so voice's adapter takes an unseen item ID as the oldest utterance without one. `STT_MODEL` sets the size (tiny, small or medium; small by default); the files are fetched when the image is built, each checked against its SHA-256.
>
>   voice's adapter reaches the service at `VOICE_STT_URL` (by default where compose publishes it on this machine), with one connection per audio connection, opened at its first speech and again after a failure. Each utterance is an item, its texts matched by item ID, since final texts may arrive out of order. The adapter resamples speech's 16 kHz audio to 24 kHz. A failure closes the connection, fails once each utterance still unanswered, and discards anything else it sends; the next speech opens a fresh one. Opening, each send and each final text have their own deadline.
> - Needed by: [U2](#u2); [NFR1 latency](#nfr1); [NFR8 swappability](#nfr8).
> - Assumes: the vendor's benchmark holds on our hardware (small: text about 150 ms after speech ends, 7.8% of words wrong; tiny 50 ms and 12%; medium 260 ms and 6.7%); measured, 0.12 to 0.26 s from the end of a sentence to its final text.
> - Why: fastest on CPU for live speech by those figures, and runs in a container. The heavy work runs in Moonshine's C++ core on ONNX Runtime, so Python adds a hop between containers, not slower recognition. The API streams text while the user speaks, for the browser to show, and leaves each item's end to voice.
> - Trade-off: a fourth language and a small service to maintain; Python handles many streams per process poorly, so scale means more containers; rough text can show a word Moonshine later corrects; Moonshine's Japanese model is under a community licence.
> - Alternatives rejected:
>   - Speaches with Whisper: no text until a commit (Whisper reads the whole buffer then), a GPU needed for real time, and the API's older beta session (turn detection at the top level, `pcm16`, server-side speech detection on by default), which this service refuses and voice's session update doesn't switch off, so it would need its own adapter; it stays the likely route to Japanese;
>   - whisper.cpp on the host: outside containers;
>   - WhisperLive;
>   - sherpa-onnx's Go API: it would drop Python, but loses the swap by configuration, puts speech-to-text's load inside voice, and its Go Moonshine example decodes files, not live speech.
>
>   Cloud services such as Cartesia Ink-2 are candidates later, for price.
> - Status: accepted.
> - Enforced by: the speech-to-text swap point ([D2](#d2)); the service's tests, over a WebSocket with a scripted recogniser, of each message shape and rule above; the models' SHA-256 checked at build; voice's adapter, resampling included, tested against a recorded exchange with the service; `.claude/skills/measure/check-stt.sh` against the real model, by hand.

<a id="end-of-turn"></a>
#### End of turn

<a id="d22"></a>
> #### D22. End of turn: a pause, then Smart Turn, then a maximum wait
> - Decision: a pause noticed by speech detection triggers Smart Turn v3.2, which judges from the audio whether the user has finished; if not, voice listens on up to the maximum wait. The pause and the maximum wait are speech detection's settings ([D20](#d20)). Smart Turn runs in the speech-to-text service at its own endpoint, `POST /v1/turn/check`: it takes up to the last 8 s of 16 kHz audio as `audio/L16`, and answers finished when the model's probability is over 0.5, the model's own threshold. Its input, Whisper's log-mel features, is computed in numpy, and the model runs on its own thread, off the event loop and never behind recognition. voice's adapter asks at `VOICE_TURN_CHECK_URL` (by default where compose publishes the service on this machine); a check fails after a second, about seven times the slowest measured, leaving the maximum wait to decide.
>
>   One turn's speech, pauses included, runs to at most `VOICE_MAX_SPEECH` of audio from its first audio sent (two minutes unless set). There the open utterance ends, and the turn is taken with its final texts, without the check; the user's speech until their next pause isn't heard. Speech after that pause is a new turn, taken after the capped one even if ready first, and each capped turn waits for its texts and is taken in order. voice refuses to start with a cap no longer than the interrupt speech, or over the two minutes the speech-to-text service holds in one utterance before dropping it.
> - Needed by: [U2](#u2), with its failure mode 12; [NFR1 latency](#nfr1).
> - Assumes: the model's published figures hold (BSD-2-Clause code and weights; about 8 MB int8 ONNX; 12 to 65 ms per check on CPU; 23 languages, Japanese included); measured over HTTP, a check takes 79 to 142 ms. The final text usually comes after the check's answer, so it sets when a turn is taken ([D30](#d30)). The check can take a pause at a colon for the end of turn, which talking on repairs ([D26](#d26)). Moonshine recognises audio as it arrives, so an utterance as long as the cap gets its final text within the adapter's deadline; not yet measured at two minutes.
> - Why: a silence timer alone either cuts users off (short) or feels slow (long); judging from audio pairs with any speech-to-text. Outside the realtime API, the check stays when another speech-to-text service with that API is swapped in; in Python, it runs on ONNX Runtime's own package, where voice would need its first C library. Two minutes without an end of turn is more often a long answer than misuse, so it is taken, not refused: its words reach the agent with no step from the user, and the reply can be interrupted. Speech that never pauses, such as a television, costs at most a model call every two minutes, and its words never outgrow a turn (two minutes is about 1,800 characters). Two minutes is a round guess at a long spoken answer, which runs past a minute, and matches what the speech-to-text service holds in one utterance.
> - Trade-off: one more model in the path; settings to tune per agent; a user who talks past two minutes is answered mid-thought, losing their speech until they pause; the speech-to-text service holds up to two minutes of audio per connection, about 12 MB, so 64 connections in one process may hold about 740 MB.
> - Alternatives rejected: a silence timer alone; LiveKit's turn detector (about 400 MB of memory, its own licence, its best version free only on LiveKit Cloud); Smart Turn in voice now (ONNX Runtime as a C library and Whisper's features ported, to save a hop between local containers; moved if timing shows the hop costs); refusing a turn past the cap and giving its words back for the box (a long answer would need sending by hand).
> - Status: accepted; the pause and maximum wait are tuned from the first measured sessions, and the cap against real answers' lengths once sessions are timed.
> - Enforced by: the speech-to-text service's tests of the check (the threshold, L16's byte order, refused bodies, the model off the event loop) and of its features against the reference inference; voice's adapter tested against recorded answers, with its deadline; tests that a turn is taken once the check says finished and the final text is in, in either order, or at the maximum wait when the check says not finished, fails, is late or is down, its stage times saying so; tests of the cap, its startup refusals and the service's two-minute item; by hand, `.claude/skills/measure/check-stt.sh` with a finished and an unfinished sentence, and `.claude/skills/measure/check-speak.sh`, spoken turns end to end.

<a id="text-to-speech"></a>
#### Text-to-speech

<a id="d23"></a>
> #### D23. Kokoro on the server, short first phrase
> - Decision: text-to-speech is Kokoro on the CPU, in a container (Kokoro-FastAPI). The swap point:
>   - takes the reply's text as it streams, and the voice and speed per call, since each agent and session chooses its own;
>   - yields 20 ms Opus packets, each marked with its phrase: its number, its text, where it ends in the reply's text, when its text was complete, and its packet count, where the implementation knows it by the first packet;
>   - reads the text to its end, while speaking and after a failure;
>   - ends with one error on a failure; how much text to wait for is each implementation's choice.
>
>   Kokoro's adapter cuts the text into phrases and asks for each as streamed Ogg Opus:
>   - Until four words have been cut, a phrase ends at the first sentence end, however short, or at the first comma, semicolon, colon or dash (not one between digits) once it holds four words. A sentence under four words must hold a letter, so an ellipsis or a list's number never plays alone. A period inside a word ("U.S.", "e.g.") or after a title (Mr, Mrs, Ms, Dr, Prof, St) ends no sentence. A sentence end at the very end of the text so far counts at once, since the model's text arrives in bursts, unless the period follows a digit or a single letter, which may go on ("2.5", "e.g.").
>   - After that, phrases are whole sentences of at least four words; none is cut inside a clause.
>   - It asks for one phrase at a time, so the next is made while the one before plays, never more than one ahead.
>   - A phrase whose first audio hasn't arrived within `VOICE_TTS_FIRST_AUDIO` (5 s unless set) fails, as does an answer with no audio packet.
>   - It reads each phrase's audio whole before passing on its first packet, so every packet carries its phrase's packet count. A phrase over 3,000 packets (60 s of audio) or 4 MiB fails as a broken stream, as does one whose rest doesn't follow its first packet within the first-audio time.
>   - It unwraps the Ogg pages into packets itself.
>   - Its errors carry Kokoro's status, never Kokoro's reason.
>
>   `VOICE_TTS` chooses Kokoro (at `VOICE_TTS_URL`, by default where compose publishes it on this machine) or the fake, which speaks silence at the pace of speech, for load tests. A session's replies are spoken in the voice and speed chosen at its start: the start's, else the agent file's, else the service's (`VOICE_TTS_VOICE`, `af_heart` unless set, the voice Kokoro's times were measured in, at Kokoro's own pace). Speech reads them once, when the session's audio connection opens. Kokoro-FastAPI takes the speed as its `speed` field and the MLX server as `generate`'s; the MLX server refuses one outside 0.5 to 2, as voice does. `GET /v1/voices` lists the text-to-speech service's voices. Kokoro-FastAPI's `/v1/audio/voices` describes each voice by its `id`, the MLX server sends names only, and voice reads either; a list holding any other entry, a null list or none is unavailable, while an empty list is an answer. Names a start would refuse are left out, so a listed voice can always be named. A start naming a voice is checked against the list, waited for 2 s at most (a round guess, to be measured under load); a start naming none never asks. Speech's core never asks for the list: the Kokoro adapter has the method, and `cmd/voice` hands it to conversation as its port.
>
>   Speech plays the packets in real time, one every 20 ms counted from the first, restarting the count after a gap rather than catching up in a burst. The reply's text reaches the browser as it arrives, never waiting on the audio. `KOKORO=mlx` runs the same model and voice natively on a Mac with Apple silicon, through Apple's MLX, in a small server of ours with the same API, standing in for a dedicated text-to-speech server with a GPU; the container stays the default anyone can run, and MLX times name their machine. Kokoro leaves about 0.3 s of silence before a phrase's sound and nearly 0.5 s after it; Kokoro-FastAPI trims it to 50 ms before the sound and, after it, a pause of 410 ms to the next phrase's sound after a full stop or a question (0.9 of that after an exclamation, 0.8 after a comma), and the MLX server trims the same way.
> - Needed by: [U2](#u2); [U3](#u3) (its audio reaches the browser over WebRTC, so echo cancellation covers it); [NFR8 swappability](#nfr8).
> - Assumes: CPU speed is enough for one user; per-stage timing shows when it is not.
> - Why:
>   - Free and natural-sounding; made server-side, its audio goes over WebRTC.
>   - Opus straight from Kokoro leaves voice with no audio encoder, and the 20 ms packets go out as they are, paced by counting them.
>   - A phrase's end and packet count tell how much of the reply was heard without searching for it ([D36](#d36)); the time its text was complete gives the first speakable phrase's stage time. Reading a phrase whole costs little, since Kokoro sends it all at once (first audio 0.86 to 1.67 s, against 0.86 to 1.76 s streaming each packet on).
>   - Kokoro sends a phrase only once all of it is made, in a mostly fixed time (0.48 s for one word, 0.75 s for eight), so a short first phrase speaks sooner. Four words keep it from sounding clipped, since each phrase gets its own rise and fall and a pause after: "So," alone would break its sentence in two. A whole sentence is the exception, since a speaker pauses after one anyway. With the model's text arriving in bursts, a reply opening with a short sentence ("Okay.") sounds from the first burst, 1.03 to 1.13 s after the press against 1.67 to 1.97 s waiting for four words, and the next phrase, ending at its first break, is ready before the short one has played, where a whole sentence left a pause of up to a second.
>   - Phrases asked for together slow each other (a six-word phrase took 0.77 s alone, 2.0 s beside the next), and one phrase ahead keeps what an interrupt throws away small.
>   - Kokoro puts a second of audio, 50 packets, in each Ogg page, and Pion's Ogg reader returns whole pages, losing where packets end.
>   - The deadline tells a user left in silence soon that something failed (5 s leaves room for sentences longer than the 16 words Kokoro made in 1.33 s); an answer with no audio would otherwise pass as heard.
>   - A failure must not stop the reply reaching the browser as text.
>   - Kokoro's reasons can quote the text it was given, which may hold what the user said, and errors reach logs.
>   - On MLX, a reply's first audio took 0.31 to 0.71 s, the first run as fast as repeats, against 0.84 to 2.37 s in the container, with memory steady at about 0.66 GB.
>   - Trimmed, a reply sounds 0.07 to 0.09 s after its first packet reaches the browser, against 0.32 to 0.34 s untrimmed, and the pauses inside it run to 0.51 s, against 0.83 s.
> - Trade-off: CPU per conversation; on the CPU, first audio comes 0.7 to 1.5 s after the model's first word, the longest for a reply with no comma, so text-to-speech may be the slowest stage until swapped; a first sentence with no punctuation is spoken whole; each phrase waits for the one before; what was heard of the phrase playing is estimated from the share of its packets played, not known to the word ([D36](#d36)); a vendor that gives only raw audio needs an Opus encoder in its adapter; a short first sentence sounds sooner, so a user who talks on once it has sounded interrupts the reply rather than having their words joined into one turn.
> - Alternatives rejected: Piper (sounds synthetic; licence change unchecked); raw audio through the swap point with one encoder in voice (a C library or a young encoder from the start); word timings ([D36](#d36)); also ending the first phrase before "when", "because" or "if" (it changed none of 97 real replies, which already ended their first phrase sooner, at punctuation, and a cut mid-sentence can sound like a stop); the voice fixed when the adapter is made (agents choose their voice and are published at runtime); Pion's Ogg reader (above); Kokoro-FastAPI on the Apple GPU through PyTorch (each phrase length it hadn't made yet cost 0.5 to 1.8 s more, and its memory grew to 5.1 GB over about 250 phrases). Candidates behind the swap point later: Kokoro in the browser (free at any scale, but then echo handling), Kokoro on a GPU, Cartesia Sonic, ElevenLabs Flash.
> - Status: accepted.
> - Enforced by: the text-to-speech swap point ([D2](#d2)) with its fake, which can be told to fail; tests of each rule of Kokoro's adapter above, a failed phrase playing none of its audio; that each phrase gets the voice and speed given (none sent for a speed of 0); tests of the voice list and `GET /v1/voices`, and of a session's voice and speed at its start and on a repeat ([U1](#u1)), also against PostgreSQL; the MLX server's tests of its voices, speed range and trim; `.claude/skills/measure/check-tts.sh` against the real Kokoro.

<a id="the-model"></a>
#### The model

<a id="d24"></a>
> #### D24. A layered, cached prompt
> - Decision: one function renders the prompt from what the session recorded, so every turn and instance produces the same bytes. Its layers, in order:
>   - the agent layer, the same for every user of the agent version, cached: the version's persona (persona, rules, rubric) as written;
>   - the session's layer, cached for the session, left out when empty: a fixed line saying the product sent what follows, then each session context block in the order sent, as `<name>`, the content, `</name>`; then a second fixed line and each context item the session loaded ([D35](#d35)), read back by ID in load order and tagged with its kind (an item replaced since stays; the next session loads the correction, [D27](#d27));
>   - the carried layer, cached for the session, left out when empty: a fixed line saying the user chose to continue this conversation ([D43](#d43)), or that these are earlier sessions not yet summarized ([D42](#d42)), then each carried session's turns under its own tag, one line of JSON per turn, read back by session ID as saved, the newest within its limit;
>   - the session's turns, append-only, so a change such as a phase move arrives as a message, never as an edit above; kept under a size limit set by measurement. A user message is a fixed note if the user cut the reply before it short (another if they interrupted before it said anything), then "(The user's <name> changed here.)" for each screen input block the turn carried, then the words, each part after a blank line. A reply is exactly as saved; when cut, only as far as the user heard it, with a dash for the break ([D36](#d36)); left out when a lost turn has none or the user heard none of it;
>   - the new message: the note, then the newest screen input block of each name the session has had ([D35](#d35)), from the saved turns or this turn (whose own block wins), tagged the same way, in the order the names first came, then the user's new words. The request also carries how it will read once saved, for a provider that keeps the conversation between turns.
>
>   Nothing that varies by turn, such as a time, a count or a map's order, enters the stable layers. Each turn moves the cache point to the last saved message: it reads the conversation before the last saved exchange from cache and writes that exchange, so the next turn reads every earlier turn from cache. The new message sits after the cache point, so screen input that changes every turn is read fresh once, as the newest block, and never changes the cached conversation, where each change is one fixed line on the turn that carried it. The exception is the first turn after the model service rebuilds a session process ([D25](#d25)). Reference material lives outside the prompt and is looked up when needed. Conversation turns use as little up-front thinking as the model allows: none where it can be turned off, else the least effort ([D48](#d48)).
> - Needed by: [U2](#u2); [NFR1 latency](#nfr1).
> - Assumes: prompt caching works as published: any change to a byte invalidates everything after it, so stable layers come first.
> - Why: every uncached input token adds to every call's time to first word; Anthropic's launch figures (2024) show caching cutting time to first token by 31% to 79%, depending on the cached share. Long inputs also make answers less reliable (Chroma, "Context Rot", 2025).
> - Trade-off: changes mid-session must be messages; reference material needs a lookup step; the newest screen input block of each name is read fresh every turn, changed or not, bounded only per name, since the number of names a session sends has no limit yet; a turn of a carried session saved or cut after the start changes the carried layer ([D42](#d42)).
> - Alternatives rejected: rebuilding the whole prompt each turn (breaks the cache); loading all reference material into the prompt (slower and less reliable); replaying every saved screen input block whole (a change would break the cache from its turn on, and every earlier block would be read again every turn); a table of the session's current screen (a second record to keep in step with the saved turns, which already hold it).
> - Status: accepted.
> - Enforced by: tests that the stable layers are byte-identical on every turn of a session and when rebuilt from the same records; that each part renders as above, exactly as the request said it would be saved; that screen input changing every turn leaves the conversation before it byte for byte; and that loaded items read back in order, never another user's or workspace's.

<a id="d25"></a>
> #### D25. Model access behind a provider-neutral swap point
> - Decision: voice sends a layered prompt (the stable layers marked cacheable, the conversation, the new message) and receives streamed text with usage and timing. The model is the agent version's when its file names one, else the model service's setting, so changing the setting moves every agent naming none; it is sent with every request and recorded with every turn. Provider features (prompt caching, message threads, mid-conversation system messages) stay in each adapter. The adapter is a small TypeScript service, the model service, whose settings choose one of three providers, each named for whose model it reaches and how that is paid for:
>   - `claude-api`: Claude through the Messages API, streamed, billed per token to an API key;
>   - `claude-subscription`: Claude on a personal subscription, through the Claude Agent SDK;
>   - `fake`: set text at a set pace, for load tests.
>
>   Other providers come later. Each reply is one HTTP request: the model, the session, the stable layers, the conversation and the new words, plus, when screen input makes them differ, the words as they will be saved and with only the screen input the turn carried. An ask wanting data, such as a summary with data, adds a JSON schema: `claude-api` asks for structured output, the SDK's own transform moving keywords the API doesn't take (`minimum`, `maximum`) into the description, and a schema it can't transform, which publishing refuses, is a bad request; `claude-subscription` hands it to Claude Code, which returns the answer it holds, else its result's text. voice checks the answer either way. The answer streams as JSON events, one per line: text, then usage and timing, or an error of one kind: rate limited, quota (a subscription usage limit, cleared only at its reset), overloaded, unavailable, auth, bad request, too large (a conversation past the request size limit; no retry helps until it is shortened) or unknown. The kind tells voice whether a brief retry may help ([U2](#u2) failure mode 5); the provider's own message, which may echo the user, is never passed on or logged. Every reply ends with exactly one final event, and nothing a provider sends after the reply's deadline reaches voice. Settings set that deadline (the reply then ends as unavailable), the most replies at once (more are refused, for voice to retry) and a request's size cap; unusable values stop startup ([F1](#f1), [U2](#u2) failure mode 12). With no login of its own, the model service listens only on this machine unless its address is set, so nobody on the network can send it prompts and spend its Claude login; a container listens on all interfaces, reachable only within its own network. voice's client reads the events line by line, each line capped, within the turn's deadline, and closes the connection when the turn is cancelled, which stops the provider. It reads a refusal at the cap as overloaded, any other refused request as bad request, a stream ending without its final event (even mid-line) as unavailable, and any other error as unknown. A final event whose report doesn't read, or lacks the provider, the model or the total time, still ends the reply whole, without the report, and the turn records the model voice asked for. Claude Code's and the API SDK's own retries are off: voice alone retries.
>
>   A request outside any session, such as a summary ([D39](#d39)), carries no session: the model service keeps nothing for it and gives it its own deadline, `MODEL_BACKGROUND_REPLY_TIMEOUT_MS` (two minutes unless set), since nobody waits and it may run a slower model over a long session (a summary with data on Opus 5.5 was saved 8 to 12 s after its session ended); a live reply keeps its 15 s. Such requests run one at a time within the cap on replies, which must be at least two, so live turns keep the other places. `claude-subscription` keeps one Claude Code process per session between turns, its session process, so a turn skips the process start and sends only the new words with the screen input it carried; a fresh process gets the whole prompt. The process records the words as voice will save them, screen input as markers, so the next turn's conversation matches; it keeps every block it was shown until replaced. The two extra forms of the words are left out when they read the same; an older model service ignores them and replaces the process every turn, so the model service is deployed before voice. The session process is a disposable cache ([D14](#d14)): voice still sends the whole conversation, and when it differs from what the process has seen (a reply cut short, merged words, another model or stable layers), or the process died before saying a word or reporting a failure, a fresh process gets the whole conversation as a transcript; only that turn is slower. A process closes when its reply fails or is cancelled. On a cancel by its caller, a fresh one starts for the session at once, since the session is usually asked again within a second (the user talking on, a reply cut); that ask takes it, with the whole conversation, without waiting for Claude Code to start. None starts in place of another session's kept process, after a reply's deadline, or once the service stops, which closes the provider before its connections. voice's own reply deadline, shorter than the service's, arrives as a plain cancel and starts one too, but only in a free place, closed after the idle time like any kept process, so it never costs another session its process. Settings cap the processes kept between turns, closing the least recently used first, and close each after an idle time, both checked at startup; a running reply's process sits outside that count, so at most that many plus the replies at once are alive, plus closed ones exiting (about 2.7 s each; Claude Code stops on its own once told). Claude Code's compaction is off: it would make a turn wait while it summarised and leave the process holding a summary where voice expects the conversation word for word; shortening the conversation is voice's job. Claude Code gets only the environment variables it needs to find the login and run, named one by one, so the service's secrets, such as the signing key and the database's address, never reach it; an API key is never passed, since Claude Code would bill it instead of the subscription.
>
>   `claude-api` keeps nothing between replies, so any copy of the service answers any turn. A request carries the agent's and the session's layers as system blocks, the conversation as the two sides in turn, and the new words last. voice starts the conversation with the user's side (an agent's opening with its cue); one starting with the agent's, which voice doesn't send, gets one fixed opening line, since the API takes the user's first. Blank new words are a bad request, since the request would end on the agent's side. The API's prompt cache holds the agent's layer, shared by every session of its version, the session's layers and the conversation, with a cache point after each (at most the API's four), the conversation's on the last saved message ([D24](#d24)); the opening caches only its layers, and an ask outside any session, asked once, nothing past them. Thinking is turned off each model's own way (Sonnet 5.5 refuses "disabled" and takes "between tools"; Haiku 5.5 takes "disabled"), or kept to the least effort where it can't be, as the model's row in the list both providers share says ([D48](#d48)); no sampling settings are sent. A live reply asks for its row's effort; a model with no row is refused as a bad request rather than left thinking. An ask outside any session turns thinking off where the row can and asks for the model's own effort, named in the row since Claude Code's own default may be one that thinking turned off refuses; where thinking stays on, as on Opus 5.5, it has room for 16,000 tokens (answers with data measured some 500; the rest, a round guess, is for thinking), so thinking never cuts the text. A setting caps a reply at 1,024 tokens unless set, at most 8,192, with 4,000 more for a live reply whose model can't turn thinking off, more than it can write before its deadline. A reply stopped there, or refused by the model, ends with what was said; a refusal is logged with its category. The model service reads the API key for this provider alone and refuses to start without one, naming the other two providers; the scripts pass the key only to it, so voice and everything else they start runs without it. The SDK calls the API's own address whatever the environment names, so a proxy set for Claude Code never receives the key or a conversation; its timeout is the reply's deadline, and its logs and traces are off. Out of credit is an auth failure, which no retry clears.
> - Needed by: [U2](#u2); [U4](#u4); [NFR8 swappability](#nfr8); [D28](#d28).
> - Assumes: the subscription route works for one person under current terms; it is for personal use only.
> - Why: any model can replace another behind the same interface, and the subscription route keeps development free.
> - Trade-off: on the subscription route on Sonnet 5.5, kept session processes bring later turns' first word to 0.48 to 0.62 s, against 0.96 to 1.21 s with a fresh process for each reply; the process itself starts in about 0.2 s, and the first turn starts one either way. A process started at a cancel answers the next ask within 0.15 s of a kept one, against 0.55 to 0.64 s later when started with the ask. A session process holds about 250 MB. Claude Code may still think before replying although asked not to, and it adds the account's email to every prompt, so personal data reaches the model in every session: acceptable only on a maintainer's own machine. Per-stage timing records which adapter served each turn; the subscription route must be replaced before anyone else uses voice-guide. The API route adds nothing to the prompt but bills every turn: a turn reading 2,000 tokens from cache, writing 250 and answering in 100 costs about a fifth of a cent on Sonnet 5.5 and a hundredth on Haiku 5.5. Its median first word came 0.66 s after the ask on Sonnet 5.5 and 0.52 s on Haiku 5.5, against 1.63 s and 0.84 s on the subscription route.
> - Alternatives rejected: the API alone (development billed per token); the Go SDK in voice (no subscription route in Go).
> - Status: accepted; the API route is the default, and the subscription route is only for a maintainer's own machine.
> - Enforced by: depguard lists (no provider package in conversation's core; only the standard library in conversation's client); tests of the client against recorded replies for each event, refusal, cut stream and malformed line; tests that a turn and a summary send the version's model, else the setting; the model service's tests of the model used, usage and timing, failure kinds without messages, each limit and the default address; of session processes (reuse, screen input sent, starts at a cancel, Claude Code's environment); of the API provider (cache points, so requests differing only in screen input share all before it, thinking per model, unknown models refused, cut and cancelled streams, failure kinds, blank words, and the SDK client's address, retries, logs, traces and deadline); and that the API key is read for that provider alone, its absence stopping startup.

<a id="d48"></a>
> #### D48. Each model's settings in one list in the model service
> - Decision: the model service holds one list with a row for each model a live reply may use: how its thinking is turned off, or, where it can't be, as on Opus 5.5, the least effort it takes; the effort a live reply asks for; and the prompt size past which it slows or forgets, recorded from the tests for per-agent limits later, which nothing reads yet. Both providers that reach Claude read the same row, and voice names only the model. A live reply for a model with no row is refused before any call as a bad request, never sent with a guessed setting. Each row's effort is chosen from the performance test's speed and memory results ([D46](#d46), [D47](#d47)); its first run found `low` as fast as each model's default effort and as good at recall, on every model and size, so every row asks for `low` ([its results](../measurements/performance-test-20261217T100510.md)). A model service setting overrides every row's effort, for the tests.
> - Needed by: [D24](#d24); [D25](#d25); [D46](#d46); [NFR1 latency](#nfr1).
> - Assumes: the subscription route passes a row's settings on to the model; Sonnet 5.5, seen thinking there although asked not to, is measured again with its thinking turned off the way it accepts. A setting faster on the subscription route is faster on the API too; an API run, within a budget, checks it before a row changes the API route's default.
> - Why: models take different settings and act differently on the same one: a setting sent to every model was kept by one and ignored by another. One list keeps the two routes the same.
> - Trade-off: a new model needs its row before a live reply can use it; a row is out of date when its model changes, until the next run; Opus 5.5 can't answer without thinking, so its live replies start later than those of a model that can.
> - Alternatives rejected: the list in voice, sent with each request (the model service already owns how each provider reaches each model); each provider keeping its own rules (they drift apart, as the subscription route's thinking did).
> - Status: accepted.
> - Enforced by: the model service's tests that both providers read the same row, that a live reply for a model without a row is refused before any call, and that the override setting replaces every row's effort.

<a id="d26"></a>
> #### D26. Talking on after the end of turn: merge, until the agent speaks
> - Decision: a spoken turn stays in flight until its reply's first packet is heard, by the estimate of the part heard ([D36](#d36)), plus the time speech takes to be noticed (a detection frame and a 20 ms microphone packet), or until the reply stops with none, never past the reply's deadline, so within the turn deadline; then it is saved as it ended. Speech starting before then is talking on: the reply stops at once, sending no further packet, and the browser, told `talking_on`, takes the reply's text away. The turn is taken back, removed while still in flight in one write, as if never taken, so no prompt holds a reply nobody heard; with one turn in flight per session, nothing else can have started meanwhile, and no finished turn is ever removed. What the user goes on to say joins the turn's words, taken in its place under the same request ID once they finish. From the first packet heard on, speech over the reply is an interrupt ([U3](#u3), [D37](#d37)), so the two meet with no gap. A turn whose speech reached the cap ([D22](#d22)) isn't reopened. A turn that can't be taken back stays in flight, and speech remembers it: all the words, whenever they come, are refused as busy and go back to the browser, even past the turn deadline, where they would otherwise end that turn under the same request ID and be refused as a repeat; the turn is saved lost once past its deadline, as after a crash. Talking on after a typed turn isn't merged: typed words aren't heard, so speech after them is a turn of its own.
> - Needed by: [U2](#u2).
> - Assumes: most early cut-offs are caught before the first audio.
> - Why: the user's whole thought reaches the model, and nothing the agent said is lost. Holding the turn in flight until it is heard, rather than saving it at once and later taking a finished turn back, keeps in place every turn the next prompt is built on: a finished turn removed could have its number taken by a turn whose prompt lacked it.
> - Trade-off: each merge cancels a partly billed model request, and on the subscription route the next ask uses a session process started at the cancel ([D25](#d25)); a spoken turn's end is saved, and the browser told, up to its first audio's trip later; until the merged turn is taken, the words said before talking on are held only by the instance hearing them, as any words still being heard are. Measured, a sentence taken at its colon was talked on in time and answered as one turn, its first audio sent 2.13 to 2.80 s after it ended.
> - Alternatives rejected: answering the first part and treating the rest as a new turn (the agent answers half a thought); taking back a turn already saved as ended (a turn typed meanwhile could take its number without it in its prompt, and a failed removal leaves a reply nobody heard in later prompts); rewriting the words of the turn in flight while the user speaks on (it would sit in flight past the turn deadline for a long answer).
> - Status: accepted.
> - Enforced by: speech's tests that talking on takes the turn back, plays none of its reply and takes all the words as one turn under the first's request ID and number; that it ends exactly where an interrupt begins; of its races with settling and the first packet; of a reply that never sounds, a capped turn, and a turn that can't be taken back, also against PostgreSQL; conversation's tests of holding, settling and taking back a turn in flight, and that a turn typed after a take-back comes before all the words, never in place of a finished turn; the store's test that only a turn in flight in its own workspace can be removed; the browser's test that the reply goes and one reply follows all the words.

<a id="turns-use-cases"></a>
### Use cases

#### Take a turn ([U2](#u2))

Typed turns: before anything is saved or sent, voice checks the words (present unless screen input is sent, no NUL character, at most `VOICE_WORDS_MAX_CHARS`, 4,000 characters unless set) and reads the session within the caller's workspace and user, refusing a missing session and another's alike. A request ID that took a finished turn is refused before the model is asked; a repeat counts as taken and is never answered again ([D11](#d11)). voice builds the prompt ([D24](#d24)) and asks the model while saving the words as the next turn. The save is refused while another turn is in flight, once a turn the prompt lacks has finished, or for a request ID already taken (a repeat that raced the first). No text reaches the user before the save, and a refused save stops the model. The reply is saved exactly as sent; one the model doesn't finish, whose caller leaves, or still running when voice stops is saved lost with its text so far, and a lost turn with no text adds only the user's message to later prompts.

Over HTTP, a typed turn is a `POST` of the request ID, the words and any screen input, or of `opening` set and no words for the agent's opening ([D18](#d18)). Server-sent events answer it, each sent once ready and marked so a proxy doesn't buffer it: `text` as the reply arrives, then `done` with the turn's ID and number. A failed reply ends with `lost`, even before its first text; so does one whose end couldn't be saved after its text started, naming no turn. A turn refused before any event gets a problem:
- 404 for any session out of the caller's reach, another session's ticket included;
- 409 while another turn is in flight, a repeat of a running turn included; of type `/v1/problems/turn-repeated` for a request ID that took a finished turn; of type `/v1/problems/opening-refused` for an opening the session doesn't take;
- 400 for a malformed request, unusable words or screen input, or words with an opening;
- 413 over a limit.

Spoken turns, on each audio connection, without the speculative start ([D30](#d30)):
- From the user's first speech, the connection keeps one speech-to-text stream ([D21](#d21)), fed each utterance from 0.3 s before speech began, since speech detection judges a word's quiet start as silence; rough text reaches the browser as `hearing` ([D11](#d11)).
- At each pause the utterance ends, asking for its final text, and the end-of-turn check is asked ([D22](#d22)). Once it says finished and every final text is in, in either order, the turn is taken with the texts joined, under a request ID speech makes, as a typed turn on the data channel is, at most two waiting. If not, speaking again continues the turn and voids that answer, and the maximum wait takes the turn anyway, as it does when the check fails, is late or is down.
- Speech over the agent's reply interrupts it or is passed over ([D37](#d37)); speech before the reply's first audio is heard is talking on: the turn is taken back and taken again with all the words ([D26](#d26)).
- One turn's speech runs to at most `VOICE_MAX_SPEECH` (two minutes unless set), then is taken with what was heard ([D22](#d22)).
- A turn with no words, as when only a cough was heard, isn't taken, nor one speech-to-text couldn't hear in full: it failed on an utterance, or an utterance's audio found 256 pieces (about 5 s) queued ahead, which counts as stuck, and the utterance was dropped. An utterance's end or drop meeting a full queue is held, never lost, so both sides number utterances alike and an utterance whose audio got through is still heard; later audio queues behind it. Such a turn ends at the pause, and the browser gets the words heard so far, rough text included, to send or say again, with a short line offering typing; with speech-to-text down from the start, every turn ends so.
- A connection that ends before the turn is taken takes nothing half heard; the browser puts the words heard so far in the box.

Measured end to end on spoken turns, the reply's first audio went out 2.3 to 2.5 s after the speech ended on the fake model, 2.5 to 5.0 s on Sonnet 5.5 and 2.7 to 3.7 s on Haiku 5.5, slowest on each session's first turn.

A turn ends within `VOICE_TURN_TIMEOUT` (20s unless set, since a turn running that long means something is wrong), keeping its last seconds to save how it ended; other requests get 10s. A turn still in flight past it was cut off, by a crash say, and the session's next turn saves it lost. When voice stops, it takes no new requests, cancels those in flight, each ending lost with its caller told `lost`, and waits at most 10s for them.

1. The browser streams the user's audio to voice.
2. Speech-to-text returns rough text as it arrives, then final text.
3. The user pauses; the final text arrives while the end-of-turn check decides whether they have finished ([D22](#d22)), or the user hands over with a phrase ("your turn"); if not finished, voice keeps listening.
4. Once both are in, voice sends the turn to the model with the screen input the browser sent ahead ([D24](#d24), [D35](#d35)); starting earlier is deferred ([D30](#d30)).
5. The model streams its reply; once the turn is confirmed, voice streams it to text-to-speech.
6. Text-to-speech turns it into audio, a short first phrase first, which the browser plays.
7. The turn is saved off to the side: the user's words, the reply as far as heard, each stage's time ([D13](#d13)).

Failure modes:
1. Speech-to-text slow or down, from the start or mid-turn: no turn is taken, and the browser offers the words heard so far and typing (above). The end-of-turn check slow or down: the maximum wait decides. A backup speech-to-text comes later.
2. Speech-to-text mishears a technical word: the live transcript shows what was heard; an agent can supply a vocabulary list where the implementation supports it.
3. The user keeps talking after the end of turn: [D26](#d26).
4. The model slower than usual: a thinking sign after a short wait; the delay shows in the timing.
5. The model errors, is down or rate-limited: a brief retry, then the agent says it lost the thread and asks the user to repeat; their words stay in the transcript. A second model provider comes later.
6. Text-to-speech fails: the rest of the reply arrives as text, and the browser says the audio stopped ([limitations](#turns-limitations)).
7. The connection drops mid-turn: the browser reconnects to any server ([D14](#d14)); finished words are kept, words still being heard go to the box, and a half-delivered reply is saved whole, since nothing says how much reached the user.
8. The same turn arrives twice (a retry after a drop): recognised by its request ID and answered once ([NFR5 safe retries](#nfr5)).
9. The same session open in two tabs: the newest tab takes over; the old one says so.
10. The conversation outgrows the model service's request size limit: the turn ends lost with the kind `too_large`; compacting in the background first, so no turn waits, comes later ([D15](#d15)).
11. Someone else's session, or one that doesn't exist: refused alike; every turn checks workspace and user ([D12](#d12)), and a ticket for another session is answered 404, as one that doesn't exist, before anything is read ([D32](#d32)).
12. Misuse (endless audio, huge typed input): typed words over `VOICE_WORDS_MAX_CHARS` are refused, and speech past `VOICE_MAX_SPEECH` is taken as a turn (above). Limits per session come later.
13. The ticket passes its four hours mid-session: its turns and audio offers are refused as expired, its audio connection ends, and the browser says the session has expired, then sends End once, which takes the ticket 15 minutes more ([D32](#d32)).

People a user names are affected too: what is said about them reaches the model and speech providers, whose data terms are decided when a cloud provider is chosen.

#### Interrupt the agent ([U3](#u3))

The user interrupts the agent while it answers or speaks, by sending a message or by speaking over it for a fifth of a second ([D37](#d37)).

1. The browser stops playing the reply and sends the new turn on the data channel, or speech hears held speech over the reply. Either is the interrupt; there is no separate message.
2. speech stops the reply: playback ends, text-to-speech makes no next phrase, and a model still writing is stopped, the turn saved answered with the text so far; a turn not yet sent to the model never is. The user's words are saved whenever the interrupt comes.
3. speech works out how much of the reply was heard ([D36](#d36)).
4. conversation saves the turn cut: the whole reply and how much was heard; a reply the model hadn't finished is cut even if heard to its last word. Later prompts hold it only as far as heard, and the user's next message opens with a note that they interrupted ([D24](#d24)).
5. speech tells the browser where the reply was cut, so it shows the reply as the agent remembers it, then takes the new turn: a typed one at once, a spoken one once the user has finished it.

On the fake model, a reply interrupted as it began sent its last audio packet 0.54 to 0.57 s after the first packet spoken over it, of which about a third of a second was the sentence's quiet start, before speech detection heard speech, and 0.22 s the held speech. voice sent nothing more once the held speech reached it, 30 ms after it was said.

Failure modes:
1. The interrupt comes before any sound: the turn is saved cut with nothing heard; the model sees its words with no reply.
2. More turns come before the new one is answered: each interrupts the one before, and every turn's words are saved, in order.
3. The interrupt lands just after the reply finished playing: nothing is cut; the new message is an ordinary turn.
4. Saving the cut fails: the new turn is still taken, its prompt holding the whole reply; speech logs a warning.
5. A click, a breath or a cough over the agent: shorter than the interrupt speech, it is passed over; said as the reply ends, it is a turn. Held as long, it interrupts, and with no words heard no turn is taken, so the agent waits for the user ([D37](#d37)).

<a id="d37"></a>
> #### D37. Speech held over the agent interrupts at once; shorter speech over it is passed over
> - Decision: speech is over the agent while its reply reaches the user, from its first packet heard to its last ([D36](#d36)). Held speech over the agent, `VOICE_INTERRUPT_SPEECH` of frames judged speech with no pause ([D20](#d20)), interrupts at once, as a typed turn does: the reply is saved cut as far as heard, and the speech goes on as the next turn from its first word. A word as short as "No" interrupts alone; what follows joins its turn. Shorter speech over the agent, heard all through (a click, a breath, a short cough), is passed over at its pause: no interrupt, no turn, never shown or sent to the model, and nothing of it opens what the user says next. The browser hears of speech over the agent only once it is held. Speech is a turn however short if the agent stopped being heard during it (a "Yes." over the reply's last syllable) or wasn't heard: after a reply, or between a typed turn's sending and its reply heard, where it interrupts when taken, as a typed turn does, held speech interrupting once the reply's audio reaches the user. Between a spoken turn being taken and its reply heard, it is talking on ([D26](#d26)), which ends exactly where speech over the agent begins. A spoken turn begins on the goroutine that heard it, under the same lock as a typed one, so it has begun when handed over.
> - Needed by: [U3](#u3).
> - Assumes: Chrome's echo canceller keeps the agent's voice out of the microphone ([D19](#d19), [A1](#a1)); nothing guards against it failing, and a fifth of a second leaking in would stop every reply and become the user's turn. Checked by hand in Chrome with speakers at a 0.5 s interrupt speech, cutting off no reply; not yet at 0.2 s. Mute is the user's way out. For an agent that opens, the microphone stays muted until the greeting's first sound ([U1](#u1) step 6). People leave out with an agent the acknowledgements ("mm-hm", "right") they give a person.
> - Why: stopping when speech is held silences the agent a fifth of a second after the user starts, not seconds later when the turn is taken. People don't acknowledge an agent as they do a person, so speech over it means to stop it. 0.2 s (the speech Pipecat's speech detection needs before reporting the user speaking, and Vapi's default before its agent stops) lets a single "Wait." (about 0.3 to 0.4 s) interrupt but not a click or a breath. Judging by length needs no text, so it acts before speech-to-text hears a word, and the browser never shows words that vanish. Judging by what reaches the user, not by a reply under way, keeps as turns an answer to an agent that has just stopped and speech before it has said anything. The reply played until the interrupt, so it counts as heard until then.
> - Trade-off: noise taken for speech and held a fifth of a second cuts the agent off, which then waits in silence; an "mm-hm" said anyway interrupts and is answered; the agent talks over the user for that fifth of a second; short speech over the agent goes to speech-to-text and is dropped at its pause; what reaches the user is estimated, a round trip out over the internet.
> - Alternatives rejected: interrupting as speech starts (a click or a breath stops the agent); a 0.5 s interrupt speech with short speech kept a second to open an interrupt that followed (a sharp "No" alone didn't stop the agent, which talked over the user for half a second, to let through acknowledgements people don't give an agent); going quiet at 0.2 s and speaking on if no word follows within about a second (best for a false interrupt, the most to build; the way to go if coughs or noise interrupt in use); interrupting once a word is heard (about 0.6 to 0.8 s, waiting on speech-to-text); keeping short speech over the agent as a turn or a note for the model; counting speech as over the agent from the turn being taken (a "Yes." as the reply ends is lost, and the agent waits in silence).
> - Status: accepted; the interrupt speech is tuned from measured sessions with the other speech settings, and revisited if coughs or noise cut the agent off in use.
> - Enforced by: tests, on a clock the test steps, that held speech over the agent stops the reply within a frame and becomes the next turn, told to the browser, only once held; that the window follows the first packet heard and the round trip; that short speech heard all through is passed over, opening nothing, and is otherwise a turn; that held noise with no words takes no turn; that a short word interrupts alone; that speech-to-text failing on passed-over speech fails no later turn; that capped turns are taken in order; that a spoken turn has begun when handed over; `.claude/skills/measure/check-speak.sh` interrupts a reply, by hand.

<a id="d36"></a>
> #### D36. How much of an interrupted reply was heard
> - Decision: the reply was heard up to the last audio packet sent before the interrupt, less the connection's measured round trip and 40 ms for the browser's buffer and audio output. A spoken interrupt counts from when the speech was said, 30 ms before it reached voice (the microphone's capture and Opus's 20 ms packets). Phrases whose packets all went out by then were heard whole; of the phrase playing, the same share of its text as of its packets, moved back to a word boundary; a phrase without a packet count counts as not heard. The saved turn keeps the whole reply and how much was heard; one function gives the part heard, used by every prompt.
> - Needed by: [U3](#u3); [D24](#d24).
> - Assumes: a phrase is spoken at an even pace, so the share of its packets played is the share of its words; pauses at commas put it a word or two out.
> - Why: the model must not build on words the user never heard, and a question cut halfway should reach it half asked; later phrases are whole sentences, so counting only whole phrases would drop about half a sentence heard. The server knows what it sent and when, so no client reports anything. The whole reply keeps what the agent didn't say, the evidence for tuning an agent that talks too long.
> - Trade-off: a word or two out within a phrase; over the internet the round trip is about a word, which the allowance only estimates; the turn after an interrupt starts a fresh session process in the model service, since the reply it wrote is no longer the one recorded ([D25](#d25)).
> - Alternatives rejected: whole phrases only (drops part of a sentence heard); word timestamps from text-to-speech (Kokoro's server gives them only on an endpoint marked for development, and every vendor would have to; the way to go once a vendor streaming them is chosen); the browser reporting its playback position (every client would have to send it); overwriting the saved reply with the part heard (loses what the agent didn't say).
> - Status: accepted.
> - Enforced by: tests that an interrupt keeps the user's words, saves the part heard with the whole reply, and cuts only a session's last finished turn in its workspace; a database check that the heard count fits its turn; tests that later prompts hold a cut reply as far as heard, or whole when saving the cut failed; table tests of the estimate; tests that a connection measures its round trip and that Kokoro's packets carry their phrase's packet count.

<a id="turns-limitations"></a>
### Limitations and open questions

- Which model the reference agent uses: Sonnet 5.5 with thinking off for now, timed against Haiku 5.5 ([D25](#d25)).
- The pause and maximum wait: starting values, tuned from the first measured sessions ([D20](#d20), [D22](#d22)).
- Speech detection in the browser: added if interrupting feels sluggish ([D20](#d20)).
- The speculative start: built once the end-of-turn check answers after the final text ([D30](#d30)).
- govad lacks the 64 samples of context Silero's own wrapper gives the model; a patch adds them if pauses or interrupts misfire at the edges of speech ([D20](#d20)).
- A reply whose connection drops part way is saved whole; saving it as far as heard needs the browser to report what it played, which it doesn't yet ([D36](#d36)).
- Swapping speech-to-text or text-to-speech: when timing shows either is the slowest stage, or with Japanese ([D21](#d21), [D23](#d23)).
- The agent's voice leaking into the microphone would stop every reply; unchecked with speakers at the 0.2 s interrupt speech ([D37](#d37)).
- A cough or noise held as long as the interrupt speech, or an "mm-hm", cuts the agent off; going quiet and speaking on when no word follows, or judging such sounds by their text, waits until that happens in use ([D37](#d37)).
- Asking again for a phrase text-to-speech failed on, then the browser's own voice, wait until failures show up in real sessions ([D23](#d23)).

<a id="user-context"></a>
## 10. User context

<a id="context-overview"></a>
### Overview

User context loads what an agent may know about the user for a session, and saves each session's summary. An agent declares the context kinds it reads, and user context loads only those, within a size limit ([D27](#d27)).

<a id="context-requirements"></a>
### Requirements

- <a id="u7"></a>U7. See, correct and delete what voice-guide knows about me. Caller: a user. Excluded for now.
- <a id="u8"></a>U8. Switch to another agent and have it know me. Caller: a user. Needs a second agent.
- <a id="w2"></a>W2. Grant another workspace access to my context. Caller: a user. Excluded for now.

<a id="context-how"></a>
### How it works

<a id="d27"></a>
> #### D27. An agent reads only the context kinds it declares
> - Decision: user context holds what voice-guide learns about a user in conversations; what a product already knows arrives as session context ([D35](#d35)). The one kind is `session_summary`, read only by the agent that wrote it ([D39](#d39)); the table's check also allows a `profile` kind nothing writes, and publishing refuses an agent declaring a kind user context doesn't hold. An agent's declared kinds are the privacy rule: user context loads only those, most relevant first, within a size limit ([D34](#d34)). An item is never edited: a correction, coming with [U7](#u7), is a new item replacing the old; a running session keeps what it loaded, so its prompt stays the same, and the next session loads the correction. Only a deleted conversation's summary leaves from the next turn ([D45](#d45)). Lookups during a session, for large material, come later.
> - Needed by: [U1](#u1); [U8](#u8); [NFR3 privacy](#nfr3).
> - Assumes: the kinds an agent needs are known when it is defined.
> - Why: the user and the reader of an agent's definition both see exactly what it reads; loading less keeps the prompt fast ([D24](#d24)).
> - Trade-off: a new kind needs the agent's declaration changed and a migration; every change keeps the item it replaced until that is deleted.
> - Alternatives rejected: every agent reads everything about the user (no privacy rule, slower prompts); editing an item in place (a running session's prompt would change under it, and the old text would be lost).
> - Status: accepted.
> - Enforced by: tests that user context returns only the kinds requested and that publishing refuses a kind it doesn't hold; the table's check on kinds; a database trigger refusing any edit of an item, and a unique, same-user, same-kind reference from a replacement to the item it replaces, with tests.

<a id="d34"></a>
> #### D34. Loading chooses whole items, in the declared order, within a character limit
> - Decision: user context loads the requested kinds in the agent's declared order, newest first within a kind, whole items only, skipping the items of sessions the caller names ([D43](#d43)). An item that doesn't fit what is left of the limit is left out and the next tried; the IDs left out come back with what was loaded. The limit counts characters and comes from voice with every load. Of each kind a load reads only the newest items, one per 100 characters of the limit and at least 20, so a start never reads every summary a user ever had: 200 at the 20,000-character default, ten times what fits (a round guess, checked when kinds with short items come). Items not read aren't among the IDs left out.
> - Needed by: [U1](#u1) failure mode 4; [D24](#d24) (the user-context layer has a known size).
> - Assumes: an agent's author ranks its kinds, and within a kind the newest matters most; until an agent declares more than fits, no scoring is needed.
> - Why: the simplest rule a reader of the agent's definition can predict; characters cost nothing to count and need no tokenizer per model.
> - Trade-off: characters only approximate tokens (about four to a token in English, nearer one in Japanese), so the limit is revisited with Japanese; an old item never loads while newer ones fill the limit.
> - Alternatives rejected: cutting an item to fit (an item cut mid-sentence misleads the agent); scoring relevance now (nothing yet to score against).
> - Status: accepted.
> - Enforced by: tests of the order within a kind (across kinds once a second kind exists), the limit across all loaded items and at its edge, characters rather than bytes, and the IDs left out.

<a id="history"></a>
## 11. History

<a id="history-overview"></a>
### Overview

A product's server reads back its users' past sessions, what was said and what each session concluded, to show its user or act on.

<a id="history-requirements"></a>
### Requirements

- <a id="u6"></a>U6. Review past sessions. Caller: a product's server, for one of its users.
- <a id="u9"></a>U9. Delete a conversation: it is shown to no one and used by nothing, and every row stays, marked deleted ([D45](#d45)). Caller: a user, through the product's server.

<a id="history-how"></a>
### How it works

#### Review past sessions ([U6](#u6))

1. The product's server lists a user's sessions: `GET /v1/users/{user}/sessions` with its key, `{user}` its own reference for the user ([D32](#d32)). The reply holds the user's sessions in the workspace that aren't deleted ([D45](#d45)), newest first, without turns: each one's ID, the reference, its agent and version, `agent_name`, the agent's name in that version, so a session whose agent was deleted still names it ([D44](#d44)), `conversation`, `continues` and `continued_by` (null when none, [D43](#d43)), its start and end, its summary, `summary_status` and `summary_data`. The last four are null while it is live, the summary and its data also when none was written. `summary_status` (`pending`, `written` or `none`) tells a product that reads sessions instead of taking deliveries whether a summary is still coming ([D39](#d39)).
2. A page holds at most `limit` sessions, 1 to 100, 20 by default; `before`, a session's ID, starts the page after it, since UUIDv7 IDs sort by start time. A page shorter than its limit is the last. An invalid `limit` or `before` is refused (400).
3. The product's server reads one session: `GET /v1/sessions/{id}` with its key. The reply is the session as above and its turns in order, as heard, shaped as a delivery's ([D40](#d40)): `seq`, the user's `words`, the `reply` as far as heard, and whether it was `cut`. Unlike a delivery, nothing is cut to a size, since the product asked for the whole session; a two-hour session with a turn every half minute reads about 220 KiB.

Failure modes:
1. Another workspace's session, or one that doesn't exist: 404, alike. A user reference the workspace never started a session for: an empty list, as for a user with no sessions yet.
2. A ticket, or no credential: 401 ([D32](#d32)). The browser reads only its own conversation's turns ([D43](#d43)); showing past sessions is the product's page's work, through its server.
3. A session whose agent was deleted: listed and read, named by the version it ran on ([D44](#d44)). One whose conversation was deleted: left out, and read as 404 ([D45](#d45)).
4. A session still live: listed and read with its end and summary null and its finished turns; an ended one may show a null summary for some seconds, until its job has run ([D39](#d39)).
5. A user with a long history: a page costs one query on an index of workspace, user and session ID, one small summary read per ended session in it (at most 100), and a read of each agent version the instance hasn't read before, then kept in memory ([D17](#d17)).
6. A request that fails inside voice-guide: 500 with no reason, the reason in the log.

Every query filters by workspace and, for a list, by the referenced user; a test against PostgreSQL shows another workspace's product reads none of this one's sessions and lists none of its users.

<a id="d45"></a>
> #### D45. Deleting a conversation marks its sessions deleted; nothing is removed
> - Decision: a session's row keeps a status, `active` or `deleted`, as an agent's does ([D44](#d44)), with when it last changed; it is apart from live and ended, and from a session being active in [D38](#d38)'s sense. `DELETE /v1/users/{user}/conversations/{id}`, with a key holding `run_sessions` ([D32](#d32)), naming the user by the product's reference and the conversation by its first session's ID ([D43](#d43)), marks all its sessions deleted in one write and answers 204, again if already deleted; a live one ends in the same write, as with End ([U4](#u4)), with no summary or delivery to come. From then on nothing shows or uses the conversation:
>   - the sessions list leaves it out, and reading a session of it answers 404 ([U6](#u6));
>   - continuing it answers 404 of type `/v1/problems/continues-unknown` ([D43](#d43)), checked again under the start lock, so a delete between a continue's read and write still refuses it;
>   - no prompt holds its turns or summaries: a start carries ([D42](#d42)) and loads ([D39](#d39)) none, and a session running in another conversation drops them from its next turn;
>   - a summary not yet written never is: its job settles it `none` without asking the model, though a job whose check passed just before the delete may still save one, which no prompt holds;
>   - a delivery not yet posted posts nothing ([D40](#d40)).
>
>   Everything else sees an ended session: its ticket's turns and audio offers are refused as ended, End answers as for one ([D38](#d38)), and its jobs settle it; its rows, turns and written summaries stay. The delete takes the start lock of the conversation's user and agent, so it and a start or continue for them take turns ([D42](#d42)).
> - Needed by: [U9](#u9).
> - Assumes: a user deletes a conversation to take it out of view; nobody needs it back through the API.
> - Why: rows that stay keep the record whole, as an agent's do ([D44](#d44)), while what the user deleted reaches no one: not the user, the agent, the product's server, nor a summary's model. Naming the user scopes the delete as its list is, so a wrong ID can't delete another user's conversation. The whole conversation, because the user sees one thread ([D43](#d43)); a live session is ended, not refused, so one press deletes.
> - Trade-off: deleted rows stay for good, so a product must tell users a deleted conversation is kept; a delivery already being posted may still arrive; a summary job already asking the model spends the call, and a summary saved just before the delete stays in the database, never in a prompt; a running session that held the conversation reads its prompt once without the cache, and each turn of a session carrying or loading anything reads which of those sessions are deleted, one read by key; in a rolling deploy, older instances still list, carry, summarize and post a deleted conversation until replaced; a playing reply plays on until the next turn is refused, unless the product's page removes the element ([W3](#w3) failure mode 4); user context knows nothing of conversations, so [U7](#u7) must be told which sessions are deleted.
> - Alternatives rejected: removing the rows (the record would no longer be whole; removing what voice-guide knows about a user is [U7](#u7)); `DELETE /v1/conversations/{id}` without the user (a wrong ID could delete another user's conversation); `DELETE /v1/sessions/{id}` deleting its whole conversation (one session would take its neighbours); refusing a conversation with a live session (two presses for one delete); posting deliveries not yet posted (the product receives what its user just deleted); hiding a conversation in the browser's storage only (another browser shows it, and the agent and the product still use it).
> - Status: accepted.
> - Enforced by: a check on the column allowing only `active` and `deleted`; tests that a delete ends a live session and that the list, the read, a continue (also one racing the delete), prompts, summary jobs and deliveries leave the conversation out; that a repeat answers 204 and changes nothing; that a conversation whose agent was deleted is deleted alike; and of each refusal (404, 400, 401, 403, 503); against PostgreSQL, that a delete and a continue at once leave either the continue refused or its new session deleted too.

#### Delete a conversation ([U9](#u9))

1. The product's server sends `DELETE /v1/users/{user}/conversations/{id}` with its key: `{user}` its own reference for the user, `{id}` the conversation's ID, which every listed session holds as `conversation`.
2. voice marks every session of that user's conversation in the workspace deleted, ending a live one in the same write, and answers 204 ([D45](#d45)).
3. From then on nothing lists, reads, continues, carries, summarizes or posts the conversation.

Failure modes:
1. No key, a ticket, or a key revoked or unknown: 401; a key without `run_sessions`: 403, naming it ([D32](#d32)).
2. A conversation that doesn't exist, another user's or workspace's, or a later session's ID: 404, changing nothing; for a later session's ID, the detail says a conversation is named by its first session's ID. A user reference a start would refuse: 400, as the list answers.
3. Deleted already: 204 again, changing nothing, so a retry after a lost answer is safe.
4. A live session in it: ended in the same write; a turn in flight finishes and is saved, and the browser's next turn or audio connection is refused as ended ([U4](#u4)); a playing reply plays on until then, unless the product's page removes the element first.
5. A summary job or a delivery of one of its sessions running as the delete lands: the summary saves nothing; a delivery already being posted may still arrive, and none is posted after.
6. A start or continue for the same user and agent at the same moment: they take turns; a continue after the delete is refused as unknown, and a delete after it deletes the new session too.
7. The database slow or down: 503, to retry; one write, so done or not done.
8. A session of another conversation running as the delete lands, carrying its turns or holding its summary: they leave its prompt from its next turn ([D45](#d45)).
9. A conversation whose agent was deleted: deleted the same way ([D44](#d44)).

<a id="timing"></a>
## 12. Timing and load

<a id="timing-overview"></a>
### Overview

The team running voice-guide sees where each turn's time went and measures each model through voice: how fast it starts answering at each prompt size, and what it remembers of a continued conversation. Load tests simulating many users are excluded for now.

<a id="timing-requirements"></a>
### Requirements

- <a id="o1"></a>O1. See per-stage timing for any turn; run a load test. Caller: the team running voice-guide. Every turn records its timing, one row per stage in `turn_stages` ([D13](#d13)); load tests are excluded for now ([section 3.2](#excluded)).
- <a id="o2"></a>O2. Measure how each model performs through voice. Caller: the team running voice-guide, on demand: before and after a change to how voice builds the prompt, what a continued conversation carries, or a model or its settings; when choosing a model; and now and then as a baseline, so slow drift shows. Happy path: one command runs the performance test ([D46](#d46), [D47](#d47)) and writes a results file. Failure paths: a failed conversation is recorded with its kind and the run goes on; a usage limit or a failed login stops the run, keeping what finished; a missing or changed memory-test file stops it before it starts; the API route needs a budget and stops before passing it.

<a id="timing-how"></a>
### How it works

<a id="d28"></a>
> #### D28. Load simulated locally with fakes
> - Decision: load tests run locally against fakes for the model and speech, so simulating 1,000 users costs nothing.
> - Needed by: [NFR2 scalability](#nfr2); [O1](#o1).
> - Assumes: the fakes behave like the real services in timing shape, not in content.
> - Why: shows where voice-guide's own code and database stop keeping up, without a provider bill.
> - Trade-off: provider limits and real latencies are not tested.
> - Alternatives rejected: load tests against real providers (cost, rate limits).
> - Status: accepted.
> - Enforced by: the model's fake provider ([D25](#d25)).

<a id="d46"></a>
> #### D46. Model tests through voice, on demand
> - Decision: a test program outside voice drives voice's API as a product would, so voice builds every prompt itself; each conversation has its own user and asks for no summary, so none affects another ([D42](#d42), [D39](#d39)). The speed test runs Haiku 5.5, Sonnet 5.5 and Opus 5.5 at three prompt sizes: about 2,000 tokens (the smallest agent), 110,000 (an agent with large documents in its file) and 175,000 (that agent continuing a conversation, the carried turns' limit raised to 250,000 characters). One model at one size is a setup; the setups' conversations take turns. Each conversation records the time to first text ([D13](#d13)) and the share of the prompt read from cache, apart for openings with the agent's layer read fresh or from cache, and later turns. A setup runs as many conversations as a comparison needs to show a 0.3 s change at 80% power and 5% significance, given how much the times vary. Comparing two versions in one run, each with its own voice and database, is excluded for now; until then, each version is run at about the same time of day. Each run writes a new dated results file under `docs/measurements/`: medians and 90th percentiles per setup, each failure's kind, the machine, time of day and versions. The spoken path is measured by repeating `check-speak.sh`. Runs use the subscription route; the API route runs only within a budget, counting every call, [D47](#d47)'s marking included, and stopping before one whose largest possible cost would pass it. Sizes up to voice's own limits run only now and then; the tests never run in CI.
> - Needed by: [O2](#o2); [NFR1 latency](#nfr1); [D13](#d13) (each change measured before and after); [D48](#d48).
> - Assumes: a comparison holds only on the route it ran on; the provider's load changes speed with the time of day, so only conversations run side by side are compared.
> - Why: one conversation per setup can't tell a change from noise. A test sending its own prompt tests a copy of voice's, so changes to how voice builds the prompt, what it carries or the cues it adds go unmeasured. The sizes are prompts voice sends, from the smallest agent to the largest with the carried turns' limit raised.
> - Trade-off: a full run draws from the subscription's usage limits; run one conversation at a time, it says nothing about many users at once ([D28](#d28)); its numbers belong to one machine.
> - Alternatives rejected: an evaluation framework such as promptfoo, DeepEval or Inspect (each sends a prompt the test builds, not voice's); a shell script (setups taking turns, a budget and results files are more than one holds well); a count of conversations fixed in advance (it depends on how much the times vary); comparing runs from different times of day.
> - Status: accepted.
> - Enforced by: the test program's tests, on the fake model provider, that setups take turns, each conversation has its own user, a failed conversation is recorded and the run goes on, a usage limit or a failed login stops it, the API route is skipped without a budget and stops before passing one, and each run writes a new results file; when to run it is guidance only.

<a id="d47"></a>
> #### D47. Memory measured on public interviews, marked by a model
> - Decision: the memory test plays a long conversation into voice as a user's earlier sessions, continues it with the model under test, and asks questions about it. The conversation and its questions, which name it by its sha256, stay outside the repository, since they may be under copyright and describe a real person's life; the repository holds only the test and a small made-up pair of files for its tests, and the results file only scores, the source's name and both files' sha256. The first source is a published interview, spoken between two people over three sessions and just under the carried turns' limit, the narrator as the user and the interviewer as the agent. Questions name the narrator in the third person, since the subscription route adds the account's identity to every prompt. Each has an expected answer, the passage it comes from, and labels for difficulty (said early or late, once or more, the gist or an exact detail, one fact or two far apart); scores are given per label. A question the model answers correctly with no conversation isn't counted. Opus 5.5 marks each answer correct, partial, wrong or missing from the question, the expected answer and its passage, not the whole conversation (some 100,000 tokens a mark); one it can't mark counts as unmarked, never correct. The marker is checked against hand-marked answers before use and when its instructions or model change. A change counts when correct and partial answers move by 2 or more in 10 with no more wrong ones, thresholds fixed before each comparison. The conversations serve voice-guide's own development only, and nothing the test produces is given as their source's.
> - Needed by: [O2](#o2); [U5](#u5); [D42](#d42); [D43](#d43); [D48](#d48).
> - Assumes: a source's terms allow its use for development, checked for each source before its files are prepared; if voice-guide becomes a product, that use is looked at again.
> - Why: speech between two people is less tidy than text a model writes, so the test is no easier than real use; a little-known interview's details aren't in a model's memory, as a famous book's are, so easy questions still count; questions of every difficulty show where a setup starts to forget, where questions of one difficulty pass or fail together.
> - Trade-off: the test can't run from the repository alone; a model trained later on a published conversation may know it, which the check without the conversation shows, and new questions or conversations fix; marking costs a model call per answer.
> - Alternatives rejected: a conversation written by a model (too tidy to be a fair test); a book in the public domain (the model knows its well-known parts); LongMemEval (typed chats, mostly written by models, and well known enough that models may have been tuned on it); conversations of real users (personal data; [NFR3 privacy](#nfr3)).
> - Status: accepted.
> - Enforced by: the test program refusing to run when a file is missing or malformed, a turn's role is neither user nor agent, or the questions name another conversation; a test that a results file holds no answer's text; keeping the files outside the repository is guidance only, for the maintainer running the test.

<a id="appendix-a"></a>
## Appendix A. Terminology

Terms for code, docs and the interface: one meaning each, no synonyms. A term's code name is settled by the first code that uses it.

| Term | Meaning | Not |
|---|---|---|
| agent | The AI that talks: persona, rules, activity, the context kinds it reads, voice settings | coach, assistant, bot |
| agent file | The Markdown file an agent's versions are published from: a settings block, then the persona | seed, definition file |
| screen input | What a product sends about what the user is doing now (the page they are on, a board, an attached file), as named text blocks, with a turn or before the next ([D35](#d35)) | contextual update, page state |
| session context | What a product already knows of the user (a record of their work, a plan), sent when it starts a session, as named documents the agent's version declares ([D35](#d35)) | variables, metadata, dynamic variables |
| document | One named piece of session context; those the agent's version declares reach the conversation's prompt, and those its summary section names reach the summary's call ([D35](#d35), [D39](#d39)) | resume |
| deleted | The status of an agent its workspace deleted, or of the sessions of a conversation its user deleted: shown to no one, used by nothing, every row kept; publishing an agent's file makes it active again ([D44](#d44), [D45](#d45)) | removed, archived, hidden |
| catalog | The agents one workspace owns, as the agents module offers them; new sessions get each agent's newest version from it | registry, library |
| voice | The Go service, `cmd/voice`, holding the conversation, speech, user context and agents modules; it decides how a session's audio and text flow, never what an agent says | the Go service, pipeline |
| a voice | The sound replies are spoken in, such as `af_heart`, as the text-to-speech service names it; an agent file or a session's start chooses one, with a speed ([D23](#d23)); not voice, the service | speaker, persona (which is the agent's text) |
| conversation | A session and the sessions that continued it, which the user sees as one thread ([D43](#d43)). Also the module that runs sessions and their turns (each turn's prompt, the model's reply, what was said), in text only, typed or spoken | dialogue, chat, thread |
| continue | Start a session that carries a conversation on from its newest session ([D43](#d43)) | resume, reopen |
| user context | The module that loads what an agent may know about the user for a session, and saves each session's summary; Go package `usercontext` | guide, memory, hub |
| workspace | Owns agents and is responsible for them; an individual or a company | organization, tenant, builder |
| user | The human who talks to an agent in a session | person, candidate, student, customer |
| product | A workspace's own application that puts its agents in front of its users: its server starts sessions with its product key, and its pages hold the conversation; the test page is one ([W3](#w3)) | client, app, integration, tenant |
| product key | The secret a product's server sends to prove which workspace it acts for; voice-guide keeps only its hash ([D32](#d32)) | API key, secret key |
| permission | What a product key lets its holder do, fixed when the key is made: `run_sessions` or `publish_agents`; each route that takes a key needs one ([D32](#d32)) | scope, role, right |
| user reference | A product's own stable ID for one of its users (not a name or an email address), sent when its server starts a session; it always names the same user ([D32](#d32)) | external ID, customer ID |
| webhook | Where a workspace's product hears that its sessions ended: a URL on the product's server, with the secret that signs deliveries to it ([D40](#d40)) | callback, hook, endpoint |
| delivery | One ended session posted to a workspace's webhook, under an ID kept on every attempt so the product's server drops a repeat ([D40](#d40)) | event, notification, message |
| ticket | What the user's browser holds for one session, signed by voice-guide at the session's start: it works only in that session, reading no more than its conversation's turns, until the session ends or is four hours old ([D32](#d32), [D43](#d43)) | session token, access token |
| test page | voice-guide's own page for trying agents, `web/src/page/`; it acts as a product, its small server in `web/dev/` starting sessions with a development product key ([W3](#w3)) | the page, the web app, demo |
| drop-in client | The script voice serves at `/client/voice-guide.js`, which a product's page loads to hold the conversation in a session its server started ([D41](#d41)) | widget, SDK, embed code |
| member | A human in a workspace who builds or manages its agents | admin, builder |
| speech detection | Judging, frame by frame, how likely the user's audio holds speech, so voice notices them speaking and pausing; Silero's model does it ([D20](#d20)) | VAD, voice activity detection |
| end-of-turn check | Judging from the user's audio, once they pause, whether they have finished; Smart Turn's model does it ([D22](#d22)) | end-of-turn detection, turn detection |
| speech | Speech-to-text and text-to-speech together; also the module that runs them with the audio connection, telling when the user has finished, and interrupting | voice (which is the service) |
| audio connection | A browser's WebRTC connection for one session's audio, held by the server that answered it | call, stream, peer |
| utterance | The user's speech from when speech detection hears it start until a pause, sent to speech-to-text as one item; a turn's words are the final texts of one or more | segment, stretch |
| phrase | A part of an agent's reply that text-to-speech speaks in one go; each of its audio packets is marked with where it ends in the reply. Each text-to-speech implementation chooses how to split a reply into phrases ([D23](#d23)) | piece, chunk, segment |
| session | One sitting of a conversation between a user and an agent version, from its start to its end | call, chat |
| carried session | An earlier session of the user's with the same agent whose turns a new session's prompt holds: one live or with its summary pending when a new conversation started ([D42](#d42)), or any of the conversation a session continues, however old ([D43](#d43)) | previous session, history |
| carried turns | The carried sessions' turns a new session's prompt holds: the newest whole turns within `VOICE_CARRIED_MAX_CHARS` ([D42](#d42), [D43](#d43)) | the carry, history |
| turn | One exchange in a session: the user's words, the agent's reply, the time of each stage | message |
| opening | The first turn of a session whose agent speaks first: no words from the user, and a greeting written from a fixed cue ([D18](#d18)) | greeting turn, first message |
| talking on | The user speaking again after their spoken turn was taken and before any of its reply was heard: the turn is taken back and taken again with all their words ([D26](#d26)) | continuation |
| interrupt | The user taking over while the agent answers or speaks: by a typed turn, or by speech held over the agent ([D37](#d37)) | barge-in, cut in, stop |
| cut | A turn the user interrupted: its whole reply kept, with how much of it they heard ([D36](#d36)). A turn that outlived its server is lost, not cut | truncated |
| context item | Something user context holds about a user, of a declared kind | memory, fact |
| job | A piece of background work in the queue, of a kind one handler runs, with that kind's args ([D15](#d15)) | task, message |
| lease | How long a claimed job is held before another run may claim it ([D15](#d15)) | lock, timeout |
| summary instruction | What an agent's file asks to be noted about one of its sessions once it ends ([D39](#d39)) | summary prompt, analysis plan |
| summary data | The structured part of a session's summary, in the shape its agent's summary schema gives, saved on the session ([D39](#d39)) | assessment, scorecard, report |
| swap point | An interface with implementations chosen by configuration | plugin |
| fake | A working implementation of a port that takes a shortcut, such as set replies at a set pace; used by the core's tests, and by load tests to come | stand-in, dummy, mock, stub |
| session process | The Claude Code process the model service keeps for one session between turns: a disposable cache of the session's prompt and turns, replaced whenever it no longer matches | warm process, held session |
| provider | One way the model service reaches a model, named for whose model and how it is paid for (`claude-subscription`, `claude-api`), or `fake` | the library it uses (agentsdk) |

<a id="appendix-b"></a>
## Appendix B. Conventions

### Identifiers

Every identifier links to its single definition, with its name beside it.

| Prefix | Meaning | Defined in |
|---|---|---|
| U | A use case of a user | Its feature's "Requirements"; listed in [section 3.1](#use-cases) |
| W | A use case of a workspace's member | As U |
| O | A use case of the team running voice-guide | As U |
| F | A failure family that applies across use cases | As U |
| NFR | A quality | [Section 5](#qualities); targets in each feature's "Qualities" |
| A | An assumption | The first section that relies on it |
| D | A design decision | Where the choice is made; indexed in [Appendix C](#appendix-c) |

Identifiers are numbered in order of creation and never reused. A reversed decision stays, marked "superseded by" its replacement.

### What counts as a decision

A choice is a decision if a reviewer could reasonably ask "why not X?". Every such choice gets a decision box with these fields, in this order:
- Decision.
- Needed by.
- Assumes.
- Why.
- Trade-off, when it costs something worth stating.
- Alternatives rejected.
- Status: accepted, or proposed with what settles it.
- Enforced by: the check that fails when the decision is broken, or "guidance only" with the reason.

Technology choices are table rows with the same reasoning in fewer columns.

### Lists

The qualities in [section 2.2](#what-it-is) are ordered by importance, most important first.

### Scope

Included: built and tested now. Excluded for now: where it grows next; not built, not designed unless its decision says so, and the code avoids blocking it where that costs little. Ideas nobody plans to build are not written down.

<a id="appendix-c"></a>
## Appendix C. Decision index

In reading order; labels are kept when decisions are added later.

| ID | Decision | Where |
|---|---|---|
| [D1](#d1) | One service with four fenced modules | [How it works](#modules) |
| [D2](#d2) | Every component behind a swap point | [How it works](#modules) |
| [D31](#d31) | Hexagonal inside each module | [How it works](#modules) |
| [D3](#d3) | One user account; records owned by the workspace holding them | [How it works](#domain) |
| [D4](#d4) | Go for the core service | [Platform](#technology) |
| [D5](#d5) | PostgreSQL 18, the only data store at first: plain tables for the core, JSON columns for per-agent records, pgvector for relevance search | [Platform](#technology) |
| [D6](#d6) | sqlc with pgx for queries; goose for migrations | [Platform](#technology) |
| [D7](#d7) | UUIDv7 for every ID | [Platform](#technology) |
| [D8](#d8) | React with TypeScript in the browser, calling voice directly | [Platform](#technology) |
| [D9](#d9) | Python for the speech-to-text service; TypeScript for the model service | [Platform](#technology) |
| [D10](#d10) | Every part in a container; docker compose locally, the same containers in the cloud; settings from the environment | [Platform](#technology) |
| [D29](#d29) | An API for outside products; the test page is its first client | [Platform](#platform-api) |
| [D11](#d11) | HTTP for agents and sessions, WebRTC for audio | [Platform](#platform-api) |
| [D33](#d33) | Errors as problem details; the version in the path | [Platform](#platform-api) |
| [D12](#d12) | Workspace on every record, user on every record about one; every query filters by workspace but the system's sweeps and the key check | [Platform](#platform-data) |
| [D32](#d32) | A product's server starts each session with its key; the user's browser holds only what voice-guide signed | [Platform](#platform-security) |
| [D41](#d41) | A session's routes and the drop-in client answer pages on any site; a product's routes answer none | [Platform](#platform-security) |
| [D13](#d13) | Every turn timed by stage | [Platform](#platform-observability) |
| [D14](#d14) | No conversation held in a server's memory | [Platform](#platform-scale) |
| [D15](#d15) | Slow work as background jobs, in one PostgreSQL queue for every kind | [Platform](#platform-scale) |
| [D16](#d16) | The reference agent: a mock interviewer | [Agents](#agents-how) |
| [D17](#d17) | Agents stored as versions that never change, published from one file per agent | [Agents](#agents-how) |
| [D44](#d44) | Deleting an agent marks it deleted; nothing is removed | [Agents](#agents-how) |
| [D18](#d18) | An agent that opens warms the model's cache with its opening | [Sessions](#sessions-how) |
| [D35](#d35) | The product sends what it knows when a session starts, and what its screen shows with each turn | [Sessions](#sessions-how) |
| [D38](#d38) | A session ends when the user ends it or starts another with its agent, or after five minutes idle | [Sessions](#sessions-how) |
| [D42](#d42) | A new session ends the user's live one with its agent, and carries what isn't summarized yet | [Sessions](#sessions-how) |
| [D43](#d43) | Continuing a conversation starts a new session that carries it | [Sessions](#sessions-how) |
| [D39](#d39) | A session's summary: written by the model its agent names, with the agent's instruction, read back only by that agent | [Sessions](#sessions-how) |
| [D40](#d40) | A product's server hears each ended session at its webhook: signed, after the summary, the same delivery ID on every attempt | [Sessions](#sessions-how) |
| [D30](#d30) | Start the model before the end of turn is confirmed | [Turns](#pipeline) |
| [D19](#d19) | Audio over WebRTC, in voice | [Turns](#transport) |
| [D20](#d20) | Speech detection on the server | [Turns](#noticing-speech) |
| [D21](#d21) | Moonshine in a small Python service with OpenAI's realtime transcription API | [Turns](#speech-to-text) |
| [D22](#d22) | End of turn: a pause, then Smart Turn, then a maximum wait | [Turns](#end-of-turn) |
| [D23](#d23) | Kokoro on the server, short first phrase | [Turns](#text-to-speech) |
| [D24](#d24) | A layered, cached prompt | [Turns](#the-model) |
| [D25](#d25) | Model access behind a provider-neutral swap point | [Turns](#the-model) |
| [D48](#d48) | Each model's settings in one list in the model service | [Turns](#the-model) |
| [D26](#d26) | Talking on after the end of turn: merge, until the agent speaks | [Turns](#the-model) |
| [D37](#d37) | Speech held over the agent interrupts at once; shorter speech over it is passed over | [Turns](#turns-use-cases) |
| [D36](#d36) | How much of an interrupted reply was heard | [Turns](#turns-how) |
| [D27](#d27) | An agent reads only the context kinds it declares | [User context](#context-how) |
| [D34](#d34) | Loading chooses whole items, in the declared order, within a character limit | [User context](#context-how) |
| [D45](#d45) | Deleting a conversation marks its sessions deleted; nothing is removed | [History](#history-how) |
| [D28](#d28) | Load simulated locally with fakes | [Timing and load](#timing-how) |
| [D46](#d46) | Model tests through voice, on demand | [Timing and load](#timing-how) |
| [D47](#d47) | Memory measured on public interviews, marked by a model | [Timing and load](#timing-how) |

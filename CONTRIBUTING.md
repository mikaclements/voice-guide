# Contributing

How voice-guide is built: setup, commands and layout first, then the rules in numbered sections. [docs/reference/contributing.md](docs/reference/contributing.md) has the same sections in full, with the engineering decisions behind them, and wins where the two differ.

<a id="setup"></a>
### Set up for development

1. Install Go, [golangci-lint](https://golangci-lint.run), Node with npm, [sqlc](https://sqlc.dev), [uv](https://docs.astral.sh/uv/) (which installs the Python the speech-to-text service pins), Docker, Python 3 and OpenSSL. Versions are in `go.mod`, `.golangci-lint-version`, `.node-version` and `.sqlc-version`; sqlc installs with `go install github.com/sqlc-dev/sqlc/cmd/sqlc@v$(cat .sqlc-version)`.
2. Clone, turn on the shared git hooks, and run every check CI runs, the PostgreSQL tests included:

   ```sh
   git clone https://github.com/mikaclements/voice-guide.git
   cd voice-guide
   git config core.hooksPath .githooks
   npm ci
   scripts/check.sh
   ```

<a id="commands"></a>
### Commands

| Command | What it does |
|---|---|
| `scripts/check.sh` | Every check CI runs, with the race detector and the database tests |
| `scripts/format.sh` | Formats every Go, TypeScript, JSON and Python file, or those named; `--check` only reports |
| `scripts/up.sh` | Runs all of voice-guide in Docker, nothing else needed, with the test page at http://127.0.0.1:5173 and a database of its own (`voice_app`); the model on the Claude API or `MODEL_PROVIDER=fake`. Makes `.env` if missing and asks for a missing key. Ctrl-C stops it; `scripts/up.sh down` removes the containers, keeping the data |
| `scripts/run.sh` | Runs voice-guide from this checkout for development, with the settings in `.env` and the test page at http://127.0.0.1:5173; Kokoro on the Mac's GPU with `KOKORO=mlx`. The first run saves settings given in the shell to `.env` and asks for a missing key. Ctrl-C stops it |
| `scripts/kokoro-mlx.sh` | Kokoro on the Mac's GPU through Apple's MLX, at http://127.0.0.1:8882; `scripts/run.sh` starts it with `KOKORO=mlx`. Needs Apple silicon and uv; installs about 0.9 GB under `~/Library/Caches/voice-guide/`, removed by deleting that folder |
| `scripts/web.sh` | Serves the test page alone, to restart it; started before `scripts/run.sh`, it keeps port 5173. It plays the product's server: starts sessions with the development product key for the placeholder user, and publishes the agent files its Agents tab writes to `seed/local/agents/` |
| `scripts/demo.sh` | Serves the test embedding at http://127.0.0.1:5190 ([Try it embedded](README.md#embedded)), beside `scripts/run.sh` |
| `scripts/publish.sh` | Publishes changed files in `agents/` as new versions; `VOICE_AGENTS_DIR` and `VOICE_WORKSPACE_ID` name another folder and workspace |
| `scripts/build-client.sh` | Builds the drop-in client into `web/dist-client/` when its sources changed; voice serves the new build at the next load |
| `scripts/sqlc.sh generate` | Regenerates the query code after a query or migration changes; `diff` checks it is current |
| `scripts/migrate.sh` | Applies new migrations to the database in `.env`, without a restart |
| `scripts/product-key.sh create [--permissions run_sessions,publish_agents]\|list\|revoke ID` | The workspace's product keys. `create` shows a new key once, since only its hash is kept; it may run sessions unless `--permissions` names others, and its permissions never change |
| `scripts/webhook.sh set URL\|rotate\|show` | The workspace's webhook. `set` shows the signing secret once, the first time; `rotate` replaces it |
| `scripts/workspace.sh create NAME` | Adds a workspace, so each product has its own agents, keys and webhook; shows its ID and first product key once. The other scripts take the ID in `VOICE_WORKSPACE_ID` |

The hooks check and never rewrite: a commit checks formatting, ignored files and the message form; a push runs the docs check, lint, dead code, and the Go, TypeScript and Python tests. CI repeats them with the race detector and the database. The docs' speed numbers come from `.claude/skills/measure/`.

<a id="where-things-are"></a>
### Where things are

| Path | What lives there |
|---|---|
| `cmd/voice/` | voice's entry point, wiring the modules together |
| `cmd/migrate/`, `cmd/publish/`, `cmd/productkey/`, `cmd/webhook/` | The programs behind `scripts/migrate.sh`, `publish.sh`, `product-key.sh` and `webhook.sh` |
| `cmd/checkspeak/` | Plays a browser talking to an agent, for the speed checks in `.claude/skills/measure/` |
| `internal/conversation/` | Sessions and their turns, in text: prompts, the model's replies, the HTTP API for agents, sessions and typed turns, and the webhook at a session's end |
| `internal/speech/` | A session's WebRTC audio: the user's speech into turns (speech detection, speech-to-text, the end-of-turn check) and the agent's replies spoken (Kokoro), each with a fake |
| `internal/usercontext/` | Loads what an agent may know about the user and saves each session's summary; imports no other module |
| `internal/agents/` | The agents and their published versions, and the routes that publish, read and delete one |
| `internal/api/` | The one router: every route behind its credential check (a product key or a ticket); also serves the drop-in client |
| `internal/ticket/`, `internal/productkey/`, `internal/access/` | Tickets, product keys, and the caller a credential names |
| `internal/jobs/` | Background jobs (summaries, webhook deliveries), claimed from PostgreSQL |
| `internal/pgtest/` | A freshly migrated database for each database test |
| `internal/redacttest/` | Tests that a value holding a secret never shows it |
| `api/` | `openapi.yaml`: every route and the webhook, for products to generate client types from |
| `agents/` | The agents, one Markdown file each: a settings block, then the persona |
| `migrations/` | Database migrations (goose), numbered across modules |
| `web/` | `src/page/` the test page (React, public API only), `src/client/` the drop-in client, `dev/` the product's server stand-in the dev server mounts |
| `examples/job-board/` | The test embedding: a small job board with an agent on its page, as a product would |
| `services/model/` | The model service: one streaming API over the Claude API, a Claude subscription, or a fake |
| `services/stt/` | The speech-to-text service (Python): Moonshine behind OpenAI's realtime transcription API, and the end-of-turn check |
| `services/kokoro-mlx/` | Kokoro on Apple's MLX, with the API voice uses |
| `seed/` | The placeholder user's reference and resume, for the test page's and the test embedding's sessions; git-ignored `seed/local/` holds the developer's own files in their place and the test page's agents |
| `compose.yaml` | The local runtime: PostgreSQL, Kokoro and speech-to-text; the `app` profile adds voice, its setup, the model service and the test page, built by `Dockerfile` |
| `CLAUDE.md`, `.claude/` | Instructions, skills and hooks for AI coding assistants |

## 1. Principles

- Use what's standard, in its simplest form.
- Measure before making anything faster.
- Every decision says what checks it.
- No abstraction without a planned second implementation; storage is the exception, always behind a port.
- Every line has an owner who can explain it, AI-written code included.

## 2. Style and formatting

- Run `scripts/format.sh`; the hooks and CI check it.
- Use the design's terms, with no synonyms.
- Write the fewest words that make the point, in plain, exact terms anyone can follow without it reading as simplified; give an example only where an idea is hard to follow without one; say what is true now, and leave history to the commit.
- Comments say why in one or two lines and never restate the code; the evidence behind a number goes in the commit or the design. They never cite doc labels, and cite only official standards or regulations.

## 3. Go guidelines

- Small interfaces, declared where they're used; no dead code.
- `context.Context` comes first and is never stored.
- Errors are always handled and wrapped with what was being done.
- No global state; everything is passed in at startup.
- A program checks its dependencies at start, with a deadline, so a missing database stops it with a message instead of a hang.
- Code that deals with time takes a clock, so tests never sleep.
- Idiomatic Go over clever Go.

## 4. Sync, async and streaming

- Every piece of work is synchronous, streamed, concurrent within a turn, or a background job; pick the kind first ([the kinds](docs/reference/contributing.md#concurrency)).
- Every goroutine, a library's included, has an owner that stops it and waits for it.
- Channels are bounded, and cancelling is a normal way to stop.
- Anything that must survive a restart goes in the database, never only in memory.

## 5. Modules and hexagonal layout

- Four modules with walls between them: conversation, speech, user context and agents. Speech calls conversation, never the reverse.
- In each, the core holds the rules; HTTP, WebRTC, speech, the model and the database plug in as adapters in subfolders, each with a fake from its first day.
- Ports are for I/O only (storage always, a vendor only where a second real implementation is planned); the rules are called directly.
- Only the programs in `cmd/` wire things together, and a vendor's package is used only by its adapter.
- The router, tickets, product keys and the caller sit outside the modules, so any module's HTTP part plugs into the router.

## 6. API

- Every endpoint is designed for an outside product to call, and the test page uses nothing else.
- HTTP for agents, sessions and typed turns, replies streamed as they are written; WebRTC for audio.
- A request that creates something carries the caller's ID, so a repeat does no harm.
- A product's server calls with its product key, the user's browser with a ticket for its session; each route takes only the credential meant for it, and a page on any site may call only the browser's routes.
- Errors use the standard problem details format, and API paths start with `/v1/`.
- `api/openapi.yaml` describes every route and the webhook; a route change updates it in the same pull request.

## 7. Persistence

- PostgreSQL, with SQL checked by sqlc, migrations run by goose, and UUIDv7 IDs.
- Every record carries its workspace, and its user when it is about one; every query filters by workspace, but for a few system sweeps and the product key lookup.
- Modules other than conversation keep their tables in their own schema; only store adapters touch the database.
- An applied migration is never edited; migrations run once per deploy, never by the service.
- sqlc's generated code is committed and never edited; `scripts/sqlc.sh generate` rewrites it.

## 8. Testing

- Cores are tested with fakes: no network, no real vendors, no sleeping.
- Every failure mode in the design gets a test, found before coding by walking each flow through a fixed list of scenarios.
- While building, fix what breaks the obvious path, ordinary use or security; extreme edge cases wait for a later pass, noted in the pull request. One review round per pull request; run the feature end to end once it lands.
- One behaviour per test, named for the rule; helpers named for what they build; example data invented.
- Database code is tested against a real PostgreSQL, a fresh database per test; `scripts/check.sh` runs these tests.
- Speech adapters are tested against recorded vendor output; live vendor tests run by hand from `.claude/skills/measure/`, never in CI.
- CI runs everything under the race detector. Never change a test just to make code pass.

## 9. Logging and timing

- Structured logs with `log/slog`, never holding what a user said, what's known about them, or a credential.
- A vendor's error keeps its status and a fixed reason, never its response body.
- Each turn stores its per-stage timing, speech's stages included: times only.

## 10. Security and privacy

- No personal data in the repository; secrets come from the environment.
- A vendor's process gets only the environment it needs, never the service's secrets.
- Every request is checked against its workspace and user.
- A provider sees only what the agent declares.

## 11. Dependencies

- The standard library first; a new dependency is agreed with a maintainer before it's added.
- Each version lives in one place.

## 12. Version control

- Small commits in Conventional Commits form; one idea per pull request.
- A pull request is planned at 300 to 600 added lines. Past 800 goes only a one-idea cleanup or refactor, or a change agreed with a maintainer, who labels it `size-exception`. Removed lines, lockfiles and generated code don't count; docs-only work is exempt.
- Stacked pull requests merge bottom up; when one below changes, the stack is rebased and pushed with `--force-with-lease`, never updated with merge commits.
- A description reads in a minute: before and after, each with an example, then every change and every chosen number with its why, a diagram, the key files and notes.
- The hooks are never skipped. A maintainer merges after review; merged branches stay.

## 13. Workflow

- Agree a change's design with a maintainer before writing its code; update every affected doc in the same change.
- Anything that isn't one plain command gets a script: in `scripts/` if people run it, `scripts/lib/` if only scripts, hooks or CI do, its skill's folder in `.claude/skills/` if only AI coding assistants do.
- Watch every new check fail once before trusting it.
- When review raises a rule, it goes into the standards in the same pull request.
- `CLAUDE.md` and the skills in `.claude/skills/` (`verify`, `drive-session`, `measure`) let AI coding assistants run the project's checks, sessions and measurements, under the same rules as everyone. "Agent" in these docs always means the AI a user talks to.

## 14. Engineering decisions

The choices behind these rules, each with its reasons and what checks it, are in the [reference](docs/reference/contributing.md#decisions).

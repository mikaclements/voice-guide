# voice-guide

A platform that gives AI agents a voice and the context they need. Voice, the Go service, handles speech in and out, turn-taking, interrupting and per-stage timing, loads what an agent may know about the user and saves each session's summary; PostgreSQL holds its data.

## Commands
- Full verification: the `verify` skill, which runs `scripts/check.sh` (CI's checks plus the database tests; needs Docker). Its parts in `scripts/lib/` also run alone: `deadcode.sh`, `check-ts.sh` (after `npm ci` once), `check-py.sh`.
- Format: `scripts/format.sh` (Go, TypeScript, JSON, Python), `scripts/format.sh <file>...`, `scripts/format.sh --check`.
- Lint, with module boundaries: `golangci-lint run ./...`
- Unit tests: `go test ./...`, or `go test ./internal/<module>/...`; CI adds `-race`. Database tests skip unless `TEST_DATABASE_URL` is set, as `scripts/check.sh` does.
- After changing a query or migration: `scripts/sqlc.sh generate` (sqlc's version in `.sqlc-version`); `scripts/migrate.sh` applies a new migration to the `.env` database without a restart. After changing an agent file: `scripts/publish.sh`; the drop-in client: `scripts/build-client.sh`.
- Docs check: `python3 scripts/lib/check_docs.py`, run by the push hook and CI; add `--fix-index` after adding a decision or changing its title. Labels are never renumbered.
- The service: `scripts/run.sh` (Docker services, migrations, seed, `agents/` published, the model service, the test page at 5173, then voice). Replies come from the Claude API with `ANTHROPIC_API_KEY` from `.env`; `MODEL_PROVIDER=claude-subscription` uses the developer's Claude login, `MODEL_PROVIDER=fake` is free. `KOKORO=mlx` runs Kokoro on Apple's MLX instead of the container. The first run saves settings given in the shell into `.env`, and asks at a terminal for a missing API key. Other scripts people run: `scripts/`, listed in `CONTRIBUTING.md`.
- Driving a session from the terminal as a product's server would: the `drive-session` skill. Measuring against the real model and services (the docs' speed numbers): the `measure` skill.
- Git hooks, once per clone: `git config core.hooksPath .githooks`. Commit checks formatting, ignored files and the message form; push runs the docs check, lint, dead code and the Go, TypeScript and Python tests.

## Where things are
- `cmd/voice/` is voice's entry point. Only programs in `cmd/` wire modules together; `cmd/publish/`, `cmd/productkey/`, `cmd/migrate/`, `cmd/webhook/` and `cmd/checkspeak/` wire what each needs.
- Modules: `internal/conversation/`, `internal/speech/`, `internal/usercontext/`, `internal/agents/`. Their HTTP adapters register routes on the one router, `internal/api/`, which checks tickets (`internal/ticket/`) and product keys (`internal/productkey/`) and hands each route the caller (`internal/access/`); these four import no module.
- Agent files: `agents/<name>.md`, one per agent, edited in place; versions are published to the database, never kept as files (design D17).
- Other services: `services/<name>/`. React app: `web/`. Drop-in client, `<voice-guide-session>`: `web/src/client/` (entry `client.ts`; `element.ts`, a thin shell over `joined.ts`), built by `npm run build:client --workspace web`, which `scripts/build-client.sh` runs. Local runtime: `compose.yaml`.
- Versions: Go in `go.mod`, golangci-lint in `.golangci-lint-version` (CI reads it). Module boundaries: the depguard lists in `.golangci.yml`.
- Design, the source of truth for behaviour: `docs/reference/architecture.md`, by feature, each decision (D) boxed with what enforces it; terms in its Appendix A. Read the decisions a change touches first. `ARCHITECTURE.md` retells it for people, with the same top-level sections and the diagrams; the reference wins.
- Scope (design section 3): each capability is included or excluded for now. Don't build excluded ones, and avoid blocking them where that costs little. Ideas nobody plans to build aren't written down.
- Standards, how anything is built: `docs/reference/contributing.md`, with its engineering decisions (E); `CONTRIBUTING.md` retells it for people. The conventions below are an extract; the standards win.

## Conventions
- Sync, async and streaming (standards section 4): pick the kind first. Every goroutine, a vendor's included, has an owner that cancels it and waits for it; channels are bounded; nothing that must survive a restart lives only in memory.
- Terms: the design's Appendix A, with no synonyms in code, docs or UI: voice is the Go service (`cmd/voice`) holding the four modules; speech is speech-to-text, text-to-speech and the module running them with the audio connection, never "voice"; conversation is a session and the sessions that continued it, and the module running sessions and turns in text; user context is Go package `usercontext`.
- Modules (standards section 5): one service, scaled by running more copies. Speech imports conversation, never the reverse, so conversation stays text-only. User context imports no other module and alone touches its tables; conversation calls its service.
- Hexagonal inside each module (design D31): the core, in the module folder, holds the rules and declares small port interfaces, importing only the modules it may use and `internal/access`. Adapters live in subfolders (`http/`, `transport/webrtc/`, `stt/<vendor>/`, `store/postgres/`), and only an adapter imports its vendor (`cmd/checkspeak`, playing the browser for a check, may import Pion). `cmd/voice` wires them in. Each port has a fake adapter from its first day, for the core's tests. Interfaces only for I/O: storage always, so a core never touches the database; a vendor or service only where two real implementations are planned, a fake not counting. Domain logic is called directly. Each swap point (each speech stage, model access, storage) picks its implementation by configuration.
- A new package falls under a depguard list, its core's for an adapter folder, else one allowing only the standard library, until it gets its own. Loosening a list is a visible change in the PR that needs it.
- Nothing may block scale-out:
  - no conversation in a server's memory between requests: any instance serves any turn, and an audio connection reconnects to any instance;
  - workspace ID on every record, user ID on every record about a user, and every query filters by workspace, except the system's sweeps (ending idle sessions, claiming and deleting jobs; one condition for every workspace, reading out only a claimed job) and the product key check (by hash, since the key names the workspace);
  - IDs are UUIDv7, never a central counter;
  - slow work runs as a background job, never inside a request;
  - settings come from the environment.
- Every turn records per-stage timing; a change meant to make something faster is measured before and after.
- Idiomatic Go over clever Go (standards section 3): no reflection or type tricks to save lines; a little copying beats a small shared abstraction, with a shared test helper keeping the copies in line.
- All text (docs, comments, PR text) uses the fewest words that make the point, in plain, exact terms anyone can follow; an example only where an idea is hard to follow without one; what is true now, with no history, dates or drafting notes.
- Comments say why in one or two lines and never restate the code; measurements, history and alternatives go in the commit, the PR or the design. A constant's comment says in one line where its number comes from. Never cite doc labels or section numbers, which get renumbered; cite only an official standard or regulation (an RFC, a law), never another product, project or draft.

## Guardrails
- A change's design is agreed with a maintainer before its code starts.
- Never change a test just to make code pass. If a test looks wrong, stop and explain why; call out a justified test change in the summary and the PR.
- Change only what the change is about: no drive-by refactors or reformatting of unrelated files; other work gets its own small PR.
- No new dependency without approval.
- Fix warnings rather than suppress them; never bypass hooks (`--no-verify`) or weaken a check.
- Never merge a pull request or delete a branch on GitHub; a maintainer merges after review, and merged branches stay.
- Report evidence (commands and output), never just "tests pass", and say what was not run.

## Working agreements
- A task that isn't one plain command gets a script: in `scripts/` if people run it, `scripts/lib/` if other scripts, the hooks or CI do, `.claude/skills/<name>/` if only an agent does. Docs show the script, not the commands.
- Commits: small, saying why, `type(scope): description` with `feat`, `fix`, `test`, `refactor`, `docs`, `build`, `ci` or `chore` (agent setup changes: `chore`). One branch per PR, `type/short-name`; the PR title takes the commit form, the description the template, in about 300 words. Each change, each choice a reviewer could question and each number chosen (a deadline, a limit, a default) gets a bold **Why:**; a number's says where it comes from, as does a one-line comment beside its constant.
- PRs: planned at 300 to 600 added lines, tests and docs included, split by idea, each piece of code with its tests. Past 800, anything but a one-idea cleanup or refactor needs a maintainer's agreement first and their `size-exception` label; under 50, consider joining a neighbouring PR. What counts and the split order: standards E9.
- Every gate is seen failing once before it is trusted: break it on purpose, watch it fail, then watch clean code pass.
- Review feeds the standards: when a comment raises a rule rather than a one-off fix, fix the code, add the rule to `docs/reference/contributing.md` (and here if agents need it on every edit) in the same PR, and reply saying what changed. Never resolve a thread; a maintainer does after checking.

## Gotchas
- macOS's filesystem is case-insensitive: `architecture.md` and `ARCHITECTURE.md` in one folder are the same file.
- Go is formatted by `golangci-lint fmt` (gofmt, goimports) through `scripts/format.sh`, as the git hooks and the Claude hook do; never an IDE's own formatter.
- `golangci-lint fmt` exits 0 on a syntax error; `scripts/format.sh <file>` runs `gofmt -e` first so it fails, and lint catches it at push.
- An import of a module missing from `go.mod` fails typecheck before depguard runs; to see a depguard list refuse a vendor package, add the module first (and remove it after).

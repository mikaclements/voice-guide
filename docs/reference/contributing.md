# Engineering standards

How voice-guide's code is written, tested and reviewed: every rule, and the engineering decisions (E) behind them, for agents. [CONTRIBUTING.md](../../CONTRIBUTING.md) is the short version for people, with the same sections; this document wins where they differ. What the system does and why is in the design, [architecture.md](architecture.md).

The git hooks and CI enforce what a tool can check; review checks the rest.

<a id="principles"></a>
## 1. Principles

- Standard first, then simplest: what reputable Go projects use, in its simplest working form.
- Measure before optimising: speed work follows per-stage timing ([D13 per-stage timing](architecture.md#d13)).
- Every decision names what enforces it: a test, a lint rule, a database constraint, a hook, a deny rule, or "guidance only" with the reason.
- No abstraction without a second implementation in view; storage is the exception ([section 5](#modules); [D2 swap points](architecture.md#d2)).
- Every line has an owner who can explain it, including code an AI wrote.

<a id="style"></a>
## 2. Style and formatting

- Format with `scripts/format.sh`, never an IDE's own formatter ([E1](#e1)).
- Names use the design's terms ([Appendix A](architecture.md#appendix-a)), with no synonyms. A package name is one short lower-case word (`usercontext`). Names don't repeat their package.
- All text, in docs, comments and pull requests, uses the fewest words that make the point, in plain, exact terms anyone can follow without it reading as simplified. An example appears only where an idea is hard to follow without one. Text says what is true now; history belongs in the commit.
- A comment says why, in one or two lines, where the code can't, and never restates the code. Measurements, history, rejected alternatives and longer reasoning go in the commit, the pull request or the design. A constant's comment says in one line where its number comes from: measured, derived or a round guess. Comments never sit inside a call chain and never cite doc labels or section numbers, which get renumbered. They cite only an official standard or regulation the code follows (an RFC, a W3C specification, a law), never another product, project or draft; otherwise they give the reason itself.

<a id="go"></a>
## 3. Go guidelines

- Interfaces are small and declared where they are used. Functions accept interfaces and return concrete types.
- No dead code: a function nothing calls, or production code only tests call, is deleted or moved into a fake ([E15](#e15)).
- `context.Context` is the first parameter of anything that does I/O or may block; it is passed down, never stored in a struct.
- Errors are returned, never ignored, and wrapped (`%w`) with what was being done; callers use `errors.Is` and `errors.As`. A panic is only for a programmer error found at startup.
- No package-level mutable state and no `init` side effects; the `cmd/` program that runs the code passes in every dependency.
- A program checks its dependencies at start, each with a deadline, so an unreachable database stops it with a message instead of hanging.
- Code that measures or waits on time takes a clock, so tests control time instead of sleeping.
- Idiomatic Go over clever Go: no reflection or type tricks to save a few lines. A little copying beats a small shared abstraction; a shared test helper checks what the copies must keep alike, as `internal/redacttest` does for each type holding a secret.

<a id="concurrency"></a>
## 4. Sync, async and streaming

Every piece of work is one of four kinds. Pick the kind first; the rules follow from it.

| Kind | Use when | Examples | Rules |
|---|---|---|---|
| Synchronous | The caller needs the result to go on, and it is quick | Listing agents | A deadline on its context; nothing slow inside |
| Streamed | The result arrives in pieces | Audio; the model's reply | Each stage reads one channel, writes another, and starts on the first piece |
| Concurrent within a turn | It runs beside other work in the turn, which needs its outcome | The model call during the end-of-turn check ([D30](architecture.md#d30)) | Started, waited for and cancelled with the turn |
| Background job | The user shouldn't wait for it | A session's summary | Durable, retried, safe to repeat; never inside a request or a turn ([D15](architecture.md#d15)) |

The design's turn pipeline ([section 9](architecture.md#pipeline)) is the worked example.

Rules for every kind:
- Every goroutine has an owner that starts it, cancels it through its context and waits for it; none outlives its turn or session. A vendor's goroutines count: close what it opened with the call that waits for them (Pion's `GracefulClose`, not `Close`).
- Channels between stages are bounded, so a slow stage slows the one before it instead of piling up memory. Work ahead is bounded, so an interrupt wastes little.
- Cancelling is the normal way a stage stops: on an interrupt, a wrong speculative request, or the session's end. Every stage stops promptly on cancel and releases what it holds.
- Nothing that must survive a restart lives only in a goroutine or a channel; it goes in the database or a background job ([D14](architecture.md#d14)).
- Order within a session is explicit: one turn in flight, each saved before the next prompt is built.

<a id="modules"></a>
## 5. Modules and hexagonal layout

- conversation, speech, user context and agents are modules under `internal/`; speech imports conversation, never the reverse ([D1](architecture.md#d1)). Depguard lists in `.golangci.yml` enforce the boundaries ([E3](#e3)); a list changes only in the pull request that needs it, so every loosening shows in review.
- Each module is hexagonal ([D31](architecture.md#d31)): the core, in the module's folder, holds the rules, declares its ports as small interfaces and imports only what its list allows. Adapters live in subfolders by role and implementation ([E5](#e5)).
- A port is only for I/O: always for storage, so a core never touches the database, and for a vendor or another service only where a second real implementation (not a fake) is planned. The exception is the webhook poster, a port with one implementation, so the network stays out of conversation's tests while the core signs ([D40](architecture.md#d40)). Domain logic is called directly ([D2](architecture.md#d2)).
- Every port has a fake adapter from its first day, for the core's tests and the load tests to come.
- Only `cmd/` programs wire adapters to a core and modules to each other: `cmd/voice` for the service; `cmd/publish`, `cmd/productkey`, `cmd/webhook` and `cmd/checkspeak` for what each needs.
- A vendor's package is imported only by its adapter, except by a `cmd/` program that plays the browser for a check (`cmd/checkspeak`): it may import Pion, as the other side of the connection, and ships in no service.
- The router (`internal/api`), the ticket check (`internal/ticket`), product keys (`internal/productkey`, with its own store adapter) and the caller a credential names (`internal/access`) sit outside the modules and import none, so every module's HTTP adapter registers on the router without importing another module.

<a id="api"></a>
## 6. API

- Every endpoint and message is designed for a product outside voice-guide to call; the test page uses only that API ([D29](architecture.md#d29)).
- HTTP for agents, sessions and typed turns, the reply streamed as server-sent events; WebRTC for audio ([D11](architecture.md#d11)).
- A request that creates something carries an ID the caller chooses, so a repeat has the effect of one ([NFR5 safe retries](architecture.md#nfr5)):
  - Refused because another is in flight (409, or `busy` on the data channel): it wasn't taken, so the caller sends it again with a new ID, unless it was a retry of a request that may have been taken, whose first try may be the one in flight.
  - May have been taken (a server error, a dropped connection, `failed`): sent again with the same ID.
  - Already done: acknowledged and not done again; a repeated turn is never answered or spoken twice, and its text shows at most once.
- A product's server calls with its product key, the user's browser with the ticket voice-guide signed for its session ([D32](architecture.md#d32)). Routes register only through `internal/api`, which adds the check: `HandleProduct` for a product's server's routes, `HandleTicket` for the browser's routes in one session (`{id}` in the path), `HandleSessionEnd` for the session's end. A route that takes a key can't register without naming its permission. [D32](architecture.md#d32) and [D41](architecture.md#d41) say what each accepts and which sites it answers; the router also answers preflights and serves the drop-in client, its one route with no credential, outside `/v1/`.
- Errors are problem details; the version is in the path ([D33](architecture.md#d33)).
- `api/openapi.yaml` describes every route (method, path, credential, request, replies, problem types) and the webhook, for products to generate client types from; a change to a route or its body updates it in the same pull request. A test wiring the router as `cmd/voice` does fails when the router and the file list different routes or a `$ref` resolves to nothing; review checks the bodies.

<a id="persistence"></a>
## 7. Persistence

- PostgreSQL 18 ([D5](architecture.md#d5)); SQL queries checked by sqlc and run with pgx; plain SQL migrations run by goose ([D6](architecture.md#d6)).
- IDs are UUIDv7 ([D7](architecture.md#d7)).
- Every stored record carries its workspace ID, a record about a user also the user's ID, and every query filters by workspace, except the system's own sweeps (ending idle sessions, claiming and deleting background jobs) and the product key check, which finds a key by its hash; [D12](architecture.md#d12) sets how each finds and reads its rows.
- The default schema holds conversation's tables, `workspaces` and `users`, the job queue (`jobs`, owned by `internal/jobs`; a module writes to it only to queue its own kind of job) and `product_keys` (owned by `internal/productkey`). Any other module keeps its tables in its own schema, named for it in the singular (`agent`, `user_context`). Table names are plural. A schema marks the owner but isn't a lock (the service uses one database login), so only a module's own store adapter names its schema in a query ([D1](architecture.md#d1)).
- Only a store adapter touches the database ([D31](architecture.md#d31)).
- An applied migration is never edited. Once anything is released, every migration stays backward compatible with the release before it.
- Migrations live in `migrations/`, numbered across modules, each changing one module's schema. `cmd/migrate` applies them once per deploy, before new instances take traffic; the service never migrates.
- Each store adapter's queries sit beside it in `queries.sql`; `scripts/sqlc.sh generate` makes the `db` package from them and the migrations. The generated code is committed and never edited; CI fails when it isn't current.

<a id="testing"></a>
## 8. Testing

- The core is tested through its ports with fake adapters: no network, no real vendor, no sleeping.
- Every failure mode in a design use case gets a test, and so does every decision box: what it decides and its trade-off.
- Failure modes are found before code, by walking each flow through a fixed list: several copies of the service, a crash mid-step, a dependency slow or at its cap, repeats, races with other paths, settings at their extremes, the user acting mid-flow, order in time. What the design doesn't answer is decided first. Review walks the code through the same list.
- While a feature is built, flaws on the obvious path, failures in ordinary use and security holes are fixed; extreme edge cases (a rare race, a one-second window, a rolling-deploy subtlety) and low findings are noted in the pull request for a later, dedicated pass. One review round per pull request, a second only when a fix touched security; the feature runs end to end as soon as it lands.
- One behaviour per test, named for the rule, not the example value; table-driven where cases share a shape.
- Tests read on their own: helpers are named for what they build (`agentFile`), never for one agent or use case, and example data is invented, so a reader needs no knowledge of the product's agents.
- Concurrency is tested by controlling the clock and the order of events, never by waiting and hoping. CI runs every test under the race detector ([E7](#e7)).
- Go uses the standard `testing` package (a helper library is a new dependency like any other, [section 11](#dependencies)); Python, pytest; TypeScript, Node's own runner.
- Never change a test just to make code pass; call out a justified test change in the pull request.
- What lives in the database (tables, constraints, triggers, store adapters) is tested against a real PostgreSQL, a fresh database per test ([E13](#e13)).
- A speech adapter is tested against a recording of its vendor's real output in its `testdata/`, served by a test server, so it needs no network or vendor. A live test skips unless `TEST_<VENDOR>_URL` names the vendor; `.claude/skills/measure/check-<stage>.sh` starts the vendor in compose and runs it by hand, never in CI, since vendor images are large and their speed depends on the machine.

<a id="logging"></a>
## 9. Logging and timing

- Logs are structured JSON from `log/slog`, on standard output.
- Logs never contain what a user said, a context item, or a credential.
- An error from a vendor or another service keeps its status and a fixed reason, never its response body: a body can quote what the user said, and errors reach logs.
- Per-stage timing, speech's stages included, is stored with each turn and logged ([D13](architecture.md#d13)): times only, never what was said.

<a id="security"></a>
## 10. Security and privacy

- The repository holds only sample data, never personal data.
- Secrets and settings come from the environment ([D10](architecture.md#d10)); a deny rule stops agents reading `.env` files.
- A vendor's process that a service starts gets only the environment variables it needs, named one by one, so the service's secrets stay with it.
- Every request is checked against its workspace and user, even with one placeholder user.
- A model or speech provider gets only what the agent declares ([D27](architecture.md#d27)).

<a id="dependencies"></a>
## 11. Dependencies

- The standard library first; every new dependency is agreed with a maintainer before it is added.
- Each version lives in one place ([E8](#e8)); Dependabot proposes updates ([E7](#e7)).

<a id="version-control"></a>
## 12. Version control

- Commits are small and say why, as Conventional Commits: `type(scope): description`, with `feat`, `fix`, `test`, `refactor`, `docs`, `build`, `ci` or `chore` (`chore` for the agent setup). The commit-msg hook refuses any other form.
- One branch per pull request, named `type/short-name` with its type; titles take the commit form. Descriptions follow the [template](../../.github/pull_request_template.md) (Summary, Diagram, Key files, Notes) and read in a minute, about 300 words: before and after, each with a small example from someone using it, then each change, each choice a reviewer could question and each number chosen (a deadline, a limit, a default) with a bold `Why:`, which for a number says measured, derived from what, or a round guess and when it will be measured. The diagram is plain ASCII in a code block, so it lines up in any font.
- Pull requests stay small, one idea each ([E9](#e9)).
- Work on top of an open pull request is a GitHub stack, merged bottom up; GitHub rebases the pull requests above after each merge. When `main` or a lower pull request changes, the agent rebases the stack and pushes each branch with `--force-with-lease`, never merging one branch into another: GitHub's rebase can't replay a merge commit, so the pull request above would conflict after every merge.
- The git hooks run on every commit and push and are never skipped ([E6](#e6)). A maintainer merges; merged branches stay ([E10](#e10)).

<a id="workflow"></a>
## 13. Workflow

- A change's design is agreed with a maintainer before its code starts.
- A decision goes into its home doc, and every doc it affects, in the same change.
- A task that isn't one plain command gets a script: one people run in `scripts/`, plumbing other scripts, the hooks or CI run in `scripts/lib/`, an agent-only task in its skill's folder (`.claude/skills/<name>/`); docs show the script, not the commands.
- Text-to-speech runs in compose, on the CPU, by default. `KOKORO=mlx` makes `scripts/run.sh` run `scripts/kokoro-mlx.sh` instead: our small server (`services/kokoro-mlx/`) with the API voice uses, on Apple's MLX, outside a container; it needs macOS 14 or later on Apple silicon and `uv`. Packages are pinned by version and hash, wheels only, and the model by revision: about 0.9 GB in the user's cache folder on first run (plus uv's cache), removed by deleting that folder. It runs offline on port 8882 (`KOKORO_MLX_PORT`), beside the container's 8880. CI lints and tests its code but never runs the server, since MLX needs Apple silicon. `TEST_KOKORO_URL` points `check-tts.sh` at either server, to compare them.
- Every gate is seen failing once before it is trusted ([E12](#e12)).
- When a review comment raises a rule rather than a one-off fix, the rule is added here in the same pull request, and the comment gets a reply saying what changed.

<a id="decisions"></a>
## 14. Engineering decisions

The choices behind the rules above, shorter than the design's decisions, which cover the system itself (behaviour, data, concurrency between parts, the technology stack). Labels are never renumbered or reused ([E11](#e11)).

<a id="e1"></a>
#### E1. One formatting script
- Decision: `scripts/format.sh` is the one way to format: Go with `golangci-lint fmt` (gofmt, goimports), TypeScript and JSON with Biome, Python with Ruff. Biome also lints TypeScript in CI, and Ruff lints Python (`scripts/lib/check-py.sh`). Each tool's version lives in one place ([E8](#e8)).
- Needed by: [section 2](#style).
- Why: gofmt is the Go standard; Biome and Ruff each format and lint in one tool; one script and one version of each for people, the editor hook, the git hooks and CI.
- Rejected: gofumpt (stricter, less common); ESLint with Prettier (two tools, though more widely used); Black with Flake8 (two tools); an IDE's own formatter.
- Status: accepted.
- Enforced by: the pre-commit hook and CI; the script fails when Biome or uv is missing, never skipping their files.

<a id="e2"></a>
#### E2. Static checks
- Decision: golangci-lint's standard linters plus depguard, every finding an error; more linters when a need shows.
- Needed by: [section 3](#go); [section 5](#modules).
- Why: the standard set catches real bugs with little noise; findings are errors because warnings get ignored once there are many.
- Rejected: a large linter set from the start.
- Status: accepted.
- Enforced by: the pre-push hook and CI.
- Revisit: when the same review comment comes up twice and a linter could catch it.

<a id="e3"></a>
#### E3. Module boundaries through `internal/` and depguard
- Decision: modules live under `internal/`, each core folder with a depguard allow-list, so importing an unlisted package (another module, a vendor) fails the lint. Any other `internal/` package without its own list falls under one allowing only the standard library.
- Needed by: [section 5](#modules); [D1](architecture.md#d1).
- Why: golangci-lint is the lint gate anyway; with few modules, per-folder lists stay readable.
- Rejected: go-arch-lint (another, less common tool); a custom import test (more code to own).
- Status: accepted.
- Enforced by: the pre-push hook and CI; each list seen failing once on a deliberate break.
- Revisit: when modules multiply and the lists stop reading clearly.

<a id="e4"></a>
#### E4. Repository layout
- Decision: voice at the root (`go.mod`, `cmd/`, `internal/`); agent files in `agents/`; invented sample data for development and tests in `seed/`; each other service in `services/<name>/`; the React app in `web/`; `compose.yaml` at the root. `go.mod`'s `ignore` keeps `node_modules` out of `./...`.
- Needed by: [section 5](#modules).
- Why: Go's own layout for a server; Go tools run from the root; no import paths that repeat `voice`.
- Rejected: every service in its own folder, Go included; `apps/` and `packages/` with Turborepo or Nx.
- Status: accepted.
- Enforced by: guidance only; the folders are visible in every review.

<a id="e5"></a>
#### E5. Adapter folders
- Decision: a module's adapters live in subfolders named by role, then implementation: `http/`, `transport/webrtc/`, `stt/realtime/`, `tts/kokoro/`, `store/postgres/`. A fake is an adapter in its own folder (`stt/fake/`), so tests and load tests share it.
- Needed by: [section 5](#modules); [D31](architecture.md#d31).
- Why: every implementation of a port is in one place, and a swap adds a folder beside the others.
- Rejected: one `adapters/` folder for everything; fakes only inside test files, out of load tests' reach.
- Status: accepted.
- Enforced by: depguard lists per folder; a new adapter folder is held to its core's list until it gets its own.

<a id="e6"></a>
#### E6. Git hooks that check and never rewrite
- Decision: shared hooks in `.githooks/`, turned on with `git config core.hooksPath .githooks`. Pre-commit refuses files git ignores and checks the formatting of what is staged, which is what the commit carries; commit-msg checks the message form; pre-push runs the docs check, lint, the dead-code check, the unit tests, `scripts/lib/check-ts.sh` and `scripts/lib/check-py.sh`.
- Needed by: [section 12](#version-control).
- Why: problems surface before they leave the machine; a hook that changed files would hide what is committed.
- Rejected: hooks that format and re-stage; skipping hooks with `--no-verify`.
- Status: accepted.
- Enforced by: the hooks; deny rules against the usual ways an agent could skip them (`--no-verify` and its abbreviations, `git commit -n`, `git -c core.hooksPath=...`, `--config-env`), which miss some forms (bundled short flags, other letter cases), so CI repeats every check; `scripts/check.sh` warns when a clone hasn't turned the hooks on.

<a id="e7"></a>
#### E7. CI and dependency updates
- Decision: CI runs the hooks' checks on every pull request and push to main, tests under the race detector. Actions are pinned by commit SHA and compose images by digest; the workflow token is read-only and checkout keeps no credentials. Dependabot opens one grouped pull request a week per ecosystem, minor and patch versions only, leaving out the text-to-speech image, whose new builds are measured first.
- Needed by: [section 8](#testing); [section 11](#dependencies).
- Why: the checks hold even when a hook was skipped; pinned actions and images can't change under us; majors are deliberate upgrades.
- Rejected: actions pinned by tag, which can be moved.
- Status: accepted.
- Enforced by: the workflow file; CI seen failing once on a boundary break.

<a id="e8"></a>
#### E8. One home per version
- Decision: each version has one home: Go, `go.mod`; golangci-lint, `.golangci-lint-version`; Node, `.node-version`; sqlc, `.sqlc-version`; the JavaScript tools, the root `package.json` and its lockfile; Python, `services/stt/.python-version`; uv, that service's `pyproject.toml` (`required-version`, which uv checks wherever it runs, the image's build included); the Python packages, `pyproject.toml` and `uv.lock`; Kokoro on MLX's Python and packages, `services/kokoro-mlx/` (`.python-version`, `requirements.in` and the `requirements.txt` compiled from it). CI and the README read them from there.
- Needed by: [section 11](#dependencies).
- Why: a version written in two places drifts once one is updated.
- Rejected: versions repeated in the workflow and the README.
- Status: accepted.
- Enforced by: CI reads each version from its file, so a mismatch can't exist.

<a id="e9"></a>
#### E9. Small pull requests, one idea each
- Decision: a pull request is planned at 300 to 600 added lines, tests and docs included, removed lines not counted, and split by idea, not size. Past 800, a cleanup or refactor that is one idea ships whole; anything else is agreed with a maintainer first. Docs-only work is exempt, and files a tool writes don't count: lockfiles (`package-lock.json`, `go.sum`) and sqlc's code, whose queries and migrations get the review. One under 50 lines is considered for merging into a neighbour. No pull request only prepares for another: a tool ships with what it acts on.
- Needed by: [section 12](#version-control).
- Why: one sitting of careful review, over whole changes, not fragments. Planning at 600 leaves room for what a build finds, so feature work stays under 800; pull requests of 2,000 lines or more took three or four review rounds each, those of a few hundred lines one.
- Rejected: planning at 800 (more than one sitting); a hard cap at the planned size (one more failure path found would cross it or split an idea); splitting a checker from the files it checks; counting lockfiles (one new package can add hundreds of lines nobody reviews line by line); counting removed lines (deletions review fast, and counting them splits cleanups that shrink the code); a hard cap at 800 for a refactor (a split to fit a number reviews worse than the whole idea).
- Status: accepted.
- Enforced by: CI's size job (`scripts/lib/pr_size.py`), which counts added lines the same way, fails past 800 unless a maintainer labels the pull request `size-exception`, and reports the real size, generated files apart. A stacked pull request is counted against the branch below it, read from GitHub's API, since a linked stack's event names main as every base. `.gitattributes` marks generated files, so GitHub collapses them and the size job leaves them out.

<a id="e10"></a>
#### E10. A maintainer merges; branches stay
- Decision: only a maintainer merges, with the button; merged branches stay on GitHub. Agents never merge, delete a GitHub branch, push to `main` or change remotes, and force-push only their own open pull requests' branches, with `--force-with-lease`, to keep a stack's history straight.
- Needed by: [section 12](#version-control).
- Why: a human approves every change, and every branch's history stays visible.
- Rejected: deleting merged branches automatically; no force-push, with stacks kept current by merge commits, which leaves the pull request above conflicting after each merge.
- Status: accepted.
- Enforced by: deny rules in `.claude/settings.json`, holding in every permission mode, against merging, deleting branches (`--delete`, `-d`, a `:branch` refspec, `--prune`, `--mirror`, and their abbreviations), pushing to `main`, force-pushing without a lease (`--force`, `-f`, a `+` refspec), and changing remotes; `--force-with-lease` refuses to overwrite what the agent hasn't seen.

<a id="e11"></a>
#### E11. A docs check on every push
- Decision: `scripts/lib/check_docs.py` checks the tracked docs' links, labels, decision boxes, decision index, coverage, doc pairs and plain ASCII, and every tracked Markdown file for merge conflict markers, on push and in CI. Labels are never renumbered or reused, and a removed one leaves a gap; `--fix-index` rebuilds the index in reading order.
- Needed by: [section 13](#workflow).
- Why: docs that drift mislead every agent that reads them; stable labels keep links and history intact.
- Rejected: renumbering labels in reading order, which breaks links and loses reversed decisions' history.
- Status: accepted.
- Enforced by: the pre-push hook and CI.

<a id="e12"></a>
#### E12. Every gate seen failing once
- Decision: a new check is broken on purpose and seen failing, then passing, before it is trusted; the pull request that adds it shows both.
- Needed by: [section 13](#workflow).
- Why: a check that has never failed may not run at all.
- Rejected: trusting a check because it passes.
- Status: accepted.
- Enforced by: guidance only; the Checked note in each pull request that adds a check.

<a id="e13"></a>
#### E13. What lives in the database tested against a real PostgreSQL
- Decision: tests of tables, constraints, triggers and store adapters run against PostgreSQL itself, the version in `compose.yaml`. Each test gets its own database, copied from a fully migrated template and dropped at the end. The compose database serves them: locally through `scripts/check.sh`, in CI started by the job. Without `TEST_DATABASE_URL` a plain `go test` skips them with a message; in CI they fail instead.
- Needed by: [section 8](#testing); [D12](architecture.md#d12), tested per query.
- Why: what storage must guarantee lives in the database (a trigger, a row lock, constraints), and only the real thing shows it holding. A template copy takes milliseconds, so tests stay fast and never see each other's rows.
- Rejected: testcontainers-go (a large dependency tree); one shared database cleaned between tests (no parallel tests); an in-memory imitation of PostgreSQL (it would test the imitation).
- Status: accepted.
- Enforced by: `internal/pgtest`, which fails these tests in CI when no database is set; the CI job's compose database.

<a id="e15"></a>
#### E15. No dead Go code
- Decision: `scripts/lib/deadcode.sh` runs Go's `deadcode` twice and fails on any finding: with the tests as roots, any function nothing calls; with only the `cmd/` programs as roots, any function only tests reach, outside the fakes and test helpers (`internal/pgtest`, `internal/redacttest`), since production code kept alive by its own tests is dead too. Its version is the `tool` line in `go.mod`.
- Needed by: [section 3](#go).
- Why: golangci-lint's `unused` sees only unexported names, so it passes an exported function that nothing or only a test calls; `deadcode` follows calls from the programs across packages.
- Rejected: staticcheck's unused check (the same per-package limit); a review-only rule (dead code slips in one function at a time).
- Status: accepted.
- Enforced by: `scripts/check.sh`, the pre-push hook and CI.

---
name: verify
description: Run this project's full verification (format, lint with module boundaries, dead code, generated code, unit and database tests under the race detector, the TypeScript and Python checks) and report the evidence. Use before calling any change done.
---

Run `scripts/check.sh`. It starts the compose database (Docker must be running) and runs, in order, stopping at the first failure, the checks CI runs. Run `npm ci` first if `node_modules` is missing; install sqlc if `scripts/sqlc.sh` asks for it.

1. `.githooks/pre-commit`: no committed file that git ignores, and the formatting of what is staged (Go, TypeScript, JSON). If formatting fails, run `scripts/format.sh` once, stage the result and re-check.
2. `python3 scripts/lib/check_docs.py`: links, labels, the decision index.
3. `golangci-lint run ./...`: static checks and module boundaries (depguard).
4. `scripts/lib/deadcode.sh`: no Go function that nothing uses, and none in production code that only tests reach.
5. `scripts/sqlc.sh diff`: the generated code matches the queries and migrations. If not, run `scripts/sqlc.sh generate`.
6. `go test -race ./...` with `TEST_DATABASE_URL` set: unit tests and the store adapters' tests against PostgreSQL, under the race detector.
7. `scripts/lib/check-ts.sh`: TypeScript lint and format check, types and unit tests.
8. `scripts/lib/check-py.sh`: Python lint and format check (Ruff) and tests.

Report a table with each step, its command and pass or fail. For a failure, show the relevant tail of the output and the fix you propose. "All green" without the commands and their results doesn't count; say what was not run.

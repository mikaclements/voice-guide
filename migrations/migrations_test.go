package migrations_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/mikaclements/voice-guide/internal/pgtest"
	"github.com/mikaclements/voice-guide/migrations"
)

const (
	workspace = "01a1de8a-0000-7000-8000-000000000001"
	elsewhere = "01a1de8a-0000-7000-8000-000000000002"
	keeperID  = "01a1de8a-0000-7000-8000-0000000000a1"
)

// databaseWithAgent returns a fresh database holding two workspaces and one
// agent in the first, with no versions yet.
func databaseWithAgent(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool := pgtest.New(t)
	for _, sql := range []string{
		"INSERT INTO workspaces (id, name) VALUES ('" + workspace + "', 'Harbour'), ('" + elsewhere + "', 'Ferry port')",
		"INSERT INTO agent.agents (id, workspace_id) VALUES ('" + keeperID + "', '" + workspace + "')",
	} {
		if _, err := pool.Exec(context.Background(), sql); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	return pool
}

// addVersion inserts one version of the agent, saved for the given workspace.
func addVersion(pool *pgxpool.Pool, workspace string, number int) error {
	_, err := pool.Exec(context.Background(), `
		INSERT INTO agent.agent_versions (workspace_id, agent_id, version, name, description, reads, persona, content_hash)
		VALUES ($1, $2, $3, 'Lighthouse keeper', '', '{}', 'You answer every call from the sea.', 'hash')`,
		workspace, keeperID, number)
	return err
}

// code returns the PostgreSQL error code of err, or "" for no database error.
func code(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code
	}
	return ""
}

func TestMigratingAnUpToDateDatabaseAppliesNothing(t *testing.T) {
	pool := pgtest.New(t)
	applied, err := migrations.Up(context.Background(), pool.Config().ConnString())
	if err != nil || len(applied) != 0 {
		t.Errorf("Up = %d applied, %v; want none", len(applied), err)
	}
}

func TestASavedVersionCanNeitherChangeNorBeRemoved(t *testing.T) {
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 1); err != nil {
		t.Fatalf("add version: %v", err)
	}

	for _, sql := range []string{
		"UPDATE agent.agent_versions SET persona = 'You ignore the sea.'",
		"DELETE FROM agent.agent_versions",
		// CASCADE, since sessions point at versions: without it the foreign key refuses first.
		"TRUNCATE agent.agent_versions CASCADE",
	} {
		if _, err := pool.Exec(context.Background(), sql); code(err) != "23001" {
			t.Errorf("%s: err = %v, want the trigger's refusal", sql, err)
		}
	}
}

func TestVersionNumbersStartAtOne(t *testing.T) {
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 0); code(err) != "23514" {
		t.Errorf("version 0: err = %v, want a check violation", err)
	}
}

func TestAVersionIsSavedOnlyInItsAgentsWorkspace(t *testing.T) {
	pool := databaseWithAgent(t)
	if err := addVersion(pool, elsewhere, 1); code(err) != "23503" {
		t.Errorf("version in another workspace: err = %v, want a foreign key violation", err)
	}
}

func TestAVersionNumberIsGivenOnce(t *testing.T) {
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 1); err != nil {
		t.Fatalf("add version: %v", err)
	}
	if err := addVersion(pool, workspace, 1); code(err) != "23505" {
		t.Errorf("version 1 again: err = %v, want a unique violation", err)
	}
}

func TestASavedVersionStaysFixedEvenWithReplicationTriggersOff(t *testing.T) {
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 1); err != nil {
		t.Fatalf("add version: %v", err)
	}
	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer conn.Release()
	// What a replication tool does, and what a superuser could do to skip ordinary triggers.
	if _, err := conn.Exec(ctx, "SET session_replication_role = replica"); err != nil {
		t.Fatalf("set replication role: %v", err)
	}
	if _, err := conn.Exec(ctx, "UPDATE agent.agent_versions SET persona = 'You ignore the sea.'"); code(err) != "23001" {
		t.Errorf("update as a replica: err = %v, want the trigger's refusal", err)
	}
}

func TestIDsMustBeUUIDv7(t *testing.T) {
	pool := pgtest.New(t)
	const v4 = "6f1c2c3e-8b1a-4c5d-9e7f-0a1b2c3d4e5f"
	for table, sql := range map[string]string{
		"workspaces": "INSERT INTO workspaces (id, name) VALUES ('" + v4 + "', 'Harbour')",
		"agents":     "INSERT INTO workspaces (id, name) VALUES ('" + workspace + "', 'Harbour'); INSERT INTO agent.agents (id, workspace_id) VALUES ('" + v4 + "', '" + workspace + "')",
		"users":      "INSERT INTO users (id) VALUES ('" + v4 + "')",
		"sessions": "INSERT INTO workspaces (id, name) VALUES ('" + workspace + "', 'Harbour'); INSERT INTO agent.agents (id, workspace_id) VALUES ('" + keeperID + "', '" + workspace + "');" +
			" INSERT INTO agent.agent_versions (workspace_id, agent_id, version, name, description, reads, persona, content_hash) VALUES ('" + workspace + "', '" + keeperID + "', 1, 'Lighthouse keeper', '', '{}', 'p', 'h');" +
			" INSERT INTO users (id) VALUES ('" + keeperID + "');" +
			" INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id) VALUES ('" + v4 + "', '" + workspace + "', '" + keeperID + "', '" + keeperID + "', 1, '" + v4 + "')",
	} {
		if _, err := pool.Exec(context.Background(), sql); code(err) != "23514" {
			t.Errorf("%s with a UUIDv4: err = %v, want a check violation", table, err)
		}
	}
}

// beforePermissions is the last migration before product keys held permissions.
const beforePermissions = 32

func TestEveryProductKeyMadeBeforePermissionsCanStillRunSessions(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.New(t)
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Files)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	if _, err := p.DownTo(ctx, beforePermissions); err != nil {
		t.Fatalf("migrate down to before permissions: %v", err)
	}
	pgtest.Exec(t, pool, "INSERT INTO workspaces (id, name) VALUES ('"+workspace+"', 'Harbour')")
	pgtest.Exec(t, pool, "INSERT INTO product_keys (id, workspace_id, hash, display) VALUES (uuidv7(), '"+workspace+"', sha256('older'), 'vgk_older')")
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	var got []string
	if err := pool.QueryRow(ctx, "SELECT permissions FROM product_keys").Scan(&got); err != nil || !slices.Equal(got, []string{"run_sessions"}) {
		t.Errorf("permissions = %v, %v; want run_sessions alone, all such a key could do", got, err)
	}
}

func TestRollingBackPermissionsRevokesEveryKeyThatCouldntRunSessions(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.New(t)
	pgtest.Exec(t, pool, "INSERT INTO workspaces (id, name) VALUES ('"+workspace+"', 'Harbour')")
	pgtest.Exec(t, pool, "INSERT INTO product_keys (id, workspace_id, hash, display, permissions) VALUES"+
		" (uuidv7(), '"+workspace+"', sha256('runs'), 'vgk_runs', '{run_sessions,publish_agents}'),"+
		" (uuidv7(), '"+workspace+"', sha256('agents'), 'vgk_agents', '{publish_agents}')")
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Files)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	if _, err := p.DownTo(ctx, beforePermissions); err != nil {
		t.Fatalf("migrate down to before permissions: %v", err)
	}
	var working []string
	rows, err := pool.Query(ctx, "SELECT display FROM product_keys WHERE revoked_at IS NULL")
	if err == nil {
		working, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil || !slices.Equal(working, []string{"vgk_runs"}) {
		t.Errorf("working keys = %v, %v; want only the one that could run sessions", working, err)
	}
}

func TestAProductKeyHoldsAtLeastOnePermissionAndOnlyKnownOnes(t *testing.T) {
	pool := pgtest.New(t)
	pgtest.Exec(t, pool, "INSERT INTO workspaces (id, name) VALUES ('"+workspace+"', 'Harbour')")
	add := func(permissions string) error {
		_, err := pool.Exec(context.Background(), "INSERT INTO product_keys (id, workspace_id, hash, display, permissions)"+
			" VALUES (uuidv7(), '"+workspace+"', sha256(uuid_send(uuidv7())), 'vgk_test', '"+permissions+"')")
		return err
	}
	for _, refused := range []string{"{}", "{NULL}", "{manage_keys}", "{run_sessions,manage_keys}"} {
		if err := add(refused); code(err) != "23514" {
			t.Errorf("permissions %s: err = %v, want a check violation", refused, err)
		}
	}
	for _, allowed := range []string{"{publish_agents}", "{run_sessions,publish_agents}"} {
		if err := add(allowed); err != nil {
			t.Errorf("permissions %s: %v", allowed, err)
		}
	}
}

// beforeConversations is the last migration before sessions kept their conversation.
const beforeConversations = 34

func TestConversationsMigrateUpMakingEachSessionWithoutOneTheFirstOfItsOwnAndDownWithoutTrace(t *testing.T) {
	ctx := context.Background()
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 1); err != nil {
		t.Fatalf("add version: %v", err)
	}
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Files)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	if _, err := p.DownTo(ctx, beforeConversations); err != nil {
		t.Fatalf("migrate down to before conversations: %v", err)
	}
	const session = "01a1de8a-0000-7000-8000-0000000000e1"
	pgtest.Exec(t, pool, "INSERT INTO users (id) VALUES ('"+keeperID+"')")
	pgtest.Exec(t, pool, "INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id) VALUES ('"+session+"', '"+workspace+"', '"+keeperID+"', '"+keeperID+"', 1, '"+session+"')")
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	var conversation string
	var continues *string
	if err := pool.QueryRow(ctx, "SELECT conversation_id::text, continues_session_id::text FROM sessions").Scan(&conversation, &continues); err != nil || conversation != session || continues != nil {
		t.Errorf("conversation %s, continues %v, %v; want the session's own ID and none", conversation, continues, err)
	}
	// As an instance of the release before saves a session during a deploy.
	const later = "01a1de8a-0000-7000-8000-0000000000e2"
	pgtest.Exec(t, pool, "INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id) VALUES ('"+later+"', '"+workspace+"', '"+keeperID+"', '"+keeperID+"', 1, '"+later+"')")
	if err := pool.QueryRow(ctx, "SELECT conversation_id::text FROM sessions WHERE id = $1", later).Scan(&conversation); err != nil || conversation != later {
		t.Errorf("a session saved without its conversation is in %s, %v; want its own, %s", conversation, err, later)
	}

	if _, err := p.DownTo(ctx, beforeConversations); err != nil {
		t.Fatalf("migrate down again: %v", err)
	}
	var left int
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name = 'sessions' AND column_name IN ('conversation_id', 'continues_session_id'))
		+ (SELECT count(*) FROM pg_indexes WHERE indexname IN ('sessions_continues', 'sessions_by_conversation'))`).Scan(&left); err != nil || left != 0 {
		t.Errorf("%d columns and indexes left after migrating down, %v; want none", left, err)
	}
}

// beforeStatus is the last migration before agents kept a status.
const beforeStatus = 35

func TestAnAgentIsActiveOrDeletedAndItsStatusMigratesDownWithoutTraceAndUpActive(t *testing.T) {
	ctx := context.Background()
	pool := databaseWithAgent(t) // added naming no status, as the release before adds an agent
	var status string
	if err := pool.QueryRow(ctx, "SELECT status FROM agent.agents").Scan(&status); err != nil || status != "active" {
		t.Errorf("an agent added naming no status is %q, %v; want active", status, err)
	}
	if _, err := pool.Exec(ctx, "UPDATE agent.agents SET status = 'archived'"); code(err) != "23514" {
		t.Errorf("status archived: err = %v, want a check violation", err)
	}
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Files)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	if _, err := p.DownTo(ctx, beforeStatus); err != nil {
		t.Fatalf("migrate down to before the status: %v", err)
	}
	var left int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'agent' AND table_name = 'agents' AND column_name IN ('status', 'status_changed_at')").Scan(&left); err != nil || left != 0 {
		t.Errorf("%d columns left after migrating down, %v; want none", left, err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	var sinceAdded bool
	if err := pool.QueryRow(ctx, "SELECT status, status_changed_at = created_at FROM agent.agents").Scan(&status, &sinceAdded); err != nil || status != "active" || !sinceAdded {
		t.Errorf("an agent added before the status is %q, since it was added %v, %v; want active since it was added", status, sinceAdded, err)
	}
}

// beforeSessionStatus is the last migration before sessions kept a status.
const beforeSessionStatus = 36

func TestASessionIsActiveOrDeletedAndItsStatusMigratesDownWithoutTraceAndUpActive(t *testing.T) {
	ctx := context.Background()
	pool := databaseWithAgent(t)
	if err := addVersion(pool, workspace, 1); err != nil {
		t.Fatalf("add version: %v", err)
	}
	pgtest.Exec(t, pool, "INSERT INTO users (id) VALUES ('"+keeperID+"')")
	// Naming no status, as the release before starts a session.
	pgtest.Exec(t, pool, "INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id) VALUES ('"+keeperID+"', '"+workspace+"', '"+keeperID+"', '"+keeperID+"', 1, '"+keeperID+"')")
	var status string
	if err := pool.QueryRow(ctx, "SELECT status FROM sessions").Scan(&status); err != nil || status != "active" {
		t.Errorf("a session started naming no status is %q, %v; want active", status, err)
	}
	if _, err := pool.Exec(ctx, "UPDATE sessions SET status = 'hidden'"); code(err) != "23514" {
		t.Errorf("status hidden: err = %v, want a check violation", err)
	}
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Files)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	if _, err := p.DownTo(ctx, beforeSessionStatus); err != nil {
		t.Fatalf("migrate down to before the status: %v", err)
	}
	var left int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM information_schema.columns WHERE table_name = 'sessions' AND column_name IN ('status', 'status_changed_at')").Scan(&left); err != nil || left != 0 {
		t.Errorf("%d columns left after migrating down, %v; want none", left, err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	var sinceStarted bool
	if err := pool.QueryRow(ctx, "SELECT status, status_changed_at = started_at FROM sessions").Scan(&status, &sinceStarted); err != nil || status != "active" || !sinceStarted {
		t.Errorf("a session started before the status is %q, since it started %v, %v; want active since it started", status, sinceStarted, err)
	}
}

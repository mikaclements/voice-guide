package postgres_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mikaclements/voice-guide/internal/agents"
	"github.com/mikaclements/voice-guide/internal/agents/store/postgres"
)

// status reads an agent's status and when it last changed.
func status(t *testing.T, pool *pgxpool.Pool, agent uuid.UUID) (string, time.Time) {
	t.Helper()
	var s string
	var changed time.Time
	if err := pool.QueryRow(context.Background(), "SELECT status, status_changed_at FROM agent.agents WHERE id = $1", agent).Scan(&s, &changed); err != nil {
		t.Fatalf("read the agent's status: %v", err)
	}
	return s, changed
}

func TestADeletedAgentLeavesTheNewestVersionsAndItsVersionsAreStillRead(t *testing.T) {
	ctx := context.Background()
	s := storeWithWorkspaces(t)
	keeper := agentNamed(keeperID, "Lighthouse keeper")
	save(t, s, keeper, "first")
	keeper.Persona = "You keep the light burning through the storm."
	save(t, s, keeper, "second")
	save(t, s, agentNamed(captainID, "Ferry captain"), "captain")

	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if got, err := s.Newest(ctx, workspace); err != nil || len(got) != 1 || got[0].ID != captainID {
		t.Errorf("Newest = %+v, %v; want the ferry captain alone", got, err)
	}
	for _, number := range []int{1, 2} {
		if v, err := s.Version(ctx, workspace, keeperID, number); err != nil || v.Number != number {
			t.Errorf("Version(%d) = %+v, %v; want it read as before the delete", number, v, err)
		}
	}
	// What the service reads as it starts: a workspace whose every agent is deleted offers none,
	// and that is no failure.
	if err := s.Delete(ctx, workspace, captainID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if got, err := s.Newest(ctx, workspace); err != nil || len(got) != 0 {
		t.Errorf("Newest with every agent deleted = %+v, %v; want none and no error", got, err)
	}
}

func TestADeleteAgainChangesNothingAndOneOutOfReachIsNotFound(t *testing.T) {
	ctx := context.Background()
	pool := poolWithWorkspaces(t)
	s := postgres.New(pool)
	save(t, s, agentNamed(keeperID, "Lighthouse keeper"), "first")
	if _, _, err := s.Save(ctx, elsewhere, agentNamed(captainID, "Ferry captain"), "captain"); err != nil {
		t.Fatalf("Save elsewhere: %v", err)
	}

	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	_, deletedAt := status(t, pool, keeperID)
	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Errorf("Delete again = %v; want no error", err)
	}
	if got, at := status(t, pool, keeperID); got != "deleted" || !at.Equal(deletedAt) {
		t.Errorf("after a second delete: %s since %v; want deleted since the first, %v", got, at, deletedAt)
	}

	for name, id := range map[string]uuid.UUID{"another workspace's": captainID, "never published": uuid.NewV7()} {
		if err := s.Delete(ctx, workspace, id); !errors.Is(err, agents.ErrNotFound) {
			t.Errorf("Delete %s = %v; want ErrNotFound", name, err)
		}
	}
	if got, _ := status(t, pool, captainID); got != "active" {
		t.Errorf("the other workspace's agent is %s; want it active still", got)
	}
}

// Through the checked publish, which the publish script and the API both call.
func TestPublishingADeletedAgentMakesItActiveSavingAVersionOnlyForChangedText(t *testing.T) {
	ctx := context.Background()
	pool := poolWithWorkspaces(t)
	s := postgres.New(pool)
	p := agents.NewPublisher(s, []string{"profile"}, nil)
	keeper := agentNamed(keeperID, "Lighthouse keeper")
	publish := func(a agents.Agent) agents.Published {
		t.Helper()
		res, err := p.Publish(ctx, workspace, []agents.Agent{a})
		if err != nil {
			t.Fatalf("Publish: %v", err)
		}
		return res.Published[0]
	}
	publish(keeper)

	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if got := publish(keeper); got.Number != 1 || got.New {
		t.Errorf("the same text after a delete = %+v; want version 1, nothing saved", got)
	}
	if got, _ := status(t, pool, keeperID); got != "active" {
		t.Errorf("after publishing the same text the agent is %s; want active", got)
	}
	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	keeper.Persona = "You keep the light burning through the storm."
	if got := publish(keeper); got.Number != 2 || !got.New {
		t.Errorf("changed text after a delete = %+v; want version 2, saved", got)
	}
	if got, err := s.Newest(ctx, workspace); err != nil || len(got) != 1 || got[0].Number != 2 {
		t.Errorf("Newest = %+v, %v; want the keeper offered again at version 2", got, err)
	}
}

// whileHeld runs op while another transaction holds the keeper's row through sql, as a publish or a
// delete in flight does, and fails unless op waits for that transaction to commit.
func whileHeld(t *testing.T, pool *pgxpool.Pool, sql string, op func() error) {
	t.Helper()
	ctx := context.Background()
	var wg sync.WaitGroup
	defer wg.Wait() // after the rollback below, which lets op go on
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, sql, keeperID); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	done := make(chan error, 1)
	wg.Go(func() { done <- op() })
	// A round wait, far longer than changing one row takes on this database.
	select {
	case err := <-done:
		t.Fatalf("done while the agent's row was held (err %v); want it to wait its turn", err)
	case <-time.After(200 * time.Millisecond):
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit: %v", err)
	}
	if err := <-done; err != nil {
		t.Fatalf("after its turn: %v", err)
	}
}

// A delete and a publish of one agent at once take turns on the agent's row, and the one that
// takes it later decides whether the agent ends deleted or active.
func TestADeleteAndAPublishOfOneAgentAtOnceTakeTurnsAndTheLaterDecides(t *testing.T) {
	ctx := context.Background()
	pool := poolWithWorkspaces(t)
	s := postgres.New(pool)
	keeper := agentNamed(keeperID, "Lighthouse keeper")
	save(t, s, keeper, "first")

	// A publish in flight holds the row as its save does.
	whileHeld(t, pool, "SELECT id FROM agent.agents WHERE id = $1 FOR UPDATE", func() error { return s.Delete(ctx, workspace, keeperID) })
	if got, _ := status(t, pool, keeperID); got != "deleted" {
		t.Errorf("a delete after a publish leaves the agent %s; want deleted", got)
	}

	save(t, s, keeper, "first")
	// A delete in flight holds the row as its update does.
	whileHeld(t, pool, "UPDATE agent.agents SET status = 'deleted', status_changed_at = now() WHERE id = $1", func() error {
		_, _, err := s.Save(ctx, workspace, keeper, "first")
		return err
	})
	if got, _ := status(t, pool, keeperID); got != "active" {
		t.Errorf("a publish after a delete leaves the agent %s; want active", got)
	}

	// A publish making a deleted agent active holds the row; a delete arriving meanwhile waits and
	// is the later.
	if err := s.Delete(ctx, workspace, keeperID); err != nil {
		t.Fatal(err)
	}
	whileHeld(t, pool, "UPDATE agent.agents SET status = 'active', status_changed_at = now() WHERE id = $1", func() error { return s.Delete(ctx, workspace, keeperID) })
	if got, _ := status(t, pool, keeperID); got != "deleted" {
		t.Errorf("a delete while a publish made the agent active leaves it %s; want deleted", got)
	}
}

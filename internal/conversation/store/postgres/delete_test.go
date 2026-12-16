package postgres_test

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"
	"uuid"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mikaclements/voice-guide/internal/conversation"
)

// statusOf reads a session's status, when it last changed, and its summary's status.
func statusOf(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) (string, time.Time, *string) {
	t.Helper()
	var status string
	var changed time.Time
	var summary *string
	if err := pool.QueryRow(context.Background(), "SELECT status, status_changed_at, summary_status FROM sessions WHERE id = $1", id).Scan(&status, &changed, &summary); err != nil {
		t.Fatalf("read the session's status: %v", err)
	}
	return status, changed, summary
}

func TestADeleteMarksTheWholeConversationEndsItsLiveSessionQueuingNothingAndEveryReadLeavesItOut(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	ctx := context.Background()
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	live, _ := start(t, s, continuing(first), uuid.NewV7()) // ends the first, queuing its summary
	theirs, _ := start(t, s, sessionOn(workspace, uuid.NewV7()), uuid.NewV7())
	if err := s.DeleteConversation(ctx, workspace, user, first.ID); err != nil {
		t.Fatalf("DeleteConversation: %v", err)
	}

	got, _, err := s.ByID(ctx, workspace, user, live.ID)
	if _, _, summary := statusOf(t, pool, live.ID); err != nil || !got.Deleted || !got.Ended() || summary == nil || *summary != "none" || summaryJobs(t, pool) != 1 {
		t.Errorf("live session = %+v, %v, summary %v; want it deleted and ended with none to come, and only the first's summary queued", got, err, summary)
	}
	firstStatus, deletedAt, _ := statusOf(t, pool, first.ID)
	if status, _, _ := statusOf(t, pool, theirs.ID); firstStatus != "deleted" || status != "active" {
		t.Errorf("the first is %s and another user's %s; want deleted and active", firstStatus, status)
	}
	listed, err := s.ListForUser(ctx, workspace, user, uuid.Nil(), 10)
	carried, err2 := s.Unsummarized(ctx, workspace, user, keeperID)
	leftOut, err3 := s.SummariesLeftOut(ctx, workspace, user, keeperID, uuid.NewV7())
	deleted, err4 := s.Deleted(ctx, workspace, user, []uuid.UUID{first.ID, live.ID, theirs.ID})
	if err := errors.Join(err, err2, err3, err4); err != nil || len(listed) != 0 || len(carried) != 0 ||
		!slices.Equal(leftOut, []uuid.UUID{first.ID, live.ID}) || !slices.Equal(deleted, []uuid.UUID{first.ID, live.ID}) {
		t.Errorf("listed %d, carried %v, summaries left out %v, deleted %v, %v; want none listed or carried and both left out and deleted", len(listed), carried, leftOut, deleted, err)
	}
	if _, _, err := s.Start(ctx, continuing(live), uuid.NewV7(), ""); !errors.Is(err, conversation.ErrContinuesUnknown) {
		t.Errorf("a continue of it = %v; want ErrContinuesUnknown", err)
	}

	if err := s.DeleteConversation(ctx, workspace, user, first.ID); err != nil {
		t.Errorf("a repeat = %v; want no error", err)
	}
	if _, at, _ := statusOf(t, pool, first.ID); !at.Equal(deletedAt) {
		t.Errorf("a repeat moved when it was deleted from %v to %v", deletedAt, at)
	}
}

func TestADeleteOutOfReachIsNotFoundAndChangesNothing(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	later, _ := start(t, s, continuing(first), uuid.NewV7())
	theirs, _ := start(t, s, sessionOn(workspace, uuid.NewV7()), uuid.NewV7())
	there, _ := start(t, s, sessionOn(elsewhere, user), uuid.NewV7()) // the same user in another workspace
	for name, id := range map[string]uuid.UUID{"another user's": theirs.ID, "another workspace's": there.ID, "a later session's": later.ID, "unknown": uuid.NewV7()} {
		if err := s.DeleteConversation(context.Background(), workspace, user, id); !errors.Is(err, conversation.ErrNoSuchConversation) {
			t.Errorf("%s: %v; want ErrNoSuchConversation", name, err)
		}
	}
	if n := count(t, pool, "sessions WHERE status = 'deleted'"); n != 0 {
		t.Errorf("%d sessions deleted; want none", n)
	}
}

// holdStarts holds the start lock for the user and the keeper in a transaction, as a start or a
// delete in flight holds it, runs write in it, and runs op once it waits for the lock; then it
// commits and returns op's error.
func holdStarts(t *testing.T, pool *pgxpool.Pool, write func(pgx.Tx) error, op func() error) error {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended(concat($1::uuid, $2::uuid, $3::uuid), 0))", workspace, user, keeperID); err != nil {
		t.Fatalf("lock: %v", err)
	}
	if err := write(tx); err != nil {
		t.Fatalf("write: %v", err)
	}
	done := make(chan error, 1)
	go func() { done <- op() }()
	waitForABlockedQuery(t, pool)
	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit: %v", err)
	}
	return <-done
}

func TestADeleteAndAContinueOfOneConversationAtOnceLeaveTheContinueRefusedOrItsSessionDeleted(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	ctx := context.Background()

	// The continue first: its session, saved as the delete waits, is deleted with the rest.
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	next := continuing(first)
	err := holdStarts(t, pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id, conversation_id, continues_session_id)
			VALUES ($1, $2, $3, $4, 1, $1, $5, $6)`, next.ID, workspace, user, keeperID, first.ID, first.ID)
		return err
	}, func() error { return s.DeleteConversation(ctx, workspace, user, first.ID) })
	if status, _, _ := statusOf(t, pool, next.ID); err != nil || status != "deleted" {
		t.Errorf("a delete waiting on a continue = %v, leaving its session %s; want it deleted too", err, status)
	}

	// The delete first, committed after the continue read the session it continues: the continue
	// waits and is refused.
	other, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	err = holdStarts(t, pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, "UPDATE sessions SET status = 'deleted', ended_at = coalesce(ended_at, now()) WHERE conversation_id = $1", other.ID)
		return err
	}, func() error {
		_, _, err := s.Start(ctx, continuing(other), uuid.NewV7(), "")
		return err
	})
	if n := count(t, pool, "sessions WHERE continues_session_id = '"+other.ID.String()+"'"); !errors.Is(err, conversation.ErrContinuesUnknown) || n != 0 {
		t.Errorf("a continue waiting on a delete = %v, saving %d sessions; want ErrContinuesUnknown and none", err, n)
	}
}

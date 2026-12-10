package postgres_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"uuid"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/conversation"
	"github.com/mikaclements/voice-guide/internal/conversation/store/postgres"
)

// continuing builds a new session for the user of s continuing it, in its conversation.
func continuing(s conversation.Session) conversation.Session {
	next := sessionOn(s.Workspace, s.User)
	next.ConversationID, next.Continues = s.ConversationID, s.ID
	return next
}

func TestASessionIsSavedInItsConversationAndReadWithTheSessionItContinues(t *testing.T) {
	s, _ := storeWithTwoWorkspaces(t)
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	second, _ := start(t, s, continuing(first), uuid.NewV7())
	got, _, err := s.ByID(context.Background(), workspace, user, second.ID)
	if first.ConversationID != first.ID || first.Continues != uuid.Nil() || err != nil || got.ConversationID != first.ID || got.Continues != first.ID {
		t.Errorf("first = %+v, second read back = %+v, %v; want both in the first's conversation, the second continuing it", first, got, err)
	}
}

func TestEveryReadOfASessionShowsTheSessionThatContinuedIt(t *testing.T) {
	s, _ := storeWithTwoWorkspaces(t)
	ctx := context.Background()
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	second, _ := start(t, s, continuing(first), uuid.NewV7())
	byID, _, err := s.ByID(ctx, workspace, user, first.ID)
	inWorkspace, _, err2 := s.InWorkspace(ctx, workspace, first.ID)
	listed, err3 := s.ListForUser(ctx, workspace, user, uuid.Nil(), 10)
	if err := errors.Join(err, err2, err3); err != nil {
		t.Fatalf("read: %v", err)
	}
	for name, got := range map[string]conversation.Session{"ByID": byID, "InWorkspace": inWorkspace, "ListForUser": listed[1]} {
		if got.ID != first.ID || got.ContinuedBy != second.ID {
			t.Errorf("%s = %+v; want the first session, continued by %v", name, got, second.ID)
		}
	}
	if listed[0].ID != second.ID || listed[0].ContinuedBy != uuid.Nil() {
		t.Errorf("the continuing session listed = %+v; want it continued by none", listed[0])
	}
}

func TestARepeatOfAContinueGetsItsSessionBackBeforeTheIndexOnTheSessionContinuedIsChecked(t *testing.T) {
	s, _ := storeWithTwoWorkspaces(t)
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	request := uuid.NewV7()
	continued, _ := start(t, s, continuing(first), request)
	if again, isNew := start(t, s, continuing(first), request); isNew || again.ID != continued.ID {
		t.Errorf("repeat = %v, new %v; want the session the first start saved, %v", again.ID, isNew, continued.ID)
	}
}

func TestTwoContinuesOfOneSessionAtOnceLeaveOneTheOtherRefusedAsContinuedAlready(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Go(func() { _, _, errs[i] = s.Start(context.Background(), continuing(first), uuid.NewV7(), "") })
	}
	wg.Wait()

	var continues int
	var won string
	if err := pool.QueryRow(context.Background(), "SELECT count(*), max(id::text) FROM sessions WHERE continues_session_id = $1", first.ID).Scan(&continues, &won); err != nil {
		t.Fatalf("read the continues: %v", err)
	}
	refused := slices.IndexFunc(errs, func(err error) bool { return errors.Is(err, conversation.ErrContinuedAlready) })
	continued := new(conversation.ContinuedAlreadyError)
	if continues != 1 || refused < 0 || errs[1-refused] != nil || !errors.As(errs[refused], &continued) || continued.By.String() != won {
		t.Errorf("%d sessions continue the first, starts = %v; want one saved, %s, and the other refused naming it", continues, errs, won)
	}
}

func TestAContinueOfAnotherUsersSessionIsRefusedByTheDatabase(t *testing.T) {
	s, _ := storeWithTwoWorkspaces(t)
	theirs, _ := start(t, s, sessionOn(workspace, uuid.NewV7()), uuid.NewV7())
	mine := continuing(theirs)
	mine.User = user
	var pgErr *pgconn.PgError
	if _, _, err := s.Start(context.Background(), mine, uuid.NewV7(), ""); !errors.As(err, &pgErr) || pgErr.Code != "23503" {
		t.Errorf("Start continuing another user's session: %v, want a foreign key violation", err)
	}
}

func TestATurnInFlightInTheContinuedSessionJoinsTheCarryOnceItFinishes(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	turns := postgres.NewTurns(pool)
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	turn := turnOf(first, "My boat is the Tern.")
	startTurn(t, turns, turn)
	second, _ := start(t, s, continuing(first), uuid.NewV7()) // ends the first, its turn still in flight

	carried := func() int {
		got, err := turns.ConversationBefore(context.Background(), workspace, user, first.ID, second.ID, 1000)
		if err != nil {
			t.Fatalf("ConversationBefore: %v", err)
		}
		return len(got)
	}
	before := carried()
	finish(t, turns, &turn, conversation.TurnAnswered, "Aye.")
	if after := carried(); before != 0 || after != 1 {
		t.Errorf("turns carried while in flight %d, once finished %d; want none, then the turn", before, after)
	}
}

func TestConversationBeforeReadsTheNewestWholeTurnsOfTheEarlierSessionsOldestFirst(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	turns := postgres.NewTurns(pool)
	take := func(sess conversation.Session, words, reply string, heard int) {
		turn := turnOf(sess, words)
		startTurn(t, turns, turn)
		finish(t, turns, &turn, conversation.TurnAnswered, reply)
		if heard > 0 {
			turn.Status, turn.Heard = conversation.TurnCut, heard
			if err := turns.Cut(context.Background(), turn); err != nil {
				t.Fatalf("Cut: %v", err)
			}
		}
	}
	// Each turn counts its words and its reply as heard: 7, 7, then 4 and 5 of the cut reply.
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	take(first, "one", "Aye.", 0)
	take(first, "two", "Aye.", 0)
	second, _ := start(t, s, continuing(first), uuid.NewV7())
	take(second, "four", "Aye, aye.", len("Aye, "))
	startTurn(t, turns, turnOf(second, "Still there?")) // in flight
	third, _ := start(t, s, continuing(second), uuid.NewV7())
	later, _ := start(t, s, continuing(third), uuid.NewV7())
	take(later, "later", "Aye.", 0)
	other, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	take(other, "other", "Aye.", 0)

	got, err := turns.ConversationBefore(context.Background(), workspace, user, first.ID, third.ID, 16)
	var words []string
	for _, turn := range got {
		words = append(words, turn.Words)
	}
	if want := []string{"two", "four"}; err != nil || !slices.Equal(words, want) || got[1].HeardReply() != "Aye, " {
		t.Errorf("ConversationBefore = %v, %v; want %v: the newest within the limit, none in flight, started after or of another conversation", words, err, want)
	}
	if got, _ := turns.ConversationBefore(context.Background(), workspace, uuid.NewV7(), first.ID, third.ID, 1000); len(got) != 0 {
		t.Errorf("another user reads %v, want nothing", got)
	}
	if got, _ := turns.ConversationBefore(context.Background(), elsewhere, user, first.ID, third.ID, 1000); len(got) != 0 {
		t.Errorf("another workspace reads %v, want nothing", got)
	}
}

func TestSummariesLeftOutAreEachConversationsSessionsBeforeItsNewestWrittenAndAllOfTheOneContinued(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	withPilot(t, pool)
	ctx := context.Background()
	settle := func(sess conversation.Session, status conversation.SummaryStatus) {
		t.Helper()
		if _, _, err := s.End(ctx, sess.Workspace, sess.User, sess.ID); err != nil {
			t.Fatalf("End: %v", err)
		}
		if err := s.SettleSummary(ctx, sess.Workspace, sess.User, sess.ID, status); err != nil {
			t.Fatalf("SettleSummary: %v", err)
		}
	}
	tides, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	settle(tides, conversation.SummaryWritten)
	tidesNext, _ := start(t, s, continuing(tides), uuid.NewV7())
	settle(tidesNext, conversation.SummaryWritten)
	fog, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	settle(fog, conversation.SummaryWritten)
	fogNext, _ := start(t, s, continuing(fog), uuid.NewV7()) // the user said nothing in it
	settle(fogNext, conversation.SummaryNone)
	// Conversations of two sessions, each written, out of reach: another agent's, another user's and
	// another workspace's.
	pilots := sessionOn(workspace, user)
	pilots.Agent = pilotID
	for _, first := range []conversation.Session{pilots, sessionOn(workspace, uuid.NewV7()), sessionOn(elsewhere, user)} {
		saved, _ := start(t, s, first, uuid.NewV7())
		settle(saved, conversation.SummaryWritten)
		next := continuing(saved)
		next.Agent = saved.Agent
		later, _ := start(t, s, next, uuid.NewV7())
		settle(later, conversation.SummaryWritten)
	}

	got, err := s.SummariesLeftOut(ctx, workspace, user, keeperID, uuid.Nil())
	if err != nil || !slices.Equal(got, []uuid.UUID{tides.ID}) {
		t.Errorf("SummariesLeftOut for a new conversation = %v, %v; want the tides' first session only, %v", got, err, tides.ID)
	}
	got, err = s.SummariesLeftOut(ctx, workspace, user, keeperID, tides.ConversationID)
	if err != nil || !slices.Equal(got, []uuid.UUID{tides.ID, tidesNext.ID}) {
		t.Errorf("SummariesLeftOut continuing the tides = %v, %v; want both its sessions, %v and %v", got, err, tides.ID, tidesNext.ID)
	}
}

// The browser's read of its conversation, against the database: the query's filters, by
// workspace, user and conversation, and the turns' in-flight filter are what keep it to its own.
func TestTheTicketsReadHoldsItsOwnConversationOldestFirstWithoutATurnInFlight(t *testing.T) {
	s, pool := storeWithTwoWorkspaces(t)
	ctx := context.Background()
	turns := postgres.NewTurns(pool)
	take := func(sess conversation.Session, words string) {
		turn := turnOf(sess, words)
		startTurn(t, turns, turn)
		finish(t, turns, &turn, conversation.TurnAnswered, "Aye.")
	}
	otherConversation, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	take(otherConversation, "Another thread.")
	first, _ := start(t, s, sessionOn(workspace, user), uuid.NewV7())
	take(first, "Is the lamp lit?")
	take(first, "And the fog horn?")
	second, _ := start(t, s, continuing(first), uuid.NewV7())
	take(second, "Where is the ferry?")
	// Another user's and another workspace's sessions claiming the same conversation, which no start
	// makes, show the filters hold on their own.
	strangers := sessionOn(workspace, uuid.NewV7())
	strangers.ConversationID = first.ID
	strangers, _ = start(t, s, strangers, uuid.NewV7())
	take(strangers, "Not yours.")
	abroad := sessionOn(elsewhere, user)
	abroad.ConversationID = first.ID
	abroad, _ = start(t, s, abroad, uuid.NewV7())
	take(abroad, "Not here.")
	third, _ := start(t, s, continuing(second), uuid.NewV7())
	take(third, "Back again.")
	startTurn(t, turns, turnOf(third, "Still there?")) // in flight

	svc := conversation.NewService(nil, s, turns, nil, nil, conversation.Settings{})
	got, err := svc.ConversationSoFar(ctx, access.Caller{Workspace: workspace, User: user, Session: third.ID})
	if err != nil {
		t.Fatalf("ConversationSoFar: %v", err)
	}
	var read []string
	for _, each := range got {
		read = append(read, each.Session.ID.String()+":")
		for _, turn := range each.Turns {
			read = append(read, turn.Words)
		}
	}
	want := []string{first.ID.String() + ":", "Is the lamp lit?", "And the fog horn?", second.ID.String() + ":", "Where is the ferry?", third.ID.String() + ":", "Back again."}
	if !slices.Equal(read, want) {
		t.Errorf("ConversationSoFar = %v\nwant %v: its own conversation oldest first, itself last, no turn in flight", read, want)
	}
	if got[0].Session.EndedAt.IsZero() || !got[2].Session.EndedAt.IsZero() {
		t.Errorf("ends = %v, %v; want the first ended by its continue and the reader's own live", got[0].Session.EndedAt, got[2].Session.EndedAt)
	}
	if _, _, err := s.End(ctx, workspace, user, third.ID); err != nil {
		t.Fatalf("End: %v", err)
	}
	if _, err := svc.ConversationSoFar(ctx, access.Caller{Workspace: workspace, User: user, Session: third.ID}); !errors.Is(err, conversation.ErrSessionEnded) {
		t.Errorf("ConversationSoFar once ended = %v, want ErrSessionEnded", err)
	}
}

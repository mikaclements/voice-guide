package http_test

import (
	"context"
	nethttp "net/http"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/conversation"
)

type conversationRead struct {
	Sessions []struct {
		ID        string     `json:"id"`
		StartedAt time.Time  `json:"started_at"`
		EndedAt   *time.Time `json:"ended_at"`
		Turns     []struct {
			Seq   int    `json:"seq"`
			Words string `json:"words"`
			Reply string `json:"reply"`
			Cut   bool   `json:"cut"`
		} `json:"turns"`
	} `json:"sessions"`
}

func (f *productFixture) readConversation(t *testing.T, session, ticket string) conversationRead {
	t.Helper()
	rec := f.do("GET", "/v1/sessions/"+session+"/conversation", ticket)
	if rec.Code != nethttp.StatusOK {
		t.Fatalf("read the conversation: %d %s", rec.Code, rec.Body)
	}
	// A page on the product's site reads it.
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("Access-Control-Allow-Origin = %q, want *", got)
	}
	for _, field := range []string{"summary", "user", "agent_id"} {
		if strings.Contains(rec.Body.String(), `"`+field) {
			t.Errorf("the read holds %q: %s; the browser reads only the turns and when each session ran", field, rec.Body)
		}
	}
	return decode[conversationRead](t, rec)
}

// continueFrom starts a session for the user continuing the session from, as the product's server does.
func (f *productFixture) continueFrom(t *testing.T, reference, from string) startReply {
	t.Helper()
	rec := f.startContinuing(keeperID, reference, `"`+from+`"`)
	if rec.Code != nethttp.StatusCreated {
		t.Fatalf("continue: %d %s", rec.Code, rec.Body)
	}
	return decode[startReply](t, rec)
}

func TestTheBrowserReadsItsConversationOldestFirstItselfLastWithoutATurnInFlight(t *testing.T) {
	f := newProductFixture(t)
	_, other := f.start(t, "aiko-42", uuid.NewV7())
	f.turn(other.ID, other.Ticket)
	_, first := f.start(t, "aiko-42", uuid.NewV7())
	f.turn(first.ID, first.Ticket)
	f.turn(first.ID, first.Ticket)
	_, strangers := f.start(t, "ben-7", uuid.NewV7())
	f.turn(strangers.ID, strangers.Ticket)
	second := f.continueFrom(t, "aiko-42", first.ID)
	f.turn(second.ID, second.Ticket)
	// A turn still in flight when the page reads is left out until it has finished.
	saved, _, err := f.sessions.InWorkspace(context.Background(), workspace, uuid.MustParse(second.ID))
	if err != nil {
		t.Fatalf("InWorkspace: %v", err)
	}
	inFlight := conversation.Turn{ID: uuid.NewV7(), Workspace: workspace, User: saved.User, Session: saved.ID, RequestID: uuid.NewV7(), Words: "Still there?"}
	if _, err := f.turns.Start(context.Background(), inFlight, 1, time.Minute); err != nil {
		t.Fatalf("Start: %v", err)
	}

	got := f.readConversation(t, second.ID, second.Ticket)
	if len(got.Sessions) != 2 || got.Sessions[0].ID != first.ID || got.Sessions[1].ID != second.ID {
		t.Fatalf("read = %+v; want the first session, then the reader's own", got)
	}
	if earlier, own := got.Sessions[0], got.Sessions[1]; len(earlier.Turns) != 2 || len(own.Turns) != 1 || earlier.EndedAt == nil || own.EndedAt != nil {
		t.Errorf("read = %+v; want the first's two turns, ended, and one of its own, live, none in flight", got)
	}
	if turn := got.Sessions[1].Turns[0]; turn.Seq != 1 || turn.Words != "Is the lamp lit?" || turn.Reply != "Bearing 040." || turn.Cut {
		t.Errorf("own turn = %+v; want turn 1 as the user heard it", turn)
	}
	// The read changes nothing, so a page reloading again reads the same.
	if again := f.readConversation(t, second.ID, second.Ticket); len(again.Sessions) != 2 || len(again.Sessions[1].Turns) != 1 {
		t.Errorf("read again = %+v; want the same", again)
	}
}

func TestASessionContinuingNothingReadsItselfAlone(t *testing.T) {
	f := newProductFixture(t)
	_, started := f.start(t, "aiko-42", uuid.NewV7())
	if got := f.readConversation(t, started.ID, started.Ticket); len(got.Sessions) != 1 || got.Sessions[0].ID != started.ID || len(got.Sessions[0].Turns) != 0 {
		t.Errorf("read = %+v; want the session alone, with no turns yet", got)
	}
}

func TestTheConversationIsReadOnlyWithTheSessionsOwnLiveTicket(t *testing.T) {
	f := newProductFixture(t)
	_, first := f.start(t, "aiko-42", uuid.NewV7())
	second := f.continueFrom(t, "aiko-42", first.ID)
	path := "/v1/sessions/" + second.ID + "/conversation"

	assertProblem(t, f.do("GET", path, first.Ticket), nethttp.StatusNotFound)
	assertProblem(t, f.do("GET", path, f.product), nethttp.StatusUnauthorized)
	f.at = now.Add(4*time.Hour + 6*time.Second) // past the cap and the leeway for clocks apart
	assertProblemType(t, f.do("GET", path, second.Ticket), nethttp.StatusUnauthorized, "/v1/problems/ticket-expired")
	f.at = now
	f.do("POST", "/v1/sessions/"+second.ID+"/end", second.Ticket)
	assertProblemType(t, f.do("GET", path, second.Ticket), nethttp.StatusConflict, "/v1/problems/session-ended")
}

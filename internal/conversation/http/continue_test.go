package http_test

import (
	nethttp "net/http"
	"net/http/httptest"
	"testing"
	"uuid"
)

// startContinuing starts a session with agent for the user the product names, with continues as
// sent in the body: a quoted session ID, or null.
func (f *productFixture) startContinuing(agent uuid.UUID, reference, continues string) *httptest.ResponseRecorder {
	return f.send("POST", "/v1/sessions", f.product, `{"agent_id":"`+agent.String()+`","request_id":"`+uuid.NewV7().String()+
		`","user":"`+reference+`","continues":`+continues+`}`)
}

func TestAStartContinuingASessionNamesItAndANullStartsANewConversation(t *testing.T) {
	f := newProductFixture(t)
	rec := f.startContinuing(keeperID, "aiko-42", "null")
	if rec.Code != nethttp.StatusCreated {
		t.Fatalf("start continuing null: %d %s", rec.Code, rec.Body)
	}
	first := decode[startReply](t, rec)
	if rec := f.startContinuing(keeperID, "aiko-42", `"`+first.ID+`"`); rec.Code != nethttp.StatusCreated {
		t.Errorf("continue: %d %s, want 201", rec.Code, rec.Body)
	}
}

func TestAContinueIsReadWithItsConversationAndTheSessionsEitherSide(t *testing.T) {
	f := newProductFixture(t)
	rec := f.startContinuing(keeperID, "aiko-42", "null")
	if rec.Code != nethttp.StatusCreated {
		t.Fatalf("start continuing null: %d %s", rec.Code, rec.Body)
	}
	first := decode[startReply](t, rec)
	rec = f.startContinuing(keeperID, "aiko-42", `"`+first.ID+`"`)
	if rec.Code != nethttp.StatusCreated {
		t.Fatalf("continue: %d %s", rec.Code, rec.Body)
	}
	second := decode[startReply](t, rec)

	read := func(id string) pastSession {
		return decode[pastSession](t, f.send("GET", "/v1/sessions/"+id, f.product, ""))
	}
	if got := read(first.ID); got.Conversation != first.ID || got.Continues != nil || got.ContinuedBy == nil || *got.ContinuedBy != second.ID {
		t.Errorf("first = %+v; want its own conversation, continuing nothing, continued by %s", got, second.ID)
	}
	if got := read(second.ID); got.Conversation != first.ID || got.Continues == nil || *got.Continues != first.ID || got.ContinuedBy != nil {
		t.Errorf("second = %+v; want the first's conversation, continuing it, continued by nothing", got)
	}
	if listed := f.list(t, "aiko-42", "").Sessions; len(listed) != 2 || listed[0].Conversation != first.ID || listed[1].ContinuedBy == nil {
		t.Errorf("list = %+v; want both sessions with their conversation and who continued the first", listed)
	}
}

func TestAStartContinuingAnotherAgentsSessionIs422OfItsOwnType(t *testing.T) {
	f := newProductFixture(t)
	_, keepers := f.start(t, "aiko-42", uuid.NewV7())
	assertProblemType(t, f.startContinuing(captainID, "aiko-42", `"`+keepers.ID+`"`), nethttp.StatusUnprocessableEntity, "/v1/problems/continues-other-agent")
}

func TestAStartContinuingASessionContinuedAlreadyIs409NamingTheSessionThatContinuedIt(t *testing.T) {
	f := newProductFixture(t)
	_, first := f.start(t, "aiko-42", uuid.NewV7())
	second := decode[startReply](t, f.startContinuing(keeperID, "aiko-42", `"`+first.ID+`"`))

	rec := f.startContinuing(keeperID, "aiko-42", `"`+first.ID+`"`)
	if got := decode[struct {
		Type        string `json:"type"`
		Status      int    `json:"status"`
		ContinuedBy string `json:"continued_by"`
	}](t, rec); rec.Code != nethttp.StatusConflict || rec.Header().Get("Content-Type") != "application/problem+json" ||
		got.Type != "/v1/problems/continued-already" || got.Status != nethttp.StatusConflict || got.ContinuedBy != second.ID {
		t.Errorf("continuing it again: %d %+v; want a 409 problem of type continued-already naming %s", rec.Code, got, second.ID)
	}
}

func TestAStartContinuingASessionOutOfReachIsNotFoundOfItsOwnType(t *testing.T) {
	f := newProductFixture(t)
	_, theirs := f.start(t, "ben-7", uuid.NewV7())
	for name, id := range map[string]string{"unknown": uuid.NewV7().String(), "another user's": theirs.ID} {
		t.Run(name, func(t *testing.T) {
			assertProblemType(t, f.startContinuing(keeperID, "aiko-42", `"`+id+`"`), nethttp.StatusNotFound, "/v1/problems/continues-unknown")
		})
	}
}

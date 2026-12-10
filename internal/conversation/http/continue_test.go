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

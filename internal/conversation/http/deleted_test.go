package http_test

import (
	"context"
	"testing"
	"uuid"

	nethttp "net/http"
)

// An agent deleted while a user's session with it is live: the product's list and starts leave it
// out, while the live session takes its next turn and the user's sessions with it are listed and
// read as before, named by the version they ran on.
func TestADeletedAgentIsOfferedToNoOneAndItsSessionsAreStillListedAndRead(t *testing.T) {
	f := newProductFixture(t)
	_, started := f.start(t, "aiko-42", uuid.NewV7())
	if err := f.versions.Delete(context.Background(), workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}

	list := decode[struct {
		Agents []struct{ ID string } `json:"agents"`
	}](t, f.send("GET", "/v1/agents", f.product, ""))
	if len(list.Agents) != 1 || list.Agents[0].ID != captainID.String() {
		t.Errorf("agents = %+v; want the ferry captain alone", list.Agents)
	}
	rec := f.send("POST", "/v1/sessions", f.product, startFrom("aiko-42", keeperID, uuid.NewV7()))
	if p := decode[problem](t, rec); rec.Code != nethttp.StatusNotFound || p.Detail != "no such agent" {
		t.Errorf("a start with the deleted agent = %d %+v; want 404, no such agent", rec.Code, p)
	}
	if rec := f.startContinuing(keeperID, "aiko-42", `"`+started.ID+`"`); rec.Code != nethttp.StatusNotFound || decode[problem](t, rec).Detail != "no such agent" {
		t.Errorf("a continue with the deleted agent = %d; want 404, no such agent", rec.Code)
	}

	if rec := f.turn(started.ID, started.Ticket); rec.Code != nethttp.StatusOK {
		t.Errorf("the live session's next turn = %d %s; want 200", rec.Code, rec.Body)
	}
	listed := f.list(t, "aiko-42", "")
	if got := idsOf(listed); !sameIDs(got, []string{started.ID}) || listed.Sessions[0].AgentName != "Lighthouse keeper" {
		t.Errorf("the user's sessions = %+v; want the session with the deleted agent, named by its version", listed.Sessions)
	}
	rec = f.send("GET", "/v1/sessions/"+started.ID, f.product, "")
	if got := decode[pastSession](t, rec); rec.Code != nethttp.StatusOK || got.AgentID != keeperID.String() || got.AgentName != "Lighthouse keeper" || len(got.Turns) != 1 {
		t.Errorf("reading the session = %d %+v; want it with its agent by ID and name, and its turn", rec.Code, got)
	}
}

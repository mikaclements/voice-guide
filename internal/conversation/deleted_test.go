package conversation_test

import (
	"context"
	"slices"
	"testing"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/agents"
)

// A session already live when its agent is deleted runs to its end on its version: its turns are
// taken and its summary written, each reading the version by its number.
func TestASessionLiveWhenItsAgentIsDeletedRunsToItsEndAndItsSummaryIsWritten(t *testing.T) {
	h := newServiceOverFakes(t)
	h.publish(t, agents.Agent{ID: keeperID, Name: "Lighthouse keeper", Persona: "You answer every call from the sea.", Summary: instruction})
	s, _ := h.start(t, caller, keeperID, uuid.NewV7())
	if err := agents.NewCatalog(h.agents).Delete(context.Background(), workspace, keeperID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	h.takeTurn(t, turnIn(s.ID, "Is the lamp lit?"))
	h.endAndSummarize(t, s, "Asked after the lamp.")
	if got := h.summaries(t, keeperID); !slices.Equal(got, []string{"Asked after the lamp."}) {
		t.Errorf("summaries = %v; want the session's, written as any session's", got)
	}
}

package conversation_test

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/conversation"
	webhookfake "github.com/mikaclements/voice-guide/internal/conversation/webhook/fake"
)

// deleteConversation deletes the caller's conversation as the product's server does, naming the
// user by the reference startAs gives them.
func (h serviceOverFakes) deleteConversation(c access.Caller, id uuid.UUID) error {
	return h.svc.DeleteConversation(context.Background(), productCaller, "user-"+c.User.String(), id)
}

func TestADeleteMarksTheWholeConversationEndsItsLiveSessionWithNoSummaryAndNothingShowsOrContinuesIt(t *testing.T) {
	h := keeperSummarizing(t)
	first := h.startWithKeeper(t)
	h.takeTurn(t, turnIn(first.ID, "When is high tide?"))
	live := h.continueFrom(t, caller, keeperID, first.ID) // ends the first, its summary queued
	h.takeTurnWith(t, turnIn(live.ID, "And low tide?"), func() {
		if err := h.deleteConversation(caller, first.ID); err != nil {
			t.Fatalf("DeleteConversation: %v", err)
		}
	})

	got := h.read(t, live.ID)
	if !h.read(t, first.ID).Deleted || !got.Deleted || !got.Ended() || got.SummaryStatus != conversation.SummaryNone ||
		!slices.Equal(h.sessions.QueuedSummaries(), []uuid.UUID{first.ID}) {
		t.Errorf("live session = %+v, summaries queued %v; want both deleted, the live one ended with none to come and nothing more queued", got, h.sessions.QueuedSummaries())
	}
	if turns := h.turns.All(); len(turns) != 2 || turns[1].Status != conversation.TurnAnswered {
		t.Errorf("turns = %+v; want the turn in flight as the delete landed finished and saved", turns)
	}
	if _, err := h.svc.TakeTurn(context.Background(), caller, turnIn(live.ID, "Still there?"), func(string) {}); !errors.Is(err, conversation.ErrSessionEnded) {
		t.Errorf("the next turn = %v; want it refused as ended", err)
	}
	if ended, err := h.svc.EndSession(context.Background(), caller, live.ID); err != nil || !ended.Ended() {
		t.Errorf("End = %+v, %v; want it answered as ending an ended session", ended, err)
	}
	loads := h.items.reads
	for _, id := range []uuid.UUID{first.ID, live.ID} {
		if _, _, err := h.startAs(caller, conversation.StartRequest{Agent: keeperID, RequestID: uuid.NewV7(), Continues: id}); !errors.Is(err, conversation.ErrContinuesUnknown) {
			t.Errorf("continuing %v = %v; want ErrContinuesUnknown", id, err)
		}
	}
	if err := h.deleteConversation(caller, first.ID); err != nil || h.items.reads != loads || h.sessions.Count() != 2 {
		t.Errorf("a repeat = %v, with %d loads and %d sessions; want no error, nothing loaded for the refused continues and nothing saved", err, h.items.reads-loads, h.sessions.Count())
	}
}

func TestAConversationWhoseAgentWasDeletedIsDeletedAlike(t *testing.T) {
	h := newServiceOverFakes(t)
	s := h.startWithKeeper(t)
	if err := h.agents.Delete(context.Background(), workspace, keeperID); err != nil {
		t.Fatalf("Delete the agent: %v", err)
	}
	if err := h.deleteConversation(caller, s.ID); err != nil || !h.read(t, s.ID).Deleted {
		t.Errorf("DeleteConversation = %v; want the session deleted", err)
	}
}

func TestAStartCarriesAndLoadsNothingOfADeletedConversation(t *testing.T) {
	h := keeperSummarizing(t)
	tides := h.startWithKeeper(t)
	h.takeTurn(t, turnIn(tides.ID, "When is high tide?"))
	h.endAndSummarize(t, tides, "Tides.")
	fog := h.startWithKeeper(t)
	h.takeTurn(t, turnIn(fog.ID, "Is the fog lifting?"))
	gull := h.startWithKeeper(t) // ends the fog, its summary still to come
	for _, id := range []uuid.UUID{tides.ID, fog.ID} {
		if err := h.deleteConversation(caller, id); err != nil {
			t.Fatalf("DeleteConversation: %v", err)
		}
	}

	s := h.startWithKeeper(t)
	if got := h.loaded(t, s); !slices.Equal(s.CarriedSessions, []uuid.UUID{gull.ID}) || !slices.Equal(got, []string{"Deckhand, two seasons."}) {
		t.Errorf("carried %v and loaded %q; want the gull's session alone carried and no summary of a deleted conversation", s.CarriedSessions, got)
	}
}

func TestATurnLeavesOutWhatItsSessionCarriedOrLoadedOfAConversationDeletedSince(t *testing.T) {
	h := keeperSummarizing(t)
	tides := h.startWithKeeper(t)
	h.takeTurn(t, turnIn(tides.ID, "When is high tide?"))
	h.endAndSummarize(t, tides, "Tides.")
	fog := h.startWithKeeper(t)
	h.takeTurn(t, turnIn(fog.ID, "Is the fog lifting?"))
	s := h.startWithKeeper(t) // carries the fog, its summary still to come, and loads the tides'
	h.takeTurn(t, turnIn(s.ID, "Where were we?"))
	if before := strings.Join(h.stableLayers(t), "\n"); !strings.Contains(before, "Tides.") || !strings.Contains(before, "fog lifting") {
		t.Fatalf("the prompt before the delete = %q; want the tides' summary and the fog's turn", before)
	}

	for _, id := range []uuid.UUID{tides.ID, fog.ID} {
		if err := h.deleteConversation(caller, id); err != nil {
			t.Fatalf("DeleteConversation: %v", err)
		}
	}
	h.takeTurn(t, turnIn(s.ID, "Go on."))
	if after := strings.Join(h.stableLayers(t), "\n"); strings.Contains(after, "Tides.") || strings.Contains(after, "fog lifting") || !strings.Contains(after, "Deckhand") {
		t.Errorf("the prompt after the delete = %q; want neither, the other summary kept", after)
	}
}

func TestADeletedSessionsSummaryJobSettlesNoneWithoutAskingTheModel(t *testing.T) {
	h, s := summarizing(t)
	asked, _ := h.model.Requests()
	if err := h.deleteConversation(caller, s.ID); err != nil {
		t.Fatalf("DeleteConversation: %v", err)
	}
	for _, job := range []func(context.Context, uuid.UUID, uuid.UUID, conversation.SummaryArgs) error{h.svc.Summarize, h.svc.SettleSummary} {
		if err := job(context.Background(), workspace, user, conversation.SummaryArgs{Session: s.ID}); err != nil {
			t.Fatalf("job: %v", err)
		}
	}
	if now, _ := h.model.Requests(); len(now) != len(asked) || len(h.summaries(t, keeperID)) != 0 || h.read(t, s.ID).SummaryStatus != conversation.SummaryNone {
		t.Errorf("model asked %d more times, summaries %q, status %s; want none asked, none saved, settled none",
			len(now)-len(asked), h.summaries(t, keeperID), h.read(t, s.ID).SummaryStatus)
	}
}

// deletingAsAsked deletes a conversation as the model is asked, as a delete landing while a
// summary job waits for its answer.
type deletingAsAsked struct {
	conversation.Model
	delete func()
}

func (m deletingAsAsked) Reply(ctx context.Context, r conversation.ModelRequest) <-chan conversation.ModelEvent {
	m.delete()
	return m.Model.Reply(ctx, r)
}

func TestASummaryJobAskingAsTheDeleteLandsSavesNothing(t *testing.T) {
	h, s := summarizing(t)
	svc := h.instance(deletingAsAsked{Model: h.model, delete: func() {
		if err := h.deleteConversation(caller, s.ID); err != nil {
			t.Errorf("DeleteConversation: %v", err)
		}
	}})
	if err := svc.Summarize(context.Background(), workspace, user, conversation.SummaryArgs{Session: s.ID}); err != nil {
		t.Fatalf("Summarize: %v", err)
	}
	if got := h.summaries(t, keeperID); len(got) != 0 || h.read(t, s.ID).SummaryStatus != conversation.SummaryNone {
		t.Errorf("saved %q, status %s; want nothing saved and the status none", got, h.read(t, s.ID).SummaryStatus)
	}
}

func TestADeliveryTriedAgainAfterTheDeletePostsNothing(t *testing.T) {
	d := newDelivering(t, webhookfake.Answer{Status: 503})
	args := conversation.DeliveryArgs{Session: d.session.ID, Delivery: uuid.NewV7()}
	if err := d.deliver(args); err == nil {
		t.Fatal("Deliver on a 503 = nil; want an error to try again")
	}
	if err := d.svc.DeleteConversation(context.Background(), productCaller, "aiko-42", d.session.ID); err != nil {
		t.Fatalf("DeleteConversation: %v", err)
	}
	if err := d.deliver(args); err != nil || len(d.poster.Posted()) != 1 {
		t.Errorf("Deliver after the delete = %v with %d posted; want nothing more posted and the job done", err, len(d.poster.Posted()))
	}
}

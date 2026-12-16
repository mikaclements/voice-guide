package http_test

import (
	"context"
	"errors"
	nethttp "net/http"
	"strings"
	"testing"
	"uuid"

	sessionsfake "github.com/mikaclements/voice-guide/internal/conversation/store/fake"
	itemsfake "github.com/mikaclements/voice-guide/internal/usercontext/store/fake"
)

func TestADeletedConversationIsLeftOutReadAsNotFoundNotContinuedAndDeletedAgainAlike(t *testing.T) {
	f := newProductFixture(t)
	_, first := f.start(t, "aiko-42", uuid.NewV7())
	later := f.continueFrom(t, "aiko-42", first.ID)
	for _, attempt := range []string{"first", "again"} {
		if rec := f.send("DELETE", "/v1/users/aiko-42/conversations/"+first.ID, f.product, ""); rec.Code != nethttp.StatusNoContent || rec.Body.Len() != 0 {
			t.Errorf("DELETE %s = %d %q; want 204 with no body", attempt, rec.Code, rec.Body)
		}
	}
	if got := f.list(t, "aiko-42", "").Sessions; len(got) != 0 {
		t.Errorf("list = %+v; want the conversation's sessions left out", got)
	}
	for _, id := range []string{first.ID, later.ID} {
		assertProblem(t, f.send("GET", "/v1/sessions/"+id, f.product, ""), nethttp.StatusNotFound)
		assertProblemType(t, f.startContinuing(keeperID, "aiko-42", `"`+id+`"`), nethttp.StatusNotFound, "/v1/problems/continues-unknown")
	}
}

func TestADeleteOutOfReachIsNotFoundAlikeSayingHowAConversationIsNamed(t *testing.T) {
	f := newProductFixture(t)
	_, first := f.start(t, "aiko-42", uuid.NewV7())
	later := f.continueFrom(t, "aiko-42", first.ID)
	_, theirs := f.start(t, "ben-7", uuid.NewV7())
	other := f.productKeyFor(t, uuid.MustParse("01a1de8a-0000-7000-8000-000000000002"))
	for name, tt := range map[string]struct{ path, key string }{
		"another user's":      {"aiko-42/conversations/" + theirs.ID, f.product},
		"another workspace's": {"aiko-42/conversations/" + first.ID, other},
		"a later session's":   {"aiko-42/conversations/" + later.ID, f.product},
		"unknown":             {"aiko-42/conversations/" + uuid.NewV7().String(), f.product},
		"not a UUID":          {"aiko-42/conversations/tides", f.product},
		"an unknown user":     {"nobody/conversations/" + first.ID, f.product},
	} {
		rec := f.send("DELETE", "/v1/users/"+tt.path, tt.key, "")
		if p := decode[problem](t, rec); rec.Code != nethttp.StatusNotFound || !strings.Contains(p.Detail, "named by its first session's ID") {
			t.Errorf("%s: %d %+v; want 404 saying a conversation is named by its first session's ID", name, rec.Code, p)
		}
	}
	assertProblem(t, f.send("DELETE", "/v1/users/"+strings.Repeat("a", 201)+"/conversations/"+first.ID, f.product, ""), nethttp.StatusBadRequest)
	assertProblem(t, f.send("DELETE", "/v1/users/aiko-42/conversations/"+first.ID, first.Ticket, ""), nethttp.StatusUnauthorized)
	if got := f.list(t, "aiko-42", "").Sessions; len(got) != 2 {
		t.Errorf("list = %+v; want both sessions still there", got)
	}
}

// deletingFails is a store of sessions that finds the user and can't delete, as a database that
// went down.
type deletingFails struct{ *sessionsfake.Sessions }

func (deletingFails) DeleteConversation(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) error {
	return errors.New("connection refused by 10.0.0.7:5432")
}

func TestAConversationThatCantBeDeletedIsUnavailableWithoutTheReason(t *testing.T) {
	sessions := sessionsfake.New()
	sessions.AddReference(workspace, uuid.NewV7(), "aiko-42")
	f := fixtureOverStores(t, newFixtureStore(t), deletingFails{sessions}, itemsfake.New())
	rec := f.send("DELETE", "/v1/users/aiko-42/conversations/"+uuid.NewV7().String(), f.productKey(t), "")
	assertProblem(t, rec, nethttp.StatusServiceUnavailable)
	if strings.Contains(rec.Body.String(), "10.0.0.7") {
		t.Errorf("body = %s, want the failure's reason kept from the caller", rec.Body)
	}
}

package http_test

import (
	"context"
	"encoding/json"
	"errors"
	nethttp "net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/agents"
	"github.com/mikaclements/voice-guide/internal/agents/store/fake"
)

// remove sends a DELETE for path with bearer as its credential.
func (f fixture) remove(path, bearer string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("DELETE", path, nil)
	req.Header.Set("Authorization", "Bearer "+bearer)
	rec := httptest.NewRecorder()
	f.rt.ServeHTTP(rec, req)
	return rec
}

// offered returns the IDs of the agents the workspace offers.
func offered(t *testing.T, store agents.Versions, ws uuid.UUID) []uuid.UUID {
	t.Helper()
	list, err := agents.NewCatalog(store).Available(context.Background(), ws)
	if err != nil {
		t.Fatalf("Available: %v", err)
	}
	ids := make([]uuid.UUID, len(list))
	for i, v := range list {
		ids[i] = v.ID
	}
	return ids
}

func TestADeletedAgentIsNotFoundAndADeleteAgainAnswersTheSame(t *testing.T) {
	f := newFixture(t, publishedTwice(t))
	key := f.keyWith(t, access.PublishAgents)
	path := "/v1/agents/" + keeperID.String()
	for _, attempt := range []string{"first", "again"} {
		if rec := f.remove(path, key); rec.Code != nethttp.StatusNoContent || rec.Body.Len() != 0 {
			t.Errorf("DELETE %s = %d %q; want 204 with no body", attempt, rec.Code, rec.Body)
		}
	}
	rec := f.get(path, key)
	var p problem
	if err := json.NewDecoder(rec.Body).Decode(&p); err != nil || rec.Code != nethttp.StatusNotFound || p.Detail != "no such agent" {
		t.Errorf("read after the delete = %d %+v (%v); want 404, no such agent", rec.Code, p, err)
	}
	if got := offered(t, f.store, workspace); len(got) != 0 {
		t.Errorf("the workspace offers %v; want no agent", got)
	}
}

// Another workspace's agent is answered as one never published, as a read answers it, and nothing changes.
func TestADeleteOutOfReachIsNotFoundAlikeAndChangesNothing(t *testing.T) {
	f := newFixture(t, publishedTwice(t))
	key := f.keyWith(t, access.PublishAgents)
	for name, id := range map[string]string{"another workspace's": pilotID.String(), "never published": uuid.NewV7().String(), "not a UUID": "keeper"} {
		rec := f.remove("/v1/agents/"+id, key)
		var p problem
		if err := json.NewDecoder(rec.Body).Decode(&p); err != nil || rec.Code != nethttp.StatusNotFound || p.Detail != "no such agent" {
			t.Errorf("%s: %d %+v (%v); want 404, no such agent", name, rec.Code, p, err)
		}
	}
	if mine, theirs := offered(t, f.store, workspace), offered(t, f.store, elsewhere); len(mine) != 1 || len(theirs) != 1 || theirs[0] != pilotID {
		t.Errorf("offered %v here and %v elsewhere; want each workspace's agent still offered", mine, theirs)
	}
}

func TestDeletingNeedsAKeyThatMayPublish(t *testing.T) {
	f := newFixture(t, publishedTwice(t))
	rec := f.remove("/v1/agents/"+keeperID.String(), f.keyWith(t, access.RunSessions))
	if got := rec.Header().Get("WWW-Authenticate"); rec.Code != nethttp.StatusForbidden || got != `Bearer error="insufficient_scope", scope="publish_agents"` {
		t.Errorf("a key that only runs sessions: %d, WWW-Authenticate %q; want 403 naming publish_agents", rec.Code, got)
	}
	if got := offered(t, f.store, workspace); len(got) != 1 || got[0] != keeperID {
		t.Errorf("the workspace offers %v after a refused delete; want the keeper still", got)
	}
}

// deletingFails is a store that reads and saves fine and can't delete, as a database that went down.
type deletingFails struct{ agents.Versions }

func (deletingFails) Delete(context.Context, uuid.UUID, uuid.UUID) error {
	return errors.New("connection refused by 10.0.0.7:5432")
}

func TestAnAgentThatCantBeDeletedIsUnavailableWithoutTheReason(t *testing.T) {
	f := newFixture(t, deletingFails{publishedTwice(t)})
	rec := f.remove("/v1/agents/"+keeperID.String(), f.keyWith(t, access.PublishAgents))
	if rec.Code != nethttp.StatusServiceUnavailable || strings.Contains(rec.Body.String(), "10.0.0.7") {
		t.Errorf("%d %s; want 503 without the reason", rec.Code, rec.Body)
	}
}

func TestPublishingADeletedAgentMakesItActiveSavingAVersionOnlyForChangedText(t *testing.T) {
	store := fake.New()
	f := newFixture(t, store)
	key := f.keyWith(t, access.PublishAgents)
	path := "/v1/agents/" + keeperID.String()
	file := keeperFile("", "You keep the light.\n")
	f.putFile(t, key, file)

	f.remove(path, key)
	rec := f.putFile(t, key, file)
	if got := decodePublished(t, rec); rec.Code != nethttp.StatusOK || got.Version != 1 {
		t.Errorf("the same file after a delete = %d %+v; want 200, version 1, nothing saved", rec.Code, got)
	}
	if rec := f.get(path, key); rec.Code != nethttp.StatusOK {
		t.Errorf("read after publishing the same file = %d; want 200, the agent active again", rec.Code)
	}
	f.remove(path, key)
	rec = f.putFile(t, key, keeperFile("", "You keep the light burning.\n"))
	if got := decodePublished(t, rec); rec.Code != nethttp.StatusCreated || got.Version != 2 {
		t.Errorf("a changed file after a delete = %d %+v; want 201, version 2", rec.Code, got)
	}
	if got := offered(t, store, workspace); len(got) != 1 || got[0] != keeperID {
		t.Errorf("the workspace offers %v; want the keeper again", got)
	}
}

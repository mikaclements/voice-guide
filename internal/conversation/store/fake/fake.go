// Package fake keeps sessions and their turns in memory: conversation's fake for the core's tests
// and for load tests.
package fake

import (
	"context"
	"encoding/json"
	"slices"
	"sync"
	"time"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/conversation"
)

// Sessions keeps sessions in memory. It is safe for concurrent use.
type Sessions struct {
	mu        sync.Mutex
	byRequest map[request]conversation.Session
	// active is when each session was last active after it started: a turn started, as the
	// turns kept with NewTurnsFor tell it, or it was touched.
	active map[uuid.UUID]time.Time
	now    func() time.Time
	// summaries are the sessions whose summary job an end queued, in order.
	summaries []uuid.UUID
	users     map[userReference]uuid.UUID
}

type request struct{ workspace, user, id uuid.UUID }

type userReference struct {
	workspace uuid.UUID
	reference string
}

// New returns an empty store on the system's clock.
func New() *Sessions {
	return &Sessions{byRequest: make(map[request]conversation.Session), active: make(map[uuid.UUID]time.Time), users: make(map[userReference]uuid.UUID), now: time.Now}
}

// SetClock has the store time sessions and their turns by now, so a test steps it.
func (f *Sessions) SetClock(now func() time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.now = now
}

// UserByReference returns the user a product names by reference in the workspace, if a start added them.
func (f *Sessions) UserByReference(_ context.Context, workspace uuid.UUID, reference string) (uuid.UUID, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	user, ok := f.users[userReference{workspace, reference}]
	return user, ok, nil
}

// AddReference has the workspace's product name user by reference, as its first start for them
// does: for a test whose user already has what earlier sessions left.
func (f *Sessions) AddReference(workspace, user uuid.UUID, reference string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.users[userReference{workspace, reference}] = user
}

// Reference returns the reference the workspace's product names the user by, if a start added one.
func (f *Sessions) Reference(_ context.Context, workspace, user uuid.UUID) (string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for ref, u := range f.users {
		if ref.workspace == workspace && u == user {
			return ref.reference, true, nil
		}
	}
	return "", false, nil
}

// ForRequest returns the session the user started with requestID in the workspace.
func (f *Sessions) ForRequest(_ context.Context, workspace, user, requestID uuid.UUID) (conversation.Session, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.byRequest[request{workspace, user, requestID}]
	return s, ok, nil
}

// Start saves s unless its user already started a session with requestID, adding the reference
// for s's user unless another start added it first, whose user the session is then for. A new
// session ends its user's other live sessions with its agent, as End does. A continue of a deleted
// session is ErrContinuesUnknown.
func (f *Sessions) Start(_ context.Context, s conversation.Session, requestID uuid.UUID, reference string) (conversation.Session, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if reference != "" {
		ref := userReference{s.Workspace, reference}
		if existing, ok := f.users[ref]; ok {
			s.User = existing
		} else {
			f.users[ref] = s.User
		}
	}
	if continued, ok := f.find(s.Workspace, s.Continues); ok && continued.user == s.User && f.byRequest[continued].Deleted {
		return conversation.Session{}, false, conversation.ErrContinuesUnknown
	}
	key := request{s.Workspace, s.User, requestID}
	if existing, ok := f.byRequest[key]; ok {
		return existing, false, nil
	}
	// A session is continued once, as the database's unique index holds.
	for _, other := range f.byRequest {
		if s.Continues != uuid.Nil() && other.Continues == s.Continues {
			return conversation.Session{}, false, &conversation.ContinuedAlreadyError{By: other.ID}
		}
	}
	if continued, ok := f.find(s.Workspace, s.Continues); ok {
		c := f.byRequest[continued]
		c.ContinuedBy = s.ID
		f.byRequest[continued] = c
	}
	s.StartedAt = f.now()
	f.byRequest[key] = s
	for k, other := range f.byRequest {
		if other.Workspace == s.Workspace && other.User == s.User && other.Agent == s.Agent && other.ID != s.ID && other.EndedAt.IsZero() {
			other.EndedAt, other.SummaryStatus = s.StartedAt, conversation.SummaryPending
			f.byRequest[k] = other
			f.summaries = append(f.summaries, other.ID)
		}
	}
	return s, true, nil
}

// Unsummarized returns the IDs of the user's sessions with agent in the workspace, not deleted,
// that are live or whose summary is pending, in the order they started.
func (f *Sessions) Unsummarized(_ context.Context, workspace, user, agent uuid.UUID) ([]uuid.UUID, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var ids []uuid.UUID
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.Agent == agent && !s.Deleted && (s.EndedAt.IsZero() || s.SummaryStatus == conversation.SummaryPending) {
			ids = append(ids, s.ID)
		}
	}
	// UUIDv7 sorts as the time the ID was made.
	slices.SortFunc(ids, uuid.UUID.Compare)
	return ids, nil
}

// SummariesLeftOut returns the IDs of the user's sessions with agent in the workspace that started
// before their conversation's newest session with a summary written, every session of
// conversationID and every deleted session, in the order they started.
func (f *Sessions) SummariesLeftOut(_ context.Context, workspace, user, agent, conversationID uuid.UUID) ([]uuid.UUID, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	newestWritten := map[uuid.UUID]uuid.UUID{} // by conversation
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.SummaryStatus == conversation.SummaryWritten && s.ID.Compare(newestWritten[s.ConversationID]) > 0 {
			newestWritten[s.ConversationID] = s.ID
		}
	}
	var ids []uuid.UUID
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.Agent == agent && (s.Deleted || s.ConversationID == conversationID || s.ID.Compare(newestWritten[s.ConversationID]) < 0) {
			ids = append(ids, s.ID)
		}
	}
	// UUIDv7 sorts as the time the ID was made.
	slices.SortFunc(ids, uuid.UUID.Compare)
	return ids, nil
}

// ByID returns the user's session with id in the workspace.
func (f *Sessions) ByID(_ context.Context, workspace, user, id uuid.UUID) (conversation.Session, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	key, ok := f.find(workspace, id)
	if !ok || key.user != user {
		return conversation.Session{}, false, nil
	}
	return f.byRequest[key], true, nil
}

// InWorkspace returns the session with id in the workspace, whichever user's it is.
func (f *Sessions) InWorkspace(_ context.Context, workspace, id uuid.UUID) (conversation.Session, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	key, ok := f.find(workspace, id)
	if !ok {
		return conversation.Session{}, false, nil
	}
	return f.byRequest[key], true, nil
}

// ListForUser returns up to limit of the user's sessions in the workspace that aren't deleted,
// newest first, those started before the session before, or from the newest for the nil UUID,
// each without its session context, as the database's store lists them.
func (f *Sessions) ListForUser(_ context.Context, workspace, user, before uuid.UUID, limit int) ([]conversation.Session, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var list []conversation.Session
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && !s.Deleted && (before == uuid.Nil() || s.ID.Compare(before) < 0) {
			s.SessionContext = nil
			list = append(list, s)
		}
	}
	// UUIDv7 sorts as the time the ID was made.
	slices.SortFunc(list, func(a, b conversation.Session) int { return b.ID.Compare(a.ID) })
	if len(list) > limit {
		list = list[:limit]
	}
	return list, nil
}

// OfConversation returns the user's sessions of the conversation in the workspace up to and
// including the session upTo, oldest first, each with only what the database's store reads.
func (f *Sessions) OfConversation(_ context.Context, workspace, user, conversationID, upTo uuid.UUID) ([]conversation.Session, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var list []conversation.Session
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.ConversationID == conversationID && s.ID.Compare(upTo) <= 0 {
			list = append(list, conversation.Session{ID: s.ID, Workspace: s.Workspace, User: s.User, ConversationID: s.ConversationID, StartedAt: s.StartedAt, EndedAt: s.EndedAt})
		}
	}
	// UUIDv7 sorts as the time the ID was made.
	slices.SortFunc(list, func(a, b conversation.Session) int { return a.ID.Compare(b.ID) })
	return list, nil
}

// End marks the user's session with id ended, unless it already is,
// queuing its summary job, and says whether this call ended it.
func (f *Sessions) End(ctx context.Context, workspace, user, id uuid.UUID) (conversation.Session, bool, error) {
	if err := ctx.Err(); err != nil {
		return conversation.Session{}, false, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	key, ok := f.find(workspace, id)
	if !ok || key.user != user {
		return conversation.Session{}, false, conversation.ErrNoSuchSession
	}
	s := f.byRequest[key]
	if !s.EndedAt.IsZero() {
		return s, false, nil
	}
	s.EndedAt, s.SummaryStatus = f.now(), conversation.SummaryPending
	f.byRequest[key] = s
	f.summaries = append(f.summaries, s.ID)
	return s, true, nil
}

// DeleteConversation marks every session of the user's conversation in the workspace deleted,
// ending a live one with its summary settled none and nothing queued, or returns
// conversation.ErrNoSuchConversation when the user has no conversation with that first session.
func (f *Sessions) DeleteConversation(ctx context.Context, workspace, user, conversationID uuid.UUID) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if key, ok := f.find(workspace, conversationID); !ok || key.user != user || f.byRequest[key].ConversationID != conversationID {
		return conversation.ErrNoSuchConversation
	}
	for k, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.ConversationID == conversationID {
			if s.EndedAt.IsZero() {
				s.EndedAt, s.SummaryStatus = f.now(), conversation.SummaryNone
			}
			s.Deleted = true
			f.byRequest[k] = s
		}
	}
	return nil
}

// Deleted returns those of ids that are the user's deleted sessions in the workspace.
func (f *Sessions) Deleted(_ context.Context, workspace, user uuid.UUID, ids []uuid.UUID) ([]uuid.UUID, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var deleted []uuid.UUID
	for _, id := range ids {
		if key, ok := f.find(workspace, id); ok && key.user == user && f.byRequest[key].Deleted {
			deleted = append(deleted, id)
		}
	}
	return deleted, nil
}

// QueuedSummaries returns the sessions whose summary job an end queued, in order.
func (f *Sessions) QueuedSummaries() []uuid.UUID {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]uuid.UUID(nil), f.summaries...)
}

// SaveSummaryData saves data on the user's ended session unless it has some.
func (f *Sessions) SaveSummaryData(ctx context.Context, workspace, user, id uuid.UUID, data json.RawMessage) error {
	return f.update(ctx, workspace, user, id, func(s *conversation.Session) {
		if s.Ended() && s.SummaryData == nil {
			s.SummaryData = data
		}
	})
}

// SettleSummary moves the user's session's summary status from pending to status.
func (f *Sessions) SettleSummary(ctx context.Context, workspace, user, id uuid.UUID, status conversation.SummaryStatus) error {
	return f.update(ctx, workspace, user, id, func(s *conversation.Session) {
		if s.SummaryStatus == conversation.SummaryPending {
			s.SummaryStatus = status
		}
	})
}

// update changes the user's session with id in the workspace, if there is one.
func (f *Sessions) update(ctx context.Context, workspace, user, id uuid.UUID, change func(*conversation.Session)) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if key, ok := f.find(workspace, id); ok && key.user == user {
		s := f.byRequest[key]
		change(&s)
		f.byRequest[key] = s
	}
	return nil
}

// Touch marks the user's live session active now.
func (f *Sessions) Touch(ctx context.Context, workspace, user, id uuid.UUID) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	key, ok := f.find(workspace, id)
	if !ok || key.user != user || !f.byRequest[key].EndedAt.IsZero() {
		return false, nil
	}
	f.active[id] = f.now()
	return true, nil
}

// EndIdle ends every live session last active at least idle ago.
func (f *Sessions) EndIdle(ctx context.Context, idle time.Duration) ([]uuid.UUID, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	now, ended := f.now(), []uuid.UUID{}
	for key, s := range f.byRequest {
		last := s.StartedAt
		if active := f.active[s.ID]; active.After(last) {
			last = active
		}
		if !s.EndedAt.IsZero() || now.Sub(last) < idle {
			continue
		}
		s.EndedAt, s.SummaryStatus = now, conversation.SummaryPending
		f.byRequest[key] = s
		f.summaries = append(f.summaries, s.ID)
		ended = append(ended, s.ID)
	}
	return ended, nil
}

// LastActive returns when the session with id was last active after it
// started, or the zero time if it hasn't been.
func (f *Sessions) LastActive(id uuid.UUID) time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.active[id]
}

// Count returns how many sessions were started.
func (f *Sessions) Count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.byRequest)
}

// ended says whether the session with id in the workspace has ended.
func (f *Sessions) ended(workspace, id uuid.UUID) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	key, ok := f.find(workspace, id)
	return ok && !f.byRequest[key].EndedAt.IsZero()
}

// turned notes that a turn of the session started now.
func (f *Sessions) turned(id uuid.UUID) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.active[id] = f.now()
}

// ofConversation returns the IDs of the user's sessions of the conversation in the workspace that
// started before the session before, in the order they started.
func (f *Sessions) ofConversation(workspace, user, conversationID, before uuid.UUID) []uuid.UUID {
	f.mu.Lock()
	defer f.mu.Unlock()
	var ids []uuid.UUID
	for _, s := range f.byRequest {
		if s.Workspace == workspace && s.User == user && s.ConversationID == conversationID && s.ID.Compare(before) < 0 {
			ids = append(ids, s.ID)
		}
	}
	// UUIDv7 sorts as the time the ID was made.
	slices.SortFunc(ids, uuid.UUID.Compare)
	return ids
}

// find returns the key of the session with id in the workspace. The caller holds mu.
func (f *Sessions) find(workspace, id uuid.UUID) (request, bool) {
	for key, s := range f.byRequest {
		if s.ID == id && s.Workspace == workspace {
			return key, true
		}
	}
	return request{}, false
}

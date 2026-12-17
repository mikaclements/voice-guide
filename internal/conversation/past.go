package conversation

import (
	"context"
	"errors"
	"fmt"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
)

// PastDefaultLimit is a list's size when the product names none: a round guess.
const PastDefaultLimit = 20

// PastMaxLimit is the most sessions a list returns: a round guess.
const PastMaxLimit = 100

// ErrPastLimit reports a list asked for fewer than one session or more than
// PastMaxLimit.
var ErrPastLimit = errors.New("bad limit")

// PastSession is a session as its product reads it later: the user by the
// product's own reference, the agent's name in the version the session ran
// on, and the summary, nil while the session is live or when none was written.
type PastSession struct {
	Session   Session
	Reference string
	// AgentName is read from the session's own version, so a session whose
	// agent has since been deleted or renamed still says who it was with.
	AgentName string
	Summary   *string
}

// PastSessions lists the sessions of the user the product names by its own
// reference, newest first, those started before the session before, or the
// newest for the nil UUID, at most limit, 1 to PastMaxLimit; an unknown user
// has none. Only a product's server may ask, for its own workspace.
func (s *Service) PastSessions(ctx context.Context, c access.Caller, reference string, before uuid.UUID, limit int) ([]PastSession, error) {
	if !c.Product {
		return nil, ErrNoSuchSession
	}
	if err := checkUserReference(reference); err != nil {
		return nil, err
	}
	if limit < 1 || limit > PastMaxLimit {
		return nil, fmt.Errorf("%w: from 1 to %d", ErrPastLimit, PastMaxLimit)
	}
	user, found, err := s.sessions.UserByReference(ctx, c.Workspace, reference)
	switch {
	case err != nil:
		return nil, fmt.Errorf("find the user: %w", err)
	case !found:
		return []PastSession{}, nil
	}
	sessions, err := s.sessions.ListForUser(ctx, c.Workspace, user, before, limit)
	if err != nil {
		return nil, fmt.Errorf("list the user's sessions: %w", err)
	}
	list := make([]PastSession, 0, len(sessions))
	for _, session := range sessions {
		past, err := s.past(ctx, session, reference)
		if err != nil {
			return nil, err
		}
		list = append(list, past)
	}
	return list, nil
}

// PastSession returns one session of the product's workspace with all its
// turns as the user heard them, oldest first; another workspace's session,
// or one whose conversation was deleted, is ErrNoSuchSession.
func (s *Service) PastSession(ctx context.Context, c access.Caller, id uuid.UUID) (PastSession, []Turn, error) {
	if !c.Product {
		return PastSession{}, nil, ErrNoSuchSession
	}
	session, found, err := s.sessions.InWorkspace(ctx, c.Workspace, id)
	switch {
	case err != nil:
		return PastSession{}, nil, fmt.Errorf("read the session: %w", err)
	case !found, session.Deleted:
		return PastSession{}, nil, ErrNoSuchSession
	}
	reference, found, err := s.sessions.Reference(ctx, c.Workspace, session.User)
	switch {
	case err != nil:
		return PastSession{}, nil, fmt.Errorf("read the user's reference: %w", err)
	case !found:
		// Every session starts with its product naming the user, so this is a
		// fault to see in the log.
		return PastSession{}, nil, errors.New("the session's user has no reference")
	}
	past, err := s.past(ctx, session, reference)
	if err != nil {
		return PastSession{}, nil, err
	}
	turns, err := s.turns.Finished(ctx, c.Workspace, session.ID)
	if err != nil {
		return PastSession{}, nil, fmt.Errorf("read the session's turns: %w", err)
	}
	return past, turns, nil
}

// past adds the agent's name and an ended session's summary, and settles a
// summary status never recorded; a live one is still being talked through, and
// has neither summary nor status.
func (s *Service) past(ctx context.Context, session Session, reference string) (PastSession, error) {
	version, err := s.catalog.Version(ctx, session.Workspace, session.Agent, session.AgentVersion)
	if err != nil {
		return PastSession{}, fmt.Errorf("read the session's agent version: %w", err)
	}
	past := PastSession{Session: session, Reference: reference, AgentName: version.Name}
	if !session.Ended() {
		return past, nil
	}
	summary, found, err := s.userContext.SessionSummary(ctx, session.Workspace, session.User, session.ID)
	if err != nil {
		return PastSession{}, err
	}
	if found {
		past.Summary = &summary.Content
	}
	// A session ended before its status was kept, or by an older build, has none recorded: it
	// settles from its summary, so null stays the mark of a live session.
	if session.SummaryStatus == "" {
		past.Session.SummaryStatus = settled(found)
	}
	return past, nil
}

// ConversationSession is one session of a conversation as its user's browser
// reads it: start, end and finished turns, never the summary.
type ConversationSession struct {
	Session Session
	Turns   []Turn
}

// ConversationSoFar returns the conversation of the ticket's session, oldest
// first, the session itself last, each with all its finished turns. A session
// that has ended is ErrSessionEnded, as a turn in it is.
func (s *Service) ConversationSoFar(ctx context.Context, c access.Caller) ([]ConversationSession, error) {
	if c.Session == uuid.Nil() {
		return nil, ErrNoSuchSession
	}
	session, found, err := s.sessions.ByID(ctx, c.Workspace, c.User, c.Session)
	switch {
	case err != nil:
		return nil, fmt.Errorf("read the session: %w", err)
	case !found:
		return nil, ErrNoSuchSession
	case session.Ended():
		return nil, ErrSessionEnded
	}
	sessions, err := s.sessions.OfConversation(ctx, c.Workspace, c.User, session.ConversationID, session.ID)
	if err != nil {
		return nil, fmt.Errorf("read the conversation's sessions: %w", err)
	}
	ids := make([]uuid.UUID, 0, len(sessions))
	for _, each := range sessions {
		ids = append(ids, each.ID)
	}
	turns, err := s.turns.FinishedOf(ctx, c.Workspace, c.User, ids)
	if err != nil {
		return nil, fmt.Errorf("read the conversation's turns: %w", err)
	}
	bySession := make(map[uuid.UUID][]Turn, len(sessions))
	for _, t := range turns {
		bySession[t.Session] = append(bySession[t.Session], t)
	}
	out := make([]ConversationSession, 0, len(sessions))
	for _, each := range sessions {
		out = append(out, ConversationSession{Session: each, Turns: bySession[each.ID]})
	}
	return out, nil
}

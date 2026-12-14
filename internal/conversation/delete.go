package conversation

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/usercontext"
)

// ErrNoSuchConversation reports a conversation to delete that the caller
// can't reach: unknown, another user's or another workspace's, or named by a
// later session's ID rather than its first's, all alike, so a caller learns
// nothing about conversations outside its reach.
var ErrNoSuchConversation = errors.New("no such conversation")

// DeleteConversation marks every session of a conversation of the user the
// product names by its own reference deleted, the conversation named by its
// first session's ID: from then on nothing lists, reads, continues, carries,
// summarizes or delivers it, while every row stays. A live session of it ends
// with no summary to come. Deleting again changes nothing, so a retry after a
// lost answer is safe. Only a product's server may ask, for its own
// workspace; the agent isn't checked, so a conversation whose agent was
// deleted is deleted alike.
func (s *Service) DeleteConversation(ctx context.Context, c access.Caller, reference string, id uuid.UUID) error {
	if !c.Product {
		return ErrNoSuchConversation
	}
	if err := checkUserReference(reference); err != nil {
		return err
	}
	user, found, err := s.sessions.UserByReference(ctx, c.Workspace, reference)
	switch {
	case err != nil:
		return fmt.Errorf("find the user: %w", err)
	case !found:
		return ErrNoSuchConversation
	}
	if err := s.sessions.DeleteConversation(ctx, c.Workspace, user, id); err != nil {
		return fmt.Errorf("delete the conversation: %w", err)
	}
	return nil
}

// leaveOutDeleted returns the session's loaded items and carried sessions
// without those of a conversation deleted since it started: every turn asks,
// so the next prompt draws on nothing the user deleted, at the cost of the
// prompt's cache once.
func (s *Service) leaveOutDeleted(ctx context.Context, session Session, items []usercontext.Item) ([]usercontext.Item, []uuid.UUID, error) {
	sources := slices.Clone(session.CarriedSessions)
	for _, it := range items {
		if it.Session != uuid.Nil() {
			sources = append(sources, it.Session)
		}
	}
	if len(sources) == 0 { // most sessions draw on no other session, and needn't ask
		return items, session.CarriedSessions, nil
	}
	deleted, err := s.sessions.Deleted(ctx, session.Workspace, session.User, sources)
	if err != nil {
		return nil, nil, fmt.Errorf("read which sessions were deleted: %w", err)
	}
	gone := func(id uuid.UUID) bool { return slices.Contains(deleted, id) }
	items = slices.DeleteFunc(items, func(it usercontext.Item) bool { return gone(it.Session) })
	return items, slices.DeleteFunc(slices.Clone(session.CarriedSessions), gone), nil
}

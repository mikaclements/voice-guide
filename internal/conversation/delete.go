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

// ErrNoSuchConversation reports a conversation to delete the caller can't
// reach: unknown, another's, or named by a later session's ID, all alike.
var ErrNoSuchConversation = errors.New("no such conversation")

// DeleteConversation marks every session of the user's conversation, named by
// its first session's ID, deleted, ending a live one with no summary to come;
// deleting again changes nothing. Only a product's server may ask.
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
// without those of a conversation deleted since it started, asked every turn.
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

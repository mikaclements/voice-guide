package http

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/conversation"
)

// pastSessionJSON is a session as its product reads it later, in the shape
// of a delivery's session: the user by the product's own reference, never
// voice-guide's user ID. A session still live has no end, summary, summary
// status or summary data, all null.
type pastSessionJSON struct {
	ID           uuid.UUID `json:"id"`
	User         string    `json:"user"`
	AgentID      uuid.UUID `json:"agent_id"`
	AgentVersion int       `json:"agent_version"`
	// AgentName is the name in the version the session ran on, which a session whose agent was
	// deleted still has.
	AgentName string `json:"agent_name"`
	// The conversation is its first session's ID; the session this one continues and the one that
	// continued it are each null when there is none.
	Conversation uuid.UUID  `json:"conversation"`
	Continues    *uuid.UUID `json:"continues"`
	ContinuedBy  *uuid.UUID `json:"continued_by"`
	StartedAt    time.Time  `json:"started_at"`
	EndedAt      *time.Time `json:"ended_at"`
	Summary      *string    `json:"summary"`
	// SummaryStatus is pending until the summary job has run, then written or none.
	SummaryStatus *conversation.SummaryStatus `json:"summary_status"`
	SummaryData   json.RawMessage             `json:"summary_data"`
}

func pastReply(p conversation.PastSession) pastSessionJSON {
	out := pastSessionJSON{
		ID: p.Session.ID, User: p.Reference, AgentID: p.Session.Agent, AgentVersion: p.Session.AgentVersion, AgentName: p.AgentName, Conversation: p.Session.ConversationID,
		StartedAt: p.Session.StartedAt.UTC(), Summary: p.Summary, SummaryData: p.Session.SummaryData,
	}
	if p.Session.Continues != uuid.Nil() {
		out.Continues = &p.Session.Continues
	}
	if p.Session.ContinuedBy != uuid.Nil() {
		out.ContinuedBy = &p.Session.ContinuedBy
	}
	if p.Session.Ended() {
		ended := p.Session.EndedAt.UTC()
		out.EndedAt = &ended
	}
	if p.Session.SummaryStatus != "" {
		out.SummaryStatus = &p.Session.SummaryStatus
	}
	return out
}

// heardTurnJSON is one turn as the user heard it: their words, and the reply
// as far as they heard it, cut when they interrupted it.
type heardTurnJSON struct {
	Seq   int    `json:"seq"`
	Words string `json:"words"`
	Reply string `json:"reply"`
	Cut   bool   `json:"cut"`
}

// readJSON is one session read whole: the session, then every turn it took.
type readJSON struct {
	pastSessionJSON
	Turns []heardTurnJSON `json:"turns"`
}

// listPastSessions answers with a page of the user's sessions, newest first,
// without their turns. The user is the product's own reference, which the
// product never has to translate; one it never started a session for has an
// empty list. The next page is the one before the last session's ID.
func (s *server) listPastSessions(w http.ResponseWriter, r *http.Request, c access.Caller) {
	reference := r.PathValue("user")
	var before uuid.UUID
	if v := r.URL.Query().Get("before"); v != "" {
		var err error
		if before, err = uuid.Parse(v); err != nil {
			s.api.Problem(w, r, http.StatusBadRequest, "before must be a session ID")
			return
		}
	}
	limit := conversation.PastDefaultLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		var err error
		if limit, err = strconv.Atoi(v); err != nil {
			s.api.Problem(w, r, http.StatusBadRequest, "limit must be a number from 1 to "+strconv.Itoa(conversation.PastMaxLimit))
			return
		}
	}
	list, err := s.svc.PastSessions(r.Context(), c, reference, before, limit)
	switch {
	case errors.Is(err, conversation.ErrUserReference):
		// The same rule a start applies, so a reference no start could have made is a bad request, not a miss.
		s.api.Problem(w, r, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, conversation.ErrPastLimit):
		s.api.Problem(w, r, http.StatusBadRequest, "limit must be a number from 1 to "+strconv.Itoa(conversation.PastMaxLimit))
		return
	case err != nil:
		s.log.ErrorContext(r.Context(), "list a user's sessions", "err", err)
		s.api.Problem(w, r, http.StatusInternalServerError, "")
		return
	}
	body := struct {
		Sessions []pastSessionJSON `json:"sessions"`
	}{Sessions: make([]pastSessionJSON, 0, len(list))}
	for _, p := range list {
		body.Sessions = append(body.Sessions, pastReply(p))
	}
	s.api.Reply(w, r, http.StatusOK, "application/json", body)
}

// readPastSession answers with one session of the product's workspace and
// all its turns as the user heard them. Unlike a delivery, its length isn't
// capped: the product asks for it when it wants it.
func (s *server) readPastSession(w http.ResponseWriter, r *http.Request, c access.Caller) {
	id, ok := s.api.PathID(w, r, "id", "no such session")
	if !ok {
		return
	}
	past, turns, err := s.svc.PastSession(r.Context(), c, id)
	switch {
	case errors.Is(err, conversation.ErrNoSuchSession):
		s.api.Problem(w, r, http.StatusNotFound, "no such session")
		return
	case err != nil:
		s.log.ErrorContext(r.Context(), "read a session", "err", err)
		s.api.Problem(w, r, http.StatusInternalServerError, "")
		return
	}
	body := readJSON{pastSessionJSON: pastReply(past), Turns: heardTurns(turns)}
	s.api.Reply(w, r, http.StatusOK, "application/json", body)
}

// noSuchConversation answers every conversation out of reach alike, saying how one is named, so a
// product sending a later session's ID learns why it isn't found.
const noSuchConversation = "no such conversation of the user's: a conversation is named by its first session's ID, the conversation field of each of its sessions"

// deleteConversation marks one of the user's conversations deleted and
// answers 204, and 204 again for one deleted already, so a retry after a lost
// answer is safe. The user is the product's own reference, as the list takes it.
func (s *server) deleteConversation(w http.ResponseWriter, r *http.Request, c access.Caller) {
	id, ok := s.api.PathID(w, r, "id", noSuchConversation)
	if !ok {
		return
	}
	err := s.svc.DeleteConversation(r.Context(), c, r.PathValue("user"), id)
	switch {
	case errors.Is(err, conversation.ErrUserReference):
		s.api.Problem(w, r, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, conversation.ErrNoSuchConversation):
		s.api.Problem(w, r, http.StatusNotFound, noSuchConversation)
		return
	case err != nil:
		// The caller learns only to retry; the reason is for the log.
		s.log.ErrorContext(r.Context(), "delete a conversation", "err", err)
		s.api.Problem(w, r, http.StatusServiceUnavailable, "the conversation couldn't be deleted; retry")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// conversationSessionJSON is one session of a conversation as its user's
// browser reads it: no summary or summary data, which stay the product's.
type conversationSessionJSON struct {
	ID        uuid.UUID       `json:"id"`
	StartedAt time.Time       `json:"started_at"`
	EndedAt   *time.Time      `json:"ended_at"`
	Turns     []heardTurnJSON `json:"turns"`
}

// readConversation answers the ticket's holder with its session's
// conversation so far, oldest first, the session itself last, every finished
// turn as the user heard it. The router answers a ticket on any other
// session's path 404 before this runs, so the ticket's session is the path's.
func (s *server) readConversation(w http.ResponseWriter, r *http.Request, c access.Caller) {
	sessions, err := s.svc.ConversationSoFar(r.Context(), c)
	switch {
	case errors.Is(err, conversation.ErrNoSuchSession):
		s.api.Problem(w, r, http.StatusNotFound, "no such session")
		return
	case errors.Is(err, conversation.ErrSessionEnded):
		s.api.SessionEnded(w, r)
		return
	case err != nil:
		s.log.ErrorContext(r.Context(), "read a session's conversation", "err", err)
		s.api.Problem(w, r, http.StatusInternalServerError, "")
		return
	}
	body := struct {
		Sessions []conversationSessionJSON `json:"sessions"`
	}{Sessions: make([]conversationSessionJSON, 0, len(sessions))}
	for _, each := range sessions {
		out := conversationSessionJSON{ID: each.Session.ID, StartedAt: each.Session.StartedAt.UTC(), Turns: heardTurns(each.Turns)}
		if each.Session.Ended() {
			ended := each.Session.EndedAt.UTC()
			out.EndedAt = &ended
		}
		body.Sessions = append(body.Sessions, out)
	}
	s.api.Reply(w, r, http.StatusOK, "application/json", body)
}

func heardTurns(turns []conversation.Turn) []heardTurnJSON {
	out := make([]heardTurnJSON, 0, len(turns))
	for _, t := range turns {
		out = append(out, heardTurnJSON{Seq: t.Seq, Words: t.Words, Reply: t.HeardReply(), Cut: t.Status == conversation.TurnCut})
	}
	return out
}

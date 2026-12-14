package conversation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
	"uuid"

	"github.com/mikaclements/voice-guide/internal/access"
	"github.com/mikaclements/voice-guide/internal/agents"
	"github.com/mikaclements/voice-guide/internal/usercontext"
)

// Session is one sitting of a conversation between a user and one agent
// version. It keeps the version it started on, whatever is published later.
type Session struct {
	ID           uuid.UUID
	Workspace    uuid.UUID
	User         uuid.UUID
	Agent        uuid.UUID
	AgentVersion int
	// ConversationID is the ID of the conversation's first session, this
	// one's own unless it continues one.
	ConversationID uuid.UUID
	// Continues is the session this one continues, and ContinuedBy the one
	// that continued it: the nil UUID when there is none.
	Continues   uuid.UUID
	ContinuedBy uuid.UUID
	// ContextItems are the IDs, in order, of what the session loaded about the
	// user; any instance rebuilds the same prompt from them on every turn.
	ContextItems []uuid.UUID
	// SessionContext is what the product sent, in order, kept for the whole
	// session.
	SessionContext []SessionContextBlock
	// CarriedSessions are the IDs, in the order they started, of the user's
	// earlier sessions with the agent that were live, or whose summary was
	// still coming, when this one started: every turn's prompt holds their
	// turns, which nothing else gives it yet. None for a session that
	// continues a conversation, which carries that conversation instead.
	CarriedSessions []uuid.UUID
	// Voice and Speed are what every reply in the session is spoken in, chosen
	// when it started; empty and 0 for a session started before they were kept.
	Voice     string
	Speed     float64
	StartedAt time.Time
	// EndedAt is when the session ended: zero while it is live.
	EndedAt time.Time
	// SummaryStatus says whether the ended session's summary is still coming:
	// empty while it is live.
	SummaryStatus SummaryStatus
	// SummaryData is the structured part of the session's summary, in the shape
	// its agent's summary schema gives: a JSON object, nil until saved and for
	// good when the agent has no schema.
	SummaryData json.RawMessage
	// Deleted says the user deleted the session's conversation: it is kept,
	// and shown to and used by no one.
	Deleted bool
}

// Ended says whether the session has ended.
func (s Session) Ended() bool { return !s.EndedAt.IsZero() }

// StartRequest asks to start a session: the agent, the caller's request ID,
// the session context the agent's version expects from the product, and,
// from a product's server, its reference for the user: its own stable ID for
// them.
type StartRequest struct {
	Agent          uuid.UUID
	RequestID      uuid.UUID
	SessionContext []SessionContextBlock
	User           string
	// Voice and Speed override the agent's, which override the server's; empty
	// and nil leave it to them. A repeat of a start keeps the first one's.
	Voice string
	Speed *float64
	// Continues is the session whose conversation the new one continues; the
	// nil UUID starts a new conversation.
	Continues uuid.UUID
}

// maxUserReference bounds a user reference, in characters: room for any ID a
// product keeps for its users, while a reference stays an ID, not a document.
const maxUserReference = 200

// ErrUserReference reports a start whose user reference is missing or badly
// formed.
var ErrUserReference = errors.New("bad user reference")

// ErrUserUnavailable reports a start whose user reference couldn't be looked
// up. Nothing was saved, so the same request can be retried.
var ErrUserUnavailable = errors.New("the user couldn't be looked up")

// ErrRequestReused reports a request ID that already started a session for a
// different request, with another agent, different session context or
// another session continued: a repeat must ask for the same thing as the
// first request.
var ErrRequestReused = errors.New("the request ID already started a session")

// ErrContinuesUnknown reports a session to continue the caller can't reach:
// unknown, another user's or another workspace's, all alike, so a caller
// learns nothing about sessions outside its reach. Nothing was saved.
var ErrContinuesUnknown = errors.New("no such session to continue")

// ErrContinuesOtherAgent reports a session to continue that is another
// agent's: a conversation stays with one agent, as each reads back only its
// own sessions. Nothing was saved.
var ErrContinuesOtherAgent = errors.New("the session to continue is another agent's")

// ErrContinuedAlready reports a start that continues a session another start
// has continued: a session is continued once. Nothing was saved.
var ErrContinuedAlready = errors.New("the session has been continued already")

// ContinuedAlreadyError is ErrContinuedAlready naming the session that
// continued the one named, By, so a product with a stale list can continue
// the conversation from its newest session.
type ContinuedAlreadyError struct{ By uuid.UUID }

func (e *ContinuedAlreadyError) Error() string {
	return ErrContinuedAlready.Error() + ", by session " + e.By.String()
}

func (e *ContinuedAlreadyError) Unwrap() error { return ErrContinuedAlready }

// ErrNoSuchAgent reports an agent the caller can't start a session with:
// unknown or another workspace's. Both look alike, so a caller learns nothing
// about agents outside its workspace.
var ErrNoSuchAgent = errors.New("no such agent")

// ErrSessionEnded reports a turn, or an audio connection, asked for in a
// session that has ended.
var ErrSessionEnded = errors.New("the session has ended")

// ErrUserContextUnavailable reports that a start needed user context and couldn't
// reach it. Nothing was saved, so the same request can be retried.
var ErrUserContextUnavailable = errors.New("user context is unavailable")

// Sessions keeps the sessions users start.
type Sessions interface {
	// ForRequest returns the user's session for requestID in the workspace, if any.
	ForRequest(ctx context.Context, workspace, user, requestID uuid.UUID) (Session, bool, error)
	// Start saves s unless its user already started a session with requestID
	// in its workspace, and returns the session that holds requestID and
	// whether it is new. A reference is the product's name for a user new to
	// voice-guide, s's user: it is added with the session, in the same write,
	// unless a start that committed meanwhile added it, whose user the session
	// is then for. A new session ends, in the same write and as End does, every
	// other live session of its user with its agent in the workspace, those a
	// start committed meanwhile included; a repeat ends nothing. It returns a
	// *ContinuedAlreadyError naming the session that continues s.Continues,
	// saving nothing, when there is one, and ErrContinuesUnknown when the
	// session s continues is deleted, a delete committed meanwhile included.
	Start(ctx context.Context, s Session, requestID uuid.UUID, reference string) (Session, bool, error)
	// Unsummarized returns the IDs of the user's sessions with agent in the
	// workspace, not deleted, that are live or whose summary is still pending,
	// in the order they started.
	Unsummarized(ctx context.Context, workspace, user, agent uuid.UUID) ([]uuid.UUID, error)
	// SummariesLeftOut returns the IDs of the user's sessions with agent in
	// the workspace whose summaries a start leaves out: in each conversation,
	// those that started before its newest session with a summary written,
	// every session of conversationID and every deleted session, in the order
	// they started.
	SummariesLeftOut(ctx context.Context, workspace, user, agent, conversationID uuid.UUID) ([]uuid.UUID, error)
	// ByID returns the user's session with id in the workspace, if any.
	ByID(ctx context.Context, workspace, user, id uuid.UUID) (Session, bool, error)
	// InWorkspace returns the session with id in the workspace, whichever
	// user's it is, if any: for a product's server, which names no user.
	InWorkspace(ctx context.Context, workspace, id uuid.UUID) (Session, bool, error)
	// ListForUser returns up to limit of the user's sessions in the workspace
	// that aren't deleted, newest first, those started before the session
	// before, or from the newest for the nil UUID: session IDs are UUIDv7, so
	// their order is the order the sessions started in. Each comes without its
	// session context, which a list never shows and may be long.
	ListForUser(ctx context.Context, workspace, user, before uuid.UUID, limit int) ([]Session, error)
	// OfConversation returns the user's sessions of the conversation in the
	// workspace that started no later than the session upTo, upTo included,
	// in the order they started, each with only its ID, conversation, start
	// and end.
	OfConversation(ctx context.Context, workspace, user, conversationID, upTo uuid.UUID) ([]Session, error)
	// End marks the user's session with id in the workspace ended, unless it
	// already is, its summary pending, and in the same write queues the job
	// that writes its summary, the job that settles the summary's status once
	// that one is done or failed, and, when the workspace has a webhook not stopped, the job that
	// delivers the session to it once the summary's is done or failed. It returns the session as saved, and whether this call ended
	// it: ended again, it keeps the time it first ended and queues nothing.
	// It returns ErrNoSuchSession when there is no such session.
	End(ctx context.Context, workspace, user, id uuid.UUID) (Session, bool, error)
	// SaveSummaryData saves data as the user's ended session's summary data,
	// unless it has some: the first saved is kept.
	SaveSummaryData(ctx context.Context, workspace, user, id uuid.UUID, data json.RawMessage) error
	// SettleSummary moves the user's session's summary status from pending to
	// status; a status already settled stays.
	SettleSummary(ctx context.Context, workspace, user, id uuid.UUID, status SummaryStatus) error
	// Touch marks the user's live session with id in the workspace active
	// now, and says whether there was one to mark.
	Touch(ctx context.Context, workspace, user, id uuid.UUID) (bool, error)
	// UserByReference returns the user a product names by reference in the
	// workspace, if a start has added them. It writes nothing.
	UserByReference(ctx context.Context, workspace uuid.UUID, reference string) (uuid.UUID, bool, error)
	// Reference returns the reference the workspace's product names the user
	// by, if a start from its server added one.
	Reference(ctx context.Context, workspace, user uuid.UUID) (string, bool, error)
	// DeleteConversation marks every session of the user's conversation in the
	// workspace deleted, the conversation named by its first session's ID,
	// ending a live one with no summary to come, and queuing nothing. It waits
	// for a start for the user and the conversation's agent, as starts wait for
	// each other, so a session a start saves meanwhile is deleted too. Deleting
	// again changes nothing. It returns ErrNoSuchConversation when there is no
	// such conversation.
	DeleteConversation(ctx context.Context, workspace, user, conversationID uuid.UUID) error
	// Deleted returns those of ids that are the user's deleted sessions in the
	// workspace.
	Deleted(ctx context.Context, workspace, user uuid.UUID, ids []uuid.UUID) ([]uuid.UUID, error)
	// EndIdle ends every live session, in every workspace, last active at
	// least idle ago, queuing each one's jobs in the same write, as End does, and
	// returns the IDs of those this call ended. A session is active when it
	// starts, when a turn starts in it and when it is touched. Each session is
	// ended once, however many run it at once, and never under a turn starting
	// at the same moment.
	EndIdle(ctx context.Context, idle time.Duration) ([]uuid.UUID, error)
}

// Active marks one of the caller's sessions active, as when the user is
// heard speaking in it, so a long answer doesn't count as being idle. It
// returns ErrSessionEnded once the session has ended.
func (s *Service) Active(ctx context.Context, c access.Caller, id uuid.UUID) error {
	live, err := s.sessions.Touch(ctx, c.Workspace, c.User, id)
	if err != nil {
		return fmt.Errorf("mark the session active: %w", err)
	}
	if !live {
		return ErrSessionEnded
	}
	return nil
}

// EndSession ends one of the caller's sessions and returns it as ended:
// turns are refused from then on, while a turn already in flight finishes
// and is saved, and its summary is written in the background. Ending it
// again changes nothing, so a retried end gets the same answer. A product's
// server may end any session of its workspace, as when a ticket was stolen.
func (s *Service) EndSession(ctx context.Context, c access.Caller, id uuid.UUID) (Session, error) {
	if c.Product {
		session, found, err := s.sessions.InWorkspace(ctx, c.Workspace, id)
		switch {
		case err != nil:
			return Session{}, fmt.Errorf("read the session: %w", err)
		case !found:
			return Session{}, ErrNoSuchSession
		}
		c.User = session.User
	}
	if _, err := s.Session(ctx, c, id); err != nil {
		return Session{}, err
	}
	ended, _, err := s.sessions.End(ctx, c.Workspace, c.User, id)
	if errors.Is(err, ErrNoSuchSession) { // read a moment ago, so only a session removed meanwhile
		return Session{}, err
	}
	if err != nil {
		return Session{}, fmt.Errorf("end the session: %w", err)
	}
	return ended, nil
}

// EndIdle ends every session not active for the idle time: no turn started
// and no speech heard in it, counted from its start for one with neither. It
// returns how many it ended: a user who closed the tab never presses End,
// and the browser can't be relied on to say the tab closed. Every instance
// runs it now and then; a session is ended once however many do.
func (s *Service) EndIdle(ctx context.Context) (int, error) {
	ended, err := s.sessions.EndIdle(ctx, s.settings.SessionIdle)
	if err != nil {
		return 0, fmt.Errorf("end idle sessions: %w", err)
	}
	return len(ended), nil
}

// Session returns one of the caller's sessions, or ErrNoSuchSession for one
// outside their reach.
func (s *Service) Session(ctx context.Context, c access.Caller, id uuid.UUID) (Session, error) {
	session, found, err := s.sessions.ByID(ctx, c.Workspace, c.User, id)
	if err != nil {
		return Session{}, fmt.Errorf("read the session: %w", err)
	}
	if !found {
		return Session{}, ErrNoSuchSession
	}
	return session, nil
}

// StartSession starts a session, for a product's server, with the newest
// version of one of its workspace's agents, with the session context the
// product sent and what that version may read from user context. The same
// request ID with the same agent and session context gives back the session
// it started, as it was, so pressing start twice makes one session; a refused
// or failed start saves nothing, and the request can be retried. The product
// names the user by its own reference, which keeps naming the same user: one
// it names for the first time is added with their first session. Replies are
// spoken in the voice and speed the request names, else the agent version's,
// else the server's; a repeat keeps those of the start it repeats. A new
// session ends the user's other live sessions with the agent, as EndSession
// does: a user talks to an agent in one conversation at a time, and a start
// means the last one is over. It carries the turns of those, and of any whose
// summary is still coming, so it knows what the user just said; unless it
// continues a conversation, when it carries that conversation's sessions
// instead, whatever the agent reads, since the user chose to go on with it.
// It loads at most one summary per conversation, the newest written, and
// none of the conversation it continues.
func (s *Service) StartSession(ctx context.Context, c access.Caller, r StartRequest) (Session, bool, error) {
	agent, requestID := r.Agent, r.RequestID
	if err := checkUserReference(r.User); err != nil {
		return Session{}, false, err
	}
	if err := checkVoiceSettings(r); err != nil {
		return Session{}, false, err
	}
	offered, err := s.catalog.Available(ctx, c.Workspace)
	if err != nil {
		return Session{}, false, fmt.Errorf("read the workspace's agents: %w", err)
	}
	i := slices.IndexFunc(offered, func(v agents.Version) bool { return v.ID == agent })
	if i < 0 {
		return Session{}, false, ErrNoSuchAgent
	}
	version := offered[i]
	// newReference is the product's reference for a user it names for the
	// first time, added with their first session.
	var newReference string
	user, found, err := s.sessions.UserByReference(ctx, c.Workspace, r.User)
	switch {
	case err != nil:
		return Session{}, false, fmt.Errorf("%w: %w", ErrUserUnavailable, err)
	case found:
		c.User = user
	default:
		// A provisional ID: Start keeps it unless another start added the
		// reference first, whose user the session is then for. User context
		// is loaded below for this ID, which holds nothing, as the other's
		// does: nothing gives a reference context before its first session.
		// Once something does, the load must follow the user Start settles on.
		c.User, newReference = uuid.NewV7(), r.User
	}
	// A repeat gets its session back without loading again, so a start whose
	// reply was lost can be retried even while user context is down. A user
	// new to voice-guide has started nothing yet.
	if newReference == "" {
		if existing, found, err := s.sessions.ForRequest(ctx, c.Workspace, c.User, requestID); err != nil {
			return Session{}, false, fmt.Errorf("look up the request: %w", err)
		} else if found {
			if err := sameRequest(existing, r); err != nil {
				return Session{}, false, err
			}
			return existing, false, nil
		}
	}
	if err := checkSessionContext(r.SessionContext, version.SessionContext, version.SummaryDocuments, s.settings.SessionContextChars); err != nil {
		return Session{}, false, err
	}
	id := uuid.NewV7()
	conversation := id
	if r.Continues != uuid.Nil() {
		// Looked up as the user's, so another user's session and another
		// workspace's are refused as one that doesn't exist.
		continued, found, err := s.sessions.ByID(ctx, c.Workspace, c.User, r.Continues)
		switch {
		case err != nil:
			return Session{}, false, fmt.Errorf("read the session to continue: %w", err)
		case !found, continued.Deleted:
			return Session{}, false, ErrContinuesUnknown
		case continued.Agent != agent:
			return Session{}, false, ErrContinuesOtherAgent
		}
		conversation = continued.ConversationID
	}
	if err := s.checkVoiceOffered(ctx, r.Voice); err != nil {
		return Session{}, false, err
	}
	// The new session ends the user's live ones with the agent as it is saved,
	// and until their summaries are written user context holds nothing of
	// them, nor of others whose summary is still coming: it carries their
	// turns instead. They are read before loading, so a summary written in
	// between is loaded, carried or both, never neither. They stand in for
	// summaries, so only an agent that reads its summaries carries them, and
	// a session that continues a conversation carries that one alone.
	carried := []uuid.UUID{}
	if newReference == "" && r.Continues == uuid.Nil() && slices.Contains(version.Reads, usercontext.KindSessionSummary) {
		if carried, err = s.sessions.Unsummarized(ctx, c.Workspace, c.User, agent); err != nil {
			return Session{}, false, fmt.Errorf("read the sessions to carry: %w", err)
		}
	}
	// A conversation's newest summary covers the sessions before it, and the conversation a start
	// continues is carried whole, so their summaries would only take the room of others'. Read
	// after the carried sessions, a summary written in between is loaded, carried or both.
	var leaveOut []uuid.UUID
	if newReference == "" && slices.Contains(version.Reads, usercontext.KindSessionSummary) {
		if leaveOut, err = s.sessions.SummariesLeftOut(ctx, c.Workspace, c.User, agent, conversation); err != nil {
			return Session{}, false, fmt.Errorf("read the summaries to leave out: %w", err)
		}
	}
	items, err := s.loadUserContext(ctx, c, version.ID, version.Reads, leaveOut)
	if err != nil {
		return Session{}, false, err
	}
	voice, speed := s.voiceOf(r, version)
	started, isNew, err := s.sessions.Start(ctx, Session{
		ID:              id,
		Workspace:       c.Workspace,
		User:            c.User,
		Agent:           agent,
		AgentVersion:    version.Number,
		ConversationID:  conversation,
		Continues:       r.Continues,
		ContextItems:    items,
		SessionContext:  slices.Clone(r.SessionContext),
		CarriedSessions: carried,
		Voice:           voice,
		Speed:           speed,
	}, requestID, newReference)
	if err != nil {
		return Session{}, false, fmt.Errorf("save the session: %w", err)
	}
	// A start that lost a race to another with its request ID, for the same
	// user, gets that one's session, which must be for the same request too. A
	// new session is this request's own, so it isn't compared with itself as
	// read back.
	if !isNew {
		if err := sameRequest(started, r); err != nil {
			return Session{}, false, err
		}
	}
	return started, isNew, nil
}

// checkUserReference refuses a start without a user reference within its
// limit. A reference is the product's own stable ID for the user, compared
// exactly as sent, so it is printable characters on one line with no space at
// either end: a name or an email address would change, and the same person
// would become another user.
func checkUserReference(reference string) error {
	const what = "user is the product's own stable ID for the user, not a name or an email address"
	switch {
	case reference == "":
		return fmt.Errorf("%w: a start with a product key names its user: the %s", ErrUserReference, what)
	case !utf8.ValidString(reference), utf8.RuneCountInString(reference) > maxUserReference:
		return fmt.Errorf("%w: at most %d characters of UTF-8; the %s", ErrUserReference, maxUserReference, what)
	case strings.TrimSpace(reference) != reference,
		strings.ContainsFunc(reference, func(r rune) bool { return !unicode.IsPrint(r) }):
		return fmt.Errorf("%w: printable characters on one line, no space at either end; the %s", ErrUserReference, what)
	}
	return nil
}

// sameRequest refuses a repeat that asks for something other than what
// started s: another agent, session context that differs in any name or
// content, or in order, or another session continued, or none.
func sameRequest(s Session, r StartRequest) error {
	switch {
	case s.Agent != r.Agent:
		return fmt.Errorf("%w with another agent", ErrRequestReused)
	case !slices.Equal(s.SessionContext, r.SessionContext):
		return fmt.Errorf("%w with different session context", ErrRequestReused)
	case s.Continues != r.Continues:
		return fmt.Errorf("%w continuing another session", ErrRequestReused)
	}
	return nil
}

// loadUserContext returns the IDs of what user context loads of kinds for
// agent, which reads only its own session summaries, none of the sessions in
// leaveOut. An agent that reads nothing doesn't ask, so it starts even while
// user context is down.
func (s *Service) loadUserContext(ctx context.Context, c access.Caller, agent uuid.UUID, kinds []string, leaveOut []uuid.UUID) ([]uuid.UUID, error) {
	items := []uuid.UUID{}
	if len(kinds) == 0 {
		return items, nil
	}
	loaded, err := s.userContext.Load(ctx, usercontext.LoadRequest{
		Workspace: c.Workspace, User: c.User, Agent: agent, Kinds: kinds, MaxChars: s.settings.UserContextChars, LeaveOutSessions: leaveOut,
	})
	if errors.Is(err, usercontext.ErrBadRequest) {
		// A request user context can't answer is a fault here, not an outage.
		return nil, fmt.Errorf("load the user's context: %w", err)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUserContextUnavailable, err)
	}
	for _, it := range loaded.Items {
		items = append(items, it.ID)
	}
	return items, nil
}

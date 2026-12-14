// Package postgres keeps conversation's sessions and their turns in PostgreSQL. The queries are in
// queries.sql; sqlc generates the db package from them.
package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"
	"uuid"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mikaclements/voice-guide/internal/conversation"
	"github.com/mikaclements/voice-guide/internal/conversation/store/postgres/db"
)

// Sessions keeps sessions in PostgreSQL.
type Sessions struct {
	pool *pgxpool.Pool
}

// NewSessions returns the sessions store on pool.
func NewSessions(pool *pgxpool.Pool) *Sessions {
	return &Sessions{pool: pool}
}

// Start saves s unless its user already started a session with requestID in
// its workspace, adding the user the first time a product's reference
// names them. A second start waits for the first to commit, then
// finds its session, or the user it added for the reference, so starts at
// once still make one of each. A new session ends the user's others with its
// agent: starts for one user and agent wait for each other, so the later ends
// the earlier.
func (st *Sessions) Start(ctx context.Context, s conversation.Session, requestID uuid.UUID, reference string) (conversation.Session, bool, error) {
	if s.AgentVersion < 1 || s.AgentVersion > math.MaxInt32 {
		return conversation.Session{}, false, fmt.Errorf("agent version %d out of range", s.AgentVersion)
	}
	tx, err := st.pool.Begin(ctx)
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("begin starting a session: %w", err)
	}
	// After a commit this does nothing; before one, the error already being returned matters more.
	defer func() { _ = tx.Rollback(ctx) }()

	sessionContext, err := encodeBlocks(s.SessionContext)
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("encode the session context: %w", err)
	}
	q := db.New(tx)
	if reference != "" {
		// The reference goes in first, its user's row checked only at the commit, so a start that
		// finds the reference added by another adds no user of its own.
		byReference := db.UserByReferenceParams{WorkspaceID: s.Workspace, Reference: reference}
		user, err := q.AddUserReference(ctx, db.AddUserReferenceParams{WorkspaceID: s.Workspace, Reference: reference, UserID: s.User})
		if errors.Is(err, pgx.ErrNoRows) {
			user, err = q.UserByReference(ctx, byReference)
		}
		if err != nil {
			return conversation.Session{}, false, fmt.Errorf("add the user reference: %w", err)
		}
		s.User = user
	}
	if err := q.AddUser(ctx, s.User); err != nil {
		return conversation.Session{}, false, fmt.Errorf("add user: %w", err)
	}
	if err := q.LockStarts(ctx, db.LockStartsParams{WorkspaceID: s.Workspace, UserID: s.User, AgentID: s.Agent}); err != nil {
		return conversation.Session{}, false, fmt.Errorf("wait for other starts: %w", err)
	}
	// The core read the session to continue before the lock, so a delete may have committed since.
	if s.Continues != uuid.Nil() {
		deleted, err := q.DeletedSessions(ctx, db.DeletedSessionsParams{WorkspaceID: s.Workspace, UserID: s.User, Ids: []uuid.UUID{s.Continues}})
		if err != nil {
			return conversation.Session{}, false, fmt.Errorf("check the conversation to continue: %w", err)
		}
		if len(deleted) > 0 {
			return conversation.Session{}, false, conversation.ErrContinuesUnknown
		}
	}
	added, err := q.AddSession(ctx, db.AddSessionParams{
		ID: s.ID, WorkspaceID: s.Workspace, UserID: s.User,
		AgentID: s.Agent, AgentVersion: int32(s.AgentVersion), RequestID: requestID,
		// pgx sends a nil slice as NULL; a session that loaded nothing holds an empty list.
		ContextItemIds: append([]uuid.UUID{}, s.ContextItems...),
		SessionContext: sessionContext,
		Voice:          s.Voice, Speed: s.Speed,
		CarriedSessionIds: append([]uuid.UUID{}, s.CarriedSessions...),
		ConversationID:    s.ConversationID, ContinuesSessionID: nullable(s.Continues),
	})
	if pgErr := new(pgconn.PgError); errors.As(err, &pgErr) && pgErr.ConstraintName == "sessions_continues" {
		return conversation.Session{}, false, st.continuedAlready(ctx, tx, s)
	}
	isNew := err == nil
	got := db.SessionForRequestRow(added)
	if errors.Is(err, pgx.ErrNoRows) {
		// Each statement sees what was committed when it began, so this finds the session the
		// conflicting start committed.
		got, err = q.SessionForRequest(ctx, db.SessionForRequestParams{WorkspaceID: s.Workspace, UserID: s.User, RequestID: requestID})
	}
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("start session: %w", err)
	}
	if isNew {
		if err := endOthers(ctx, q, got); err != nil {
			return conversation.Session{}, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return conversation.Session{}, false, fmt.Errorf("commit the session: %w", err)
	}
	started, err := sessionFrom(got)
	return started, isNew, err
}

// continuedAlready names the session that continued s.Continues, once the start that continued it
// has committed, which the unique index waited for. The refused transaction is rolled back first,
// so reading needs no second connection held.
func (st *Sessions) continuedAlready(ctx context.Context, tx pgx.Tx, s conversation.Session) error {
	if err := tx.Rollback(ctx); err != nil {
		return fmt.Errorf("roll back the refused start: %w", err)
	}
	by, err := db.New(st.pool).SessionContinuing(ctx, db.SessionContinuingParams{WorkspaceID: s.Workspace, Continued: s.Continues})
	if err != nil {
		return fmt.Errorf("read the session that continued %s: %w", s.Continues, err)
	}
	return &conversation.ContinuedAlreadyError{By: by}
}

// endOthers ends the user's other live sessions with the new session's agent, each as End does,
// so each gets its summary, its status and its delivery queued.
func endOthers(ctx context.Context, q *db.Queries, s db.SessionForRequestRow) error {
	others, err := q.OtherLiveSessions(ctx, db.OtherLiveSessionsParams{WorkspaceID: s.WorkspaceID, UserID: s.UserID, AgentID: s.AgentID, ID: s.ID})
	if err != nil {
		return fmt.Errorf("find the user's other live sessions: %w", err)
	}
	for _, id := range others {
		if _, err := q.EndSession(ctx, db.EndSessionParams{WorkspaceID: s.WorkspaceID, UserID: s.UserID, ID: id}); err != nil {
			return fmt.Errorf("end the user's session %s: %w", id, err)
		}
	}
	return nil
}

// Unsummarized returns the IDs of the user's sessions with agent in the workspace that are live
// or whose summary is pending, in the order they started.
func (st *Sessions) Unsummarized(ctx context.Context, workspace, user, agent uuid.UUID) ([]uuid.UUID, error) {
	ids, err := db.New(st.pool).UnsummarizedSessions(ctx, db.UnsummarizedSessionsParams{WorkspaceID: workspace, UserID: user, AgentID: agent})
	if err != nil {
		return nil, fmt.Errorf("find the user's unsummarized sessions: %w", err)
	}
	return ids, nil
}

// SummariesLeftOut returns the IDs of the user's sessions with agent in the
// workspace whose summaries a start leaves out: in each conversation, those
// that started before its newest session with a summary written, and every
// session of conversationID, in the order they started.
func (st *Sessions) SummariesLeftOut(ctx context.Context, workspace, user, agent, conversationID uuid.UUID) ([]uuid.UUID, error) {
	ids, err := db.New(st.pool).SummariesLeftOut(ctx, db.SummariesLeftOutParams{WorkspaceID: workspace, UserID: user, AgentID: agent, ConversationID: conversationID})
	if err != nil {
		return nil, fmt.Errorf("find the summaries to leave out: %w", err)
	}
	return ids, nil
}

// Deleted returns those of ids that are the user's deleted sessions in the workspace.
func (st *Sessions) Deleted(ctx context.Context, workspace, user uuid.UUID, ids []uuid.UUID) ([]uuid.UUID, error) {
	deleted, err := db.New(st.pool).DeletedSessions(ctx, db.DeletedSessionsParams{WorkspaceID: workspace, UserID: user, Ids: ids})
	if err != nil {
		return nil, fmt.Errorf("find the deleted sessions: %w", err)
	}
	return deleted, nil
}

// DeleteConversation marks every session of the user's conversation deleted, ending a live one,
// once it holds the start lock for the user and the conversation's agent: a start saving a session
// in the conversation meanwhile has committed by then, and the session is deleted too, or waits and
// finds the conversation deleted.
func (st *Sessions) DeleteConversation(ctx context.Context, workspace, user, conversationID uuid.UUID) error {
	tx, err := st.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin deleting a conversation: %w", err)
	}
	// After a commit this does nothing; before one, the error already being returned matters more.
	defer func() { _ = tx.Rollback(ctx) }()
	q := db.New(tx)
	agent, err := q.ConversationAgent(ctx, db.ConversationAgentParams{WorkspaceID: workspace, UserID: user, ConversationID: conversationID})
	if errors.Is(err, pgx.ErrNoRows) {
		return conversation.ErrNoSuchConversation
	}
	if err != nil {
		return fmt.Errorf("find the conversation: %w", err)
	}
	if err := q.LockStarts(ctx, db.LockStartsParams{WorkspaceID: workspace, UserID: user, AgentID: agent}); err != nil {
		return fmt.Errorf("wait for starts: %w", err)
	}
	if err := q.DeleteConversation(ctx, db.DeleteConversationParams{WorkspaceID: workspace, UserID: user, ConversationID: conversationID}); err != nil {
		return fmt.Errorf("mark the conversation deleted: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit the delete: %w", err)
	}
	return nil
}

// UserByReference returns the user a product names by reference in the
// workspace, if a start has added them.
func (st *Sessions) UserByReference(ctx context.Context, workspace uuid.UUID, reference string) (uuid.UUID, bool, error) {
	user, err := db.New(st.pool).UserByReference(ctx, db.UserByReferenceParams{WorkspaceID: workspace, Reference: reference})
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil(), false, nil
	}
	if err != nil {
		return uuid.Nil(), false, fmt.Errorf("find the user by reference: %w", err)
	}
	return user, true, nil
}

// Reference returns the reference the workspace's product names the user by,
// if a start from its server added one.
func (st *Sessions) Reference(ctx context.Context, workspace, user uuid.UUID) (string, bool, error) {
	reference, err := db.New(st.pool).UserReference(ctx, db.UserReferenceParams{WorkspaceID: workspace, UserID: user})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("read the user's reference: %w", err)
	}
	return reference, true, nil
}

// ForRequest returns the session the user started with requestID in the workspace.
func (st *Sessions) ForRequest(ctx context.Context, workspace, user, requestID uuid.UUID) (conversation.Session, bool, error) {
	got, err := db.New(st.pool).SessionForRequest(ctx, db.SessionForRequestParams{WorkspaceID: workspace, UserID: user, RequestID: requestID})
	if errors.Is(err, pgx.ErrNoRows) {
		return conversation.Session{}, false, nil
	}
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("find the session for the request: %w", err)
	}
	s, err := sessionFrom(got)
	return s, err == nil, err
}

// ByID returns the user's session with id in the workspace.
func (st *Sessions) ByID(ctx context.Context, workspace, user, id uuid.UUID) (conversation.Session, bool, error) {
	got, err := db.New(st.pool).SessionByID(ctx, db.SessionByIDParams{WorkspaceID: workspace, UserID: user, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return conversation.Session{}, false, nil
	}
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("find the session: %w", err)
	}
	s, err := sessionFrom(db.SessionForRequestRow(got))
	return s, err == nil, err
}

// InWorkspace returns the session with id in the workspace, whichever user's it is.
func (st *Sessions) InWorkspace(ctx context.Context, workspace, id uuid.UUID) (conversation.Session, bool, error) {
	got, err := db.New(st.pool).SessionInWorkspace(ctx, db.SessionInWorkspaceParams{WorkspaceID: workspace, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return conversation.Session{}, false, nil
	}
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("find the session in the workspace: %w", err)
	}
	s, err := sessionFrom(db.SessionForRequestRow(got))
	return s, err == nil, err
}

// ListForUser returns up to limit of the user's sessions in the workspace,
// newest first, those started before the session before, or from the newest
// for the nil UUID, each without its session context.
func (st *Sessions) ListForUser(ctx context.Context, workspace, user, before uuid.UUID, limit int) ([]conversation.Session, error) {
	if before == uuid.Nil() {
		before = uuid.Max()
	}
	rows, err := db.New(st.pool).SessionsOfUser(ctx, db.SessionsOfUserParams{WorkspaceID: workspace, UserID: user, Before: before, PageSize: int32(limit)})
	if err != nil {
		return nil, fmt.Errorf("list the user's sessions: %w", err)
	}
	list := make([]conversation.Session, 0, len(rows))
	for _, r := range rows {
		s, err := sessionFrom(db.SessionForRequestRow(r))
		if err != nil {
			return nil, err
		}
		list = append(list, s)
	}
	return list, nil
}

// OfConversation returns the user's sessions of the conversation in the workspace up to and
// including the session upTo, oldest first, each with only its ID, conversation, start and end.
func (st *Sessions) OfConversation(ctx context.Context, workspace, user, conversationID, upTo uuid.UUID) ([]conversation.Session, error) {
	rows, err := db.New(st.pool).ConversationSessions(ctx, db.ConversationSessionsParams{WorkspaceID: workspace, UserID: user, ConversationID: conversationID, UpTo: upTo})
	if err != nil {
		return nil, fmt.Errorf("read the conversation's sessions: %w", err)
	}
	list := make([]conversation.Session, 0, len(rows))
	for _, r := range rows {
		list = append(list, conversation.Session{
			ID: r.ID, Workspace: workspace, User: user, ConversationID: conversationID, StartedAt: r.StartedAt, EndedAt: timeOrZero(r.EndedAt),
		})
	}
	return list, nil
}

// End marks the user's session with id ended, unless it already is,
// queuing its summary job in the same statement, then reads it back: a
// statement of its own sees an end another call committed meanwhile.
func (st *Sessions) End(ctx context.Context, workspace, user, id uuid.UUID) (conversation.Session, bool, error) {
	n, err := db.New(st.pool).EndSession(ctx, db.EndSessionParams{WorkspaceID: workspace, UserID: user, ID: id})
	if err != nil {
		return conversation.Session{}, false, fmt.Errorf("end the session: %w", err)
	}
	s, found, err := st.ByID(ctx, workspace, user, id)
	switch {
	case err != nil:
		return conversation.Session{}, false, err
	case !found:
		return conversation.Session{}, false, conversation.ErrNoSuchSession
	}
	return s, n == 1, nil
}

// SaveSummaryData saves data on the user's ended session unless it has some.
func (st *Sessions) SaveSummaryData(ctx context.Context, workspace, user, id uuid.UUID, data json.RawMessage) error {
	if err := db.New(st.pool).SaveSummaryData(ctx, db.SaveSummaryDataParams{SummaryData: data, WorkspaceID: workspace, UserID: user, ID: id}); err != nil {
		return fmt.Errorf("save the summary's data: %w", err)
	}
	return nil
}

// SettleSummary moves the user's session's summary status from pending to status.
func (st *Sessions) SettleSummary(ctx context.Context, workspace, user, id uuid.UUID, status conversation.SummaryStatus) error {
	if err := db.New(st.pool).SettleSummary(ctx, db.SettleSummaryParams{Status: string(status), WorkspaceID: workspace, UserID: user, ID: id}); err != nil {
		return fmt.Errorf("settle the summary's status: %w", err)
	}
	return nil
}

// Touch marks the user's live session active now.
func (st *Sessions) Touch(ctx context.Context, workspace, user, id uuid.UUID) (bool, error) {
	n, err := db.New(st.pool).TouchSession(ctx, db.TouchSessionParams{WorkspaceID: workspace, UserID: user, ID: id})
	if err != nil {
		return false, fmt.Errorf("mark the session active: %w", err)
	}
	return n == 1, nil
}

// EndIdle ends every live session not active for idle, in one statement.
func (st *Sessions) EndIdle(ctx context.Context, idle time.Duration) ([]uuid.UUID, error) {
	ended, err := db.New(st.pool).EndIdleSessions(ctx, idle.Seconds())
	if err != nil {
		return nil, fmt.Errorf("end idle sessions: %w", err)
	}
	return ended, nil
}

// block is a named text block, as session context and screen input are both sent.
type block interface {
	~struct{ Name, Content string }
}

// blockJSON is how a block is kept in a jsonb column.
type blockJSON struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// encodeBlocks returns the blocks as they are kept: a list, never null.
func encodeBlocks[B block](blocks []B) ([]byte, error) {
	out := make([]blockJSON, 0, len(blocks))
	for _, b := range blocks {
		out = append(out, blockJSON(b))
	}
	return json.Marshal(out)
}

func decodeBlocks[B block](kept []byte) ([]B, error) {
	var stored []blockJSON
	if err := json.Unmarshal(kept, &stored); err != nil {
		return nil, err
	}
	blocks := make([]B, 0, len(stored))
	for _, b := range stored {
		blocks = append(blocks, B(b))
	}
	return blocks, nil
}

func sessionFrom(r db.SessionForRequestRow) (conversation.Session, error) {
	blocks, err := decodeBlocks[conversation.SessionContextBlock](r.SessionContext)
	if err != nil {
		return conversation.Session{}, fmt.Errorf("decode the session context: %w", err)
	}
	return conversation.Session{
		ID: r.ID, Workspace: r.WorkspaceID, User: r.UserID, Agent: r.AgentID, AgentVersion: int(r.AgentVersion),
		ContextItems: r.ContextItemIds, SessionContext: blocks, CarriedSessions: r.CarriedSessionIds, Voice: r.Voice, Speed: r.Speed, StartedAt: r.StartedAt, EndedAt: timeOrZero(r.EndedAt),
		SummaryStatus: conversation.SummaryStatus(r.SummaryStatus.String), SummaryData: r.SummaryData,
		ConversationID: r.ConversationID, Continues: idOrNil(r.ContinuesSessionID), ContinuedBy: idOrNil(r.ContinuedBy),
		Deleted: r.Status == "deleted",
	}, nil
}

// nullable returns id for a nullable column: NULL for the nil UUID.
func nullable(id uuid.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: id != uuid.Nil()}
}

// idOrNil returns a nullable column's ID, or the nil UUID for NULL.
func idOrNil(id pgtype.UUID) uuid.UUID {
	if !id.Valid {
		return uuid.Nil()
	}
	return uuid.UUID(id.Bytes)
}

// timeOrZero returns t's time, or the zero time for NULL.
func timeOrZero(t pgtype.Timestamptz) time.Time {
	if !t.Valid {
		return time.Time{}
	}
	return t.Time
}

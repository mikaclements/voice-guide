-- Every query about sessions names the workspace, so one workspace never reads or writes another's,
-- but the sweep that ends idle sessions, which acts on every workspace alike.

-- A user is added with the first session a product starts for its reference; one account spans
-- workspaces.
-- name: AddUser :exec
INSERT INTO users (id) VALUES (@id) ON CONFLICT (id) DO NOTHING;

-- name: UserByReference :one
SELECT user_id FROM user_references WHERE workspace_id = @workspace_id AND reference = @reference;

-- A user has at most one reference in a workspace, so it reads back from them.
-- name: UserReference :one
SELECT reference FROM user_references WHERE workspace_id = @workspace_id AND user_id = @user_id;

-- A reference another start added meanwhile adds nothing; the caller then reads that one's user.
-- name: AddUserReference :one
INSERT INTO user_references (workspace_id, reference, user_id) VALUES (@workspace_id, @reference, @user_id)
ON CONFLICT (workspace_id, reference) DO NOTHING
RETURNING user_id;

-- A repeat of the same request inserts nothing; the caller then reads the session it made. A second
-- continue of one session is refused by the unique index on the session continued, which is checked
-- after the request's, so a repeat of a continue gets its session back. Nothing has continued a session
-- just added.
-- name: AddSession :one
INSERT INTO sessions (id, workspace_id, user_id, agent_id, agent_version, request_id, context_item_ids, session_context, voice, speed, carried_session_ids, conversation_id, continues_session_id)
VALUES (@id, @workspace_id, @user_id, @agent_id, @agent_version, @request_id, @context_item_ids, @session_context, @voice, @speed, @carried_session_ids, @conversation_id, @continues_session_id)
ON CONFLICT (workspace_id, user_id, request_id) DO NOTHING
RETURNING id, workspace_id, user_id, agent_id, agent_version, context_item_ids, session_context, voice, speed, started_at, ended_at, summary_status, summary_data, carried_session_ids,
          conversation_id, continues_session_id, NULL::uuid AS continued_by, status;

-- The session that continued a session, read once a continue of it is refused.
-- name: SessionContinuing :one
SELECT id FROM sessions WHERE workspace_id = @workspace_id AND continues_session_id = @continued::uuid;

-- Starts for one user and agent take turns, until each commits, so a start always sees, and ends,
-- the session one before it saved, and two at once leave one session live.
-- name: LockStarts :exec
SELECT pg_advisory_xact_lock(hashtextextended(concat(@workspace_id::uuid, @user_id::uuid, @agent_id::uuid), 0));

-- Which of the user's sessions named were deleted: read by a continue once it holds the start lock,
-- so a delete committed since it read the session to continue refuses it, and by each turn, so its
-- prompt leaves out what it carried or loaded of a conversation deleted since.
-- name: DeletedSessions :many
SELECT id FROM sessions
WHERE workspace_id = @workspace_id AND user_id = @user_id AND id = ANY(@ids::uuid[]) AND status = 'deleted';

-- The sessions a new one ends: the user's others with its agent still live.
-- name: OtherLiveSessions :many
SELECT id FROM sessions
WHERE workspace_id = @workspace_id AND user_id = @user_id AND agent_id = @agent_id AND ended_at IS NULL AND id <> @id;

-- The sessions a new one carries: the user's with its agent still live, which it ends, or whose
-- summary is still coming, oldest first, never a deleted one.
-- name: UnsummarizedSessions :many
SELECT id FROM sessions
WHERE workspace_id = @workspace_id AND user_id = @user_id AND agent_id = @agent_id AND status = 'active'
  AND (ended_at IS NULL OR summary_status = 'pending')
ORDER BY id;

-- The sessions whose summaries a start leaves out: in each of the user's conversations with the agent,
-- those started before its newest session with a summary written, which covers them, and every
-- session of the conversation the start continues, whose turns it carries, and every deleted session.
-- ids are UUIDv7, so id order is start order.
-- name: SummariesLeftOut :many
SELECT s.id FROM sessions s
WHERE s.workspace_id = @workspace_id AND s.user_id = @user_id AND s.agent_id = @agent_id
  AND (s.status = 'deleted' OR s.conversation_id = @conversation_id OR EXISTS (
      SELECT 1 FROM sessions newer
      WHERE newer.workspace_id = s.workspace_id AND newer.user_id = s.user_id AND newer.conversation_id = s.conversation_id
        AND newer.id > s.id AND newer.summary_status = 'written'
  ))
ORDER BY s.id;

-- A session is read with the session that continued it, if any: one at most, since a session is
-- continued once.
-- name: SessionForRequest :one
SELECT s.id, s.workspace_id, s.user_id, s.agent_id, s.agent_version, s.context_item_ids, s.session_context, s.voice, s.speed, s.started_at, s.ended_at, s.summary_status,
       s.summary_data, s.carried_session_ids, s.conversation_id, s.continues_session_id, later.id AS continued_by, s.status
FROM sessions s LEFT JOIN sessions later ON later.workspace_id = s.workspace_id AND later.continues_session_id = s.id
WHERE s.workspace_id = @workspace_id AND s.user_id = @user_id AND s.request_id = @request_id;

-- name: SessionByID :one
SELECT s.id, s.workspace_id, s.user_id, s.agent_id, s.agent_version, s.context_item_ids, s.session_context, s.voice, s.speed, s.started_at, s.ended_at, s.summary_status,
       s.summary_data, s.carried_session_ids, s.conversation_id, s.continues_session_id, later.id AS continued_by, s.status
FROM sessions s LEFT JOIN sessions later ON later.workspace_id = s.workspace_id AND later.continues_session_id = s.id
WHERE s.workspace_id = @workspace_id AND s.user_id = @user_id AND s.id = @id;

-- A product's server names no user, so its reads find a session by its workspace alone.
-- name: SessionInWorkspace :one
SELECT s.id, s.workspace_id, s.user_id, s.agent_id, s.agent_version, s.context_item_ids, s.session_context, s.voice, s.speed, s.started_at, s.ended_at, s.summary_status,
       s.summary_data, s.carried_session_ids, s.conversation_id, s.continues_session_id, later.id AS continued_by, s.status
FROM sessions s LEFT JOIN sessions later ON later.workspace_id = s.workspace_id AND later.continues_session_id = s.id
WHERE s.workspace_id = @workspace_id AND s.id = @id;

-- A page of the user's sessions, newest first: ids are UUIDv7, so id order is start order, and
-- @before, the last id of the page before, is where this one starts.
-- A list reads no session's documents, which may be long and which nothing listing them uses, and
-- leaves deleted sessions out.
-- name: SessionsOfUser :many
SELECT s.id, s.workspace_id, s.user_id, s.agent_id, s.agent_version, s.context_item_ids, '[]'::jsonb AS session_context, s.voice, s.speed, s.started_at, s.ended_at, s.summary_status,
       s.summary_data, s.carried_session_ids, s.conversation_id, s.continues_session_id, later.id AS continued_by, s.status
FROM sessions s LEFT JOIN sessions later ON later.workspace_id = s.workspace_id AND later.continues_session_id = s.id
WHERE s.workspace_id = @workspace_id AND s.user_id = @user_id AND s.id < @before AND s.status = 'active'
ORDER BY s.id DESC
LIMIT @page_size;

-- The user's sessions of a conversation up to and including @up_to, oldest first, with only what the
-- browser's read of its conversation shows: ids are UUIDv7, so id order is start order.
-- name: ConversationSessions :many
SELECT id, started_at, ended_at FROM sessions
WHERE workspace_id = @workspace_id AND user_id = @user_id AND conversation_id = @conversation_id AND id <= @up_to
ORDER BY id;

-- Ending marks the summary pending and, in the same statement, queues the job that writes it, so the job
-- exists exactly when the end does; the job that settles the summary's status once the summary's job is
-- done or failed, so no session stays pending; and, when the workspace has a webhook not stopped, the
-- job that delivers the session to it, run once the summary's job is done or failed, with a delivery ID
-- kept on every attempt. Ending again changes nothing and queues nothing, so a retried end gets the same
-- answer. It waits for a turn starting in the session, which holds the session's row while it starts,
-- and a turn waiting on it then finds the session ended. It returns how many sessions it ended: one, or
-- none when the session had ended already or isn't the user's.
-- name: EndSession :one
WITH ended AS (
    UPDATE sessions SET ended_at = now(), summary_status = 'pending'
    WHERE sessions.workspace_id = @workspace_id AND sessions.user_id = @user_id AND sessions.id = @id AND sessions.ended_at IS NULL
    RETURNING sessions.id, sessions.workspace_id, sessions.user_id
), summaries AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args)
    SELECT uuidv7(), ended.workspace_id, ended.user_id, 'session_summary', jsonb_build_object('session_id', ended.id) FROM ended
    RETURNING jobs.id, jobs.workspace_id, jobs.user_id, jobs.args
), settles AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args, after_id)
    SELECT uuidv7(), summaries.workspace_id, summaries.user_id, 'session_summary_settle', summaries.args, summaries.id FROM summaries
), deliveries AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args, after_id)
    SELECT uuidv7(), summaries.workspace_id, summaries.user_id, 'session_delivery',
           jsonb_build_object('session_id', summaries.args -> 'session_id', 'delivery_id', uuidv7()), summaries.id
    FROM summaries JOIN webhooks ON webhooks.workspace_id = summaries.workspace_id AND webhooks.stopped_at IS NULL
)
SELECT count(*) FROM ended;

-- A conversation is found by its ID, its first session's, among the user's in the workspace.
-- name: ConversationAgent :one
SELECT agent_id FROM sessions
WHERE workspace_id = @workspace_id AND user_id = @user_id AND id = @conversation_id AND conversation_id = @conversation_id;

-- Deleting marks every session of the conversation deleted, a repeat keeping when that happened, and
-- ends a live one as EndSession does, but with no summary to come and so no job queued: the
-- conversation is summarized and delivered to no one. It runs once the delete holds the start lock,
-- so a session a start saved meanwhile is deleted too, and reads the clock after that wait, so it
-- never ends a session before it began.
-- name: DeleteConversation :exec
UPDATE sessions
SET status = 'deleted',
    status_changed_at = CASE WHEN status = 'deleted' THEN status_changed_at ELSE statement_timestamp() END,
    ended_at = coalesce(ended_at, statement_timestamp()),
    summary_status = CASE WHEN ended_at IS NULL THEN 'none' ELSE summary_status END
WHERE workspace_id = @workspace_id AND user_id = @user_id AND conversation_id = @conversation_id;

-- A session not active for the idle time ends. This sweep, run by every instance, finds its rows by
-- one condition across workspaces, as the system's own sweeps do, ending each workspace's idle
-- sessions alike and reading nothing out. A session whose row a turn starting holds is checked again once the turn has
-- marked it active, so the sweep never ends a session under a turn that just started; two sweeps at
-- once end a session once, the second finding it ended when the first commits.
-- Each session ended queues its jobs in the same statement, as EndSession does, each delivery to its
-- own workspace's webhook.
-- name: EndIdleSessions :many
WITH ended AS (
    UPDATE sessions SET ended_at = now(), summary_status = 'pending'
    WHERE sessions.ended_at IS NULL AND sessions.last_active_at <= now() - make_interval(secs => @idle_seconds::float8)
    RETURNING sessions.id, sessions.workspace_id, sessions.user_id
), summaries AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args)
    SELECT uuidv7(), ended.workspace_id, ended.user_id, 'session_summary', jsonb_build_object('session_id', ended.id) FROM ended
    RETURNING jobs.id, jobs.workspace_id, jobs.user_id, jobs.args
), settles AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args, after_id)
    SELECT uuidv7(), summaries.workspace_id, summaries.user_id, 'session_summary_settle', summaries.args, summaries.id FROM summaries
), deliveries AS (
    INSERT INTO jobs (id, workspace_id, user_id, kind, args, after_id)
    SELECT uuidv7(), summaries.workspace_id, summaries.user_id, 'session_delivery',
           jsonb_build_object('session_id', summaries.args -> 'session_id', 'delivery_id', uuidv7()), summaries.id
    FROM summaries JOIN webhooks ON webhooks.workspace_id = summaries.workspace_id AND webhooks.stopped_at IS NULL
)
SELECT ended.id FROM ended;

-- A session keeps the first summary data its summary job saves: a run after a crash saves nothing more.
-- name: SaveSummaryData :exec
UPDATE sessions SET summary_data = @summary_data
WHERE workspace_id = @workspace_id AND user_id = @user_id AND id = @id AND ended_at IS NOT NULL AND summary_data IS NULL;

-- A summary's status moves once, from pending to written or none, and never back.
-- name: SettleSummary :exec
UPDATE sessions SET summary_status = @status::text
WHERE workspace_id = @workspace_id AND user_id = @user_id AND id = @id AND summary_status = 'pending';

-- The user's speech was heard in the live session.
-- name: TouchSession :execrows
UPDATE sessions SET last_active_at = now()
WHERE workspace_id = @workspace_id AND user_id = @user_id AND id = @id AND ended_at IS NULL;

-- name: TurnForRequest :one
SELECT status FROM turns WHERE workspace_id = @workspace_id AND session_id = @session_id AND request_id = @request_id;

-- name: SessionEnded :one
SELECT (ended_at IS NOT NULL)::boolean AS ended FROM sessions WHERE workspace_id = @workspace_id AND id = @id;

-- The turn takes the number after the session's last. It is refused while another is in flight and
-- younger than the deadline, and once a turn after the one its prompt was built on (@after) has
-- finished, so no turn is answered without the turn before it, and once the session has ended. One in
-- flight past the deadline was cut off, by a crash say: it is saved lost here, so its words reach
-- later prompts. An opening is refused once the session has any turn at all, so it is only ever turn 1.
-- Two at once both read the same last number, and the unique key refuses the second.
-- Starting marks the session active, holding its row until the turn has started, so an end or the
-- idle sweep waits for the turn and then sees it, and a turn waiting on an end finds the session
-- ended: a turn is in flight when the end lands, or refused.
-- name: StartTurn :one
WITH live AS (
    UPDATE sessions SET last_active_at = now()
    WHERE workspace_id = @workspace_id AND id = @session_id AND ended_at IS NULL
    RETURNING id
), cut_off AS (
    UPDATE turns SET status = 'lost', finished_at = now()
    WHERE workspace_id = @workspace_id AND session_id = @session_id AND status = 'in_flight'
      AND created_at <= now() - make_interval(secs => @deadline_seconds::float8)
)
INSERT INTO turns (id, workspace_id, user_id, session_id, request_id, seq, user_text, screen_input, opening)
SELECT @id::uuid, @workspace_id::uuid, @user_id::uuid, @session_id::uuid, @request_id::uuid, coalesce(max(seq), 0) + 1,
       @user_text::text, @screen_input::jsonb, @opening::boolean
FROM turns WHERE workspace_id = @workspace_id AND session_id = @session_id
HAVING NOT coalesce(bool_or(CASE WHEN status = 'in_flight' THEN created_at > now() - make_interval(secs => @deadline_seconds::float8)
                                 ELSE seq > @after::integer END), false)
   AND (NOT @opening::boolean OR count(*) = 0)
   AND EXISTS (SELECT FROM live)
RETURNING seq;

-- A later turn only starts once this one is over, so one in flight with a later turn was cut off.
-- name: FinishTurn :execrows
UPDATE turns SET status = @status, agent_text = @agent_text, finished_at = now()
WHERE turns.workspace_id = @workspace_id AND turns.id = @id AND turns.status = 'in_flight'
  AND NOT EXISTS (SELECT FROM turns later WHERE later.workspace_id = turns.workspace_id AND later.session_id = turns.session_id AND later.seq > turns.seq);

-- A cut turn keeps its whole reply; heard_chars counts the characters of it the user heard, which
-- must be how the saved reply starts. Only the session's last turn can be cut, and only once
-- answered: a reply the model didn't finish stays lost. The session's next turn waits for the cut
-- before building its prompt; one that didn't, on another instance say, holds the whole reply.
-- name: CutTurn :execrows
UPDATE turns SET status = 'cut', heard_chars = char_length(@heard::text)
WHERE turns.workspace_id = @workspace_id AND turns.id = @id AND turns.status = 'answered'
  AND starts_with(turns.agent_text, @heard::text)
  AND NOT EXISTS (SELECT FROM turns later WHERE later.workspace_id = turns.workspace_id AND later.session_id = turns.session_id AND later.seq > turns.seq);

-- A turn the user talked on after, before any of its reply reached them, is removed while it is
-- still in flight, as if never taken: no other turn can have started meanwhile, or finished.
-- name: RemoveTurn :execrows
DELETE FROM turns WHERE workspace_id = @workspace_id AND id = @id AND status = 'in_flight';

-- A turn in flight past the deadline was cut off, by a crash say: saved lost, as StartTurn does.
-- name: CutOffTurns :exec
UPDATE turns SET status = 'lost', finished_at = now()
WHERE workspace_id = @workspace_id AND session_id = @session_id AND status = 'in_flight'
  AND created_at <= now() - make_interval(secs => @deadline_seconds::float8);

-- name: TurnInFlight :one
SELECT EXISTS (
    SELECT FROM turns
    WHERE workspace_id = @workspace_id AND session_id = @session_id AND status = 'in_flight'
      AND created_at > now() - make_interval(secs => @deadline_seconds::float8)
) AS in_flight;

-- name: FinishedTurns :many
SELECT seq, request_id, user_text, screen_input, agent_text, status, heard_chars, opening FROM turns
WHERE workspace_id = @workspace_id AND session_id = @session_id AND status <> 'in_flight'
ORDER BY seq;

-- The finished turns of the user's sessions a session carries, in one round trip, with only what
-- their transcript shows: ids are UUIDv7, so id order is the order the sessions started in.
-- name: FinishedTurnsOf :many
SELECT session_id, seq, user_text, agent_text, status, heard_chars, opening FROM turns
WHERE workspace_id = @workspace_id AND user_id = @user_id AND session_id = ANY(@session_ids::uuid[]) AND status <> 'in_flight'
ORDER BY session_id, seq;

-- The finished turns of the user's conversation's sessions that started before @before, ids being
-- UUIDv7, with only what their transcript shows: the newest whose words and replies as heard fit in
-- @max_chars characters, whole turns, oldest first. They are picked here, so only they travel, while
-- the sum reads every earlier turn of the conversation.
-- name: ConversationTurnsBefore :many
SELECT session_id, seq, user_text, agent_text, status, heard_chars, opening FROM (
    SELECT turns.session_id, turns.seq, turns.user_text, turns.agent_text, turns.status, turns.heard_chars, turns.opening,
           sum(char_length(turns.user_text) + CASE WHEN turns.status = 'cut' THEN coalesce(turns.heard_chars, 0) ELSE char_length(turns.agent_text) END)
               OVER (ORDER BY turns.session_id DESC, turns.seq DESC) AS chars
    FROM turns JOIN sessions ON sessions.workspace_id = turns.workspace_id AND sessions.id = turns.session_id
    WHERE sessions.workspace_id = @workspace_id AND sessions.user_id = @user_id AND sessions.conversation_id = @conversation_id
      AND sessions.id < @before AND turns.status <> 'in_flight'
) newest
WHERE chars <= @max_chars::bigint
ORDER BY session_id, seq;

-- A turn's stages, copied in one round trip; the foreign key checks each row against the turn's
-- workspace and user.
-- name: AddStages :copyfrom
INSERT INTO turn_stages (turn_id, workspace_id, user_id, stage, implementation, started_at, duration_ms, details)
VALUES (@turn_id, @workspace_id, @user_id, @stage, @implementation, @started_at, @duration_ms, @details);

-- name: Webhook :one
SELECT url, secret, (stopped_at IS NOT NULL)::boolean AS stopped FROM webhooks WHERE workspace_id = @workspace_id;

-- Setting the URL again keeps the secret and starts deliveries again: the secret given is kept only by
-- a workspace with none, and the one kept is returned.
-- name: SetWebhookURL :one
INSERT INTO webhooks (workspace_id, url, secret) VALUES (@workspace_id, @url, @secret)
ON CONFLICT (workspace_id) DO UPDATE SET url = EXCLUDED.url, stopped_at = NULL
RETURNING secret;

-- name: RotateWebhookSecret :execrows
UPDATE webhooks SET secret = @secret WHERE workspace_id = @workspace_id;

-- Deliveries stop only while the URL is still the one whose server answered 410 Gone; stopping again
-- keeps the time they first stopped.
-- name: StopWebhook :exec
UPDATE webhooks SET stopped_at = coalesce(stopped_at, now()) WHERE workspace_id = @workspace_id AND url = @url;

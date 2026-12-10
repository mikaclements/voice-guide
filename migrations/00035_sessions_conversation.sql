-- Each session's conversation, and the session it continues.

-- +goose Up
-- The conversation's ID is its first session's, so the carry, the reads and the list read one column
-- instead of following a chain; a session started before conversations is the first of its own.
ALTER TABLE sessions ADD COLUMN conversation_id uuid;
UPDATE sessions SET conversation_id = id;
ALTER TABLE sessions ALTER COLUMN conversation_id SET NOT NULL;

-- A session saved without its conversation, by an instance of the release before during a deploy,
-- is the first of its own.
-- +goose StatementBegin
CREATE FUNCTION sessions_own_conversation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.conversation_id := coalesce(NEW.conversation_id, NEW.id);
    RETURN NEW;
END
$$;
-- +goose StatementEnd

CREATE TRIGGER sessions_own_conversation
    BEFORE INSERT ON sessions
    FOR EACH ROW EXECUTE FUNCTION sessions_own_conversation();

-- The session continued is the same user's in the same workspace. A session is continued once, so a
-- conversation is a line, and of two continues of one session at once the second is refused.
ALTER TABLE sessions ADD COLUMN continues_session_id uuid,
    ADD FOREIGN KEY (continues_session_id, workspace_id, user_id) REFERENCES sessions (id, workspace_id, user_id);
CREATE UNIQUE INDEX sessions_continues ON sessions (continues_session_id);

-- Every turn of a continuing session reads its conversation's earlier sessions, in the order they
-- started.
CREATE INDEX sessions_by_conversation ON sessions (workspace_id, user_id, conversation_id, id);

-- +goose Down
DROP INDEX sessions_by_conversation;
DROP INDEX sessions_continues;
ALTER TABLE sessions DROP COLUMN continues_session_id;
DROP TRIGGER sessions_own_conversation ON sessions;
DROP FUNCTION sessions_own_conversation();
ALTER TABLE sessions DROP COLUMN conversation_id;

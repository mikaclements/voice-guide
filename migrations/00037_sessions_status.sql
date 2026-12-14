-- Whether each session is active or deleted with its conversation, and when that last changed.

-- +goose Up
-- The defaults keep every session started before active, and every one the release before starts
-- during a deploy, which names no status.
ALTER TABLE sessions
    ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
    ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
-- A session started before has been active since it started.
UPDATE sessions SET status_changed_at = started_at;

-- +goose Down
-- Without the status every session is listed, read and used again, a deleted one included.
ALTER TABLE sessions DROP COLUMN status_changed_at, DROP COLUMN status;

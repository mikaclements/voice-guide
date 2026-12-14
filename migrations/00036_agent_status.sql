-- Whether each agent is active or deleted by its workspace, and when that last changed.

-- +goose Up
-- The defaults keep every agent added before active, and every one the release before adds during a
-- deploy, which names no status.
ALTER TABLE agent.agents
    ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
    ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
-- An agent added before has been active since it was added.
UPDATE agent.agents SET status_changed_at = created_at;

-- +goose Down
-- Without the status every agent is offered again, a deleted one included.
ALTER TABLE agent.agents DROP COLUMN status_changed_at, DROP COLUMN status;

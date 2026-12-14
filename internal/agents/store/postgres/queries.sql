-- Every query names the workspace, so one workspace never reads or writes another's agents.

-- name: AddAgent :exec
INSERT INTO agent.agents (id, workspace_id)
VALUES (@id, @workspace_id)
ON CONFLICT (id) DO NOTHING;

-- Held until the transaction ends, so two publishes of one agent take turns choosing a number.
-- name: LockAgent :one
SELECT id FROM agent.agents
WHERE id = @id AND workspace_id = @workspace_id
FOR UPDATE;

-- Publishing an agent's file says the agent exists, so it makes a deleted agent active again. It
-- runs once the publish holds the agent's row, perhaps after waiting for a delete, so it reads the
-- clock then rather than taking the time the transaction began, which would come before that delete.
-- name: ActivateAgent :exec
UPDATE agent.agents SET status = 'active', status_changed_at = clock_timestamp()
WHERE id = @id AND workspace_id = @workspace_id AND status = 'deleted';

-- Matches the agent whatever its status, so it waits for a publish holding the row, even one
-- making a deleted agent active, and is then the later of the two. A repeat keeps when the status
-- last changed; the clock is read after the wait, as the publish's is.
-- name: DeleteAgent :execrows
UPDATE agent.agents
SET status = 'deleted',
    status_changed_at = CASE WHEN status = 'deleted' THEN status_changed_at ELSE clock_timestamp() END
WHERE id = @id AND workspace_id = @workspace_id;

-- name: NewestVersionOf :one
SELECT version, content_hash FROM agent.agent_versions
WHERE workspace_id = @workspace_id AND agent_id = @agent_id
ORDER BY version DESC
LIMIT 1;

-- name: AddVersion :exec
INSERT INTO agent.agent_versions
    (workspace_id, agent_id, version, name, description, reads, session_context, persona, summary, summary_model, summary_schema, summary_documents, opens, model, voice, speed, content_hash)
VALUES
    (@workspace_id, @agent_id, @version, @name, @description, @reads, @session_context, @persona, @summary, @summary_model, @summary_schema, @summary_documents, @opens, @model, @voice, @speed, @content_hash);

-- A deleted agent is offered to no one, so only active agents are read; its versions stay, read by
-- number.
-- name: NewestVersions :many
SELECT newest.agent_id, newest.version, newest.name, newest.description, newest.reads, newest.session_context, newest.persona, newest.summary, newest.summary_model, newest.summary_schema, newest.summary_documents, newest.opens, newest.model, newest.voice, newest.speed, newest.created_at
FROM (
    SELECT DISTINCT ON (agent_id) agent_id, version, name, description, reads, session_context, persona, summary, summary_model, summary_schema, summary_documents, opens, model, voice, speed, created_at
    FROM agent.agent_versions
    WHERE agent_versions.workspace_id = @workspace_id
    ORDER BY agent_id, version DESC
) AS newest
WHERE newest.agent_id IN (SELECT a.id FROM agent.agents AS a WHERE a.workspace_id = @workspace_id AND a.status = 'active')
ORDER BY newest.name, newest.agent_id;

-- name: Version :one
SELECT agent_id, version, name, description, reads, session_context, persona, summary, summary_model, summary_schema, summary_documents, opens, model, voice, speed, created_at
FROM agent.agent_versions
WHERE workspace_id = @workspace_id AND agent_id = @agent_id AND version = @version;

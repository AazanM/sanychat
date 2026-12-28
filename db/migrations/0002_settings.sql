CREATE TABLE IF NOT EXISTS sanychat_settings (workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE, sending_enabled boolean NOT NULL DEFAULT false);
INSERT INTO sanychat_settings(workspace_id) VALUES ('00000000-0000-4000-8000-000000000001') ON CONFLICT(workspace_id) DO NOTHING;

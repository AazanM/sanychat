CREATE TABLE IF NOT EXISTS workspaces (id uuid PRIMARY KEY CHECK (id='00000000-0000-4000-8000-000000000001'));
INSERT INTO workspaces VALUES ('00000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS instagram_accounts (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 ig_user_id text NOT NULL, username text NOT NULL, zernio_account_id text NOT NULL, name text,
 connected_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,ig_user_id)
);
CREATE INDEX IF NOT EXISTS instagram_accounts_workspace ON instagram_accounts(workspace_id);
CREATE TABLE IF NOT EXISTS instagram_campaigns (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE, name text NOT NULL, goal text, scope text NOT NULL DEFAULT 'account' CHECK(scope IN ('post','account','next-reel')),
 media_id text, post_url text, keywords text[] NOT NULL DEFAULT '{}', match_mode text NOT NULL DEFAULT 'whole-word' CHECK(match_mode IN ('whole-word','substring')), any_comment boolean NOT NULL DEFAULT false,
 dm_keyword_trigger boolean NOT NULL DEFAULT false, public_reply_enabled boolean NOT NULL DEFAULT false, public_reply_variants text[] NOT NULL DEFAULT '{}',
 opening_dm_text text, opening_dm_button text, follow_gate boolean NOT NULL DEFAULT false, follow_prompt_text text, follow_prompt_button text, follow_recheck_delays integer[] NOT NULL DEFAULT '{}',
 follow_up_delay_minutes integer NOT NULL DEFAULT 0, follow_up_text text,
 active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS instagram_campaigns_account ON instagram_campaigns(workspace_id,account_id,active);
CREATE TABLE IF NOT EXISTS instagram_dm_logs (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, campaign_id text NOT NULL REFERENCES instagram_campaigns(id) ON DELETE CASCADE, account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE, comment_id text NOT NULL, recipient_id text NOT NULL, recipient_name text, comment_text text NOT NULL DEFAULT '', matched_keyword text, status text NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0, sent_at timestamptz, error text, public_reply_sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(campaign_id,comment_id));
CREATE TABLE IF NOT EXISTS instagram_processed_comments (workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE, comment_id text NOT NULL, source text NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,comment_id));
CREATE TABLE IF NOT EXISTS instagram_postback_deliveries (workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE, postback_id text NOT NULL, payload text NOT NULL, status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,postback_id));
CREATE TABLE IF NOT EXISTS instagram_webhook_events (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE, object text, payload jsonb NOT NULL, signature_valid boolean NOT NULL, status text NOT NULL DEFAULT 'received', error text, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz);
CREATE TABLE IF NOT EXISTS instagram_tracked_links (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, campaign_id text NOT NULL REFERENCES instagram_campaigns(id) ON DELETE CASCADE, slug text NOT NULL UNIQUE, label text, destination_url text NOT NULL, position integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS instagram_link_clicks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, link_id text NOT NULL REFERENCES instagram_tracked_links(id) ON DELETE CASCADE, recipient_hash text, ip_hash text, user_agent text, referrer text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS instagram_jobs (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, kind text NOT NULL, payload jsonb NOT NULL, run_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0, locked_until timestamptz, last_error text, idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,idempotency_key));
CREATE INDEX IF NOT EXISTS instagram_jobs_due ON instagram_jobs(run_at) WHERE locked_until IS NULL;
ALTER TABLE instagram_campaigns ADD COLUMN IF NOT EXISTS pending_next_reel boolean NOT NULL DEFAULT false;
ALTER TABLE instagram_campaigns ADD COLUMN IF NOT EXISTS opening_dm_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE instagram_campaigns ADD COLUMN IF NOT EXISTS dm_message text;
ALTER TABLE instagram_campaigns ADD COLUMN IF NOT EXISTS next_reel_checked_at timestamptz;
CREATE TABLE IF NOT EXISTS instagram_operational_events (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, kind text NOT NULL, details text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS instagram_jobs_stuck ON instagram_jobs(locked_until) WHERE locked_until IS NOT NULL;
ALTER TABLE instagram_campaigns
  ADD COLUMN IF NOT EXISTS link_button_label text,
  ADD COLUMN IF NOT EXISTS follow_up_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE instagram_dm_logs
  ADD COLUMN IF NOT EXISTS public_reply_delivery_unconfirmed boolean NOT NULL DEFAULT false;

-- Instagram permits one private reply per comment across all campaigns.
-- The claim is durable before delivery so concurrent webhook workers cannot
-- race into duplicate private replies. Unconfirmed claims are terminal.
CREATE TABLE IF NOT EXISTS instagram_comment_dm_claims (
  account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  comment_id text NOT NULL,
  campaign_id text NOT NULL REFERENCES instagram_campaigns(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','unconfirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, comment_id)
);

CREATE TABLE IF NOT EXISTS instagram_followup_claims (
  account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES instagram_campaigns(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','unconfirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, campaign_id, user_id)
);

CREATE TABLE IF NOT EXISTS instagram_zernio_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid UNIQUE NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  api_key_ciphertext text NOT NULL,
  webhook_id text,
  webhook_origin text,
  webhook_secret_ciphertext text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE instagram_accounts
  ADD COLUMN IF NOT EXISTS zernio_connection_id uuid REFERENCES instagram_zernio_connections(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS instagram_zernio_account ON instagram_accounts(workspace_id,zernio_account_id);
CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS instagram_inbox (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  message_id text NOT NULL,
  sender_id text NOT NULL,
  username text,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,message_id)
);

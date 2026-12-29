-- The assistant tables (#30; project-standards docs/personal-assistant.md, section 8). Every row belongs to one user:
-- each table follows userDataSql in backend/src/standard/user-data.ts (user_id, index, forced row-level security). The
-- tables are new, so user_id is NOT NULL from the start and there are no existing rows to give to the owner.
SET TIME ZONE 'Asia/Seoul';

-- What the planner follows: weekly and daily targets, project time, event preparation, limits. `config` holds the
-- fields of the kind; the API checks them. priority: 0 low, 1 normal, 2 high. One set of limits per user.
CREATE TABLE IF NOT EXISTS assistant_rules (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('weekly_target', 'daily_target', 'project_time', 'event_preparation', 'limits')),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  priority integer NOT NULL DEFAULT 1 CHECK (priority BETWEEN 0 AND 2),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_rules_one_limits_idx ON assistant_rules (user_id) WHERE kind = 'limits';

-- Proposed and confirmed blocks. A block comes from a rule, from an app item (app + item_id), or from neither.
-- The rule reference includes user_id, because foreign key checks skip row-level security.
CREATE TABLE IF NOT EXISTS planned_blocks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('workout', 'study', 'interview', 'exam', 'routine', 'task', 'project', 'preparation', 'other')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  starts_at timestamptz NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  rule_id bigint,
  app text,
  item_id text,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'declined', 'done', 'skipped')),
  google_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((app IS NULL) = (item_id IS NULL)),
  FOREIGN KEY (user_id, rule_id) REFERENCES assistant_rules (user_id, id) ON DELETE SET NULL (rule_id)
);
CREATE INDEX IF NOT EXISTS planned_blocks_user_start_idx ON planned_blocks (user_id, starts_at);

-- The last schedule_items answer per app and window, shown when an app is down.
CREATE TABLE IF NOT EXISTS app_items_cache (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  app text NOT NULL,
  window_from date NOT NULL,
  window_to date NOT NULL,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_to >= window_from),
  UNIQUE (user_id, app, window_from, window_to)
);

-- One report per period, so a job that runs twice finds the stored row. `summary` is empty when Claude did not answer.
CREATE TABLE IF NOT EXISTS reports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  period text NOT NULL CHECK (period IN ('day', 'week', 'month')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (user_id, period, start_date)
);

-- Settings per notification kind: which channels, how long before an event, and whether also the evening before.
CREATE TABLE IF NOT EXISTS notification_settings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reminder', 'urgent', 'conflict', 'proposal', 'report')),
  channels text[] NOT NULL DEFAULT '{}' CHECK (channels <@ ARRAY['web-push', 'email', 'telegram', 'kakao']),
  lead_minutes integer[] NOT NULL DEFAULT '{}',
  evening_before boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind)
);

-- A linked channel. The address (a Telegram chat id, for example) is stored encrypted. Web Push devices stay in push_subscriptions.
CREATE TABLE IF NOT EXISTS notification_channels (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('web-push', 'email', 'telegram', 'kakao')),
  enabled boolean NOT NULL DEFAULT true,
  address_encrypted text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, channel)
);

-- One row per notification and channel. The dedupe key (kind:ref:slot) makes a job that runs twice send once.
-- Never the text, the device endpoint or the chat id.
CREATE TABLE IF NOT EXISTS notification_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  dedupe_key text NOT NULL CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('reminder', 'urgent', 'conflict', 'proposal', 'report')),
  channel text NOT NULL CHECK (channel IN ('web-push', 'email', 'telegram', 'kakao')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key, channel)
);
CREATE INDEX IF NOT EXISTS notification_log_user_created_idx ON notification_log (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS assistant_rules_user_id_idx ON assistant_rules (user_id);
ALTER TABLE assistant_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_rules_user_isolation ON assistant_rules;
CREATE POLICY assistant_rules_user_isolation ON assistant_rules
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS planned_blocks_user_id_idx ON planned_blocks (user_id);
ALTER TABLE planned_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE planned_blocks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS planned_blocks_user_isolation ON planned_blocks;
CREATE POLICY planned_blocks_user_isolation ON planned_blocks
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS app_items_cache_user_id_idx ON app_items_cache (user_id);
ALTER TABLE app_items_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_items_cache FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_items_cache_user_isolation ON app_items_cache;
CREATE POLICY app_items_cache_user_isolation ON app_items_cache
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS reports_user_id_idx ON reports (user_id);
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reports_user_isolation ON reports;
CREATE POLICY reports_user_isolation ON reports
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS notification_settings_user_id_idx ON notification_settings (user_id);
ALTER TABLE notification_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_settings_user_isolation ON notification_settings;
CREATE POLICY notification_settings_user_isolation ON notification_settings
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS notification_channels_user_id_idx ON notification_channels (user_id);
ALTER TABLE notification_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_channels FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_channels_user_isolation ON notification_channels;
CREATE POLICY notification_channels_user_isolation ON notification_channels
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE INDEX IF NOT EXISTS notification_log_user_id_idx ON notification_log (user_id);
ALTER TABLE notification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_log_user_isolation ON notification_log;
CREATE POLICY notification_log_user_isolation ON notification_log
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

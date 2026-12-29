-- The insights that shared-ai writes about one app (#36): one row per job and period, so reading them twice stores
-- nothing new. A new table with user_id and forced row-level security from the start; existing data is not touched.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS app_insights (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  job text NOT NULL,
  app text NOT NULL,
  period text NOT NULL CHECK (period IN ('day', 'week', 'month')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  -- When shared-ai wrote it; the next read asks for what is newer.
  written_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (user_id, job, start_date)
);
CREATE INDEX IF NOT EXISTS app_insights_user_app_idx ON app_insights (user_id, app, written_at DESC);

CREATE INDEX IF NOT EXISTS app_insights_user_id_idx ON app_insights (user_id);
ALTER TABLE app_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_insights FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_insights_user_isolation ON app_insights;
CREATE POLICY app_insights_user_isolation ON app_insights
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

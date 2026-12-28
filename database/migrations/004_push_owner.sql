-- Web Push subscriptions belong to a user (#67; project-standards docs/web-push.md, "Migrating an existing table").
-- Rows from before this go to the owner, whose shared-auth user id is read from app.owner_id (a server step, needed only
-- when the table has rows). Without it the migration stops and changes nothing: an owner is never guessed.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS user_id text;
UPDATE push_subscriptions SET user_id = nullif(current_setting('app.owner_id', true), '') WHERE user_id IS NULL;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id IS NULL) THEN
    RAISE EXCEPTION 'push_subscriptions has rows without an owner. Set the owner once: ALTER DATABASE <db> SET app.owner_id = ''<shared-auth user id>''; then migrate again.';
  END IF;
END $$;
ALTER TABLE push_subscriptions ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE push_subscriptions DROP CONSTRAINT push_subscriptions_pkey;
ALTER TABLE push_subscriptions ADD PRIMARY KEY (user_id, endpoint);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS push_subscriptions_user_isolation ON push_subscriptions;
CREATE POLICY push_subscriptions_user_isolation ON push_subscriptions
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

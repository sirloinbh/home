-- Web Push (#8): the shared subscriptions table (project-standards docs/web-push.md, PUSH_SUBSCRIPTIONS_SQL in
-- backend/src/standard/web-push.ts) and the weeks whose review was already pushed, so a review is pushed once.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint text PRIMARY KEY CHECK (char_length(endpoint) BETWEEN 1 AND 2048),
  p256dh text NOT NULL CHECK (char_length(p256dh) BETWEEN 1 AND 512),
  auth text NOT NULL CHECK (char_length(auth) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_pushes (
  week_start date PRIMARY KEY,
  pushed_at timestamptz NOT NULL DEFAULT now()
);

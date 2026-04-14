-- ============================================================
-- YOUTUBE SCRAPER
-- 20260406_youtube_scraper.sql
--
-- Creates: youtube_channels, youtube_videos
-- Updates: app_users default permissions to include youtube
-- ============================================================

CREATE TABLE IF NOT EXISTS youtube_channels (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  source_type      text        NOT NULL DEFAULT 'channel' CHECK (source_type IN ('channel', 'video')),
  name             text        NOT NULL,
  channel_id       text,
  handle           text,
  url              text        NOT NULL,
  thumbnail        text,
  description      text,
  subscriber_count bigint,
  video_count      integer,
  max_videos       integer     NOT NULL DEFAULT 12,
  last_scraped_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE youtube_channels ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated read" ON youtube_channels
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Allow authenticated insert" ON youtube_channels
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Allow authenticated update" ON youtube_channels
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow authenticated delete" ON youtube_channels
  FOR DELETE TO authenticated USING (true);
CREATE POLICY "Allow service_role full access" ON youtube_channels
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS youtube_videos (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id       uuid        NOT NULL REFERENCES youtube_channels(id) ON DELETE CASCADE,
  video_id         text        NOT NULL,
  title            text        NOT NULL,
  description      text,
  url              text        NOT NULL,
  thumbnail        text,
  views            bigint,
  likes            bigint,
  comments_count   integer,
  duration         text,
  duration_seconds integer,
  published_at     timestamptz,
  channel_name     text,
  is_short         boolean     NOT NULL DEFAULT false,
  raw_apify_data   jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE youtube_videos ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated read" ON youtube_videos
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Allow authenticated insert" ON youtube_videos
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Allow authenticated update" ON youtube_videos
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow authenticated delete" ON youtube_videos
  FOR DELETE TO authenticated USING (true);
CREATE POLICY "Allow service_role full access" ON youtube_videos
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_youtube_channels_user_id
  ON youtube_channels(user_id);

CREATE INDEX IF NOT EXISTS idx_youtube_videos_channel_id
  ON youtube_videos(channel_id);

CREATE INDEX IF NOT EXISTS idx_youtube_videos_published_at
  ON youtube_videos(published_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_youtube_videos_channel_video_id
  ON youtube_videos(channel_id, video_id);

ALTER TABLE public.app_users
  ALTER COLUMN permissions SET DEFAULT '{"inspiracao","scrapping","readaptados","ad-intelligence","youtube"}';

UPDATE public.app_users
SET permissions = array_append(permissions, 'youtube')
WHERE NOT permissions @> ARRAY['youtube'];

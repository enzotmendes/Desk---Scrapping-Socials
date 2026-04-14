ALTER TABLE youtube_channels
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'channel';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'youtube_channels_source_type_check'
  ) THEN
    ALTER TABLE youtube_channels
      ADD CONSTRAINT youtube_channels_source_type_check
      CHECK (source_type IN ('channel', 'video'));
  END IF;
END $$;

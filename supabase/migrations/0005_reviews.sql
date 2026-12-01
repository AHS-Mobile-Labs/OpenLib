-- 0005_reviews.sql
-- App reviews, review votes, and app like/dislike votes

CREATE TABLE IF NOT EXISTS public.app_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  author_uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL DEFAULT '',
  author_photo TEXT NOT NULL DEFAULT '',
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  text TEXT NOT NULL DEFAULT '' CHECK (char_length(text) <= 2000),
  helpful INTEGER NOT NULL DEFAULT 0 CHECK (helpful >= 0),
  unhelpful INTEGER NOT NULL DEFAULT 0 CHECK (unhelpful >= 0),
  moderation_removed BOOLEAN NOT NULL DEFAULT FALSE,
  moderation_removed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  moderation_removed_at TIMESTAMPTZ,
  moderation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, author_uid)
);

CREATE TABLE IF NOT EXISTS public.review_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  review_id UUID NOT NULL REFERENCES public.app_reviews(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('helpful', 'unhelpful')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (review_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.app_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('like', 'dislike')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, user_id)
);

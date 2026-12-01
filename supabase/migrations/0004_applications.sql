-- 0004_applications.sql
-- Applications catalog, version snapshots, telemetry, and media asset metadata

CREATE TABLE IF NOT EXISTS public.apps (
  id TEXT PRIMARY KEY, -- Slug ID preserved from Firestore document ID (e.g., '0ad', 'bitwarden')
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  full_description TEXT NOT NULL DEFAULT '',
  uses TEXT NOT NULL DEFAULT '',
  alternative TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL DEFAULT 'General',
  logo TEXT NOT NULL DEFAULT '',
  screenshots TEXT[] NOT NULL DEFAULT '{}',
  platforms TEXT[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  features TEXT[] NOT NULL DEFAULT '{}',
  install_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  comparison_data JSONB,
  system_requirements TEXT NOT NULL DEFAULT '',
  file_size TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  developer TEXT NOT NULL DEFAULT '',
  developer_url TEXT NOT NULL DEFAULT '',
  maintainer TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  docs TEXT NOT NULL DEFAULT '',
  download TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  youtube TEXT NOT NULL DEFAULT '',
  -- Polymorphic ownership split cleanly with referential integrity (nullable for 4 legacy seed apps)
  owner_type TEXT CHECK (owner_type IN ('openlib-team', 'user', 'organization')),
  owner_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  owner_org_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  added_by_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  added_by_meta JSONB,
  submitted_by_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  submitted_by_name TEXT,
  open_source_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_verified_legacy BOOLEAN,
  moderation_status TEXT NOT NULL DEFAULT 'active'
    CHECK (moderation_status IN ('active', 'restricted', 'removed')),
  moderated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  moderated_at TIMESTAMPTZ,
  moderation_reason TEXT,
  suspend_until TIMESTAMPTZ,
  likes INTEGER NOT NULL DEFAULT 0 CHECK (likes >= 0),
  dislikes INTEGER NOT NULL DEFAULT 0 CHECK (dislikes >= 0),
  views INTEGER NOT NULL DEFAULT 0 CHECK (views >= 0),
  opens INTEGER NOT NULL DEFAULT 0 CHECK (opens >= 0),
  downloads INTEGER NOT NULL DEFAULT 0 CHECK (downloads >= 0),
  popularity_legacy INTEGER,
  avg_rating NUMERIC(3,2) NOT NULL DEFAULT 0 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT apps_polymorphic_owner_chk CHECK (
    (owner_type = 'organization' AND owner_org_id IS NOT NULL AND owner_user_id IS NULL)
    OR (owner_type IN ('user', 'openlib-team') AND owner_user_id IS NOT NULL AND owner_org_id IS NULL)
    OR (owner_type IS NULL AND owner_user_id IS NULL AND owner_org_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.app_downloads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_downloads_anon_chk CHECK (
    (is_anonymous = TRUE AND user_id IS NULL) OR (is_anonymous = FALSE)
  )
);

CREATE TABLE IF NOT EXISTS public.app_opens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_opens_anon_chk CHECK (
    (is_anonymous = TRUE AND user_id IS NULL) OR (is_anonymous = FALSE)
  )
);

CREATE TABLE IF NOT EXISTS public.app_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Centralized media & image optimization metadata for Cloudflare R2
CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN (
    'app_logo', 'app_screenshot', 'user_avatar',
    'org_logo', 'submission_image', 'review_attachment', 'admin_upload'
  )),
  app_id TEXT REFERENCES public.apps(id) ON DELETE SET NULL,
  owner_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  legacy_firebase_path TEXT UNIQUE,
  legacy_download_url TEXT,
  original_filename TEXT NOT NULL,
  original_mime_type TEXT NOT NULL,
  original_byte_size BIGINT NOT NULL CHECK (original_byte_size >= 0),
  original_sha256 TEXT NOT NULL,
  r2_object_key TEXT NOT NULL UNIQUE,
  output_format TEXT NOT NULL CHECK (output_format IN ('avif', 'webp', 'svg', 'ico', 'png', 'jpeg')),
  variants JSONB NOT NULL DEFAULT '{}'::jsonb, -- { avif: {...}, webp: {...}, thumb: {...}, medium: {...}, large: {...} }
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  processing_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'processed', 'failed', 'migrated')),
  public_url TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

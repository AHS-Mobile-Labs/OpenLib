-- 0008_submissions.sql
-- App submissions, edit requests, app version snapshots, review comments, and ownership claims

CREATE TABLE IF NOT EXISTS public.submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'changes_requested', 'approved', 'rejected')),
  name TEXT NOT NULL CHECK (char_length(name) > 0 AND char_length(name) <= 100),
  logo TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL DEFAULT 'General',
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  full_description TEXT NOT NULL DEFAULT '',
  features TEXT[] NOT NULL DEFAULT '{}',
  uses TEXT NOT NULL DEFAULT '',
  alternative TEXT NOT NULL DEFAULT '',
  download TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  docs TEXT NOT NULL DEFAULT '',
  maintainer TEXT NOT NULL DEFAULT '',
  developer TEXT NOT NULL DEFAULT '',
  developer_url TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  file_size TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  screenshots TEXT[] NOT NULL DEFAULT '{}',
  install_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  system_requirements TEXT NOT NULL DEFAULT '',
  platforms TEXT[] NOT NULL DEFAULT '{}',
  comparison_data JSONB,
  owner_type TEXT CHECK (owner_type IN ('openlib-team', 'user', 'organization')),
  owner_id TEXT,
  org_name TEXT,
  submitted_by_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  submitted_by_name TEXT,
  submitter_email TEXT,
  changes_comment TEXT,
  reject_reason TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.edit_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  submitter_uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  submitter_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'merged', 'closed')),
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  original_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  merge_snapshot JSONB,
  approvals UUID[] NOT NULL DEFAULT '{}',
  merged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  merged_at TIMESTAMPTZ,
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  close_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.app_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  type TEXT NOT NULL CHECK (type IN ('initial', 'edit', 'restore')),
  summary TEXT NOT NULL DEFAULT '',
  commit_message TEXT NOT NULL DEFAULT '',
  edit_request_id UUID REFERENCES public.edit_requests(id) ON DELETE SET NULL,
  author_uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  author_name TEXT NOT NULL DEFAULT '',
  author_photo TEXT NOT NULL DEFAULT '',
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  full_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, version_number)
);

-- Polymorphic comments for edit_requests (87 docs) and submissions (3 docs)
CREATE TABLE IF NOT EXISTS public.review_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  edit_request_id UUID REFERENCES public.edit_requests(id) ON DELETE CASCADE,
  submission_id UUID REFERENCES public.submissions(id) ON DELETE CASCADE,
  author_uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL DEFAULT '',
  author_photo TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'comment'
    CHECK (type IN ('comment', 'approval', 'merge', 'rejection', 'changes_requested', 'resubmission')),
  text TEXT NOT NULL CHECK (char_length(text) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT review_comments_single_parent_chk CHECK (num_nonnulls(edit_request_id, submission_id) = 1)
);

-- Compatibility view for submission_comments index/queries
CREATE OR REPLACE VIEW public.submission_comments AS
SELECT
  id,
  legacy_doc_id,
  submission_id,
  author_uid,
  author_name,
  author_photo,
  type,
  text,
  created_at
FROM public.review_comments
WHERE submission_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ownership_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  claimant_uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  claimant_name TEXT NOT NULL DEFAULT 'Anonymous',
  claimant_email TEXT NOT NULL DEFAULT '',
  claimant_photo TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (claimant_uid, app_id)
);

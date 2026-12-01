-- 0003_user_identity.sql
-- User profiles, protected governance records, Firebase UID aliases,
-- team permissions, organizations, and configuration tables.

-- 1. User-editable public/private profile metadata
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT 'Anonymous',
  email extensions.citext NOT NULL DEFAULT '',
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  photo_url TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  preferences JSONB NOT NULL DEFAULT '{"categories": [], "platforms": []}'::jsonb,
  notifications JSONB,
  privacy JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Protected user governance, role, and reputation state
-- (Never client-writable: prevents privilege escalation via profile updates)
CREATE TABLE IF NOT EXISTS public.user_records (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  legacy_firebase_uid TEXT UNIQUE,
  primary_provider TEXT NOT NULL DEFAULT 'unknown',
  linked_providers TEXT[] NOT NULL DEFAULT '{}',
  role TEXT NOT NULL DEFAULT 'user'
    CHECK (role IN ('user', 'contributor', 'maintainer', 'openlib-team', 'admin')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  team_account BOOLEAN NOT NULL DEFAULT FALSE,
  reputation_score INTEGER NOT NULL DEFAULT 0,
  reputation_breakdown JSONB NOT NULL DEFAULT '{
    "appApproved": 0,
    "helpfulReviewUpvotes": 0,
    "confirmedBugReports": 0,
    "confirmedSpamReports": 0,
    "rejectedSpamApps": 0,
    "removedReviews": 0,
    "accountSuspensions": 0
  }'::jsonb,
  approved_app_submissions INTEGER NOT NULL DEFAULT 0 CHECK (approved_app_submissions >= 0),
  moderation_actions INTEGER NOT NULL DEFAULT 0 CHECK (moderation_actions >= 0),
  activity JSONB NOT NULL DEFAULT '{
    "appsAdded": 0,
    "appsSubmitted": 0,
    "editsProposed": 0,
    "ratingsGiven": 0,
    "reviewsDone": 0
  }'::jsonb,
  contributor_since TIMESTAMPTZ,
  maintainer_since TIMESTAMPTZ,
  last_role_change_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Historical Firebase UID aliases (preserves both N4089l5sHicftNJFoLyV7WpNjS32 & Rrmi0YkDIiU4qJKafAhShcueORG2)
CREATE TABLE IF NOT EXISTS public.firebase_uid_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid TEXT NOT NULL UNIQUE,
  supabase_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alias_type TEXT NOT NULL DEFAULT 'primary'
    CHECK (alias_type IN ('primary', 'historical_merged', 'historical_archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 4. Granular permissions for openlib-team members (mirrors openlib_config/permissions_<uid>)
CREATE TABLE IF NOT EXISTS public.team_permissions (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  can_add_apps BOOLEAN NOT NULL DEFAULT FALSE,
  can_edit_apps BOOLEAN NOT NULL DEFAULT FALSE,
  can_delete_apps BOOLEAN NOT NULL DEFAULT FALSE,
  can_approve_submissions BOOLEAN NOT NULL DEFAULT FALSE,
  can_reject_submissions BOOLEAN NOT NULL DEFAULT FALSE,
  can_request_changes BOOLEAN NOT NULL DEFAULT FALSE,
  can_merge_edit_requests BOOLEAN NOT NULL DEFAULT FALSE,
  can_view_reports BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_users BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_orgs BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_team BOOLEAN NOT NULL DEFAULT FALSE,
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Organizations and normalized memberships
CREATE TABLE IF NOT EXISTS public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  corporation_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  owner_type TEXT NOT NULL DEFAULT 'user'
    CHECK (owner_type IN ('user', 'corporation')),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.organization_members (
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'contributor'
    CHECK (role IN ('owner', 'maintainer', 'contributor')),
  display_name_snapshot TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, profile_id)
);

-- 6. Application configuration (mirrors config/* and openlib_config/profile)
CREATE TABLE IF NOT EXISTS public.config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.openlib_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 0007_moderation.sql
-- Moderation audit trail, user reports, and role change audit log

CREATE TABLE IF NOT EXISTS public.moderation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT REFERENCES public.apps(id) ON DELETE SET NULL,
  app_name TEXT NOT NULL DEFAULT '',
  admin_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- NULL when automated ('system')
  is_system_action BOOLEAN NOT NULL DEFAULT FALSE,
  target_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  suspend_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  app_name TEXT NOT NULL DEFAULT '',
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) <= 500),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'under_review', 'resolved', 'rejected')),
  admin_notes TEXT,
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.role_change_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_doc_id TEXT UNIQUE,
  uid UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_uid UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- NULL when actorUid = 'system'
  is_system_actor BOOLEAN NOT NULL DEFAULT FALSE,
  from_role TEXT NOT NULL,
  to_role TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  automatic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

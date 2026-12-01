-- 0010_rls_policies.sql
-- Row-Level Security (RLS) helpers and policies.
-- Authoritative role lookups read ONLY from protected public.user_records (never client-editable profiles).

-- ── Security Helper Functions (SECURITY DEFINER) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT role FROM public.user_records WHERE profile_id = auth.uid()),
    'anonymous'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_user_role() = 'admin';
$$;

CREATE OR REPLACE FUNCTION public.is_team_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_user_role() IN ('admin', 'openlib-team');
$$;

CREATE OR REPLACE FUNCTION public.is_content_moderator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_user_role() IN ('maintainer', 'openlib-team', 'admin');
$$;

CREATE OR REPLACE FUNCTION public.is_org_member_with_role(target_org_id UUID, allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.organization_id = target_org_id
      AND m.profile_id = auth.uid()
      AND m.role = ANY(allowed_roles)
  );
$$;

-- Restrict helper execution to authenticated/anon only as needed
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon;
REVOKE ALL ON FUNCTION public.is_team_or_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_team_or_admin() TO authenticated, anon;
REVOKE ALL ON FUNCTION public.is_content_moderator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_content_moderator() TO authenticated, anon;
REVOKE ALL ON FUNCTION public.is_org_member_with_role(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_member_with_role(UUID, TEXT[]) TO authenticated;

-- ── Enable RLS on ALL Tables ─────────────────────────────────────────────────
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firebase_uid_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.openlib_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_opens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_reputation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_claims ENABLE ROW LEVEL SECURITY;

-- ── Profiles & Protected Governance Records ──────────────────────────────────
-- Private profile fields (email, notifications, privacy) are visible ONLY to owner or admin.
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- Safe public view exposing non-PII display attributes only
CREATE OR REPLACE VIEW public.public_profiles AS
SELECT
  p.id,
  p.display_name,
  p.photo_url,
  p.bio,
  p.website,
  ur.role,
  ur.verified,
  ur.team_account,
  ur.reputation_score,
  ur.approved_app_submissions,
  p.created_at
FROM public.profiles p
LEFT JOIN public.user_records ur ON ur.profile_id = p.id;

GRANT SELECT ON public.public_profiles TO anon, authenticated;

CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- user_records: NEVER client-writable (role, verified, team_account, reputation are server-managed)
CREATE POLICY user_records_select_public ON public.user_records
  FOR SELECT USING (TRUE);

-- firebase_uid_aliases: admin / own read only; server-managed writes
CREATE POLICY uid_aliases_select_own_or_admin ON public.firebase_uid_aliases
  FOR SELECT TO authenticated
  USING (supabase_user_id = auth.uid() OR public.is_admin());

-- team_permissions: admin or own read
CREATE POLICY team_permissions_select_own_or_team ON public.team_permissions
  FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR public.is_team_or_admin());

CREATE POLICY team_permissions_admin_write ON public.team_permissions
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ── Organizations ────────────────────────────────────────────────────────────
CREATE POLICY organizations_select_public ON public.organizations
  FOR SELECT USING (TRUE);

CREATE POLICY organizations_insert_auth ON public.organizations
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() AND verified = FALSE);

CREATE POLICY organizations_update_owner_or_admin ON public.organizations
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.is_org_member_with_role(id, ARRAY['owner', 'maintainer'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_org_member_with_role(id, ARRAY['owner', 'maintainer'])
  );

CREATE POLICY org_members_select_public ON public.organization_members
  FOR SELECT USING (TRUE);

CREATE POLICY org_members_manage_owner_or_admin ON public.organization_members
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR public.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer'])
  );

-- ── Config & OpenLib Config ──────────────────────────────────────────────────
CREATE POLICY config_select_public ON public.config
  FOR SELECT USING (TRUE);

CREATE POLICY config_admin_write ON public.config
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY openlib_config_select ON public.openlib_config
  FOR SELECT USING (key = 'profile' OR public.is_team_or_admin());

CREATE POLICY openlib_config_write ON public.openlib_config
  FOR ALL TO authenticated
  USING ((key = 'profile' AND public.is_team_or_admin()) OR public.is_admin())
  WITH CHECK ((key = 'profile' AND public.is_team_or_admin()) OR public.is_admin());

-- ── Apps & Versions & Media ──────────────────────────────────────────────────
CREATE POLICY apps_select_public ON public.apps
  FOR SELECT USING (moderation_status = 'active' OR public.is_content_moderator());

CREATE POLICY apps_insert_moderator ON public.apps
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_content_moderator()
    AND (owner_type IS DISTINCT FROM 'openlib-team' OR public.is_team_or_admin())
  );

CREATE POLICY apps_update_authorized ON public.apps
  FOR UPDATE TO authenticated
  USING (
    public.is_content_moderator()
    OR (owner_type = 'user' AND owner_user_id = auth.uid())
    OR (owner_type = 'organization' AND public.is_org_member_with_role(owner_org_id, ARRAY['owner', 'maintainer']))
  )
  WITH CHECK (
    public.is_content_moderator()
    OR (owner_type = 'user' AND owner_user_id = auth.uid())
    OR (owner_type = 'organization' AND public.is_org_member_with_role(owner_org_id, ARRAY['owner', 'maintainer']))
  );

CREATE POLICY apps_delete_admin ON public.apps
  FOR DELETE TO authenticated
  USING (public.is_admin());

CREATE POLICY app_versions_select_public ON public.app_versions
  FOR SELECT USING (TRUE);

CREATE POLICY app_versions_insert_moderator ON public.app_versions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_content_moderator());

CREATE POLICY media_assets_select_public ON public.media_assets
  FOR SELECT USING (processing_status IN ('processed', 'migrated') OR owner_profile_id = auth.uid() OR public.is_content_moderator());

-- ── Telemetry (Downloads / Opens / Views) ────────────────────────────────────
CREATE POLICY app_downloads_select_admin ON public.app_downloads
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE POLICY app_downloads_insert_auth ON public.app_downloads
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND is_anonymous = FALSE);

CREATE POLICY app_opens_select_admin ON public.app_opens
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE POLICY app_opens_insert_any ON public.app_opens
  FOR INSERT WITH CHECK ((auth.uid() IS NULL AND is_anonymous = TRUE AND user_id IS NULL) OR (auth.uid() IS NOT NULL AND user_id = auth.uid() AND is_anonymous = FALSE));

CREATE POLICY app_views_select_own_or_admin ON public.app_views
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY app_views_insert_auth ON public.app_views
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- ── Reviews, Votes & Comments ────────────────────────────────────────────────
CREATE POLICY app_reviews_select_public ON public.app_reviews
  FOR SELECT USING (moderation_removed = FALSE OR public.is_content_moderator());

CREATE POLICY app_reviews_insert_own ON public.app_reviews
  FOR INSERT TO authenticated
  WITH CHECK (author_uid = auth.uid() AND moderation_removed = FALSE AND helpful = 0 AND unhelpful = 0);

CREATE POLICY app_reviews_update_own_or_mod ON public.app_reviews
  FOR UPDATE TO authenticated
  USING (author_uid = auth.uid() OR public.is_content_moderator())
  WITH CHECK (author_uid = auth.uid() OR public.is_content_moderator());

CREATE POLICY app_reviews_delete_own_or_mod ON public.app_reviews
  FOR DELETE TO authenticated
  USING (author_uid = auth.uid() OR public.is_content_moderator());

CREATE POLICY review_votes_select_own_or_admin ON public.review_votes
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY review_votes_write_own ON public.review_votes
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY app_votes_select_public ON public.app_votes
  FOR SELECT USING (TRUE);

CREATE POLICY app_votes_write_own ON public.app_votes
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY review_comments_select_public ON public.review_comments
  FOR SELECT USING (TRUE);

CREATE POLICY review_comments_insert_auth ON public.review_comments
  FOR INSERT TO authenticated WITH CHECK (author_uid = auth.uid());

CREATE POLICY review_comments_mod_write ON public.review_comments
  FOR UPDATE TO authenticated
  USING (public.is_content_moderator())
  WITH CHECK (public.is_content_moderator());

CREATE POLICY review_comments_mod_delete ON public.review_comments
  FOR DELETE TO authenticated
  USING (public.is_content_moderator());

-- ── Bookmarks, Follows, Activity, Reputation, Role Applications ──────────────
CREATE POLICY bookmarks_own_or_admin ON public.bookmarks
  FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY follows_select_public ON public.follows
  FOR SELECT USING (TRUE);

CREATE POLICY follows_write_own ON public.follows
  FOR INSERT TO authenticated WITH CHECK (follower_id = auth.uid() AND follower_id <> followee_id);

CREATE POLICY follows_delete_own ON public.follows
  FOR DELETE TO authenticated USING (follower_id = auth.uid());

CREATE POLICY user_activity_select_own_or_admin ON public.user_activity
  FOR SELECT TO authenticated USING (uid = auth.uid() OR public.is_admin());

CREATE POLICY user_activity_insert_own ON public.user_activity
  FOR INSERT TO authenticated WITH CHECK (uid = auth.uid());

CREATE POLICY reputation_events_select_own_or_admin ON public.user_reputation_events
  FOR SELECT TO authenticated USING (uid = auth.uid() OR public.is_admin());

CREATE POLICY role_applications_select_own_or_admin ON public.role_applications
  FOR SELECT TO authenticated USING (uid = auth.uid() OR public.is_admin());

CREATE POLICY role_applications_insert_own ON public.role_applications
  FOR INSERT TO authenticated
  WITH CHECK (uid = auth.uid() AND status = 'pending');

CREATE POLICY role_applications_update_admin ON public.role_applications
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ── Moderation, Reports, Role Change Log ─────────────────────────────────────
CREATE POLICY moderation_log_select_mod ON public.moderation_log
  FOR SELECT TO authenticated USING (public.is_content_moderator());

CREATE POLICY moderation_log_insert_mod ON public.moderation_log
  FOR INSERT TO authenticated WITH CHECK (public.is_content_moderator());

CREATE POLICY reports_select_mod ON public.reports
  FOR SELECT TO authenticated USING (public.is_content_moderator());

CREATE POLICY reports_insert_auth ON public.reports
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND status = 'pending');

CREATE POLICY reports_update_mod ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_content_moderator())
  WITH CHECK (public.is_content_moderator());

CREATE POLICY role_change_log_select_admin ON public.role_change_log
  FOR SELECT TO authenticated USING (public.is_admin());

-- ── Submissions, Edit Requests & Ownership Claims ────────────────────────────
CREATE POLICY submissions_select_own_or_mod ON public.submissions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_content_moderator());

CREATE POLICY submissions_insert_verified_auth ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'pending'
    AND (owner_type IS DISTINCT FROM 'openlib-team' OR public.is_team_or_admin())
  );

CREATE POLICY submissions_update_own_or_mod ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    public.is_content_moderator()
    OR (user_id = auth.uid() AND status IN ('pending', 'changes_requested'))
  )
  WITH CHECK (
    public.is_content_moderator()
    OR (user_id = auth.uid() AND status IN ('pending', 'changes_requested') AND owner_type IS DISTINCT FROM 'openlib-team')
  );

CREATE POLICY edit_requests_select_public ON public.edit_requests
  FOR SELECT USING (TRUE);

CREATE POLICY edit_requests_insert_auth ON public.edit_requests
  FOR INSERT TO authenticated
  WITH CHECK (submitter_uid = auth.uid() AND status = 'open' AND locked = FALSE);

CREATE POLICY edit_requests_update_own_or_mod ON public.edit_requests
  FOR UPDATE TO authenticated
  USING (
    public.is_content_moderator()
    OR (submitter_uid = auth.uid() AND status = 'open' AND locked = FALSE)
  )
  WITH CHECK (
    public.is_content_moderator()
    OR (submitter_uid = auth.uid() AND status = 'open' AND locked = FALSE)
  );

CREATE POLICY ownership_claims_select_own_or_admin ON public.ownership_claims
  FOR SELECT TO authenticated
  USING (claimant_uid = auth.uid() OR public.is_admin());

CREATE POLICY ownership_claims_insert_own ON public.ownership_claims
  FOR INSERT TO authenticated
  WITH CHECK (claimant_uid = auth.uid() AND status = 'pending');

CREATE POLICY ownership_claims_update_admin ON public.ownership_claims
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

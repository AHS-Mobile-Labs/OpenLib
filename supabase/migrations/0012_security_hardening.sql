-- 0012_security_hardening.sql
-- Hardens PostgREST RPC exposure, view security invoker, and RLS initplan performance
-- based on live Supabase Database Advisors findings.

-- ── 1. Revoke public RPC execution from all internal SECURITY DEFINER functions ──
REVOKE ALL ON FUNCTION public.apply_reputation_event(UUID, TEXT, UUID, JSONB, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_reputation_event(UUID, TEXT, UUID, JSONB, INTEGER, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.maybe_promote_contributor(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.maybe_promote_contributor(UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.trg_fn_submission_trust_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_report_trust_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_review_vote_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_review_moderation_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_sync_app_rating() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- ── 2. Move RLS SECURITY DEFINER helpers out of exposed public RPC schema ──────
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT role FROM public.user_records WHERE profile_id = (SELECT auth.uid())),
    'anonymous'
  );
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT private.current_user_role() = 'admin';
$$;

CREATE OR REPLACE FUNCTION private.is_team_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT private.current_user_role() IN ('admin', 'openlib-team');
$$;

CREATE OR REPLACE FUNCTION private.is_content_moderator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT private.current_user_role() IN ('maintainer', 'openlib-team', 'admin');
$$;

CREATE OR REPLACE FUNCTION private.is_org_member_with_role(target_org_id UUID, allowed_roles TEXT[])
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
      AND m.profile_id = (SELECT auth.uid())
      AND m.role = ANY(allowed_roles)
  );
$$;

REVOKE ALL ON FUNCTION private.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated, anon;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, anon;
REVOKE ALL ON FUNCTION private.is_team_or_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_team_or_admin() TO authenticated, anon;
REVOKE ALL ON FUNCTION private.is_content_moderator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_content_moderator() TO authenticated, anon;
REVOKE ALL ON FUNCTION private.is_org_member_with_role(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_org_member_with_role(UUID, TEXT[]) TO authenticated;

-- ── 3. Non-PII public card mirror on user_records + security_invoker views ─────
ALTER TABLE public.user_records
  ADD COLUMN IF NOT EXISTS display_name TEXT NOT NULL DEFAULT 'Anonymous',
  ADD COLUMN IF NOT EXISTS photo_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION private.trg_fn_sync_public_profile_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.user_records
  SET
    display_name = NEW.display_name,
    photo_url = NEW.photo_url,
    bio = NEW.bio,
    website = NEW.website,
    updated_at = NOW()
  WHERE profile_id = NEW.id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_fn_sync_public_profile_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_public_profile_fields ON public.profiles;
CREATE TRIGGER trg_sync_public_profile_fields
  AFTER INSERT OR UPDATE OF display_name, photo_url, bio, website ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.trg_fn_sync_public_profile_fields();

DROP VIEW IF EXISTS public.public_profiles;
CREATE VIEW public.public_profiles
WITH (security_invoker = true) AS
SELECT
  ur.profile_id AS id,
  ur.display_name,
  ur.photo_url,
  ur.bio,
  ur.website,
  ur.role,
  ur.verified,
  ur.team_account,
  ur.reputation_score,
  ur.approved_app_submissions,
  ur.created_at
FROM public.user_records ur;

GRANT SELECT ON public.public_profiles TO anon, authenticated;

DROP VIEW IF EXISTS public.submission_comments;
CREATE VIEW public.submission_comments
WITH (security_invoker = true) AS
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

GRANT SELECT ON public.submission_comments TO anon, authenticated;

-- ── 4. Re-point RLS policies to private.* + (SELECT auth.uid()) & split write policies ──
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR private.is_admin())
  WITH CHECK (id = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS uid_aliases_select_own_or_admin ON public.firebase_uid_aliases;
CREATE POLICY uid_aliases_select_own_or_admin ON public.firebase_uid_aliases
  FOR SELECT TO authenticated
  USING (supabase_user_id = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS team_permissions_select_own_or_team ON public.team_permissions;
CREATE POLICY team_permissions_select_own_or_team ON public.team_permissions
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) OR private.is_team_or_admin());

DROP POLICY IF EXISTS team_permissions_admin_write ON public.team_permissions;
CREATE POLICY team_permissions_admin_insert ON public.team_permissions
  FOR INSERT TO authenticated WITH CHECK (private.is_admin());
CREATE POLICY team_permissions_admin_update ON public.team_permissions
  FOR UPDATE TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());
CREATE POLICY team_permissions_admin_delete ON public.team_permissions
  FOR DELETE TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS organizations_insert_auth ON public.organizations;
CREATE POLICY organizations_insert_auth ON public.organizations
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND verified = FALSE);

DROP POLICY IF EXISTS organizations_update_owner_or_admin ON public.organizations;
CREATE POLICY organizations_update_owner_or_admin ON public.organizations
  FOR UPDATE TO authenticated
  USING (private.is_admin() OR private.is_org_member_with_role(id, ARRAY['owner', 'maintainer']))
  WITH CHECK (private.is_admin() OR private.is_org_member_with_role(id, ARRAY['owner', 'maintainer']));

DROP POLICY IF EXISTS org_members_manage_owner_or_admin ON public.organization_members;
CREATE POLICY org_members_insert_owner_or_admin ON public.organization_members
  FOR INSERT TO authenticated
  WITH CHECK (private.is_admin() OR private.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer']));
CREATE POLICY org_members_update_owner_or_admin ON public.organization_members
  FOR UPDATE TO authenticated
  USING (private.is_admin() OR private.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer']))
  WITH CHECK (private.is_admin() OR private.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer']));
CREATE POLICY org_members_delete_owner_or_admin ON public.organization_members
  FOR DELETE TO authenticated
  USING (private.is_admin() OR private.is_org_member_with_role(organization_id, ARRAY['owner', 'maintainer']));

DROP POLICY IF EXISTS config_admin_write ON public.config;
CREATE POLICY config_admin_insert ON public.config
  FOR INSERT TO authenticated WITH CHECK (private.is_admin());
CREATE POLICY config_admin_update ON public.config
  FOR UPDATE TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());
CREATE POLICY config_admin_delete ON public.config
  FOR DELETE TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS openlib_config_select ON public.openlib_config;
CREATE POLICY openlib_config_select ON public.openlib_config
  FOR SELECT USING (key = 'profile' OR private.is_team_or_admin());

DROP POLICY IF EXISTS openlib_config_write ON public.openlib_config;
CREATE POLICY openlib_config_insert ON public.openlib_config
  FOR INSERT TO authenticated
  WITH CHECK ((key = 'profile' AND private.is_team_or_admin()) OR private.is_admin());
CREATE POLICY openlib_config_update ON public.openlib_config
  FOR UPDATE TO authenticated
  USING ((key = 'profile' AND private.is_team_or_admin()) OR private.is_admin())
  WITH CHECK ((key = 'profile' AND private.is_team_or_admin()) OR private.is_admin());
CREATE POLICY openlib_config_delete ON public.openlib_config
  FOR DELETE TO authenticated
  USING (private.is_admin());

DROP POLICY IF EXISTS apps_select_public ON public.apps;
CREATE POLICY apps_select_public ON public.apps
  FOR SELECT USING (moderation_status = 'active' OR private.is_content_moderator());

DROP POLICY IF EXISTS apps_insert_moderator ON public.apps;
CREATE POLICY apps_insert_moderator ON public.apps
  FOR INSERT TO authenticated
  WITH CHECK (private.is_content_moderator() AND (owner_type IS DISTINCT FROM 'openlib-team' OR private.is_team_or_admin()));

DROP POLICY IF EXISTS apps_update_authorized ON public.apps;
CREATE POLICY apps_update_authorized ON public.apps
  FOR UPDATE TO authenticated
  USING (
    private.is_content_moderator()
    OR (owner_type = 'user' AND owner_user_id = (SELECT auth.uid()))
    OR (owner_type = 'organization' AND private.is_org_member_with_role(owner_org_id, ARRAY['owner', 'maintainer']))
  )
  WITH CHECK (
    private.is_content_moderator()
    OR (owner_type = 'user' AND owner_user_id = (SELECT auth.uid()))
    OR (owner_type = 'organization' AND private.is_org_member_with_role(owner_org_id, ARRAY['owner', 'maintainer']))
  );

DROP POLICY IF EXISTS apps_delete_admin ON public.apps;
CREATE POLICY apps_delete_admin ON public.apps
  FOR DELETE TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS app_versions_insert_moderator ON public.app_versions;
CREATE POLICY app_versions_insert_moderator ON public.app_versions
  FOR INSERT TO authenticated WITH CHECK (private.is_content_moderator());

DROP POLICY IF EXISTS media_assets_select_public ON public.media_assets;
CREATE POLICY media_assets_select_public ON public.media_assets
  FOR SELECT USING (processing_status IN ('processed', 'migrated') OR owner_profile_id = (SELECT auth.uid()) OR private.is_content_moderator());

DROP POLICY IF EXISTS app_downloads_select_admin ON public.app_downloads;
CREATE POLICY app_downloads_select_admin ON public.app_downloads
  FOR SELECT TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS app_downloads_insert_auth ON public.app_downloads;
CREATE POLICY app_downloads_insert_auth ON public.app_downloads
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()) AND is_anonymous = FALSE);

DROP POLICY IF EXISTS app_opens_select_admin ON public.app_opens;
CREATE POLICY app_opens_select_admin ON public.app_opens
  FOR SELECT TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS app_opens_insert_any ON public.app_opens;
CREATE POLICY app_opens_insert_any ON public.app_opens
  FOR INSERT WITH CHECK (((SELECT auth.uid()) IS NULL AND is_anonymous = TRUE AND user_id IS NULL) OR ((SELECT auth.uid()) IS NOT NULL AND user_id = (SELECT auth.uid()) AND is_anonymous = FALSE));

DROP POLICY IF EXISTS app_views_select_own_or_admin ON public.app_views;
CREATE POLICY app_views_select_own_or_admin ON public.app_views
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS app_views_insert_auth ON public.app_views;
CREATE POLICY app_views_insert_auth ON public.app_views
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS app_reviews_select_public ON public.app_reviews;
CREATE POLICY app_reviews_select_public ON public.app_reviews
  FOR SELECT USING (moderation_removed = FALSE OR private.is_content_moderator());

DROP POLICY IF EXISTS app_reviews_insert_own ON public.app_reviews;
CREATE POLICY app_reviews_insert_own ON public.app_reviews
  FOR INSERT TO authenticated
  WITH CHECK (author_uid = (SELECT auth.uid()) AND moderation_removed = FALSE AND helpful = 0 AND unhelpful = 0);

DROP POLICY IF EXISTS app_reviews_update_own_or_mod ON public.app_reviews;
CREATE POLICY app_reviews_update_own_or_mod ON public.app_reviews
  FOR UPDATE TO authenticated
  USING (author_uid = (SELECT auth.uid()) OR private.is_content_moderator())
  WITH CHECK (author_uid = (SELECT auth.uid()) OR private.is_content_moderator());

DROP POLICY IF EXISTS app_reviews_delete_own_or_mod ON public.app_reviews;
CREATE POLICY app_reviews_delete_own_or_mod ON public.app_reviews
  FOR DELETE TO authenticated
  USING (author_uid = (SELECT auth.uid()) OR private.is_content_moderator());

DROP POLICY IF EXISTS review_votes_select_own_or_admin ON public.review_votes;
CREATE POLICY review_votes_select_own_or_admin ON public.review_votes
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS review_votes_write_own ON public.review_votes;
CREATE POLICY review_votes_insert_own ON public.review_votes
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY review_votes_update_own ON public.review_votes
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY review_votes_delete_own ON public.review_votes
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS app_votes_write_own ON public.app_votes;
CREATE POLICY app_votes_insert_own ON public.app_votes
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY app_votes_update_own ON public.app_votes
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY app_votes_delete_own ON public.app_votes
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS review_comments_insert_auth ON public.review_comments;
CREATE POLICY review_comments_insert_auth ON public.review_comments
  FOR INSERT TO authenticated WITH CHECK (author_uid = (SELECT auth.uid()));

DROP POLICY IF EXISTS review_comments_mod_write ON public.review_comments;
CREATE POLICY review_comments_mod_write ON public.review_comments
  FOR UPDATE TO authenticated
  USING (private.is_content_moderator()) WITH CHECK (private.is_content_moderator());

DROP POLICY IF EXISTS review_comments_mod_delete ON public.review_comments;
CREATE POLICY review_comments_mod_delete ON public.review_comments
  FOR DELETE TO authenticated USING (private.is_content_moderator());

DROP POLICY IF EXISTS bookmarks_own_or_admin ON public.bookmarks;
CREATE POLICY bookmarks_select_own_or_admin ON public.bookmarks
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR private.is_admin());
CREATE POLICY bookmarks_insert_own ON public.bookmarks
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY bookmarks_delete_own ON public.bookmarks
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS follows_write_own ON public.follows;
CREATE POLICY follows_write_own ON public.follows
  FOR INSERT TO authenticated WITH CHECK (follower_id = (SELECT auth.uid()) AND follower_id <> followee_id);

DROP POLICY IF EXISTS follows_delete_own ON public.follows;
CREATE POLICY follows_delete_own ON public.follows
  FOR DELETE TO authenticated USING (follower_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_activity_select_own_or_admin ON public.user_activity;
CREATE POLICY user_activity_select_own_or_admin ON public.user_activity
  FOR SELECT TO authenticated USING (uid = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS user_activity_insert_own ON public.user_activity;
CREATE POLICY user_activity_insert_own ON public.user_activity
  FOR INSERT TO authenticated WITH CHECK (uid = (SELECT auth.uid()));

DROP POLICY IF EXISTS reputation_events_select_own_or_admin ON public.user_reputation_events;
CREATE POLICY reputation_events_select_own_or_admin ON public.user_reputation_events
  FOR SELECT TO authenticated USING (uid = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS role_applications_select_own_or_admin ON public.role_applications;
CREATE POLICY role_applications_select_own_or_admin ON public.role_applications
  FOR SELECT TO authenticated USING (uid = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS role_applications_insert_own ON public.role_applications;
CREATE POLICY role_applications_insert_own ON public.role_applications
  FOR INSERT TO authenticated WITH CHECK (uid = (SELECT auth.uid()) AND status = 'pending');

DROP POLICY IF EXISTS role_applications_update_admin ON public.role_applications;
CREATE POLICY role_applications_update_admin ON public.role_applications
  FOR UPDATE TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());

DROP POLICY IF EXISTS moderation_log_select_mod ON public.moderation_log;
CREATE POLICY moderation_log_select_mod ON public.moderation_log
  FOR SELECT TO authenticated USING (private.is_content_moderator());

DROP POLICY IF EXISTS moderation_log_insert_mod ON public.moderation_log;
CREATE POLICY moderation_log_insert_mod ON public.moderation_log
  FOR INSERT TO authenticated WITH CHECK (private.is_content_moderator());

DROP POLICY IF EXISTS reports_select_mod ON public.reports;
CREATE POLICY reports_select_mod ON public.reports
  FOR SELECT TO authenticated USING (private.is_content_moderator());

DROP POLICY IF EXISTS reports_insert_auth ON public.reports;
CREATE POLICY reports_insert_auth ON public.reports
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()) AND status = 'pending');

DROP POLICY IF EXISTS reports_update_mod ON public.reports;
CREATE POLICY reports_update_mod ON public.reports
  FOR UPDATE TO authenticated USING (private.is_content_moderator()) WITH CHECK (private.is_content_moderator());

DROP POLICY IF EXISTS role_change_log_select_admin ON public.role_change_log;
CREATE POLICY role_change_log_select_admin ON public.role_change_log
  FOR SELECT TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS submissions_select_own_or_mod ON public.submissions;
CREATE POLICY submissions_select_own_or_mod ON public.submissions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR private.is_content_moderator());

DROP POLICY IF EXISTS submissions_insert_verified_auth ON public.submissions;
CREATE POLICY submissions_insert_verified_auth ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND status = 'pending' AND (owner_type IS DISTINCT FROM 'openlib-team' OR private.is_team_or_admin()));

DROP POLICY IF EXISTS submissions_update_own_or_mod ON public.submissions;
CREATE POLICY submissions_update_own_or_mod ON public.submissions
  FOR UPDATE TO authenticated
  USING (private.is_content_moderator() OR (user_id = (SELECT auth.uid()) AND status IN ('pending', 'changes_requested')))
  WITH CHECK (private.is_content_moderator() OR (user_id = (SELECT auth.uid()) AND status IN ('pending', 'changes_requested') AND owner_type IS DISTINCT FROM 'openlib-team'));

DROP POLICY IF EXISTS edit_requests_insert_auth ON public.edit_requests;
CREATE POLICY edit_requests_insert_auth ON public.edit_requests
  FOR INSERT TO authenticated WITH CHECK (submitter_uid = (SELECT auth.uid()) AND status = 'open' AND locked = FALSE);

DROP POLICY IF EXISTS edit_requests_update_own_or_mod ON public.edit_requests;
CREATE POLICY edit_requests_update_own_or_mod ON public.edit_requests
  FOR UPDATE TO authenticated
  USING (private.is_content_moderator() OR (submitter_uid = (SELECT auth.uid()) AND status = 'open' AND locked = FALSE))
  WITH CHECK (private.is_content_moderator() OR (submitter_uid = (SELECT auth.uid()) AND status = 'open' AND locked = FALSE));

DROP POLICY IF EXISTS ownership_claims_select_own_or_admin ON public.ownership_claims;
CREATE POLICY ownership_claims_select_own_or_admin ON public.ownership_claims
  FOR SELECT TO authenticated USING (claimant_uid = (SELECT auth.uid()) OR private.is_admin());

DROP POLICY IF EXISTS ownership_claims_insert_own ON public.ownership_claims;
CREATE POLICY ownership_claims_insert_own ON public.ownership_claims
  FOR INSERT TO authenticated WITH CHECK (claimant_uid = (SELECT auth.uid()) AND status = 'pending');

DROP POLICY IF EXISTS ownership_claims_update_admin ON public.ownership_claims;
CREATE POLICY ownership_claims_update_admin ON public.ownership_claims
  FOR UPDATE TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());

-- Also update the 3 protected-column guard triggers in 0011 to call private.is_admin()/private.is_content_moderator()
CREATE OR REPLACE FUNCTION public.trg_fn_guard_app_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR (SELECT auth.role()) = 'service_role'
     OR private.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.likes IS DISTINCT FROM OLD.likes
     OR NEW.dislikes IS DISTINCT FROM OLD.dislikes
     OR NEW.views IS DISTINCT FROM OLD.views
     OR NEW.opens IS DISTINCT FROM OLD.opens
     OR NEW.downloads IS DISTINCT FROM OLD.downloads
     OR NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
     OR NEW.review_count IS DISTINCT FROM OLD.review_count
     OR NEW.open_source_verified IS DISTINCT FROM OLD.open_source_verified
     OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
     OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     OR NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id THEN
    RAISE EXCEPTION 'Protected app fields can only be modified by server-side services or admins';
  END IF;

  IF NOT private.is_content_moderator() THEN
    IF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status
       OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
       OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
       OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason
       OR NEW.suspend_until IS DISTINCT FROM OLD.suspend_until THEN
      RAISE EXCEPTION 'Moderation fields require moderator or admin privileges';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_guard_review_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR (SELECT auth.role()) = 'service_role'
     OR private.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.helpful IS DISTINCT FROM OLD.helpful
     OR NEW.unhelpful IS DISTINCT FROM OLD.unhelpful
     OR NEW.author_uid IS DISTINCT FROM OLD.author_uid
     OR NEW.app_id IS DISTINCT FROM OLD.app_id THEN
    RAISE EXCEPTION 'Protected review vote counters and immutable keys cannot be modified directly';
  END IF;

  IF NOT private.is_content_moderator() THEN
    IF NEW.moderation_removed IS DISTINCT FROM OLD.moderation_removed
       OR NEW.moderation_removed_by IS DISTINCT FROM OLD.moderation_removed_by
       OR NEW.moderation_removed_at IS DISTINCT FROM OLD.moderation_removed_at
       OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason THEN
      RAISE EXCEPTION 'Review moderation fields require moderator or admin privileges';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_guard_org_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR (SELECT auth.role()) = 'service_role'
     OR private.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
     OR NEW.corporation_name IS DISTINCT FROM OLD.corporation_name
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Protected organization verification and ownership fields require admin privileges';
  END IF;

  RETURN NEW;
END;
$$;

-- Now safely drop the old public.* RLS helper functions (no longer referenced by any policy or trigger)
DROP FUNCTION IF EXISTS public.current_user_role();
DROP FUNCTION IF EXISTS public.is_admin();
DROP FUNCTION IF EXISTS public.is_team_or_admin();
DROP FUNCTION IF EXISTS public.is_content_moderator();
DROP FUNCTION IF EXISTS public.is_org_member_with_role(UUID, TEXT[]);

-- 0015_user_records_access_hardening.sql
-- Hardens public.user_records and public.public_profiles following least-privilege principles:
-- 1. Revokes direct SELECT/ALL privileges on public.user_records from PUBLIC, anon, and authenticated.
-- 2. Replaces the overly permissive user_records_select_public (USING (true)) RLS policy
--    with an authenticated owner-or-admin policy (defense-in-depth alongside table REVOKE).
-- 3. Replaces public.public_profiles (previously security_invoker=true) with an explicit
--    allowlisted projection owned by the view owner so anon/authenticated can read ONLY
--    the 11 non-PII public profile columns without any direct access to public.user_records.
-- 4. Preserves full service_role privileges on public.user_records and public.public_profiles.

-- ── 1. Revoke direct table privileges on public.user_records ───────────────────
REVOKE ALL ON TABLE public.user_records FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.user_records TO service_role;

-- ── 2. Replace permissive public SELECT policy on public.user_records ───────────
DROP POLICY IF EXISTS user_records_select_public ON public.user_records;
DROP POLICY IF EXISTS user_records_select_own_or_admin ON public.user_records;
CREATE POLICY user_records_select_own_or_admin ON public.user_records
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) OR private.is_admin());

-- ── 3. Safe allowlisted public_profiles view (no base-table grant needed) ─────
DROP VIEW IF EXISTS public.public_profiles;
CREATE VIEW public.public_profiles
WITH (security_invoker = false) AS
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

REVOKE ALL ON public.public_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_profiles TO anon, authenticated, service_role;

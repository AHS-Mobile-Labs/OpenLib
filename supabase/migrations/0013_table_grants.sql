-- 0013_table_grants.sql
-- Explicit least-privilege table & sequence grants for anon, authenticated, and service_role.
-- Revokes unneeded default privileges (such as TRUNCATE/TRIGGER on anon/authenticated)
-- and ensures service_role + RLS-governed roles have exact required SQL privileges.

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ── 1. Reset table/view/sequence privileges cleanly ──────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- ── 2. Full backend privileges for service_role ──────────────────────────────
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- ── 3. Least-privilege grants for anon (read public catalog + anonymous app_opens) ──
GRANT SELECT ON TABLE
  public.apps,
  public.app_versions,
  public.app_reviews,
  public.app_votes,
  public.review_comments,
  public.follows,
  public.organizations,
  public.organization_members,
  public.config,
  public.openlib_config,
  public.user_records,
  public.media_assets,
  public.public_profiles,
  public.submission_comments
TO anon;

GRANT INSERT ON TABLE public.app_opens TO anon;

-- ── 4. Least-privilege grants for authenticated (all enforced by RLS) ────────
GRANT SELECT ON TABLE
  public.profiles,
  public.user_records,
  public.firebase_uid_aliases,
  public.team_permissions,
  public.organizations,
  public.organization_members,
  public.config,
  public.openlib_config,
  public.apps,
  public.app_versions,
  public.app_downloads,
  public.app_opens,
  public.app_views,
  public.media_assets,
  public.app_reviews,
  public.review_votes,
  public.app_votes,
  public.bookmarks,
  public.follows,
  public.user_activity,
  public.user_reputation_events,
  public.role_applications,
  public.moderation_log,
  public.reports,
  public.role_change_log,
  public.submissions,
  public.edit_requests,
  public.review_comments,
  public.ownership_claims,
  public.public_profiles,
  public.submission_comments
TO authenticated;

-- Tables where authenticated users/moderators/admins perform RLS-governed writes
-- (Note: user_records, firebase_uid_aliases, user_reputation_events, role_change_log, media_assets remain SELECT-only)
GRANT INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE
  public.team_permissions,
  public.organizations,
  public.organization_members,
  public.config,
  public.openlib_config,
  public.apps,
  public.app_reviews,
  public.review_votes,
  public.app_votes,
  public.review_comments
TO authenticated;

GRANT INSERT, DELETE ON TABLE public.bookmarks, public.follows TO authenticated;
GRANT INSERT, UPDATE ON TABLE
  public.role_applications,
  public.reports,
  public.submissions,
  public.edit_requests,
  public.ownership_claims
TO authenticated;

GRANT INSERT ON TABLE
  public.app_versions,
  public.app_downloads,
  public.app_opens,
  public.app_views,
  public.user_activity,
  public.moderation_log
TO authenticated;

# Supabase Migration Rollback Guide

These rollback instructions reverse schema provisioning **only** on an empty/pre-cutover database. Never run destructive `DROP` commands once production data is imported.

## Reverse Order Rollback (Empty Schema Only)

1. `0011_functions_and_triggers.sql` → Drop triggers on `submissions`, `reports`, `review_votes`, `app_reviews`, and drop helper functions `apply_reputation_event`, `maybe_promote_contributor`, `reputation_points_for`, `reputation_field_for`, `trg_fn_*`.
2. `0010_rls_policies.sql` → Disable RLS on tables and drop helper functions `current_user_role`, `is_admin`, `is_team_or_admin`, `is_content_moderator`, `is_org_member_with_role`.
3. `0009_indexes.sql` → `DROP INDEX IF EXISTS ...`
4. `0008_submissions.sql` → `DROP VIEW IF EXISTS public.submission_comments; DROP TABLE IF EXISTS public.ownership_claims, public.review_comments, public.app_versions, public.edit_requests, public.submissions;`
5. `0007_moderation.sql` → `DROP TABLE IF EXISTS public.role_change_log, public.reports, public.moderation_log;`
6. `0006_user_activity.sql` → `DROP TABLE IF EXISTS public.role_applications, public.user_reputation_events, public.user_activity, public.follows, public.bookmarks;`
7. `0005_reviews.sql` → `DROP TABLE IF EXISTS public.app_votes, public.review_votes, public.app_reviews;`
8. `0004_applications.sql` → `DROP TABLE IF EXISTS public.media_assets, public.app_views, public.app_opens, public.app_downloads, public.apps;`
9. `0003_user_identity.sql` → `DROP TABLE IF EXISTS public.openlib_config, public.config, public.organization_members, public.organizations, public.team_permissions, public.firebase_uid_aliases, public.user_records, public.profiles;`
10. `0002_core_schema.sql` → `DROP FUNCTION IF EXISTS public.set_updated_at();`
11. `0001_extensions.sql` → Keep extensions (`pgcrypto`, `pg_trgm`, `citext`) unless completely unused.

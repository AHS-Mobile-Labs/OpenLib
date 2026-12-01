-- 0014_grant_private_helpers_service_role.sql
-- Grant EXECUTE on internal private.* helper functions to service_role so
-- protected-column guard triggers on apps, app_reviews, and organizations
-- do not raise "permission denied for function is_admin" during server-side
-- service_role updates.

GRANT EXECUTE ON FUNCTION private.current_user_role() TO service_role;
GRANT EXECUTE ON FUNCTION private.is_admin() TO service_role;
GRANT EXECUTE ON FUNCTION private.is_team_or_admin() TO service_role;
GRANT EXECUTE ON FUNCTION private.is_content_moderator() TO service_role;
GRANT EXECUTE ON FUNCTION private.is_org_member_with_role(UUID, TEXT[]) TO service_role;

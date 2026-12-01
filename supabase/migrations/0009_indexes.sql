-- 0009_indexes.sql
-- Indexes mirroring all 19 Firestore composite indexes plus foreign-key & search indexes

-- Apps catalog & discovery
CREATE INDEX IF NOT EXISTS idx_apps_category_subcat ON public.apps (category, subcategory);
CREATE INDEX IF NOT EXISTS idx_apps_moderation_views ON public.apps (moderation_status, views DESC);
CREATE INDEX IF NOT EXISTS idx_apps_moderation_likes ON public.apps (moderation_status, likes DESC);
CREATE INDEX IF NOT EXISTS idx_apps_owner_user ON public.apps (owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_apps_owner_org ON public.apps (owner_org_id) WHERE owner_org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_apps_added_by_uid ON public.apps (added_by_uid) WHERE added_by_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_apps_tags_gin ON public.apps USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_apps_platforms_gin ON public.apps USING GIN (platforms);
CREATE INDEX IF NOT EXISTS idx_apps_name_trgm ON public.apps USING GIN (name extensions.gin_trgm_ops);

-- Identity & Aliases
CREATE INDEX IF NOT EXISTS idx_firebase_uid_aliases_supabase_user ON public.firebase_uid_aliases (supabase_user_id);
CREATE INDEX IF NOT EXISTS idx_user_records_role ON public.user_records (role);
CREATE INDEX IF NOT EXISTS idx_org_members_profile ON public.organization_members (profile_id);

-- Versions & Submissions (matches Firestore indexes)
CREATE INDEX IF NOT EXISTS idx_app_versions_app_ver ON public.app_versions (app_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_user_created ON public.submissions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_status_created ON public.submissions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edit_requests_status_created ON public.edit_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edit_requests_app_created ON public.edit_requests (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edit_requests_submitter_created ON public.edit_requests (submitter_uid, created_at DESC);

-- Reviews & Comments (matches Firestore indexes)
CREATE INDEX IF NOT EXISTS idx_app_reviews_app_created ON public.app_reviews (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_reviews_app_rating ON public.app_reviews (app_id, rating DESC);
CREATE INDEX IF NOT EXISTS idx_app_reviews_app_helpful ON public.app_reviews (app_id, helpful DESC);
CREATE INDEX IF NOT EXISTS idx_review_comments_er_created ON public.review_comments (edit_request_id, created_at ASC) WHERE edit_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_review_comments_sub_created ON public.review_comments (submission_id, created_at ASC) WHERE submission_id IS NOT NULL;

-- Telemetry & Activity (matches Firestore indexes)
CREATE INDEX IF NOT EXISTS idx_app_downloads_app_created ON public.app_downloads (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_views_app_user_created ON public.app_views (app_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_opens_app_user_created ON public.app_opens (app_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON public.bookmarks (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON public.follows (followee_id);
CREATE INDEX IF NOT EXISTS idx_user_activity_uid_created ON public.user_activity (uid, created_at DESC);

-- Moderation & Claims (matches Firestore indexes)
CREATE INDEX IF NOT EXISTS idx_moderation_log_app_created ON public.moderation_log (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status_created ON public.reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ownership_claims_app_user_status ON public.ownership_claims (app_id, claimant_uid, status);
CREATE INDEX IF NOT EXISTS idx_reputation_events_uid_created ON public.user_reputation_events (uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_role_applications_uid_status ON public.role_applications (uid, status);
CREATE INDEX IF NOT EXISTS idx_media_assets_app_cat ON public.media_assets (app_id, category);

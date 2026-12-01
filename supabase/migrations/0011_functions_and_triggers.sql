-- 0011_functions_and_triggers.sql
-- Database triggers & transactional functions matching OpenLib Cloud Functions v2 behavior

-- ── 1. Automatic updated_at triggers ─────────────────────────────────────────
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles', 'user_records', 'team_permissions', 'organizations',
    'apps', 'media_assets', 'app_reviews', 'review_votes', 'app_votes',
    'role_applications', 'reports', 'submissions', 'edit_requests', 'ownership_claims'
  ] LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;
       CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl, tbl, tbl
    );
  END LOOP;
END $$;

-- ── 2. Reputation & Contributor Promotion Engine ─────────────────────────────
CREATE OR REPLACE FUNCTION public.reputation_points_for(p_event_type TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_event_type
    WHEN 'appApproved' THEN 10
    WHEN 'helpfulReviewUpvote' THEN 2
    WHEN 'confirmedBugReport' THEN 5
    WHEN 'confirmedSpamReport' THEN 3
    WHEN 'rejectedSpamApp' THEN -20
    WHEN 'reviewRemoved' THEN -10
    WHEN 'accountSuspension' THEN -50
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.reputation_field_for(p_event_type TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_event_type
    WHEN 'appApproved' THEN 'appApproved'
    WHEN 'helpfulReviewUpvote' THEN 'helpfulReviewUpvotes'
    WHEN 'confirmedBugReport' THEN 'confirmedBugReports'
    WHEN 'confirmedSpamReport' THEN 'confirmedSpamReports'
    WHEN 'rejectedSpamApp' THEN 'rejectedSpamApps'
    WHEN 'reviewRemoved' THEN 'removedReviews'
    WHEN 'accountSuspension' THEN 'accountSuspensions'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.maybe_promote_contributor(p_uid UUID, p_actor_uid UUID DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_email_verified BOOLEAN;
  v_age_days INTEGER;
BEGIN
  SELECT ur.*, p.email_verified
  INTO v_rec
  FROM public.user_records ur
  JOIN public.profiles p ON p.id = ur.profile_id
  WHERE ur.profile_id = p_uid
  FOR UPDATE;

  IF NOT FOUND OR v_rec.role <> 'user' THEN
    RETURN;
  END IF;

  v_age_days := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_rec.created_at)) / 86400)::INTEGER);

  IF v_age_days >= 14
     AND v_rec.email_verified IS TRUE
     AND v_rec.reputation_score >= 50
     AND v_rec.moderation_actions = 0
     AND (v_rec.approved_app_submissions >= 3 OR v_age_days >= 30) THEN

    UPDATE public.user_records
    SET role = 'contributor',
        contributor_since = NOW(),
        last_role_change_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_uid;

    INSERT INTO public.role_change_log (uid, actor_uid, is_system_actor, from_role, to_role, reason, automatic)
    VALUES (
      p_uid,
      p_actor_uid,
      p_actor_uid IS NULL,
      'user',
      'contributor',
      'Automatic contributor promotion: account age, verified email, reputation, approved submissions, and clean moderation history met.',
      TRUE
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_reputation_event(
  p_uid UUID,
  p_event_type TEXT,
  p_actor_uid UUID DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb,
  p_count INTEGER DEFAULT 1,
  p_event_key TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_points INTEGER;
  v_delta INTEGER;
  v_rep_field TEXT;
  v_inserted UUID;
  v_cur_field_val INTEGER;
  v_is_penalty BOOLEAN;
BEGIN
  IF p_uid IS NULL OR p_count = 0 THEN
    RETURN;
  END IF;

  v_points := public.reputation_points_for(p_event_type);
  v_rep_field := public.reputation_field_for(p_event_type);
  IF v_points = 0 OR v_rep_field IS NULL THEN
    RETURN;
  END IF;

  v_delta := v_points * p_count;
  v_is_penalty := p_event_type IN ('rejectedSpamApp', 'reviewRemoved', 'accountSuspension');

  -- Idempotency check via event_key unique constraint
  IF p_event_key IS NOT NULL AND p_event_key <> '' THEN
    INSERT INTO public.user_reputation_events (event_key, uid, actor_uid, event_type, delta, count, metadata)
    VALUES (p_event_key, p_uid, p_actor_uid, p_event_type, v_delta, p_count, COALESCE(p_metadata, '{}'::jsonb))
    ON CONFLICT (event_key) DO NOTHING
    RETURNING id INTO v_inserted;

    IF v_inserted IS NULL THEN
      RETURN;
    END IF;
  ELSE
    INSERT INTO public.user_reputation_events (uid, actor_uid, event_type, delta, count, metadata)
    VALUES (p_uid, p_actor_uid, p_event_type, v_delta, p_count, COALESCE(p_metadata, '{}'::jsonb));
  END IF;

  UPDATE public.user_records
  SET
    reputation_score = reputation_score + v_delta,
    reputation_breakdown = jsonb_set(
      COALESCE(reputation_breakdown, '{}'::jsonb),
      ARRAY[v_rep_field],
      to_jsonb(COALESCE((reputation_breakdown ->> v_rep_field)::INTEGER, 0) + p_count),
      TRUE
    ),
    approved_app_submissions = approved_app_submissions + CASE WHEN p_event_type = 'appApproved' AND p_count > 0 THEN p_count ELSE 0 END,
    moderation_actions = moderation_actions + CASE WHEN v_is_penalty AND p_count > 0 THEN p_count ELSE 0 END,
    updated_at = NOW()
  WHERE profile_id = p_uid;

  PERFORM public.maybe_promote_contributor(p_uid, p_actor_uid);
END;
$$;

-- ── 3. Triggers Matching Firebase Cloud Functions v2 ─────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_submission_trust_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM 'approved' AND NEW.status = 'approved' THEN
    PERFORM public.apply_reputation_event(
      NEW.user_id,
      'appApproved',
      NEW.reviewed_by,
      jsonb_build_object('submissionId', NEW.id, 'appName', NEW.name, 'reviewedAt', NEW.reviewed_at),
      1,
      format('submission_%s_app_approved', NEW.id)
    );
  END IF;

  IF OLD.status IS DISTINCT FROM 'rejected' AND NEW.status = 'rejected'
     AND COALESCE(NEW.reject_reason, '') ~* '(spam|scam|fake|abuse|malicious)' THEN
    PERFORM public.apply_reputation_event(
      NEW.user_id,
      'rejectedSpamApp',
      NEW.reviewed_by,
      jsonb_build_object('submissionId', NEW.id, 'reason', COALESCE(NEW.reject_reason, '')),
      1,
      format('submission_%s_rejected_spam', NEW.id)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_submission_trust_change ON public.submissions;
CREATE TRIGGER on_submission_trust_change
  AFTER UPDATE ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_submission_trust_change();

CREATE OR REPLACE FUNCTION public.trg_fn_report_trust_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event TEXT;
BEGIN
  IF OLD.status = 'resolved' OR NEW.status <> 'resolved' THEN
    RETURN NEW;
  END IF;

  v_event := CASE
    WHEN COALESCE(NEW.reason, '') ~* '(spam|scam|fake|abuse)' THEN 'confirmedSpamReport'
    ELSE 'confirmedBugReport'
  END;

  PERFORM public.apply_reputation_event(
    NEW.user_id,
    v_event,
    NEW.resolved_by,
    jsonb_build_object('reportId', NEW.id, 'appId', NEW.app_id, 'reason', NEW.reason, 'notes', COALESCE(NEW.admin_notes, '')),
    1,
    format('report_%s_resolved', NEW.id)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_report_trust_change ON public.reports;
CREATE TRIGGER on_report_trust_change
  AFTER UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_report_trust_change();

CREATE OR REPLACE FUNCTION public.trg_fn_review_vote_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_review RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.app_reviews
    SET
      helpful = helpful + CASE WHEN NEW.type = 'helpful' THEN 1 ELSE 0 END,
      unhelpful = unhelpful + CASE WHEN NEW.type = 'unhelpful' THEN 1 ELSE 0 END
    WHERE id = NEW.review_id
    RETURNING id, author_uid, app_id INTO v_review;

    IF FOUND AND NEW.type = 'helpful' AND v_review.author_uid <> NEW.user_id THEN
      PERFORM public.apply_reputation_event(
        v_review.author_uid, 'helpfulReviewUpvote', NEW.user_id,
        jsonb_build_object('voteId', NEW.id, 'reviewId', NEW.review_id, 'appId', v_review.app_id),
        1, format('review_vote_%s_insert_%s', NEW.id, NEW.created_at)
      );
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.app_reviews
    SET
      helpful = GREATEST(0, helpful - CASE WHEN OLD.type = 'helpful' THEN 1 ELSE 0 END),
      unhelpful = GREATEST(0, unhelpful - CASE WHEN OLD.type = 'unhelpful' THEN 1 ELSE 0 END)
    WHERE id = OLD.review_id
    RETURNING id, author_uid, app_id INTO v_review;

    IF FOUND AND OLD.type = 'helpful' AND v_review.author_uid <> OLD.user_id THEN
      PERFORM public.apply_reputation_event(
        v_review.author_uid, 'helpfulReviewUpvote', OLD.user_id,
        jsonb_build_object('voteId', OLD.id, 'reviewId', OLD.review_id, 'appId', v_review.app_id, 'removed', TRUE),
        -1, format('review_vote_%s_delete_%s', OLD.id, NOW())
      );
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' AND OLD.type IS DISTINCT FROM NEW.type THEN
    UPDATE public.app_reviews
    SET
      helpful = GREATEST(0, helpful + CASE WHEN NEW.type = 'helpful' THEN 1 ELSE -1 END),
      unhelpful = GREATEST(0, unhelpful + CASE WHEN NEW.type = 'unhelpful' THEN 1 ELSE -1 END)
    WHERE id = NEW.review_id
    RETURNING id, author_uid, app_id INTO v_review;

    IF FOUND AND v_review.author_uid <> NEW.user_id THEN
      IF OLD.type <> 'helpful' AND NEW.type = 'helpful' THEN
        PERFORM public.apply_reputation_event(
          v_review.author_uid, 'helpfulReviewUpvote', NEW.user_id,
          jsonb_build_object('voteId', NEW.id, 'reviewId', NEW.review_id, 'appId', v_review.app_id),
          1, format('review_vote_%s_up_%s', NEW.id, NOW())
        );
      ELSIF OLD.type = 'helpful' AND NEW.type <> 'helpful' THEN
        PERFORM public.apply_reputation_event(
          v_review.author_uid, 'helpfulReviewUpvote', NEW.user_id,
          jsonb_build_object('voteId', NEW.id, 'reviewId', NEW.review_id, 'appId', v_review.app_id, 'removed', TRUE),
          -1, format('review_vote_%s_down_%s', NEW.id, NOW())
        );
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_review_vote_sync ON public.review_votes;
CREATE TRIGGER on_review_vote_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.review_votes
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_review_vote_sync();

CREATE OR REPLACE FUNCTION public.trg_fn_review_moderation_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.moderation_removed IS TRUE THEN
    PERFORM public.apply_reputation_event(
      OLD.author_uid,
      'reviewRemoved',
      OLD.moderation_removed_by,
      jsonb_build_object('reviewId', OLD.id, 'appId', OLD.app_id, 'reason', COALESCE(OLD.moderation_reason, '')),
      1,
      format('review_%s_moderation_removed', OLD.id)
    );
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS on_review_moderation_delete ON public.app_reviews;
CREATE TRIGGER on_review_moderation_delete
  AFTER DELETE ON public.app_reviews
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_review_moderation_delete();

-- ── 4. Aggregate App Rating Sync ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_sync_app_rating()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app_id TEXT;
BEGIN
  v_app_id := COALESCE(NEW.app_id, OLD.app_id);
  UPDATE public.apps a
  SET
    avg_rating = COALESCE((
      SELECT ROUND(AVG(r.rating)::NUMERIC, 1)
      FROM public.app_reviews r
      WHERE r.app_id = v_app_id AND r.moderation_removed = FALSE
    ), 0),
    review_count = (
      SELECT COUNT(*)
      FROM public.app_reviews r
      WHERE r.app_id = v_app_id AND r.moderation_removed = FALSE
    )
  WHERE a.id = v_app_id;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_app_rating ON public.app_reviews;
CREATE TRIGGER trg_sync_app_rating
  AFTER INSERT OR UPDATE OF rating, moderation_removed OR DELETE ON public.app_reviews
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_sync_app_rating();

-- ── 5. Protected Column Guards (Prevent Direct Client Tampering) ─────────────
-- Runs as SECURITY INVOKER so current_user distinguishes direct PostgREST client
-- calls ('authenticated') from internal SECURITY DEFINER triggers ('postgres').
CREATE OR REPLACE FUNCTION public.trg_fn_guard_app_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR auth.role() = 'service_role'
     OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  -- Non-admins cannot alter counters, verification, or ownership directly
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

  IF NOT public.is_content_moderator() THEN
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

DROP TRIGGER IF EXISTS trg_guard_app_protected_columns ON public.apps;
CREATE TRIGGER trg_guard_app_protected_columns
  BEFORE UPDATE ON public.apps
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_guard_app_protected_columns();

CREATE OR REPLACE FUNCTION public.trg_fn_guard_review_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR auth.role() = 'service_role'
     OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.helpful IS DISTINCT FROM OLD.helpful
     OR NEW.unhelpful IS DISTINCT FROM OLD.unhelpful
     OR NEW.author_uid IS DISTINCT FROM OLD.author_uid
     OR NEW.app_id IS DISTINCT FROM OLD.app_id THEN
    RAISE EXCEPTION 'Protected review vote counters and immutable keys cannot be modified directly';
  END IF;

  IF NOT public.is_content_moderator() THEN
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

DROP TRIGGER IF EXISTS trg_guard_review_protected_columns ON public.app_reviews;
CREATE TRIGGER trg_guard_review_protected_columns
  BEFORE UPDATE ON public.app_reviews
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_guard_review_protected_columns();

CREATE OR REPLACE FUNCTION public.trg_fn_guard_org_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     OR auth.role() = 'service_role'
     OR public.is_admin() THEN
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

DROP TRIGGER IF EXISTS trg_guard_org_protected_columns ON public.organizations;
CREATE TRIGGER trg_guard_org_protected_columns
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_guard_org_protected_columns();

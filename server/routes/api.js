const { getPublicConfig, validateConfig } = require("../config");
const { sendJson, readJsonBody, parseMediaUploadPayload } = require("../shared/http");

function createApiRouter({
  config,
  authService,
  appsService,
  socialService,
  moderationService,
  mediaService,
  orgsService,
  onCatalogMutation = () => {}
}) {
  return async function handleApiRoute(req, res, reqUrl, pathname) {
    if (pathname === "/health" && req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        service: "openlib-backend",
        authBackend: config.authBackend,
        supabaseUrlConfigured: Boolean(config.supabaseUrl),
        supabaseAnonKeyConfigured: Boolean(config.supabaseAnonKey),
        timestamp: new Date().toISOString()
      });
      return true;
    }

    if (pathname === "/api/public-config" && req.method === "GET") {
      try {
        validateConfig(config, { requireAnonKey: true });
        sendJson(res, 200, getPublicConfig(config));
      } catch (err) {
        sendJson(res, 503, { error: err.message });
      }
      return true;
    }

    if (pathname === "/api/auth/session" && req.method === "GET") {
      sendJson(res, 200, await authService.getAuthenticatedSession(req, config));
      return true;
    }

    if (pathname === "/api/auth/provision" && req.method === "POST") {
      sendJson(res, 200, await authService.provisionOAuthUser(req, config));
      return true;
    }

    if (pathname === "/api/auth/identities/link-intent" && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await authService.confirmLinkIntent(req, config, body));
      return true;
    }

    if (pathname === "/api/auth/identities/unlink" && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await authService.unlinkSecondaryIdentity(req, config, body));
      return true;
    }

    if (pathname === "/api/auth/resolve-uid" && req.method === "GET") {
      sendJson(res, 200, await authService.resolveUidProfile(req, config, reqUrl.searchParams.get("uid")));
      return true;
    }

    if (pathname === "/api/auth/admin/check" && req.method === "GET") {
      const requireSiteAdmin = reqUrl.searchParams.get("scope") === "site";
      sendJson(res, 200, await authService.checkAdminAuthorization(req, config, { requireSiteAdmin }));
      return true;
    }

    if (pathname === "/api/auth/admin/users" && req.method === "GET") {
      const users = await authService.listAdminUsers(req, config);
      sendJson(res, 200, { users });
      return true;
    }

    if (pathname === "/api/auth/profile" && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await authService.updateOwnProfile(req, config, body));
      return true;
    }

    // ── Applications & App Versions APIs ─────────────────────────────────────
    if (pathname === "/api/apps/suggest" && req.method === "GET") {
      sendJson(res, 200, await appsService.suggestApps(req, config, reqUrl.searchParams));
      return true;
    }

    if (pathname === "/api/apps" && req.method === "GET") {
      sendJson(res, 200, await appsService.listApps(req, config, reqUrl.searchParams));
      return true;
    }

    if (pathname === "/api/apps" && req.method === "POST") {
      const body = await readJsonBody(req);
      const result = await appsService.createApp(req, config, body);
      onCatalogMutation();
      sendJson(res, 201, result);
      return true;
    }

    const appRestoreMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions\/([^/]+)\/restore$/);
    if (appRestoreMatch && req.method === "POST") {
      const result = await appsService.restoreVersion(
        req,
        config,
        decodeURIComponent(appRestoreMatch[1]),
        decodeURIComponent(appRestoreMatch[2])
      );
      onCatalogMutation();
      sendJson(res, 200, result);
      return true;
    }

    const appVersionItemMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions\/([^/]+)$/);
    if (appVersionItemMatch && req.method === "PATCH") {
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await appsService.updateVersionMetadata(
          req,
          config,
          decodeURIComponent(appVersionItemMatch[1]),
          decodeURIComponent(appVersionItemMatch[2]),
          body
        )
      );
      return true;
    }

    const appVersionsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions$/);
    if (appVersionsMatch) {
      const appId = decodeURIComponent(appVersionsMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await appsService.listAppVersions(req, config, appId));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await appsService.createVersion(req, config, appId, body);
        onCatalogMutation();
        sendJson(res, 201, result);
        return true;
      }
    }

    const appTransferMatch = pathname.match(/^\/api\/apps\/([^/]+)\/transfer-ownership$/);
    if (appTransferMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      const result = await appsService.transferAppOwnership(req, config, decodeURIComponent(appTransferMatch[1]), body);
      onCatalogMutation();
      sendJson(res, 200, result);
      return true;
    }

    const appItemMatch = pathname.match(/^\/api\/apps\/([^/]+)$/);
    if (appItemMatch) {
      const appId = decodeURIComponent(appItemMatch[1]);
      if (req.method === "GET") {
        const includeVersions = reqUrl.searchParams.get("includeVersions") === "true";
        sendJson(res, 200, await appsService.getAppById(req, config, appId, { includeVersions }));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        const result = await appsService.updateApp(req, config, appId, body);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
      if (req.method === "DELETE") {
        const result = await appsService.deleteApp(req, config, appId);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
    }

    // ── Reviews, Comments, Votes, Bookmarks & Follows APIs ───────────────────
    const appReviewsMineMatch = pathname.match(/^\/api\/apps\/([^/]+)\/reviews\/mine$/);
    if (appReviewsMineMatch && req.method === "GET") {
      sendJson(res, 200, await socialService.getUserReviewForApp(req, config, decodeURIComponent(appReviewsMineMatch[1])));
      return true;
    }

    const appReviewsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/reviews$/);
    if (appReviewsMatch) {
      const appId = decodeURIComponent(appReviewsMatch[1]);
      if (req.method === "GET") {
        const sortBy = reqUrl.searchParams.get("sortBy") || "latest";
        sendJson(res, 200, await socialService.listAppReviews(req, config, appId, sortBy));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await socialService.createAppReview(req, config, appId, body));
        return true;
      }
    }

    const reviewModerateMatch = pathname.match(/^\/api\/reviews\/([^/]+)\/moderate$/);
    if (reviewModerateMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await socialService.deleteOrModerateReview(req, config, decodeURIComponent(reviewModerateMatch[1]), {
          moderate: true,
          reason: body?.reason || ""
        })
      );
      return true;
    }

    const reviewVoteMatch = pathname.match(/^\/api\/reviews\/([^/]+)\/vote$/);
    if (reviewVoteMatch) {
      const reviewId = decodeURIComponent(reviewVoteMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.getUserReviewVote(req, config, reviewId));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await socialService.toggleReviewVote(req, config, reviewId, body));
        return true;
      }
    }

    const reviewItemMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
    if (reviewItemMatch) {
      const reviewId = decodeURIComponent(reviewItemMatch[1]);
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await socialService.updateAppReview(req, config, reviewId, body));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await socialService.deleteOrModerateReview(req, config, reviewId, { moderate: false }));
        return true;
      }
    }

    const appVoteMatch = pathname.match(/^\/api\/apps\/([^/]+)\/vote$/);
    if (appVoteMatch) {
      const appId = decodeURIComponent(appVoteMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.getUserAppVote(req, config, appId));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await socialService.toggleAppVote(req, config, appId, body);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
    }

    const appBookmarkMatch = pathname.match(/^\/api\/apps\/([^/]+)\/bookmark$/);
    if (appBookmarkMatch) {
      const appId = decodeURIComponent(appBookmarkMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.getBookmarkStatus(req, config, appId));
        return true;
      }
      if (req.method === "POST") {
        sendJson(res, 200, await socialService.toggleBookmark(req, config, appId));
        return true;
      }
    }

    if (pathname === "/api/bookmarks" && req.method === "GET") {
      sendJson(res, 200, await socialService.listBookmarks(req, config));
      return true;
    }

    const userFollowMatch = pathname.match(/^\/api\/users\/([^/]+)\/follow$/);
    if (userFollowMatch) {
      const targetUid = decodeURIComponent(userFollowMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.getFollowStatus(req, config, targetUid));
        return true;
      }
      if (req.method === "POST") {
        sendJson(res, 200, await socialService.followUser(req, config, targetUid));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await socialService.unfollowUser(req, config, targetUid));
        return true;
      }
    }

    const editCommentsMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)\/comments$/);
    if (editCommentsMatch) {
      const editRequestId = decodeURIComponent(editCommentsMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.listComments(req, config, { editRequestId }));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await socialService.addComment(req, config, { editRequestId, text: body?.text, type: body?.type }));
        return true;
      }
    }

    const subCommentsMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/comments$/);
    if (subCommentsMatch) {
      const submissionId = decodeURIComponent(subCommentsMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await socialService.listComments(req, config, { submissionId }));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await socialService.addComment(req, config, { submissionId, text: body?.text, type: body?.type }));
        return true;
      }
    }

    const commentItemMatch = pathname.match(/^\/api\/comments\/([^/]+)$/);
    if (commentItemMatch) {
      const commentId = decodeURIComponent(commentItemMatch[1]);
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await socialService.moderateComment(req, config, commentId, { action: "edit", text: body?.text }));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await socialService.moderateComment(req, config, commentId, { action: "delete" }));
        return true;
      }
    }

    // ── Submissions, Edit Requests, Reports & Moderation APIs ────────────────
    if (pathname === "/api/submissions") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.listSubmissions(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.createSubmission(req, config, body));
        return true;
      }
    }

    const userSubmissionsMatch = pathname.match(/^\/api\/users\/([^/]+)\/submissions$/);
    if (userSubmissionsMatch && req.method === "GET") {
      sendJson(res, 200, await moderationService.listUserSubmissions(req, config, decodeURIComponent(userSubmissionsMatch[1])));
      return true;
    }

    const subActionMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/(approve|reject|request-changes)$/);
    if (subActionMatch && req.method === "POST") {
      const subId = decodeURIComponent(subActionMatch[1]);
      const action = subActionMatch[2];
      const body = await readJsonBody(req);
      if (action === "approve") {
        const result = await moderationService.approveSubmission(req, config, subId);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
      if (action === "reject") {
        sendJson(res, 200, await moderationService.rejectSubmission(req, config, subId, body));
        return true;
      }
      sendJson(res, 200, await moderationService.requestChangesOnSubmission(req, config, subId, body));
      return true;
    }

    const subItemMatch = pathname.match(/^\/api\/submissions\/([^/]+)$/);
    if (subItemMatch) {
      const subId = decodeURIComponent(subItemMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.getSubmission(req, config, subId));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await moderationService.updateSubmission(req, config, subId, body));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await moderationService.deleteSubmission(req, config, subId));
        return true;
      }
    }

    if (pathname === "/api/edit-requests") {
      if (req.method === "GET") {
        sendJson(
          res,
          200,
          await moderationService.listEditRequests(req, config, {
            appId: reqUrl.searchParams.get("appId") || "",
            status: reqUrl.searchParams.get("status") || "",
            userId: reqUrl.searchParams.get("userId") || "",
            limit: reqUrl.searchParams.get("limit") || 100
          })
        );
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.createEditRequest(req, config, body));
        return true;
      }
    }

    const appEditRequestsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/edit-requests$/);
    if (appEditRequestsMatch && req.method === "GET") {
      sendJson(res, 200, await moderationService.listEditRequests(req, config, { appId: decodeURIComponent(appEditRequestsMatch[1]) }));
      return true;
    }

    const userEditRequestsMatch = pathname.match(/^\/api\/users\/([^/]+)\/edit-requests$/);
    if (userEditRequestsMatch && req.method === "GET") {
      sendJson(res, 200, await moderationService.listEditRequests(req, config, { userId: decodeURIComponent(userEditRequestsMatch[1]) }));
      return true;
    }

    const erActionMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)\/(approve|merge|reject)$/);
    if (erActionMatch && req.method === "POST") {
      const erId = decodeURIComponent(erActionMatch[1]);
      const action = erActionMatch[2];
      const body = await readJsonBody(req);
      if (action === "approve") {
        const result = await moderationService.approveEditRequest(req, config, erId);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
      if (action === "merge") {
        const result = await moderationService.mergeEditRequest(req, config, erId);
        onCatalogMutation();
        sendJson(res, 200, result);
        return true;
      }
      sendJson(res, 200, await moderationService.rejectEditRequest(req, config, erId, body));
      return true;
    }

    const erItemMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)$/);
    if (erItemMatch && req.method === "GET") {
      sendJson(res, 200, await moderationService.getEditRequest(req, config, decodeURIComponent(erItemMatch[1])));
      return true;
    }

    if (pathname === "/api/reports/stats" && req.method === "GET") {
      sendJson(res, 200, await moderationService.getReportStats(req, config));
      return true;
    }

    if (pathname === "/api/reports") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.listReports(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.createReport(req, config, body));
        return true;
      }
    }

    const reportActionMatch = pathname.match(/^\/api\/reports\/([^/]+)\/(resolve|dismiss)$/);
    if (reportActionMatch && req.method === "POST") {
      const reportId = decodeURIComponent(reportActionMatch[1]);
      const status = reportActionMatch[2] === "resolve" ? "resolved" : "rejected";
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await moderationService.updateReportStatus(req, config, reportId, {
          status,
          notes: body?.notes || body?.adminNotes || ""
        })
      );
      return true;
    }

    const reportItemMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
    if (reportItemMatch) {
      const reportId = decodeURIComponent(reportItemMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.getReport(req, config, reportId));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await moderationService.updateReportStatus(req, config, reportId, body));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await moderationService.deleteReport(req, config, reportId));
        return true;
      }
    }

    const appModerationMatch = pathname.match(/^\/api\/apps\/([^/]+)\/moderation$/);
    if (appModerationMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      const result = await moderationService.setAppModerationStatus(req, config, decodeURIComponent(appModerationMatch[1]), body);
      onCatalogMutation();
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === "/api/moderation/restore-expired" && req.method === "POST") {
      const result = await moderationService.restoreExpiredSuspensions(req, config);
      onCatalogMutation();
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === "/api/moderation/logs") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.listModerationLogs(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.createModerationLog(req, config, body));
        return true;
      }
    }

    if (pathname === "/api/reputation/events" && req.method === "GET") {
      sendJson(res, 200, await moderationService.listReputationEvents(req, config, reqUrl.searchParams));
      return true;
    }

    if (pathname === "/api/admin/role-changes" && req.method === "GET") {
      sendJson(res, 200, await moderationService.listRoleChangeLogs(req, config, reqUrl.searchParams));
      return true;
    }

    const adminUserRoleMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
    if (adminUserRoleMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await moderationService.updateUserRole(req, config, decodeURIComponent(adminUserRoleMatch[1]), body));
      return true;
    }

    const adminUserFlagMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|team-account)$/);
    if (adminUserFlagMatch && req.method === "POST") {
      const uid = decodeURIComponent(adminUserFlagMatch[1]);
      const body = await readJsonBody(req);
      const isVerify = adminUserFlagMatch[2] === "verify";
      sendJson(
        res,
        200,
        await moderationService.setUserFlag(req, config, uid, {
          field: isVerify ? "verified" : "team_account",
          value: isVerify ? body?.verified : body?.teamAccount
        })
      );
      return true;
    }

    if (pathname === "/api/team/stats" && req.method === "GET") {
      sendJson(res, 200, await moderationService.getTeamStats(req, config));
      return true;
    }

    if (pathname === "/api/team" && req.method === "GET") {
      sendJson(res, 200, await moderationService.listTeamMembers(req, config));
      return true;
    }

    if (pathname === "/api/admin/team/stats" && req.method === "GET") {
      await authService.checkAdminAuthorization(req, config, { requireSiteAdmin: true });
      sendJson(res, 200, await moderationService.getTeamStats(req, config));
      return true;
    }

    if (pathname === "/api/admin/team" && req.method === "GET") {
      await authService.checkAdminAuthorization(req, config, { requireSiteAdmin: true });
      sendJson(res, 200, await moderationService.listTeamMembers(req, config));
      return true;
    }

    const teamPermsMatch = pathname.match(/^\/api\/admin\/team\/([^/]+)\/permissions$/);
    if (teamPermsMatch) {
      const uid = decodeURIComponent(teamPermsMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.getTeamMemberPermissions(req, config, uid));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await moderationService.updateTeamMemberPermissions(req, config, uid, body));
        return true;
      }
    }

    const teamMemberMatch = pathname.match(/^\/api\/admin\/team\/([^/]+)$/);
    if (teamMemberMatch) {
      const uid = decodeURIComponent(teamMemberMatch[1]);
      if (req.method === "POST") {
        sendJson(res, 200, await moderationService.addTeamMember(req, config, uid));
        return true;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, await moderationService.removeTeamMember(req, config, uid));
        return true;
      }
    }

    if (pathname === "/api/openlib-config") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.getOpenLibConfig(req, config));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await moderationService.updateOpenLibConfig(req, config, body));
        return true;
      }
    }

    if (pathname === "/api/role-applications") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.listRoleApplications(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.submitRoleApplication(req, config, body));
        return true;
      }
    }

    const roleAppActionMatch = pathname.match(/^\/api\/role-applications\/([^/]+)\/(approve|reject)$/);
    if (roleAppActionMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await moderationService.reviewRoleApplication(req, config, decodeURIComponent(roleAppActionMatch[1]), {
          approve: roleAppActionMatch[2] === "approve",
          notes: body?.notes || body?.reason || ""
        })
      );
      return true;
    }

    if (pathname === "/api/ownership-claims") {
      if (req.method === "GET") {
        sendJson(res, 200, await moderationService.listOwnershipClaims(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await moderationService.submitOwnershipClaim(req, config, body));
        return true;
      }
    }

    const claimActionMatch = pathname.match(/^\/api\/ownership-claims\/([^/]+)\/(approve|reject)$/);
    if (claimActionMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      const result = await moderationService.reviewOwnershipClaim(req, config, decodeURIComponent(claimActionMatch[1]), {
        approve: claimActionMatch[2] === "approve",
        notes: body?.notes || body?.reason || ""
      });
      onCatalogMutation();
      sendJson(res, 200, result);
      return true;
    }

    // ── Cloudflare R2 Media Storage & Sharp Optimization APIs ────────────────
    if (pathname === "/api/media/upload" && req.method === "POST") {
      const payload = await parseMediaUploadPayload(req, reqUrl);
      sendJson(res, 201, await mediaService.uploadMedia(req, config, payload));
      return true;
    }

    if (pathname === "/api/media/resolve" && req.method === "GET") {
      sendJson(
        res,
        200,
        await mediaService.resolveLegacyUrl(req, config, {
          url: reqUrl.searchParams.get("url") || "",
          legacyPath: reqUrl.searchParams.get("legacyPath") || ""
        })
      );
      return true;
    }

    if (pathname === "/api/media/quarantine" && req.method === "GET") {
      sendJson(res, 200, await mediaService.listQuarantined(req, config));
      return true;
    }

    const mediaFileMatch = pathname.match(/^\/api\/media\/file\/(.+)$/);
    if (mediaFileMatch && (req.method === "GET" || req.method === "HEAD")) {
      const obj = await mediaService.getR2File(config, mediaFileMatch[1]);
      const headers = {
        "Content-Type": obj.contentType,
        "Content-Length": String(obj.body.length),
        "Cache-Control": obj.cacheControl || "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff"
      };
      if (String(obj.contentType).toLowerCase().includes("svg")) {
        headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
      }
      res.writeHead(200, headers);
      if (req.method === "HEAD") {
        res.end();
        return true;
      }
      res.end(obj.body);
      return true;
    }

    if (pathname === "/api/media" && req.method === "GET") {
      sendJson(res, 200, await mediaService.listMedia(req, config, reqUrl.searchParams));
      return true;
    }

    const mediaItemMatch = pathname.match(/^\/api\/media\/([^/]+)$/);
    if (mediaItemMatch) {
      const mediaId = decodeURIComponent(mediaItemMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await mediaService.getMediaById(req, config, mediaId));
        return true;
      }
      if (req.method === "PUT") {
        const payload = await parseMediaUploadPayload(req, reqUrl);
        sendJson(res, 200, await mediaService.replaceMedia(req, config, mediaId, payload));
        return true;
      }
      if (req.method === "DELETE") {
        const force = reqUrl.searchParams.get("force") === "true";
        sendJson(res, 200, await mediaService.deleteMedia(req, config, mediaId, { force }));
        return true;
      }
    }

    // ── Telemetry, Taxonomy & Organizations APIs ─────────────────────────────
    const appTelemetryMatch = pathname.match(/^\/api\/apps\/([^/]+)\/(views|downloads|opens)$/);
    if (appTelemetryMatch && req.method === "POST") {
      const appId = decodeURIComponent(appTelemetryMatch[1]);
      const kind = appTelemetryMatch[2];
      if (kind === "views") sendJson(res, 200, await appsService.trackAppView(req, config, appId));
      else if (kind === "downloads") sendJson(res, 200, await appsService.trackAppDownload(req, config, appId));
      else sendJson(res, 200, await appsService.trackAppOpen(req, config, appId));
      return true;
    }

    const weeklyDownloadsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/downloads\/weekly$/);
    if (weeklyDownloadsMatch && req.method === "GET") {
      sendJson(res, 200, await appsService.getWeeklyDownloads(req, config, decodeURIComponent(weeklyDownloadsMatch[1])));
      return true;
    }

    if (pathname === "/api/activity" && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await appsService.trackUserActivity(req, config, body));
      return true;
    }

    if (pathname === "/api/taxonomy") {
      if (req.method === "GET") {
        sendJson(res, 200, await orgsService.getTaxonomy(req, config));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await orgsService.updateTaxonomy(req, config, body));
        return true;
      }
    }

    if (pathname === "/api/organizations") {
      if (req.method === "GET") {
        sendJson(res, 200, await orgsService.listOrganizations(req, config, reqUrl.searchParams));
        return true;
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        sendJson(res, 201, await orgsService.createOrganization(req, config, body));
        return true;
      }
    }

    const orgTransferMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/transfer$/);
    if (orgTransferMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await orgsService.transferOrganization(req, config, decodeURIComponent(orgTransferMatch[1]), body));
      return true;
    }

    const orgMemberDelMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/members\/([^/]+)$/);
    if (orgMemberDelMatch && req.method === "DELETE") {
      sendJson(
        res,
        200,
        await orgsService.removeOrganizationMember(
          req,
          config,
          decodeURIComponent(orgMemberDelMatch[1]),
          decodeURIComponent(orgMemberDelMatch[2])
        )
      );
      return true;
    }

    const orgMembersMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/members$/);
    if (orgMembersMatch && req.method === "POST") {
      const body = await readJsonBody(req);
      sendJson(res, 201, await orgsService.addOrganizationMember(req, config, decodeURIComponent(orgMembersMatch[1]), body));
      return true;
    }

    const orgItemMatch = pathname.match(/^\/api\/organizations\/([^/]+)$/);
    if (orgItemMatch) {
      const orgId = decodeURIComponent(orgItemMatch[1]);
      if (req.method === "GET") {
        sendJson(res, 200, await orgsService.getOrganization(req, config, orgId));
        return true;
      }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await orgsService.updateOrganization(req, config, orgId, body));
        return true;
      }
    }

    return false;
  };
}

module.exports = {
  createApiRouter
};

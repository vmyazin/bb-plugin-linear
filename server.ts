import {
  PluginCliError,
  cliCommand,
  defineCli,
  experimental_PluginRpcRefusal,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { rpcContract } from "./lib/contract";
import {
  DEFAULT_LINEAR_OAUTH_SCOPE,
  LinearApiError,
  LinearClient,
  buildLinearAuthorizeUrl,
  exchangeLinearOAuthCode,
  generateOAuthPkce,
  refreshLinearOAuthToken,
  type LinearAuthCredentials,
} from "./lib/linear-client";
import { LinearStore } from "./lib/store";
import {
  ISSUE_IDENTIFIER_REGEX,
  priorityLabel,
  type AuthMode,
  type AuthStatus,
  type LinearIssue,
  type LinearIssueDetail,
  type LinearTeam,
  type LinearViewer,
  type LinkedThreadSummary,
  type ThreadLinearLink,
} from "./lib/types";

export { rpcContract };

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const MAX_AGENT_DESCRIPTION_CHARS = 8_000;
const MAX_AGENT_COMMENTS = 20;

export interface LinearPluginOptions {
  fetchImpl?: typeof fetch;
  graphqlUrl?: string;
  oauthTokenUrl?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n…(truncated ${value.length - maxChars} chars)`;
}

function formatIssueLine(issue: LinearIssue): string {
  const state = issue.state?.name ?? "Unknown";
  const assignee = issue.assignee?.displayName ?? "Unassigned";
  return `${issue.identifier.padEnd(10)} [${state}] (${issue.priorityLabel}) ${issue.title}  — ${assignee}`;
}

function formatIssueDetailMarkdown(issue: LinearIssueDetail): string {
  const lines: string[] = [
    `# ${issue.identifier}: ${issue.title}`,
    "",
    `- **State**: ${issue.state?.name ?? "Unknown"} (${issue.state?.type ?? "unknown"})`,
    `- **Priority**: ${issue.priorityLabel}`,
    `- **Team**: ${issue.team.name} (${issue.team.key})`,
    `- **Assignee**: ${issue.assignee?.displayName ?? "Unassigned"}`,
  ];
  if (issue.project) {
    lines.push(`- **Project**: ${issue.project.name}`);
  }
  if (issue.labels.length > 0) {
    lines.push(`- **Labels**: ${issue.labels.map((l) => l.name).join(", ")}`);
  }
  if (issue.branchName) {
    lines.push(`- **Branch**: \`${issue.branchName}\``);
  }
  lines.push(`- **URL**: ${issue.url}`);

  if (issue.description && issue.description.trim().length > 0) {
    lines.push("", "## Description", "", truncateText(issue.description.trim(), MAX_AGENT_DESCRIPTION_CHARS));
  }

  if (issue.children.length > 0) {
    lines.push("", "## Sub-issues", "");
    for (const child of issue.children) {
      lines.push(`- ${child.identifier} [${child.state?.name ?? "?"}] ${child.title}`);
    }
  }

  if (issue.comments.length > 0) {
    lines.push("", "## Recent comments", "");
    const slice = issue.comments.slice(-MAX_AGENT_COMMENTS);
    for (const comment of slice) {
      const author = comment.user?.displayName ?? "Unknown";
      lines.push(`### ${author} (${comment.createdAt})`, truncateText(comment.body.trim(), 2_000), "");
    }
  }

  return lines.join("\n");
}

function buildOAuthResultHtml(options: {
  ok: boolean;
  title: string;
  detail: string;
}): string {
  const title = escapeHtml(options.title);
  const detail = escapeHtml(options.detail);
  const badgeColor = options.ok ? "#16a34a" : "#dc2626";
  const badgeText = options.ok ? "Connected" : "Authorization failed";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — BB Linear Plugin</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0d0e11;
      color: #f3f4f6;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 24px;
    }
    .card {
      max-width: 440px;
      width: 100%;
      background: #16181d;
      border: 1px solid #262932;
      border-radius: 12px;
      padding: 24px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.4);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 999px;
      background: ${badgeColor}22;
      color: ${badgeColor};
      margin-bottom: 12px;
    }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; line-height: 1.5; color: #a1a7b3; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${badgeText}</div>
    <h1>${title}</h1>
    <p>${detail}</p>
  </div>
</body>
</html>`;
}

export function createLinearPlugin(options: LinearPluginOptions = {}) {
  return async function plugin(bb: BbPluginApi) {
    bb.log.info("Linear plugin loading");

    const store = new LinearStore(bb);

    const settings = bb.settings.define({
      authMode: {
        type: "select",
        label: "Authentication mode",
        options: ["api-key", "oauth"],
        experimental_optionLabels: {
          "api-key": "Personal API Key",
          oauth: "OAuth2 App",
        },
        default: "api-key",
      },
      apiKey: {
        type: "string",
        label: "Linear Personal API Key",
        secret: true,
      },
      oauthClientId: {
        type: "string",
        label: "OAuth Client ID",
        default: "",
      },
      oauthClientSecret: {
        type: "string",
        label: "OAuth Client Secret",
        secret: true,
      },
      oauthRedirectUri: {
        type: "string",
        label: "OAuth Redirect URI override (optional)",
        default: "",
      },
      defaultTeamKey: {
        type: "string",
        label: "Default team key (e.g. ENG)",
        default: "",
      },
      defaultProject: {
        type: "project",
        label: "Default BB project for spawned threads",
      },
      syncIntervalMinutes: {
        type: "number",
        label: "Background sync interval (minutes)",
        experimental_schema: z.number().int().min(1).max(60),
        default: 5,
      },
      autoCommentOnThreadComplete: {
        type: "boolean",
        label: "Post a comment on Linear when a linked thread finishes",
        default: false,
      },
    });

    function computeOAuthRedirectUri(override: string): string {
      const trimmed = override.trim();
      if (trimmed.length > 0) return trimmed;
      const base =
        bb.server.experimental_appUrl?.replace(/\/+$/, "") ||
        (() => {
          try {
            return bb.server.loopbackBaseUrl.replace(/\/+$/, "");
          } catch {
            return "http://127.0.0.1:38886";
          }
        })();
      return `${base}/api/v1/plugins/${bb.pluginId}/http/oauth/callback`;
    }

    async function resolveCredentials(signal?: AbortSignal): Promise<LinearAuthCredentials | null> {
      const current = await settings.get();
      const mode: AuthMode = current.authMode === "oauth" ? "oauth" : "api-key";

      if (mode === "api-key") {
        const key = current.apiKey?.trim();
        if (!key) return null;
        return { mode: "api-key", token: key };
      }

      const stored = store.getOAuthToken();
      if (!stored) return null;

      // Refresh OAuth token automatically when near expiry if a refresh token exists
      if (
        stored.expiresAt &&
        stored.refreshToken &&
        Date.parse(stored.expiresAt) - Date.now() < OAUTH_REFRESH_BUFFER_MS &&
        current.oauthClientId.trim().length > 0 &&
        current.oauthClientSecret?.trim()
      ) {
        try {
          const refreshed = await refreshLinearOAuthToken(
            {
              refreshToken: stored.refreshToken,
              clientId: current.oauthClientId.trim(),
              clientSecret: current.oauthClientSecret.trim(),
              tokenUrl: options.oauthTokenUrl,
              fetchImpl: options.fetchImpl,
            },
            signal,
          );
          store.saveOAuthToken({
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            expiresAt: refreshed.expiresAt,
            scope: refreshed.scope,
            updatedAt: new Date().toISOString(),
          });
          return { mode: "oauth", token: refreshed.accessToken };
        } catch (error) {
          bb.log.warn(
            `OAuth token refresh failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      return { mode: "oauth", token: stored.accessToken };
    }

    async function requireClient(signal?: AbortSignal): Promise<LinearClient> {
      const credentials = await resolveCredentials(signal);
      if (!credentials) {
        throw new experimental_PluginRpcRefusal({
          code: "forbidden",
          message:
            "Linear is not connected yet. Add a Personal API Key or authorize OAuth2 in Linear settings.",
        });
      }
      return new LinearClient({
        credentials,
        graphqlUrl: options.graphqlUrl,
        fetchImpl: options.fetchImpl,
      });
    }

    async function getAuthStatus(): Promise<AuthStatus> {
      const current = await settings.get();
      const authMode: AuthMode = current.authMode === "oauth" ? "oauth" : "api-key";
      const hasApiKey = Boolean(current.apiKey?.trim());
      const hasOAuthClient = Boolean(
        current.oauthClientId.trim() && current.oauthClientSecret?.trim(),
      );
      const hasOAuthToken = store.getOAuthToken() !== null;
      const connected = authMode === "api-key" ? hasApiKey : hasOAuthToken;

      return {
        authMode,
        connected,
        hasApiKey,
        hasOAuthClient,
        hasOAuthToken,
        oauthRedirectUri: computeOAuthRedirectUri(current.oauthRedirectUri),
        viewer: connected ? store.getViewerCache() : null,
        lastSyncedAt: store.getLastSyncedAt(),
        lastError: store.getLastError(),
        defaultTeamKey: current.defaultTeamKey.trim(),
        defaultProject: current.defaultProject ?? null,
        autoCommentOnThreadComplete: current.autoCommentOnThreadComplete,
      };
    }

    async function testConnection(signal?: AbortSignal): Promise<{
      ok: boolean;
      viewer: LinearViewer | null;
      error: string | null;
    }> {
      const credentials = await resolveCredentials(signal);
      if (!credentials) {
        return {
          ok: false,
          viewer: null,
          error: "Not configured. Provide a Personal API Key or complete OAuth2 sign-in.",
        };
      }
      try {
        const client = new LinearClient({
          credentials,
          graphqlUrl: options.graphqlUrl,
          fetchImpl: options.fetchImpl,
        });
        const viewer = await client.getViewer(signal);
        store.setViewerCache(viewer);
        store.setLastError(null);
        bb.rpc.experimental_invalidate(["auth"]);
        bb.realtime.publish("auth-changed", { connected: true });
        return { ok: true, viewer, error: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.setLastError(message);
        bb.rpc.experimental_invalidate(["auth"]);
        return { ok: false, viewer: null, error: message };
      }
    }

    async function syncWorkspace(signal?: AbortSignal): Promise<{
      teamCount: number;
      issueCount: number;
      syncedAt: string;
    }> {
      const client = await requireClient(signal);
      const current = await settings.get();
      const [viewer, teams, issues, myTodoIssues] = await Promise.all([
        client.getViewer(signal),
        client.listTeams(signal),
        client.listIssues(
          {
            teamKey: current.defaultTeamKey.trim() || undefined,
            includeCompleted: false,
            limit: 50,
          },
          signal,
        ),
        client.listIssues(
          {
            stateType: "unstarted",
            assignedToMe: true,
            includeCompleted: false,
            limit: 50,
          },
          signal,
        ),
      ]);
      const syncedAt = new Date().toISOString();
      const mergedIssuesById = new Map<string, LinearIssue>();
      for (const issue of issues) {
        mergedIssuesById.set(issue.id, issue);
      }
      for (const issue of myTodoIssues) {
        mergedIssuesById.set(issue.id, issue);
      }
      const mergedIssues = Array.from(mergedIssuesById.values());
      store.setViewerCache(viewer);
      store.replaceTeams(teams, syncedAt);
      store.upsertIssues(mergedIssues, syncedAt);
      store.pruneStaleAssignedTodoIssues(
        viewer.id,
        myTodoIssues
          .filter((issue) => issue.assignee?.id === viewer.id && issue.state?.type === "unstarted")
          .map((issue) => issue.id),
      );
      store.setLastSyncedAt(syncedAt);
      store.setLastError(null);

      bb.rpc.experimental_invalidate(["auth", "teams", "issues"]);
      bb.realtime.publish("issues-changed", { syncedAt, issueCount: mergedIssues.length });
      return {
        teamCount: teams.length,
        issueCount: mergedIssues.length,
        syncedAt,
      };
    }

    async function resolveLinkedThreads(issueIdOrIdentifier: string): Promise<LinkedThreadSummary[]> {
      const records = store.listThreadsForIssue(issueIdOrIdentifier);
      if (records.length === 0) return [];
      const ids = records.map((r) => r.threadId).slice(0, 200);
      try {
        const threads = await bb.sdk.threads.list({
          threadIds: ids,
          includeHidden: true,
        });
        const byId = new Map(threads.map((t) => [t.id, t]));
        const summaries: LinkedThreadSummary[] = [];
        for (const record of records) {
          const thread = byId.get(record.threadId);
          if (!thread) continue;
          summaries.push({
            threadId: thread.id,
            title: thread.title || record.issueIdentifier,
            status: thread.status,
            projectId: thread.projectId ?? null,
            linkedAt: record.linkedAt,
          });
        }
        return summaries;
      } catch {
        // Fallback if threads.list is unavailable
        return records.map((r) => ({
          threadId: r.threadId,
          title: r.issueIdentifier,
          status: "unknown",
          projectId: null,
          linkedAt: r.linkedAt,
        }));
      }
    }

    async function writeThreadPluginMetadata(threadId: string, issue: LinearIssue | null): Promise<void> {
      try {
        if (issue) {
          await bb.sdk.threads.updatePluginMetadata({
            threadId,
            set: {
              issueId: issue.id,
              issueIdentifier: issue.identifier,
              issueTitle: issue.title,
              issueUrl: issue.url,
              stateName: issue.state?.name ?? null,
              stateType: issue.state?.type ?? null,
              teamKey: issue.team.key,
              branchName: issue.branchName ?? null,
            },
          });
        } else {
          await bb.sdk.threads.updatePluginMetadata({
            threadId,
            remove: [
              "issueId",
              "issueIdentifier",
              "issueTitle",
              "issueUrl",
              "stateName",
              "stateType",
              "teamKey",
              "branchName",
            ],
          });
        }
      } catch (error) {
        bb.log.warn(
          `Failed to update thread pluginMetadata for ${threadId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    async function linkThread(
      threadId: string,
      idOrIdentifier: string,
      signal?: AbortSignal,
    ): Promise<ThreadLinearLink> {
      let issue: LinearIssue | null = store.getCachedIssue(idOrIdentifier);
      if (!issue) {
        const client = await requireClient(signal);
        const fetched = await client.getIssue(idOrIdentifier, signal);
        if (!fetched) {
          throw new experimental_PluginRpcRefusal({
            code: "not_found",
            message: `Linear issue "${idOrIdentifier}" was not found.`,
          });
        }
        const now = new Date().toISOString();
        store.upsertIssues([fetched], now);
        issue = fetched;
      }

      const link = store.linkThreadToIssue(threadId, issue);
      await writeThreadPluginMetadata(threadId, issue);

      bb.rpc.experimental_invalidate([
        `thread-link:${threadId}`,
        `issue:${issue.identifier.toUpperCase()}`,
        "issues",
      ]);
      bb.realtime.publish("thread-link-changed", {
        threadId,
        issueIdentifier: issue.identifier,
      });
      return link;
    }

    async function unlinkThread(threadId: string): Promise<boolean> {
      const removed = store.unlinkThread(threadId);
      await writeThreadPluginMetadata(threadId, null);
      if (removed) {
        bb.rpc.experimental_invalidate([
          `thread-link:${threadId}`,
          `issue:${removed.issueIdentifier.toUpperCase()}`,
          "issues",
        ]);
        bb.realtime.publish("thread-link-changed", {
          threadId,
          issueIdentifier: null,
        });
      }
      return removed !== null;
    }

    async function resolveTeamByIdOrKey(
      teamIdOrKey: string,
      signal?: AbortSignal,
    ): Promise<LinearTeam> {
      let teams = store.listCachedTeams();
      const findMatch = (list: LinearTeam[]) =>
        list.find(
          (t) =>
            t.id === teamIdOrKey || t.key.toUpperCase() === teamIdOrKey.trim().toUpperCase(),
        );

      let match = findMatch(teams);
      if (!match) {
        const client = await requireClient(signal);
        teams = await client.listTeams(signal);
        store.replaceTeams(teams, new Date().toISOString());
        match = findMatch(teams);
      }

      if (!match) {
        throw new experimental_PluginRpcRefusal({
          code: "not_found",
          message: `Linear team "${teamIdOrKey}" was not found.`,
        });
      }
      return match;
    }

    async function resolveStateId(
      team: LinearTeam,
      stateIdOrName: string,
    ): Promise<string> {
      const trimmed = stateIdOrName.trim();
      const byId = team.states.find((s) => s.id === trimmed);
      if (byId) return byId.id;
      const byName = team.states.find(
        (s) => s.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (byName) return byName.id;
      const validNames = team.states.map((s) => s.name).join(", ");
      throw new experimental_PluginRpcRefusal({
        code: "invalid",
        message: `Unknown workflow state "${stateIdOrName}" for team ${team.key}. Valid states: ${validNames}`,
      });
    }

    // Check initial configuration status
    const initialCredentials = await resolveCredentials();
    if (!initialCredentials) {
      bb.status.needsConfiguration(
        "Connect Linear in Settings → Linear (Personal API Key or OAuth2) or run `bb plugin config linear set apiKey <key>`.",
      );
    }

    settings.onChange(() => {
      bb.rpc.experimental_invalidate(["auth"]);
      bb.realtime.publish("auth-changed", {});
    });

    // --- OAuth2 Callback HTTP Route ---
    bb.http.route(
      "GET",
      "/oauth/callback",
      async (c) => {
        const errorParam = c.req.query("error");
        const errorDesc = c.req.query("error_description");
        if (errorParam) {
          return c.html(
            buildOAuthResultHtml({
              ok: false,
              title: "Linear authorization cancelled",
              detail: errorDesc || errorParam,
            }),
            400,
          );
        }

        const code = c.req.query("code")?.trim();
        const state = c.req.query("state")?.trim();
        if (!code || !state) {
          return c.html(
            buildOAuthResultHtml({
              ok: false,
              title: "Missing OAuth parameters",
              detail: "Linear did not return both code and state parameters.",
            }),
            400,
          );
        }

        const pending = store.consumePendingOAuthState(state);
        if (!pending) {
          return c.html(
            buildOAuthResultHtml({
              ok: false,
              title: "Invalid or expired OAuth state",
              detail: "Please restart the Connect with Linear flow from BB settings.",
            }),
            400,
          );
        }

        const current = await settings.get();
        const clientId = current.oauthClientId.trim();
        const clientSecret = current.oauthClientSecret?.trim();
        if (!clientId || !clientSecret) {
          return c.html(
            buildOAuthResultHtml({
              ok: false,
              title: "OAuth credentials missing",
              detail: "Configure OAuth Client ID and Client Secret in BB Linear settings first.",
            }),
            400,
          );
        }

        try {
          const token = await exchangeLinearOAuthCode({
            code,
            clientId,
            clientSecret,
            redirectUri: pending.redirectUri,
            codeVerifier: pending.codeVerifier,
            tokenUrl: options.oauthTokenUrl,
            fetchImpl: options.fetchImpl,
          });
          store.saveOAuthToken({
            accessToken: token.accessToken,
            refreshToken: token.refreshToken,
            expiresAt: token.expiresAt,
            scope: token.scope,
            updatedAt: new Date().toISOString(),
          });

          if (current.authMode !== "oauth") {
            await settings.experimental_set({ authMode: "oauth" });
          }

          const client = new LinearClient({
            credentials: { mode: "oauth", token: token.accessToken },
            graphqlUrl: options.graphqlUrl,
            fetchImpl: options.fetchImpl,
          });
          const viewer = await client.getViewer();
          store.setViewerCache(viewer);
          store.setLastError(null);

          bb.rpc.experimental_invalidate(["auth", "teams", "issues"]);
          bb.realtime.publish("auth-changed", { connected: true });

          return c.html(
            buildOAuthResultHtml({
              ok: true,
              title: `Connected to ${viewer.organizationName}`,
              detail: `Signed in as ${viewer.displayName}. You can close this window and return to BB.`,
            }),
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          store.setLastError(message);
          bb.log.error(`OAuth callback failed: ${message}`);
          return c.html(
            buildOAuthResultHtml({
              ok: false,
              title: "Could not complete Linear sign-in",
              detail: message,
            }),
            500,
          );
        }
      },
      { auth: "none" },
    );

    // --- RPC Handlers ---
    bb.rpc.register(rpcContract, {
      auth_status: async () => getAuthStatus(),

      auth_save_api_key: async ({ apiKey }, ctx) => {
        await settings.experimental_set({ authMode: "api-key", apiKey });
        const result = await testConnection(ctx.experimental_signal);
        if (result.ok) {
          void syncWorkspace(ctx.experimental_signal).catch((err) => {
            bb.log.warn(`Initial Linear sync failed: ${err instanceof Error ? err.message : String(err)}`);
          });
        }
        return result;
      },

      auth_save_oauth_config: async ({ clientId, clientSecret, redirectUri }) => {
        const patch: {
          authMode: "oauth";
          oauthClientId: string;
          oauthClientSecret?: string;
          oauthRedirectUri?: string;
        } = {
          authMode: "oauth",
          oauthClientId: clientId,
        };
        if (clientSecret !== undefined && clientSecret.length > 0) {
          patch.oauthClientSecret = clientSecret;
        }
        if (redirectUri !== undefined) {
          patch.oauthRedirectUri = redirectUri;
        }
        const updated = await settings.experimental_set(patch);
        bb.rpc.experimental_invalidate(["auth"]);
        bb.realtime.publish("auth-changed", {});
        return {
          ok: true,
          oauthRedirectUri: computeOAuthRedirectUri(updated.oauthRedirectUri),
        };
      },

      auth_set_mode: async ({ authMode }) => {
        await settings.experimental_set({ authMode });
        bb.rpc.experimental_invalidate(["auth"]);
        bb.realtime.publish("auth-changed", {});
        return getAuthStatus();
      },

      auth_oauth_start: async (input) => {
        const current = await settings.get();
        const clientId = current.oauthClientId.trim();
        const clientSecret = current.oauthClientSecret?.trim();
        if (!clientId || !clientSecret) {
          throw new experimental_PluginRpcRefusal({
            code: "invalid",
            message:
              "Enter both OAuth Client ID and OAuth Client Secret before starting Linear OAuth.",
          });
        }

        const redirectUri = computeOAuthRedirectUri(current.oauthRedirectUri);
        const pkce = generateOAuthPkce();
        store.savePendingOAuthState({
          state: pkce.state,
          codeVerifier: pkce.codeVerifier,
          redirectUri,
          expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS).toISOString(),
        });

        const authorizeUrl = buildLinearAuthorizeUrl({
          clientId,
          redirectUri,
          state: pkce.state,
          codeChallenge: pkce.codeChallenge,
          scope: input?.scope || DEFAULT_LINEAR_OAUTH_SCOPE,
        });

        return { authorizeUrl, redirectUri };
      },

      auth_oauth_disconnect: async () => {
        const disconnected = store.clearOAuthToken();
        store.setViewerCache(null);
        bb.rpc.experimental_invalidate(["auth", "teams", "issues"]);
        bb.realtime.publish("auth-changed", { connected: false });
        return { disconnected };
      },

      auth_test: async (_input, ctx) => testConnection(ctx.experimental_signal),

      teams_list: async (input, ctx) => {
        const cached = store.listCachedTeams();
        if (!input?.refresh && cached.length > 0) {
          return { teams: cached };
        }
        const client = await requireClient(ctx.experimental_signal);
        const teams = await client.listTeams(ctx.experimental_signal);
        store.replaceTeams(teams, new Date().toISOString());
        return { teams };
      },

      issues_list: async (input, ctx) => {
        const linkCounts = store.getLinkedThreadCounts();
        const attachCounts = (items: LinearIssue[]) =>
          items.map((item) => ({
            ...item,
            linkedThreadCount: linkCounts.get(item.id) ?? 0,
          }));

        const viewer = store.getViewerCache();
        const hasSearch = Boolean(input.search && input.search.trim().length > 0);
        const shouldFetchLive =
          input.refresh === true ||
          hasSearch ||
          input.includeCompleted === true ||
          store.getLastSyncedAt() === null;

        if (!shouldFetchLive) {
          const cached = store.listCachedIssues({
            teamId: input.teamId,
            teamKey: input.teamKey,
            stateType: input.stateType,
            assigneeId: input.assignedToMe ? viewer?.id : undefined,
            search: input.search,
            includeCompleted: input.includeCompleted,
            limit: input.limit,
          });
          if (cached.length > 0) {
            return {
              issues: attachCounts(cached),
              fromCache: true,
              lastSyncedAt: store.getLastSyncedAt(),
            };
          }
        }

        const client = await requireClient(ctx.experimental_signal);
        const issues = await client.listIssues(
          {
            teamId: input.teamId,
            teamKey: input.teamKey,
            stateType: input.stateType,
            assignedToMe: input.assignedToMe,
            search: input.search,
            includeCompleted: input.includeCompleted,
            limit: input.limit,
          },
          ctx.experimental_signal,
        );
        const syncedAt = new Date().toISOString();
        store.upsertIssues(issues, syncedAt);
        if (!hasSearch && !input.stateType && !input.assignedToMe && !input.includeCompleted) {
          store.setLastSyncedAt(syncedAt);
        }
        return {
          issues: attachCounts(issues),
          fromCache: false,
          lastSyncedAt: store.getLastSyncedAt(),
        };
      },

      issues_badge: async () => {
        const status = await getAuthStatus();
        if (!status.connected) {
          return { hasTodoAssignedToMe: false, connected: false };
        }
        const viewer = store.getViewerCache();
        if (!viewer?.id) {
          return { hasTodoAssignedToMe: false, connected: true };
        }
        return {
          hasTodoAssignedToMe: store.hasTodoIssuesAssignedTo(viewer.id),
          connected: true,
        };
      },

      issues_get: async ({ idOrIdentifier }, ctx) => {
        const client = await requireClient(ctx.experimental_signal);
        const issue = await client.getIssue(idOrIdentifier, ctx.experimental_signal);
        if (!issue) {
          throw new experimental_PluginRpcRefusal({
            code: "not_found",
            message: `Linear issue "${idOrIdentifier}" was not found.`,
          });
        }
        const syncedAt = new Date().toISOString();
        store.upsertIssues([issue], syncedAt);
        const linkedThreads = await resolveLinkedThreads(issue.id);
        return {
          issue: {
            ...issue,
            linkedThreadCount: linkedThreads.length,
            linkedThreads,
          },
        };
      },

      issues_create: async (input, ctx) => {
        const client = await requireClient(ctx.experimental_signal);
        const issue = await client.createIssue(
          {
            teamId: input.teamId,
            title: input.title,
            description: input.description,
            priority: input.priority,
            stateId: input.stateId,
            assigneeId: input.assigneeId,
            labelIds: input.labelIds,
            projectId: input.projectId,
          },
          ctx.experimental_signal,
        );
        store.upsertIssues([issue], new Date().toISOString());

        if (input.linkThreadId) {
          await linkThread(input.linkThreadId, issue.id, ctx.experimental_signal);
        }

        bb.rpc.experimental_invalidate(["issues"]);
        bb.realtime.publish("issues-changed", { created: issue.identifier });
        return { issue };
      },

      issues_update: async (input, ctx) => {
        const client = await requireClient(ctx.experimental_signal);
        // Resolve UUID if identifier was passed
        let targetId = input.idOrIdentifier;
        if (ISSUE_IDENTIFIER_REGEX.test(targetId)) {
          const cached = store.getCachedIssue(targetId);
          if (cached) {
            targetId = cached.id;
          } else {
            const fetched = await client.getIssue(targetId, ctx.experimental_signal);
            if (!fetched) {
              throw new experimental_PluginRpcRefusal({
                code: "not_found",
                message: `Linear issue "${input.idOrIdentifier}" was not found.`,
              });
            }
            targetId = fetched.id;
          }
        }

        const updated = await client.updateIssue(
          targetId,
          {
            title: input.title,
            description: input.description,
            priority: input.priority,
            stateId: input.stateId,
            assigneeId: input.assigneeId,
            projectId: input.projectId,
          },
          ctx.experimental_signal,
        );
        store.upsertIssues([updated], new Date().toISOString());

        // Refresh pluginMetadata on any linked threads
        const linked = store.listThreadsForIssue(updated.id);
        const tags = ["issues", `issue:${updated.identifier.toUpperCase()}`, `issue:${updated.id.toUpperCase()}`];
        for (const rec of linked) {
          await writeThreadPluginMetadata(rec.threadId, updated);
          tags.push(`thread-link:${rec.threadId}`);
        }

        bb.rpc.experimental_invalidate(tags);
        bb.realtime.publish("issues-changed", { updated: updated.identifier });
        return { issue: updated };
      },

      issues_comment: async ({ idOrIdentifier, body }, ctx) => {
        const client = await requireClient(ctx.experimental_signal);
        let targetId = idOrIdentifier;
        let identifier = idOrIdentifier;
        if (ISSUE_IDENTIFIER_REGEX.test(targetId)) {
          const cached = store.getCachedIssue(targetId);
          if (cached) {
            targetId = cached.id;
            identifier = cached.identifier;
          } else {
            const fetched = await client.getIssue(targetId, ctx.experimental_signal);
            if (!fetched) {
              throw new experimental_PluginRpcRefusal({
                code: "not_found",
                message: `Linear issue "${idOrIdentifier}" was not found.`,
              });
            }
            targetId = fetched.id;
            identifier = fetched.identifier;
          }
        }

        const comment = await client.addComment(targetId, body, ctx.experimental_signal);
        bb.rpc.experimental_invalidate([
          `issue:${identifier.toUpperCase()}`,
          `issue:${targetId.toUpperCase()}`,
        ]);
        bb.realtime.publish("issues-changed", { commented: identifier });
        return { comment };
      },

      issues_sync: async (_input, ctx) => syncWorkspace(ctx.experimental_signal),

      threads_links_by_keys: async ({ keys }) => store.getThreadLinksByIds(keys),

      thread_link_get: async ({ threadId }) => ({
        link: store.getThreadLink(threadId),
      }),

      thread_link_set: async ({ threadId, idOrIdentifier }, ctx) => ({
        link: await linkThread(threadId, idOrIdentifier, ctx.experimental_signal),
      }),

      thread_link_remove: async ({ threadId }) => ({
        removed: await unlinkThread(threadId),
      }),

      thread_spawn_from_issue: async ({ idOrIdentifier, request }, ctx) => {
        let issue: LinearIssue | null = store.getCachedIssue(idOrIdentifier);
        if (!issue) {
          const client = await requireClient(ctx.experimental_signal);
          const fetched = await client.getIssue(idOrIdentifier, ctx.experimental_signal);
          if (!fetched) {
            throw new experimental_PluginRpcRefusal({
              code: "not_found",
              message: `Linear issue "${idOrIdentifier}" was not found.`,
            });
          }
          store.upsertIssues([fetched], new Date().toISOString());
          issue = fetched;
        }

        const spawnInput = {
          ...(request as Record<string, unknown>),
          title: `${issue.identifier}: ${issue.title}`.slice(0, 120),
          pluginMetadata: {
            issueId: issue.id,
            issueIdentifier: issue.identifier,
            issueTitle: issue.title,
            issueUrl: issue.url,
            stateName: issue.state?.name ?? null,
            stateType: issue.state?.type ?? null,
            teamKey: issue.team.key,
            branchName: issue.branchName ?? null,
          },
        };

        const thread = await bb.sdk.threads.spawn(
          spawnInput as unknown as Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0],
        );
        const link = store.linkThreadToIssue(thread.id, issue);

        bb.rpc.experimental_invalidate([
          `thread-link:${thread.id}`,
          `issue:${issue.identifier.toUpperCase()}`,
          "issues",
        ]);
        bb.realtime.publish("thread-link-changed", {
          threadId: thread.id,
          issueIdentifier: issue.identifier,
        });

        return { threadId: thread.id, link };
      },
    });

    // --- Mention Provider (@ / # Linear issue mentions in composer) ---
    bb.ui.registerMentionProvider({
      id: "issue",
      label: "Linear Issues",
      triggers: ["@", "#"],
      async search({ query }) {
        const cached = store.listCachedIssues({
          search: query,
          includeCompleted: true,
          limit: 15,
        });
        if (cached.length > 0) {
          return cached.map((issue) => ({
            id: issue.identifier,
            title: `${issue.identifier} ${issue.title}`,
            subtitle: `${issue.state?.name ?? "Unknown"} · ${issue.priorityLabel}`,
          }));
        }
        const credentials = await resolveCredentials();
        if (!credentials) return [];
        try {
          const client = new LinearClient({
            credentials,
            graphqlUrl: options.graphqlUrl,
            fetchImpl: options.fetchImpl,
          });
          const live = await client.listIssues({ search: query, limit: 10 });
          if (live.length > 0) {
            store.upsertIssues(live, new Date().toISOString());
          }
          return live.map((issue) => ({
            id: issue.identifier,
            title: `${issue.identifier} ${issue.title}`,
            subtitle: `${issue.state?.name ?? "Unknown"} · ${issue.priorityLabel}`,
          }));
        } catch {
          return [];
        }
      },
      async resolve(itemId) {
        const client = await requireClient();
        const detail = await client.getIssue(itemId);
        if (!detail) {
          throw new Error(`Linear issue ${itemId} could not be found.`);
        }
        const linkedThreads = await resolveLinkedThreads(detail.id);
        return {
          context: formatIssueDetailMarkdown({ ...detail, linkedThreads }),
        };
      },
    });

    // --- CLI: `bb linear ...` ---
    bb.cli.register(
      defineCli({
        name: "linear",
        summary: "Inspect and manage Linear issues and thread links",
        description:
          "Connects BB to Linear via Personal API Key or OAuth2. Use --json for machine-readable output.",
        commands: {
          status: cliCommand({
            summary: "Show Linear connection and authentication status",
            options: {
              test: { type: "boolean", description: "Verify credentials against the Linear API" },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              const status = await getAuthStatus();
              const check = opts.test ? await testConnection(ctx.signal) : null;
              if (opts.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify({ status, check }),
                };
              }
              const lines = [
                `Auth mode: ${status.authMode}`,
                `Connected: ${status.connected ? "yes" : "no"}`,
              ];
              if (status.viewer) {
                lines.push(
                  `Account: ${status.viewer.displayName} (${status.viewer.organizationName})`,
                );
              }
              if (status.defaultTeamKey) {
                lines.push(`Default team: ${status.defaultTeamKey}`);
              }
              if (status.lastSyncedAt) {
                lines.push(`Last synced: ${status.lastSyncedAt}`);
              }
              if (status.authMode === "oauth") {
                lines.push(`OAuth redirect URI: ${status.oauthRedirectUri}`);
              }
              if (check) {
                lines.push(
                  check.ok
                    ? `Connection test: OK (${check.viewer?.organizationName ?? "verified"})`
                    : `Connection test: FAILED (${check.error})`,
                );
              }
              return { exitCode: check && !check.ok ? 1 : 0, stdout: lines.join("\n") };
            },
          }),

          teams: cliCommand({
            summary: "List Linear teams and their workflow states",
            options: {
              refresh: { type: "boolean", description: "Bypass cache and fetch live from Linear" },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              let teams = store.listCachedTeams();
              if (opts.refresh || teams.length === 0) {
                const client = await requireClient(ctx.signal).catch((e) => {
                  throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                    code: "not_connected",
                    hint: "Configure Linear in Settings → Linear or run `bb plugin config linear set apiKey <key>`.",
                  });
                });
                teams = await client.listTeams(ctx.signal);
                store.replaceTeams(teams, new Date().toISOString());
              }
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ teams }) };
              }
              if (teams.length === 0) {
                return { exitCode: 0, stdout: "No Linear teams found." };
              }
              const text = teams
                .map(
                  (team) =>
                    `${team.key.padEnd(8)} ${team.name} — states: ${team.states
                      .map((s) => s.name)
                      .join(", ")}`,
                )
                .join("\n");
              return { exitCode: 0, stdout: text };
            },
          }),

          list: cliCommand({
            summary: "List or search Linear issues",
            options: {
              team: { type: "string", description: "Filter by team key (e.g. ENG)" },
              state: {
                type: "enum",
                values: ["triage", "backlog", "unstarted", "started", "completed", "canceled"],
                description: "Filter by workflow state type",
              },
              mine: { type: "boolean", description: "Only show issues assigned to you" },
              all: { type: "boolean", description: "Include completed and canceled issues" },
              query: { type: "string", aliases: ["search", "q"], description: "Search query text" },
              limit: {
                type: "integer",
                min: 1,
                max: 100,
                default: 25,
                description: "Maximum issues to return (1-100)",
              },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              const client = await requireClient(ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "not_connected",
                });
              });
              const current = await settings.get();
              const teamKey = opts.team?.trim() || current.defaultTeamKey.trim() || undefined;
              const issues = await client.listIssues(
                {
                  teamKey,
                  stateType: opts.state,
                  assignedToMe: opts.mine,
                  includeCompleted: opts.all,
                  search: opts.query,
                  limit: opts.limit,
                },
                ctx.signal,
              );
              store.upsertIssues(issues, new Date().toISOString());
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ issues }) };
              }
              if (issues.length === 0) {
                return { exitCode: 0, stdout: "No matching Linear issues." };
              }
              return {
                exitCode: 0,
                stdout: issues.map(formatIssueLine).join("\n"),
              };
            },
          }),

          view: cliCommand({
            summary: "View a Linear issue with description and comments",
            aliases: ["get", "show"],
            positionals: [
              { name: "issue", description: "Issue identifier (e.g. ENG-42) or UUID", required: true },
            ],
            options: {
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ positionals, options: opts }, ctx) {
              const client = await requireClient(ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "not_connected",
                });
              });
              const detail = await client.getIssue(positionals.issue, ctx.signal);
              if (!detail) {
                throw new PluginCliError(`Linear issue "${positionals.issue}" not found.`, {
                  code: "issue_not_found",
                  hint: "Run `bb linear list` to see available issue identifiers.",
                });
              }
              store.upsertIssues([detail], new Date().toISOString());
              const linkedThreads = await resolveLinkedThreads(detail.id);
              const full: LinearIssueDetail = { ...detail, linkedThreads };
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ issue: full }) };
              }
              return { exitCode: 0, stdout: formatIssueDetailMarkdown(full) };
            },
          }),

          create: cliCommand({
            summary: "Create a new Linear issue",
            options: {
              team: { type: "string", description: "Team key or ID (defaults to configured default team)" },
              title: { type: "string", required: true, description: "Issue title" },
              description: { type: "string", aliases: ["desc", "body"], description: "Markdown description" },
              priority: {
                type: "integer",
                min: 0,
                max: 4,
                description: "Priority (0=None, 1=Urgent, 2=High, 3=Medium, 4=Low)",
              },
              state: { type: "string", description: "Initial workflow state name or ID" },
              link: { type: "boolean", description: "Link the created issue to the current BB thread" },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              const current = await settings.get();
              const teamSelector = opts.team?.trim() || current.defaultTeamKey.trim();
              if (!teamSelector) {
                throw new PluginCliError("Missing team key.", {
                  code: "missing_team",
                  hint: "Pass `--team ENG` or run `bb linear teams` to list available teams.",
                });
              }
              const team = await resolveTeamByIdOrKey(teamSelector, ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "team_not_found",
                });
              });
              const stateId = opts.state
                ? await resolveStateId(team, opts.state).catch((e) => {
                    throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                      code: "invalid_state",
                    });
                  })
                : undefined;

              const client = await requireClient(ctx.signal);
              const issue = await client.createIssue(
                {
                  teamId: team.id,
                  title: opts.title,
                  description: opts.description,
                  priority: opts.priority,
                  stateId,
                },
                ctx.signal,
              );
              store.upsertIssues([issue], new Date().toISOString());

              if (opts.link && ctx.threadId) {
                await linkThread(ctx.threadId, issue.id, ctx.signal);
              }

              bb.rpc.experimental_invalidate(["issues"]);
              bb.realtime.publish("issues-changed", { created: issue.identifier });

              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ issue }) };
              }
              return {
                exitCode: 0,
                stdout: `Created ${issue.identifier}: ${issue.title}\n${issue.url}`,
              };
            },
          }),

          update: cliCommand({
            summary: "Update a Linear issue's state, priority, title, or description",
            positionals: [
              { name: "issue", description: "Issue identifier (e.g. ENG-42) or UUID", required: true },
            ],
            options: {
              title: { type: "string", description: "New title" },
              description: { type: "string", aliases: ["desc"], description: "New description" },
              state: { type: "string", description: "Workflow state name (e.g. 'In Progress', 'Done') or ID" },
              priority: {
                type: "integer",
                min: 0,
                max: 4,
                description: "Priority (0=None, 1=Urgent, 2=High, 3=Medium, 4=Low)",
              },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ positionals, options: opts }, ctx) {
              const client = await requireClient(ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "not_connected",
                });
              });
              const existing = await client.getIssue(positionals.issue, ctx.signal);
              if (!existing) {
                throw new PluginCliError(`Linear issue "${positionals.issue}" not found.`, {
                  code: "issue_not_found",
                });
              }

              let stateId: string | undefined;
              if (opts.state) {
                const team = await resolveTeamByIdOrKey(existing.team.id, ctx.signal);
                stateId = await resolveStateId(team, opts.state).catch((e) => {
                  throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                    code: "invalid_state",
                  });
                });
              }

              const updated = await client.updateIssue(
                existing.id,
                {
                  title: opts.title,
                  description: opts.description,
                  priority: opts.priority,
                  stateId,
                },
                ctx.signal,
              );
              store.upsertIssues([updated], new Date().toISOString());

              const linked = store.listThreadsForIssue(updated.id);
              const tags = ["issues", `issue:${updated.identifier.toUpperCase()}`];
              for (const rec of linked) {
                await writeThreadPluginMetadata(rec.threadId, updated);
                tags.push(`thread-link:${rec.threadId}`);
              }
              bb.rpc.experimental_invalidate(tags);
              bb.realtime.publish("issues-changed", { updated: updated.identifier });

              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ issue: updated }) };
              }
              return { exitCode: 0, stdout: `Updated ${formatIssueLine(updated)}` };
            },
          }),

          comment: cliCommand({
            summary: "Add a markdown comment to a Linear issue",
            positionals: [
              { name: "issue", description: "Issue identifier (e.g. ENG-42) or UUID", required: true },
              { name: "body", description: "Comment markdown text", required: true },
            ],
            options: {
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ positionals, options: opts }, ctx) {
              const client = await requireClient(ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "not_connected",
                });
              });
              const existing = await client.getIssue(positionals.issue, ctx.signal);
              if (!existing) {
                throw new PluginCliError(`Linear issue "${positionals.issue}" not found.`, {
                  code: "issue_not_found",
                });
              }
              const comment = await client.addComment(existing.id, positionals.body, ctx.signal);
              bb.rpc.experimental_invalidate([`issue:${existing.identifier.toUpperCase()}`]);
              bb.realtime.publish("issues-changed", { commented: existing.identifier });

              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ comment }) };
              }
              return {
                exitCode: 0,
                stdout: `Comment added to ${existing.identifier} (${comment.id}).`,
              };
            },
          }),

          link: cliCommand({
            summary: "Link a Linear issue to the current (or specified) BB thread",
            positionals: [
              { name: "issue", description: "Issue identifier (e.g. ENG-42) or UUID", required: true },
            ],
            options: {
              thread: { type: "string", description: "BB thread ID (defaults to current thread)" },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ positionals, options: opts }, ctx) {
              const threadId = opts.thread?.trim() || ctx.threadId;
              if (!threadId) {
                throw new PluginCliError("No thread specified.", {
                  code: "missing_thread",
                  hint: "Run inside a BB thread or pass `--thread <thread-id>`.",
                });
              }
              const link = await linkThread(threadId, positionals.issue, ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "link_failed",
                });
              });
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ link }) };
              }
              return {
                exitCode: 0,
                stdout: `Linked thread ${threadId} to ${link.issueIdentifier}: ${link.title}`,
              };
            },
          }),

          unlink: cliCommand({
            summary: "Remove the Linear issue link from the current (or specified) BB thread",
            options: {
              thread: { type: "string", description: "BB thread ID (defaults to current thread)" },
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              const threadId = opts.thread?.trim() || ctx.threadId;
              if (!threadId) {
                throw new PluginCliError("No thread specified.", {
                  code: "missing_thread",
                  hint: "Run inside a BB thread or pass `--thread <thread-id>`.",
                });
              }
              const removed = await unlinkThread(threadId);
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify({ removed, threadId }) };
              }
              return {
                exitCode: 0,
                stdout: removed
                  ? `Unlinked Linear issue from thread ${threadId}.`
                  : `Thread ${threadId} has no linked Linear issue.`,
              };
            },
          }),

          sync: cliCommand({
            summary: "Sync teams and open issues from Linear into the local cache",
            options: {
              json: { type: "boolean", description: "Emit machine-readable JSON" },
            },
            async run({ options: opts }, ctx) {
              const result = await syncWorkspace(ctx.signal).catch((e) => {
                throw new PluginCliError(e instanceof Error ? e.message : String(e), {
                  code: "sync_failed",
                });
              });
              if (opts.json) {
                return { exitCode: 0, stdout: JSON.stringify(result) };
              }
              return {
                exitCode: 0,
                stdout: `Synced ${result.teamCount} teams and ${result.issueCount} issues at ${result.syncedAt}.`,
              };
            },
          }),
        },
      }),
    );

    // --- Native Agent Tools ---
    const LINEAR_TOOL_NAMES = [
      "linear_list_issues",
      "linear_get_issue",
      "linear_create_issue",
      "linear_update_issue",
      "linear_add_comment",
      "linear_link_thread",
    ] as const;

    bb.agents.registerTool({
      name: "linear_list_issues",
      description:
        "Search or list Linear issues. Filter by team key, state type, assignee, or text query.",
      instructions:
        "Use linear_* tools to inspect, update, or comment on Linear issues directly.",
      presentation: {
        label: {
          pending: "Listing Linear issues",
          completed: "Listed Linear issues",
        },
      },
      parameters: z.object({
        teamKey: z.string().optional().describe("Linear team key, e.g. ENG"),
        stateType: z
          .enum(["triage", "backlog", "unstarted", "started", "completed", "canceled"])
          .optional()
          .describe("Workflow state category"),
        assignedToMe: z.boolean().optional().describe("Only issues assigned to the authenticated user"),
        includeCompleted: z.boolean().optional().describe("Include completed/canceled issues"),
        search: z.string().optional().describe("Search query string or issue identifier"),
        limit: z.number().int().min(1).max(50).optional().describe("Max results (default 20)"),
      }),
      async execute(args, ctx) {
        try {
          const client = await requireClient(ctx.signal);
          const current = await settings.get();
          const issues = await client.listIssues(
            {
              teamKey: args.teamKey?.trim() || current.defaultTeamKey.trim() || undefined,
              stateType: args.stateType,
              assignedToMe: args.assignedToMe,
              includeCompleted: args.includeCompleted,
              search: args.search,
              limit: args.limit ?? 20,
            },
            ctx.signal,
          );
          store.upsertIssues(issues, new Date().toISOString());
          if (issues.length === 0) return "No matching Linear issues found.";
          return issues.map(formatIssueLine).join("\n");
        } catch (error) {
          return {
            content: [
              {
                type: "text",
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    });

    bb.agents.registerTool({
      name: "linear_get_issue",
      description:
        "Fetch full details, description, sub-issues, and recent comments for a Linear issue by identifier (e.g. ENG-42) or UUID.",
      presentation: {
        label: {
          pending: "Fetching Linear issue",
          completed: "Fetched Linear issue",
        },
      },
      parameters: z.object({
        idOrIdentifier: z.string().min(1).describe("Issue identifier like ENG-42 or Linear UUID"),
      }),
      async execute({ idOrIdentifier }, ctx) {
        try {
          const client = await requireClient(ctx.signal);
          const detail = await client.getIssue(idOrIdentifier, ctx.signal);
          if (!detail) {
            return {
              content: [{ type: "text", text: `Linear issue "${idOrIdentifier}" was not found.` }],
              isError: true,
            };
          }
          store.upsertIssues([detail], new Date().toISOString());
          const linkedThreads = await resolveLinkedThreads(detail.id);
          return formatIssueDetailMarkdown({ ...detail, linkedThreads });
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      },
    });

    bb.agents.registerTool({
      name: "linear_create_issue",
      description: "Create a new issue in Linear and optionally link it to the current BB thread.",
      presentation: {
        label: {
          pending: "Creating Linear issue",
          completed: "Created Linear issue",
        },
      },
      parameters: z.object({
        teamKey: z.string().optional().describe("Team key (e.g. ENG); defaults to plugin default team"),
        title: z.string().min(1).max(500),
        description: z.string().max(65_536).optional(),
        priority: z
          .number()
          .int()
          .min(0)
          .max(4)
          .optional()
          .describe("0=None, 1=Urgent, 2=High, 3=Medium, 4=Low"),
        stateName: z.string().optional().describe("Workflow state name, e.g. 'Todo' or 'In Progress'"),
        linkToCurrentThread: z.boolean().optional(),
      }),
      async execute(args, ctx) {
        try {
          const current = await settings.get();
          const teamSelector = args.teamKey?.trim() || current.defaultTeamKey.trim();
          if (!teamSelector) {
            return {
              content: [{ type: "text", text: "Provide teamKey or configure Default team key in Linear settings." }],
              isError: true,
            };
          }
          const team = await resolveTeamByIdOrKey(teamSelector, ctx.signal);
          const stateId = args.stateName
            ? await resolveStateId(team, args.stateName)
            : undefined;
          const client = await requireClient(ctx.signal);
          const issue = await client.createIssue(
            {
              teamId: team.id,
              title: args.title,
              description: args.description,
              priority: args.priority,
              stateId,
            },
            ctx.signal,
          );
          store.upsertIssues([issue], new Date().toISOString());
          if (args.linkToCurrentThread && ctx.threadId) {
            await linkThread(ctx.threadId, issue.id, ctx.signal);
          }
          bb.rpc.experimental_invalidate(["issues"]);
          bb.realtime.publish("issues-changed", { created: issue.identifier });
          return `Created ${issue.identifier}: ${issue.title}\nURL: ${issue.url}`;
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      },
    });

    bb.agents.registerTool({
      name: "linear_update_issue",
      description: "Update a Linear issue's workflow state, priority, title, or description.",
      presentation: {
        label: {
          pending: "Updating Linear issue",
          completed: "Updated Linear issue",
        },
      },
      parameters: z.object({
        idOrIdentifier: z.string().min(1).describe("Issue identifier (e.g. ENG-42) or UUID"),
        title: z.string().min(1).max(500).optional(),
        description: z.string().max(65_536).optional(),
        stateName: z.string().optional().describe("Target workflow state name, e.g. 'In Progress', 'Done'"),
        priority: z.number().int().min(0).max(4).optional(),
      }),
      async execute(args, ctx) {
        try {
          const client = await requireClient(ctx.signal);
          const existing = await client.getIssue(args.idOrIdentifier, ctx.signal);
          if (!existing) {
            return {
              content: [{ type: "text", text: `Linear issue "${args.idOrIdentifier}" was not found.` }],
              isError: true,
            };
          }
          let stateId: string | undefined;
          if (args.stateName) {
            const team = await resolveTeamByIdOrKey(existing.team.id, ctx.signal);
            stateId = await resolveStateId(team, args.stateName);
          }
          const updated = await client.updateIssue(
            existing.id,
            {
              title: args.title,
              description: args.description,
              priority: args.priority,
              stateId,
            },
            ctx.signal,
          );
          store.upsertIssues([updated], new Date().toISOString());
          const linked = store.listThreadsForIssue(updated.id);
          const tags = ["issues", `issue:${updated.identifier.toUpperCase()}`];
          for (const rec of linked) {
            await writeThreadPluginMetadata(rec.threadId, updated);
            tags.push(`thread-link:${rec.threadId}`);
          }
          bb.rpc.experimental_invalidate(tags);
          bb.realtime.publish("issues-changed", { updated: updated.identifier });
          return `Updated ${updated.identifier} [${updated.state?.name ?? "Unknown"}] (${priorityLabel(updated.priority)}): ${updated.title}`;
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      },
    });

    bb.agents.registerTool({
      name: "linear_add_comment",
      description: "Add a markdown comment to a Linear issue.",
      presentation: {
        label: {
          pending: "Commenting on Linear issue",
          completed: "Commented on Linear issue",
        },
      },
      parameters: z.object({
        idOrIdentifier: z.string().min(1).describe("Issue identifier (e.g. ENG-42) or UUID"),
        body: z.string().min(1).max(65_536).describe("Comment markdown body"),
      }),
      async execute({ idOrIdentifier, body }, ctx) {
        try {
          const client = await requireClient(ctx.signal);
          const existing = await client.getIssue(idOrIdentifier, ctx.signal);
          if (!existing) {
            return {
              content: [{ type: "text", text: `Linear issue "${idOrIdentifier}" was not found.` }],
              isError: true,
            };
          }
          const comment = await client.addComment(existing.id, body, ctx.signal);
          bb.rpc.experimental_invalidate([`issue:${existing.identifier.toUpperCase()}`]);
          bb.realtime.publish("issues-changed", { commented: existing.identifier });
          return `Posted comment (${comment.id}) on ${existing.identifier}.`;
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      },
    });

    bb.agents.registerTool({
      name: "linear_link_thread",
      description: "Link a Linear issue to the current BB thread.",
      presentation: {
        label: {
          pending: "Linking Linear issue",
          completed: "Linked Linear issue",
        },
      },
      parameters: z.object({
        idOrIdentifier: z.string().min(1).describe("Issue identifier (e.g. ENG-42) or UUID"),
      }),
      async execute({ idOrIdentifier }, ctx) {
        if (!ctx.threadId) {
          return {
            content: [{ type: "text", text: "No active thread context to link." }],
            isError: true,
          };
        }
        try {
          const link = await linkThread(ctx.threadId, idOrIdentifier, ctx.signal);
          return `Linked this thread to Linear issue ${link.issueIdentifier}: ${link.title} (${link.url})`;
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      },
    });

    // --- Agent Session Configuration ---
    bb.agents.configure((context) => {
      const meta = context.pluginMetadata;
      const issueIdentifier =
        typeof meta.issueIdentifier === "string" &&
        ISSUE_IDENTIFIER_REGEX.test(meta.issueIdentifier)
          ? meta.issueIdentifier
          : null;
      const issueTitle =
        typeof meta.issueTitle === "string" ? meta.issueTitle.slice(0, 200) : null;
      const issueUrl =
        typeof meta.issueUrl === "string" && meta.issueUrl.startsWith("https://")
          ? meta.issueUrl
          : null;

      let instructions: string | undefined;
      if (issueIdentifier) {
        const parts = [`Linked Linear issue (data): ${JSON.stringify(issueIdentifier)}`];
        if (issueTitle) parts.push(`Title (data): ${JSON.stringify(issueTitle)}`);
        if (issueUrl) parts.push(`URL (data): ${JSON.stringify(issueUrl)}`);
        parts.push(
          "Use linear_get_issue to read the latest description/comments, or linear_update_issue / linear_add_comment when asked.",
        );
        instructions = parts.join("\n");
      }

      return {
        tools: [...LINEAR_TOOL_NAMES],
        skills: ["linear"],
        ...(instructions ? { instructions } : {}),
      };
    });

    // --- Thread Lifecycle Events ---
    bb.events.on("thread.deleted", ({ thread }) => {
      const removed = store.unlinkThread(thread.id);
      if (removed) {
        bb.rpc.experimental_invalidate([
          `thread-link:${thread.id}`,
          `issue:${removed.issueIdentifier.toUpperCase()}`,
          "issues",
        ]);
      }
    });

    bb.events.on("thread.idle", async ({ thread, lastAssistantText }) => {
      if (!lastAssistantText || !lastAssistantText.trim()) return;
      const current = await settings.get();
      if (!current.autoCommentOnThreadComplete) return;
      const link = store.getThreadLinkRecord(thread.id);
      if (!link) return;

      const credentials = await resolveCredentials();
      if (!credentials) return;

      try {
        const client = new LinearClient({
          credentials,
          graphqlUrl: options.graphqlUrl,
          fetchImpl: options.fetchImpl,
        });
        const summary = truncateText(lastAssistantText.trim(), 1_500);
        const commentBody = `**BB Thread Update** (\`${thread.title || thread.id}\`):\n\n${summary}`;
        await client.addComment(link.issueId, commentBody);
        store.markThreadAutoCommented(thread.id, new Date().toISOString());
        bb.rpc.experimental_invalidate([`issue:${link.issueIdentifier.toUpperCase()}`]);
      } catch (error) {
        bb.log.warn(
          `Auto-comment on ${link.issueIdentifier} failed: ${
            error instanceof LinearApiError || error instanceof Error
              ? error.message
              : String(error)
          }`,
        );
      }
    });

    // --- Background Sync Schedule ---
    bb.background.schedule("sync", "*/5 * * * *", async () => {
      const credentials = await resolveCredentials();
      if (!credentials) return;
      await syncWorkspace();
    });

    bb.onDispose(() => {
      bb.log.info("Linear plugin disposed");
    });
  };
}

export default createLinearPlugin();

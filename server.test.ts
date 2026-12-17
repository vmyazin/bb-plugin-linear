import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { createLinearPlugin } from "./server";

const packageRoot = fileURLToPath(new URL(".", import.meta.url));

const SAMPLE_VIEWER = {
  id: "usr_1",
  name: "Jane Doe",
  displayName: "Jane",
  email: "jane@acme.test",
};

const SAMPLE_ORG = {
  id: "org_1",
  name: "Acme Corp",
  urlKey: "acme",
};

const SAMPLE_TEAM = {
  id: "team_eng",
  key: "ENG",
  name: "Engineering",
  states: {
    nodes: [
      { id: "st_todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
      { id: "st_prog", name: "In Progress", type: "started", color: "#f2c94c", position: 2 },
      { id: "st_done", name: "Done", type: "completed", color: "#5e6ad2", position: 3 },
    ],
  },
  labels: {
    nodes: [{ id: "lbl_bug", name: "Bug", color: "#eb5757" }],
  },
  projects: {
    nodes: [{ id: "prj_1", name: "Core Platform", state: "started", color: "#4ea7fc" }],
  },
};

function makeRawIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "iss_42",
    identifier: "ENG-42",
    title: "Fix OAuth token refresh race",
    description: "Refreshing concurrently fails intermittently.",
    priority: 2,
    priorityLabel: "High",
    url: "https://linear.app/acme/issue/ENG-42/fix-oauth-token-refresh-race",
    branchName: "jane/eng-42-fix-oauth-token-refresh-race",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    state: { id: "st_prog", name: "In Progress", type: "started", color: "#f2c94c", position: 2 },
    team: { id: "team_eng", key: "ENG", name: "Engineering" },
    assignee: {
      id: "usr_1",
      name: "Jane Doe",
      displayName: "Jane",
      email: "jane@acme.test",
      avatarUrl: null,
    },
    labels: { nodes: [{ id: "lbl_bug", name: "Bug", color: "#eb5757" }] },
    project: { id: "prj_1", name: "Core Platform", state: "started", color: "#4ea7fc" },
    comments: {
      nodes: [
        {
          id: "cmt_1",
          body: "Reproduced locally.",
          createdAt: "2026-12-02T11:00:00.000Z",
          updatedAt: "2026-12-02T11:00:00.000Z",
          user: {
            id: "usr_1",
            name: "Jane Doe",
            displayName: "Jane",
            email: "jane@acme.test",
            avatarUrl: null,
          },
        },
      ],
    },
    parent: null,
    children: { nodes: [] },
    ...overrides,
  };
}

function createMockFetch(options: { initialIssues?: Array<ReturnType<typeof makeRawIssue>> } = {}) {
  const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const comments: Array<{ id: string; issueId: string; body: string }> = [];
  let currentIssue = makeRawIssue();
  let listedIssues: Array<ReturnType<typeof makeRawIssue>> | null = options.initialIssues ?? null;

  const setListedIssues = (issues: Array<ReturnType<typeof makeRawIssue>>) => {
    listedIssues = issues;
  };

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers: Record<string, string> = {};
    if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
      for (const [k, v] of Object.entries(init.headers)) {
        headers[k.toLowerCase()] = String(v);
      }
    }
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, headers, body });

    if (url.includes("/oauth/token")) {
      return new Response(
        JSON.stringify({
          access_token: "lin_oauth_access_123",
          refresh_token: "lin_oauth_refresh_456",
          expires_in: 3600,
          scope: "read,write",
          token_type: "Bearer",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    const parsed = JSON.parse(body) as { query: string; variables?: Record<string, unknown> };
    const q = parsed.query;

    if (q.includes("query Viewer")) {
      return new Response(
        JSON.stringify({ data: { viewer: SAMPLE_VIEWER, organization: SAMPLE_ORG } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("query ListTeams")) {
      return new Response(
        JSON.stringify({
          data: {
            teams: { nodes: [{ id: SAMPLE_TEAM.id, key: SAMPLE_TEAM.key, name: SAMPLE_TEAM.name }] },
            workflowStates: {
              nodes: SAMPLE_TEAM.states.nodes.map((s) => ({ ...s, team: { id: SAMPLE_TEAM.id } })),
            },
            issueLabels: {
              nodes: SAMPLE_TEAM.labels.nodes.map((l) => ({ ...l, team: { id: SAMPLE_TEAM.id } })),
            },
            projects: {
              nodes: SAMPLE_TEAM.projects.nodes.map((p) => ({
                ...p,
                teams: { nodes: [{ id: SAMPLE_TEAM.id }] },
              })),
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("query ListIssues")) {
      const source = listedIssues ?? [currentIssue];
      const filter = (parsed.variables?.filter ?? {}) as {
        state?: { type?: { eq?: string; nin?: string[] } };
        assignee?: { isMe?: { eq?: boolean } };
      };
      const filtered = source.filter((issue) => {
        const stateType = issue.state?.type;
        if (filter.state?.type?.eq && stateType !== filter.state.type.eq) return false;
        if (filter.state?.type?.nin && stateType && filter.state.type.nin.includes(stateType)) {
          return false;
        }
        if (filter.assignee?.isMe?.eq && issue.assignee?.id !== SAMPLE_VIEWER.id) return false;
        return true;
      });
      return new Response(
        JSON.stringify({ data: { issues: { nodes: filtered } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("query SearchIssues")) {
      return new Response(
        JSON.stringify({ data: { searchIssues: { nodes: [currentIssue] } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("query GetIssue")) {
      const requestedId = String(parsed.variables?.id ?? "");
      if (requestedId === "MISSING-99") {
        return new Response(JSON.stringify({ data: { issue: null } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ data: { issue: currentIssue } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (q.includes("mutation CreateIssue")) {
      const inputObj = (parsed.variables?.input ?? {}) as Record<string, unknown>;
      const created = makeRawIssue({
        id: "iss_99",
        identifier: "ENG-99",
        title: String(inputObj.title ?? "New issue"),
        description: inputObj.description ? String(inputObj.description) : null,
        priority: typeof inputObj.priority === "number" ? inputObj.priority : 0,
      });
      return new Response(
        JSON.stringify({ data: { issueCreate: { success: true, issue: created } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("mutation UpdateIssue")) {
      const patch = (parsed.variables?.input ?? {}) as Record<string, unknown>;
      currentIssue = makeRawIssue({
        ...currentIssue,
        ...(patch.title ? { title: patch.title } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.stateId === "st_done"
          ? {
              state: { id: "st_done", name: "Done", type: "completed", color: "#5e6ad2", position: 3 },
            }
          : {}),
      });
      return new Response(
        JSON.stringify({ data: { issueUpdate: { success: true, issue: currentIssue } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (q.includes("mutation CreateComment")) {
      const inputObj = (parsed.variables?.input ?? {}) as { issueId: string; body: string };
      const created = {
        id: `cmt_${comments.length + 2}`,
        body: inputObj.body,
        createdAt: "2026-12-10T12:00:00.000Z",
        updatedAt: "2026-12-10T12:00:00.000Z",
        user: SAMPLE_VIEWER,
      };
      comments.push({ id: created.id, issueId: inputObj.issueId, body: inputObj.body });
      return new Response(
        JSON.stringify({ data: { commentCreate: { success: true, comment: created } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    return new Response("Unhandled mock query", { status: 500 });
  });

  return { fetchImpl, requests, comments, setListedIssues };
}

describe("bb-plugin-linear backend", () => {
  it("reports needsConfiguration when neither API key nor OAuth token is set", async () => {
    const mock = createMockFetch();
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      agentSkillIds: ["linear"],
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    expect(harness.needsConfigurationMessages.length).toBe(1);
    const status = await harness.behavior.callRpc("auth_status", null);
    expect(status).toMatchObject({
      authMode: "api-key",
      connected: false,
      hasApiKey: false,
      hasOAuthToken: false,
    });

    await harness.lifecycle.dispose();
  });

  it("authenticates with Personal API Key (raw Authorization header) and syncs issues", async () => {
    const mock = createMockFetch();
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      agentSkillIds: ["linear"],
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    const saved = await harness.behavior.callRpc("auth_save_api_key", {
      apiKey: "lin_api_secret_123",
    });
    expect(saved).toMatchObject({
      ok: true,
      viewer: { displayName: "Jane", organizationName: "Acme Corp" },
    });

    // Verify Linear personal API key is sent without Bearer prefix
    expect(mock.requests[0]?.headers.authorization).toBe("lin_api_secret_123");

    const syncRes = await harness.behavior.callRpc("issues_sync", null);
    expect(syncRes).toMatchObject({ teamCount: 1, issueCount: 1 });

    const listRes = (await harness.behavior.callRpc("issues_list", {})) as {
      issues: Array<{ identifier: string }>;
      fromCache: boolean;
    };
    expect(listRes.fromCache).toBe(true);
    expect(listRes.issues).toHaveLength(1);
    expect(listRes.issues[0]?.identifier).toBe("ENG-42");

    await harness.lifecycle.dispose();
  });

  it("completes OAuth2 PKCE flow, rejects invalid CSRF state, and sends Bearer token", async () => {
    const mock = createMockFetch();
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      appUrl: "https://bb.example.test",
      agentSkillIds: ["linear"],
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    const cfg = (await harness.behavior.callRpc("auth_save_oauth_config", {
      clientId: "client_abc",
      clientSecret: "secret_xyz",
    })) as { ok: boolean; oauthRedirectUri: string };
    expect(cfg.ok).toBe(true);
    expect(cfg.oauthRedirectUri).toBe(
      "https://bb.example.test/api/v1/plugins/linear/http/oauth/callback",
    );

    const start = (await harness.behavior.callRpc("auth_oauth_start", null)) as {
      authorizeUrl: string;
      redirectUri: string;
    };
    const authUrl = new URL(start.authorizeUrl);
    expect(authUrl.origin).toBe("https://linear.app");
    expect(authUrl.searchParams.get("client_id")).toBe("client_abc");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const state = authUrl.searchParams.get("state");
    expect(state).toBeTruthy();

    // Reject forged state
    const badRes = await harness.behavior.fetchHttp(
      "GET",
      "/oauth/callback?code=abc&state=forged_state",
    );
    expect(badRes.status).toBe(400);

    // Valid callback exchanges token and connects
    const goodRes = await harness.behavior.fetchHttp(
      "GET",
      `/oauth/callback?code=auth_code_1&state=${encodeURIComponent(state!)}`,
    );
    expect(goodRes.status).toBe(200);

    const status = (await harness.behavior.callRpc("auth_status", null)) as {
      authMode: string;
      connected: boolean;
      hasOAuthToken: boolean;
    };
    expect(status).toMatchObject({
      authMode: "oauth",
      connected: true,
      hasOAuthToken: true,
    });

    // Subsequent GraphQL calls use Bearer prefix
    await harness.behavior.callRpc("auth_test", null);
    const lastGraphql = mock.requests.filter((r) => r.url.includes("/graphql")).at(-1);
    expect(lastGraphql?.headers.authorization).toBe("Bearer lin_oauth_access_123");

    // Disconnect clears OAuth token
    await harness.behavior.callRpc("auth_oauth_disconnect", null);
    const afterDisconnect = (await harness.behavior.callRpc("auth_status", null)) as {
      connected: boolean;
      hasOAuthToken: boolean;
    };
    expect(afterDisconnect.connected).toBe(false);
    expect(afterDisconnect.hasOAuthToken).toBe(false);

    await harness.lifecycle.dispose();
  });

  it("links threads, spawns threads from issues, injects agent instructions, and cleans up on delete", async () => {
    const mock = createMockFetch();
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      agentSkillIds: ["linear"],
      settings: { authMode: "api-key", apiKey: "lin_api_test", autoCommentOnThreadComplete: true },
      sdk: {
        threads: {
          list: async () => [makeThreadResponse({ id: "thr_spawned", title: "ENG-42: Fix OAuth token refresh race" })],
          spawn: async () => makeThreadResponse({ id: "thr_spawned" }),
          updatePluginMetadata: async () => ({}),
        },
      },
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    // Spawn thread from issue
    const spawned = (await harness.behavior.callRpc("thread_spawn_from_issue", {
      idOrIdentifier: "ENG-42",
      request: {
        projectId: "proj_1",
        environment: { type: "project-default" },
        prompt: "Fix the race condition",
      },
    })) as { threadId: string; link: { issueIdentifier: string } };

    expect(spawned.threadId).toBe("thr_spawned");
    expect(spawned.link.issueIdentifier).toBe("ENG-42");

    const spawnCalls = harness.inspection.sdk.callsTo("threads.spawn");
    expect(spawnCalls).toHaveLength(1);
    expect((spawnCalls[0]?.[0] as Record<string, unknown>).pluginMetadata).toMatchObject({
      issueIdentifier: "ENG-42",
      teamKey: "ENG",
    });

    // Batched keyed lookup returns the linked thread
    const keyed = (await harness.behavior.callRpc("threads_links_by_keys", {
      keys: ["thr_spawned", "thr_other"],
    })) as Record<string, { issueIdentifier: string } | null>;
    expect(keyed["thr_spawned"]?.issueIdentifier).toBe("ENG-42");
    expect(keyed["thr_other"]).toBeNull();

    // Agent configure injects linked issue context safely
    const agentConfig = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        pluginMetadata: {
          issueIdentifier: "ENG-42",
          issueTitle: "Fix OAuth token refresh race",
          issueUrl: "https://linear.app/acme/issue/ENG-42/fix-oauth-token-refresh-race",
        },
      }),
    );
    expect(agentConfig.tools.map((t) => t.name)).toContain("linear_get_issue");
    expect(agentConfig.skills).toEqual(["linear"]);
    expect(agentConfig.instructions).toContain('"ENG-42"');

    // thread.idle posts an auto-comment when enabled
    await harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr_spawned", title: "ENG-42 work" }),
      lastAssistantText: "Fixed the mutex lock around token refresh.",
    });
    expect(mock.comments).toHaveLength(1);
    expect(mock.comments[0]?.body).toContain("Fixed the mutex lock around token refresh.");

    // thread.deleted cleans up the link
    await harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_spawned" }),
    });
    const afterDelete = (await harness.behavior.callRpc("thread_link_get", {
      threadId: "thr_spawned",
    })) as { link: unknown };
    expect(afterDelete.link).toBeNull();

    await harness.lifecycle.dispose();
  });

  it("supports bb linear CLI commands, native agent tools, and mention provider", async () => {
    const mock = createMockFetch();
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      agentSkillIds: ["linear"],
      settings: { authMode: "api-key", apiKey: "lin_api_test", defaultTeamKey: "ENG" },
      sdk: {
        threads: {
          list: async () => [],
          updatePluginMetadata: async () => ({}),
        },
      },
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    // CLI: list --json
    const cliList = await harness.behavior.runCli(["list", "--json"]);
    expect(cliList.exitCode).toBe(0);
    const parsedList = JSON.parse(cliList.stdout ?? "{}") as { issues: Array<{ identifier: string }> };
    expect(parsedList.issues[0]?.identifier).toBe("ENG-42");

    // CLI: create --title
    const cliCreate = await harness.behavior.runCli([
      "create",
      "--title",
      "Add webhook support",
      "--priority",
      "2",
      "--json",
    ]);
    expect(cliCreate.exitCode).toBe(0);
    expect(JSON.parse(cliCreate.stdout ?? "{}").issue.identifier).toBe("ENG-99");

    // CLI: update --state Done
    const cliUpdate = await harness.behavior.runCli(["update", "ENG-42", "--state", "Done"]);
    expect(cliUpdate.exitCode).toBe(0);
    expect(cliUpdate.stdout).toContain("[Done]");

    // Agent tool: linear_get_issue
    const toolRes = await harness.behavior.callAgentTool("linear_get_issue", {
      idOrIdentifier: "ENG-42",
    });
    expect(String(toolRes)).toContain("# ENG-42:");

    // Agent tool: linear_add_comment
    const commentToolRes = await harness.behavior.callAgentTool("linear_add_comment", {
      idOrIdentifier: "ENG-42",
      body: "Verified in CI.",
    });
    expect(String(commentToolRes)).toContain("ENG-42");

    // Mention provider search + resolve
    expect(harness.registrations.mentionProviders).toHaveLength(1);
    const provider = harness.registrations.mentionProviders[0]!;
    const mentions = await provider.search({
      trigger: "#",
      query: "ENG-42",
      projectId: "proj_1",
      threadId: "thr_1",
    });
    expect(mentions[0]?.id).toBe("ENG-42");

    const resolved = await provider.resolve("ENG-42");
    expect(resolved.context).toContain("ENG-42");

    await harness.lifecycle.dispose();
  });

  it("reports issues_badge true only when there are Todo (unstarted) issues assigned to the viewer", async () => {
    const todoForOther = makeRawIssue({
      id: "iss_other_todo",
      identifier: "ENG-10",
      state: { id: "st_todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
      assignee: {
        id: "usr_2",
        name: "Alex Smith",
        displayName: "Alex",
        email: "alex@acme.test",
        avatarUrl: null,
      },
    });
    const unassignedTodo = makeRawIssue({
      id: "iss_unassigned_todo",
      identifier: "ENG-11",
      state: { id: "st_todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
      assignee: null,
    });
    const myInProgress = makeRawIssue({
      id: "iss_my_started",
      identifier: "ENG-12",
      state: { id: "st_prog", name: "In Progress", type: "started", color: "#f2c94c", position: 2 },
    });
    const myTodo = makeRawIssue({
      id: "iss_my_todo",
      identifier: "ENG-13",
      state: { id: "st_todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
    });

    const mock = createMockFetch({
      initialIssues: [todoForOther, unassignedTodo, myInProgress],
    });
    const { bb, harness } = createFakePluginHost({
      pluginId: "linear",
      agentSkillIds: ["linear"],
    });
    await createLinearPlugin({ fetchImpl: mock.fetchImpl })(bb);

    // Disconnected
    expect(await harness.behavior.callRpc("issues_badge", null)).toEqual({
      connected: false,
      hasTodoAssignedToMe: false,
    });

    // Connected, synced, but only other people's Todo / unassigned Todo / my In Progress
    await harness.behavior.callRpc("auth_save_api_key", { apiKey: "lin_api_secret_123" });
    await harness.behavior.callRpc("issues_sync", null);
    expect(await harness.behavior.callRpc("issues_badge", null)).toEqual({
      connected: true,
      hasTodoAssignedToMe: false,
    });

    // Add a Todo issue assigned to the viewer and sync
    mock.setListedIssues([todoForOther, unassignedTodo, myInProgress, myTodo]);
    await harness.behavior.callRpc("issues_sync", null);
    expect(await harness.behavior.callRpc("issues_badge", null)).toEqual({
      connected: true,
      hasTodoAssignedToMe: true,
    });

    // Once that Todo issue is completed in Linear (no longer returned by active/todo sync), badge clears
    mock.setListedIssues([todoForOther, unassignedTodo, myInProgress]);
    await harness.behavior.callRpc("issues_sync", null);
    expect(await harness.behavior.callRpc("issues_badge", null)).toEqual({
      connected: true,
      hasTodoAssignedToMe: false,
    });

    await harness.lifecycle.dispose();
  });

  it("uses only public SDK imports (no private @bb/* dependencies)", () => {
    const scan = experimental_scanPublicSdkOnly(packageRoot, {
      allow: [
        /^vitest($|\/)/,
        /^@testing-library\//,
        /^react($|\/)/,
        /^react-dom($|\/)/,
        /^sonner$/,
        /^clsx$/,
        /^tailwind-merge$/,
        /^class-variance-authority$/,
        /^vaul$/,
        /^@radix-ui\//,
        /^@\//,
      ],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });
});

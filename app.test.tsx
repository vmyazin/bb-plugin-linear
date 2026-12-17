// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { buildIssuePromptSeed } from "./components/linear/issue-detail-view";

const MOCK_DISCONNECTED_AUTH = {
  authMode: "api-key" as const,
  connected: false,
  hasApiKey: false,
  hasOAuthClient: false,
  hasOAuthToken: false,
  oauthRedirectUri: "http://127.0.0.1:38886/api/v1/plugins/linear/http/oauth/callback",
  viewer: null,
  lastSyncedAt: null,
  lastError: null,
  defaultTeamKey: "",
  defaultProject: null,
  autoCommentOnThreadComplete: false,
};

const MOCK_CONNECTED_AUTH = {
  ...MOCK_DISCONNECTED_AUTH,
  connected: true,
  hasApiKey: true,
  viewer: {
    id: "usr_1",
    name: "Jane Doe",
    displayName: "Jane",
    email: "jane@acme.test",
    organizationId: "org_1",
    organizationName: "Acme Corp",
    organizationUrlKey: "acme",
  },
  lastSyncedAt: "2026-12-10T12:00:00.000Z",
};

const MOCK_ISSUES = [
  {
    id: "iss_42",
    identifier: "ENG-42",
    title: "Fix OAuth token refresh race",
    description: "Details here",
    priority: 2,
    priorityLabel: "High",
    url: "https://linear.app/acme/issue/ENG-42/fix-oauth",
    branchName: "jane/eng-42-fix-oauth",
    state: { id: "st_prog", name: "In Progress", type: "started", color: "#f2c94c", position: 2 },
    team: { id: "team_eng", key: "ENG", name: "Engineering" },
    assignee: { id: "usr_1", name: "Jane Doe", displayName: "Jane", email: null, avatarUrl: null },
    labels: [{ id: "lbl_1", name: "Bug", color: "#eb5757" }],
    project: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    linkedThreadCount: 1,
  },
];

describe("bb-plugin-linear frontend", () => {
  it("registers all Linear UI slots cleanly", async () => {
    const app = await loadPluginApp(() => import("./app"));
    expect(app.icons.map((i) => i.name)).toEqual(["linear/logo"]);
    expect(app.navPanels.map((p) => p.id)).toEqual(["issues"]);
    expect(app.navPanels[0]?.icon).toBe("linear/logo");
    expect(app.settingsSections.map((s) => s.id)).toEqual(["connection"]);
    expect(app.threadRowMetadata.map((m) => m.id)).toEqual(["issue"]);
    expect(app.threadContextCardRows.map((r) => r.id)).toEqual(["issue"]);
    expect(app.threadContextSegments.map((s) => s.id)).toEqual(["issue"]);
    expect(app.threadInfoSections.map((s) => s.id)).toEqual(["issue"]);
    expect(app.tabs.map((t) => t.id)).toEqual(["linear-issue"]);
    expect(app.tabs[0]?.icon).toBe("linear/logo");
    expect(app.threadActions.map((a) => a.id)).toEqual(["linear-issue"]);
    expect(app.threadActions[0]?.icon).toBe("linear/logo");
  });

  it("shows a dot-only nav badge without a count only when there are Todo issues assigned to the user", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const useBadge = app.navPanels[0]!.experimental_useBadge!;

    function BadgeProbe() {
      const badge = useBadge();
      return <pre data-testid="badge-json">{JSON.stringify(badge)}</pre>;
    }

    const withTodo = renderSlot(
      { component: BadgeProbe },
      {},
      {
        pluginId: "linear",
        rpc: {
          issues_badge: () => ({ connected: true, hasTodoAssignedToMe: true }),
        },
      },
    );
    const withTodoNode = await withTodo.findByTestId("badge-json");
    await vi.waitFor(() => {
      expect(JSON.parse(withTodoNode.textContent ?? "null")).toEqual({
        label: "Todo issues assigned to you",
      });
    });
    const parsedBadge = JSON.parse(withTodoNode.textContent ?? "null") as Record<string, unknown>;
    expect(parsedBadge.count).toBeUndefined();
    expect(parsedBadge.text).toBeUndefined();
    withTodo.lifecycle.unmount();

    const withoutTodo = renderSlot(
      { component: BadgeProbe },
      {},
      {
        pluginId: "linear",
        rpc: {
          issues_badge: () => ({ connected: true, hasTodoAssignedToMe: false }),
        },
      },
    );
    await vi.waitFor(() => {
      expect(withoutTodo.inspection.rpcCalls.some((c) => c.method === "issues_badge")).toBe(true);
    });
    expect(JSON.parse(withoutTodo.getByTestId("badge-json").textContent ?? "null")).toBeNull();
    withoutTodo.lifecycle.unmount();

    const disconnected = renderSlot(
      { component: BadgeProbe },
      {},
      {
        pluginId: "linear",
        rpc: {
          issues_badge: () => ({ connected: false, hasTodoAssignedToMe: true }),
        },
      },
    );
    await vi.waitFor(() => {
      expect(disconnected.inspection.rpcCalls.some((c) => c.method === "issues_badge")).toBe(true);
    });
    expect(JSON.parse(disconnected.getByTestId("badge-json").textContent ?? "null")).toBeNull();
    disconnected.lifecycle.unmount();
  });

  it("renders dual auth onboarding (Personal API Key and OAuth2) when disconnected", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "" },
      {
        pluginId: "linear",
        rpc: {
          auth_status: () => MOCK_DISCONNECTED_AUTH,
        },
      },
    );

    await slot.findByText("Connect Linear to BB");
    expect(slot.getByText("Personal API Key")).toBeTruthy();
    expect(slot.getByText("OAuth2 App")).toBeTruthy();
    const apiKeyLink = slot.getByRole("link", { name: "Linear Settings → Account → Security & access" });
    expect(apiKeyLink.getAttribute("href")).toBe("https://linear.app/settings/account/security");
    slot.lifecycle.unmount();
  });

  it("renders Linear issue list defaulting to the Todo tab and navigates to issue detail on click", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const listInputs: unknown[] = [];
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "" },
      {
        pluginId: "linear",
        rpc: {
          auth_status: () => MOCK_CONNECTED_AUTH,
          teams_list: () => ({
            teams: [{ id: "team_eng", key: "ENG", name: "Engineering", states: [], labels: [], projects: [] }],
          }),
          issues_list: (input: unknown) => {
            listInputs.push(input);
            return {
              issues: MOCK_ISSUES,
              fromCache: true,
              lastSyncedAt: "2026-12-10T12:00:00.000Z",
            };
          },
        },
      },
    );

    const rowTitle = await slot.findByText("Fix OAuth token refresh race");
    expect(slot.getByText("ENG-42")).toBeTruthy();

    const todoTab = slot.getByRole("tab", { name: "Todo" });
    expect(todoTab.getAttribute("aria-selected")).toBe("true");
    expect(slot.queryByRole("tab", { name: "Active" })).toBeNull();
    expect(listInputs).toContainEqual({ stateType: "unstarted", limit: 50 });

    rowTitle.click();

    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "issues",
      options: { subPath: "ENG-42" },
    });
    slot.lifecycle.unmount();
  });

  it("shows a BB project selector beside the Start BB thread CTA on issue detail", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "ENG-42" },
      {
        pluginId: "linear",
        sidebarThreads: {
          projects: [
            {
              id: "proj_alpha",
              name: "Alpha App",
              isPersonal: false,
              href: "/projects/proj_alpha",
              settingsHref: "/projects/proj_alpha/settings",
            },
            {
              id: "proj_beta",
              name: "Beta API",
              isPersonal: false,
              href: "/projects/proj_beta",
              settingsHref: "/projects/proj_beta/settings",
            },
          ],
        },
        rpc: {
          auth_status: () => ({
            ...MOCK_CONNECTED_AUTH,
            defaultProject: "proj_beta",
          }),
          teams_list: () => ({
            teams: [
              {
                id: "team_eng",
                key: "ENG",
                name: "Engineering",
                states: [
                  {
                    id: "st_prog",
                    name: "In Progress",
                    type: "started",
                    color: "#f2c94c",
                    position: 2,
                  },
                ],
                labels: [],
                projects: [],
              },
            ],
          }),
          issues_get: () => ({
            issue: {
              ...MOCK_ISSUES[0]!,
              comments: [],
              parent: null,
              children: [],
              linkedThreads: [],
            },
          }),
        },
      },
    );

    await slot.findByText("Work on this issue in BB");
    const projectTrigger = slot.getByRole("combobox", { name: "Select BB project" });
    expect(projectTrigger.textContent).toContain("Beta API");
    expect(slot.getByRole("button", { name: "Start BB thread" })).toBeTruthy();
    slot.lifecycle.unmount();
  });

  it("includes issue comments in the pre-seeded Start BB thread prompt", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "ENG-42" },
      {
        pluginId: "linear",
        rpc: {
          auth_status: () => MOCK_CONNECTED_AUTH,
          teams_list: () => ({
            teams: [{ id: "team_eng", key: "ENG", name: "Engineering", states: [], labels: [], projects: [] }],
          }),
          issues_get: () => ({
            issue: {
              ...MOCK_ISSUES[0]!,
              comments: [
                {
                  id: "cmt_1",
                  body: "Reproduced locally on macOS.",
                  createdAt: "2026-12-02T11:00:00.000Z",
                  updatedAt: "2026-12-02T11:00:00.000Z",
                  user: {
                    id: "usr_1",
                    name: "Jane Doe",
                    displayName: "Jane",
                    email: null,
                    avatarUrl: null,
                  },
                },
                {
                  id: "cmt_2",
                  body: "   ",
                  createdAt: "2026-12-02T12:00:00.000Z",
                  updatedAt: "2026-12-02T12:00:00.000Z",
                  user: null,
                },
                {
                  id: "cmt_3",
                  body: "Also happens after sleep/wake.",
                  createdAt: "2026-12-03T15:30:00.000Z",
                  updatedAt: "2026-12-03T15:30:00.000Z",
                  user: null,
                },
              ],
              parent: null,
              children: [],
              linkedThreads: [],
            },
          }),
        },
      },
    );

    const startBtn = await slot.findByRole("button", { name: "Start BB thread" });
    startBtn.click();

    const composerInput = (await slot.findByTestId(
      "bb-new-thread-composer-input",
    )) as HTMLTextAreaElement;
    expect(composerInput.value).toBe(
      [
        "Work on Linear issue ENG-42: Fix OAuth token refresh race",
        "Linear URL: https://linear.app/acme/issue/ENG-42/fix-oauth",
        "Suggested branch: jane/eng-42-fix-oauth",
        "",
        "Issue description:",
        "Details here",
        "",
        "Issue comments:",
        "Jane (2026-12-02T11:00:00.000Z):",
        "Reproduced locally on macOS.",
        "",
        "Unknown (2026-12-03T15:30:00.000Z):",
        "Also happens after sleep/wake.",
      ].join("\n"),
    );
    slot.lifecycle.unmount();
  });

  it("omits comments section when empty and caps comment count and length in buildIssuePromptSeed", () => {
    const withoutComments = buildIssuePromptSeed({
      identifier: "ENG-42",
      title: "Fix OAuth",
      url: "https://linear.app/acme/issue/ENG-42",
      branchName: null,
      description: null,
      comments: [{ body: "   \n  ", createdAt: "2026-12-02T11:00:00.000Z", user: null }],
    });
    expect(withoutComments).not.toContain("Issue comments:");

    const manyComments = Array.from({ length: 25 }, (_, i) => ({
      body: i === 24 ? "x".repeat(2_100) : `Comment #${i + 1}`,
      createdAt: `2026-12-01T00:${String(i).padStart(2, "0")}:00.000Z`,
      user: { displayName: `User ${i + 1}` },
    }));
    const withMany = buildIssuePromptSeed({
      identifier: "ENG-42",
      title: "Fix OAuth",
      url: "https://linear.app/acme/issue/ENG-42",
      branchName: null,
      description: null,
      comments: manyComments,
    });
    expect(withMany).not.toContain("Comment #5");
    expect(withMany).toContain("Comment #6");
    expect(withMany).toContain(`${"x".repeat(2_000)}…`);
    expect(withMany).not.toContain("x".repeat(2_001));
  });
});

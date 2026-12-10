import {
  definePluginApp,
  experimental_THREAD_ACTION_GROUPS,
  experimental_THREAD_INFO_ROW_GROUPS,
  experimental_THREAD_INFO_SECTION_GROUPS,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useThreadContextKind as useThreadContextKind,
  useRealtime,
} from "@get-bb/plugin-sdk/app";
import { AuthSetupPanel } from "@/components/linear/auth-setup";
import {
  LinearNavHeaderContent,
  LinearNavPage,
} from "@/components/linear/linear-nav-page";
import {
  LINEAR_THREAD_TAB,
  LinearThreadContextCardRowSlot,
  LinearThreadContextSegmentSummary,
  LinearThreadInfoSection,
  LinearThreadPanel,
  LinearThreadRowBadge,
  useThreadLinearLinks,
  type ThreadLinksMap,
} from "@/components/linear/thread-surfaces";
import { rpcContract } from "@/lib/contract";

function useLinearNavBadge() {
  const query = useRpcQuery({
    contract: rpcContract,
    method: "issues_badge",
    input: null,
  });

  useRealtime("issues-changed", () => {
    void query.refetch();
  });
  useRealtime("auth-changed", () => {
    void query.refetch();
  });

  const data = query.data;
  if (!data || !data.connected || data.activeCount <= 0) {
    return null;
  }

  return {
    count: data.activeCount,
    label: `${data.activeCount} active Linear ${data.activeCount === 1 ? "issue" : "issues"}`,
  };
}

function LinearSettingsSection() {
  return <AuthSetupPanel compact />;
}

export default definePluginApp((app) => {
  // 1. Primary sidebar destination: Linear Issues browser & detail page
  app.slots.navPanel({
    id: "issues",
    title: "Linear",
    icon: "ListTodo",
    path: "issues",
    component: LinearNavPage,
    headerContent: LinearNavHeaderContent,
    experimental_useBadge: useLinearNavBadge,
  });

  // 2. Settings → Linear interactive connection & auth section (API Key + OAuth2)
  app.slots.settingsSection({
    id: "connection",
    title: "Authentication & Sync",
    description: "Connect with a Linear Personal API Key or OAuth2 app and manage workspace sync.",
    component: LinearSettingsSection,
  });

  // 3. Sidebar thread row metadata badge (batched keyed query)
  app.slots.experimental_threadRowMetadata<ThreadLinksMap>({
    id: "issue",
    order: 20,
    useData: useThreadLinearLinks,
    component: LinearThreadRowBadge,
  });

  // 4. Thread Context Card row (wide panes)
  app.slots.experimental_threadContextCardRow({
    id: "issue",
    group: experimental_THREAD_INFO_ROW_GROUPS.environment,
    order: 50,
    component: LinearThreadContextCardRowSlot,
  });

  // 5. Thread Context banner segment (compact/banner panes only)
  app.slots.experimental_threadContextSegment({
    id: "issue",
    title: "Linear issue",
    group: "2_linear",
    order: 10,
    summary: LinearThreadContextSegmentSummary,
    useVisible: () => useThreadContextKind() === "banner",
  });

  // 6. Thread Info tab section
  app.slots.experimental_threadInfoSection({
    id: "issue",
    group: experimental_THREAD_INFO_SECTION_GROUPS.related,
    order: 20,
    component: LinearThreadInfoSection,
  });

  // 7. Thread right-panel action tab (view/update linked issue or link/create one)
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "action",
    id: "linear-issue",
    title: "Linear Issue",
    icon: "ListTodo",
    component: LinearThreadPanel,
    run: ({ threadId, experimental_panel }) => {
      experimental_panel.openTab({
        tab: LINEAR_THREAD_TAB,
        params: { threadId },
        title: "Linear Issue",
      });
    },
  });

  // 8. Thread menu action: open Linear Issue panel for any thread
  app.slots.experimental_threadAction({
    id: "linear-issue",
    title: "Linear issue",
    icon: "ListTodo",
    group: experimental_THREAD_ACTION_GROUPS.organize,
    order: 40,
    item: ({ thread, navigate, experimental_panel }) => ({
      label: "Linear issue",
      icon: "ListTodo",
      run: () => {
        const opened = experimental_panel.openTab({
          tab: LINEAR_THREAD_TAB,
          params: { threadId: thread.id },
          title: "Linear Issue",
        });
        if (!opened) {
          navigate.toThread(thread.id);
        }
      },
    }),
  });
});

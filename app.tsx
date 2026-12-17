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

const LINEAR_LOGO_ICON = "linear/logo";

function LinearLogoIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-8 -8 116 116"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6684-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z" />
    </svg>
  );
}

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
  if (!data || !data.connected || !data.hasTodoAssignedToMe) {
    return null;
  }

  return {
    label: "Todo issues assigned to you",
  };
}

function LinearSettingsSection() {
  return <AuthSetupPanel compact />;
}

export default definePluginApp((app) => {
  app.experimental_icons.register({
    name: LINEAR_LOGO_ICON,
    component: LinearLogoIcon,
  });

  // 1. Primary sidebar destination: Linear Issues browser & detail page
  app.slots.navPanel({
    id: "issues",
    title: "Linear",
    icon: LINEAR_LOGO_ICON,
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
    icon: LINEAR_LOGO_ICON,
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
    icon: LINEAR_LOGO_ICON,
    group: experimental_THREAD_ACTION_GROUPS.organize,
    order: 40,
    item: ({ thread, navigate, experimental_panel }) => ({
      label: "Linear issue",
      icon: LINEAR_LOGO_ICON,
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

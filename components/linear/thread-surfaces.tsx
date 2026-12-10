import { useEffect, useState } from "react";
import {
  experimental_InfoList as InfoList,
  experimental_InfoListRow as InfoListRow,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  experimental_useAppPanel as useAppPanel,
  experimental_useRpcKeyedQuery as useRpcKeyedQuery,
  experimental_useRpcQuery as useRpcQuery,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadContextSegmentProps,
  type ExperimentalThreadInfoProps,
  type ExperimentalThreadRowMetadataDataInput,
  type ExperimentalThreadRowMetadataProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { rpcContract } from "@/lib/contract";
import type { ThreadLinearLink } from "@/lib/types";
import { CreateIssueDialog } from "./create-issue-dialog";
import { IssueDetailView } from "./issue-detail-view";
import { PriorityBadge, StateIndicator } from "./issue-visuals";

export type ThreadLinksMap = Record<string, ThreadLinearLink | null> | undefined;

export const LINEAR_THREAD_TAB = {
  id: "linear-issue",
  context: { kind: "thread" as const },
  availability: "action" as const,
};

/** Batched keyed RPC read for every sidebar thread row (never per-row fetch). */
export function useThreadLinearLinks({
  threads,
}: ExperimentalThreadRowMetadataDataInput): ThreadLinksMap {
  const keys = threads.map((t) => t.id);
  return useRpcKeyedQuery({
    contract: rpcContract,
    method: "threads_links_by_keys",
    keys,
    enabled: keys.length > 0,
  }).data;
}

/** Compact badge rendered in the sidebar thread row metadata line. */
export function LinearThreadRowBadge({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<ThreadLinksMap>) {
  const link = data?.[thread.id];
  if (!link) return null;

  return (
    <span
      className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
      title={`${link.issueIdentifier}: ${link.title} (${link.stateName ?? "Linear"})`}
    >
      <span
        className="inline-block size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: link.stateColor || "currentColor" }}
      />
      <span>{link.issueIdentifier}</span>
    </span>
  );
}

/** Row rendered inside BB's Thread Context Card when the thread has a linked Linear issue. */
export function LinearThreadContextCardRowSlot({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const panel = useAppPanel();
  const query = useRpcQuery({
    contract: rpcContract,
    method: "thread_link_get",
    input: { threadId },
  });

  const link = query.data?.link;
  if (!link) return null;

  return (
    <ThreadContextCardRow
      leading={
        <StateIndicator
          state={{
            name: link.stateName ?? "Linear",
            type: link.stateType ?? "unstarted",
            color: link.stateColor ?? "#888888",
          }}
        />
      }
      label={`${link.issueIdentifier} · ${link.title}`}
      trailing={link.stateName ?? undefined}
      title={`Open ${link.issueIdentifier} in Linear panel`}
      onClick={() => {
        panel.openTab({
          tab: LINEAR_THREAD_TAB,
          params: { threadId },
          title: link.issueIdentifier,
        });
      }}
    />
  );
}

/** Compact banner segment shown above the composer when context kind is "banner". */
export function LinearThreadContextSegmentSummary({
  threadId,
}: ExperimentalThreadContextSegmentProps) {
  const panel = useAppPanel();
  const query = useRpcQuery({
    contract: rpcContract,
    method: "thread_link_get",
    input: { threadId },
  });

  const link = query.data?.link;
  if (!link) return null;

  return (
    <button
      type="button"
      onClick={() => {
        panel.openTab({
          tab: LINEAR_THREAD_TAB,
          params: { threadId },
          title: link.issueIdentifier,
        });
      }}
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      title={`${link.issueIdentifier}: ${link.title}`}
    >
      <StateIndicator
        state={{
          name: link.stateName ?? "Linear",
          type: link.stateType ?? "unstarted",
          color: link.stateColor ?? "#888888",
        }}
      />
      <span className="shrink-0 font-mono font-medium text-foreground">
        {link.issueIdentifier}
      </span>
      <span className="max-w-44 truncate">{link.title}</span>
    </button>
  );
}

/** Section in the Thread Info tab showing the linked Linear issue. */
export function LinearThreadInfoSection({ threadId }: ExperimentalThreadInfoProps) {
  const panel = useAppPanel();
  const query = useRpcQuery({
    contract: rpcContract,
    method: "thread_link_get",
    input: { threadId },
  });

  const link = query.data?.link;
  if (!link) return null;

  return (
    <InfoSection label="Linear">
      <InfoList
        items={[link]}
        getKey={(item) => item.issueId}
        renderItem={(item) => (
          <InfoListRow
            leading={
              <StateIndicator
                state={{
                  name: item.stateName ?? "Linear",
                  type: item.stateType ?? "unstarted",
                  color: item.stateColor ?? "#888888",
                }}
              />
            }
            leadingLabel={item.stateName ?? "Linear issue"}
            name={`${item.issueIdentifier} ${item.title}`}
            trailing={item.stateName ?? undefined}
            onSelect={() => {
              panel.openTab({
                tab: LINEAR_THREAD_TAB,
                params: { threadId },
                title: item.issueIdentifier,
              });
            }}
          />
        )}
      />
    </InfoSection>
  );
}

/** Thread side-panel tab: displays the linked Linear issue or lets the user link/create one. */
export function LinearThreadPanel({ threadId }: { threadId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();

  const authQuery = useRpcQuery({
    contract: rpcContract,
    method: "auth_status",
    input: null,
  });

  const linkQuery = useRpcQuery({
    contract: rpcContract,
    method: "thread_link_get",
    input: { threadId },
  });

  const teamsQuery = useRpcQuery({
    contract: rpcContract,
    method: "teams_list",
    input: null,
    enabled: authQuery.data?.connected === true && !linkQuery.data?.link,
  });

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useRealtime("thread-link-changed", () => {
    void linkQuery.refetch();
  });

  const connected = authQuery.data?.connected === true;
  const link = linkQuery.data?.link ?? null;

  const issuesQuery = useRpcQuery({
    contract: rpcContract,
    method: "issues_list",
    input: {
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      includeCompleted: false,
      limit: 25,
    },
    enabled: connected && !link,
  });

  const handleLink = async (idOrIdentifier: string) => {
    setLinkingId(idOrIdentifier);
    try {
      const res = await rpc.call("thread_link_set", {
        threadId,
        idOrIdentifier,
      });
      toast.success(`Linked thread to ${res.link.issueIdentifier}`);
      await linkQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLinkingId(null);
    }
  };

  const handleUnlink = async () => {
    try {
      await rpc.call("thread_link_remove", { threadId });
      toast.success("Unlinked Linear issue from thread");
      await linkQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  if (authQuery.isLoading || linkQuery.isLoading) {
    return (
      <div className="space-y-3 p-3">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  if (!connected) {
    return (
      <div className="space-y-3 p-4 text-sm">
        <p className="font-medium text-foreground">Linear is not connected</p>
        <p className="text-xs text-muted-foreground">
          Connect Linear with a Personal API Key or OAuth2 to link issues to this thread.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => navigate.toPluginPanel("issues", { subPath: "" })}
        >
          Open Linear setup
        </Button>
      </div>
    );
  }

  if (link) {
    return (
      <div className="h-full overflow-y-auto">
        <IssueDetailView
          idOrIdentifier={link.issueIdentifier}
          mode="panel"
          onUnlink={handleUnlink}
          onSelectSubIssue={(id) => navigate.toPluginPanel("issues", { subPath: id })}
        />
      </div>
    );
  }

  const issues = issuesQuery.data?.issues ?? [];
  const teams = teamsQuery.data?.teams ?? [];

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Link a Linear issue</h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setCreateOpen(true)}
            disabled={teams.length === 0}
          >
            <Icon name="Plus" className="size-3" />
            New
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Attach a Linear issue so its status stays visible on this thread and the agent gets issue context.
        </p>
      </div>

      <div className="relative">
        <Icon
          name="Search"
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search issues or enter ENG-42…"
          aria-label="Search Linear issues to link"
          className="h-8 pl-8 text-xs"
        />
      </div>

      {issuesQuery.isLoading && issues.length === 0 ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : issues.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No matching issues found.
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {issues.map((issue) => (
            <button
              key={issue.id}
              type="button"
              disabled={linkingId !== null}
              onClick={() => void handleLink(issue.identifier)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-accent/50 disabled:opacity-50"
            >
              <div className="flex min-w-0 items-center gap-2">
                <StateIndicator state={issue.state} />
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {issue.identifier}
                </span>
                <span className="truncate text-xs text-foreground">{issue.title}</span>
              </div>
              <PriorityBadge priority={issue.priority} compact />
            </button>
          ))}
        </div>
      )}

      <CreateIssueDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        teams={teams}
        defaultTeamKey={authQuery.data?.defaultTeamKey}
        linkThreadId={threadId}
        onCreated={() => {
          void linkQuery.refetch();
        }}
      />
    </div>
  );
}

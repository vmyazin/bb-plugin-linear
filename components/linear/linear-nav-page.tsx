import { useEffect, useState } from "react";
import {
  experimental_useRpcQuery as useRpcQuery,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { rpcContract } from "@/lib/contract";
import { ISSUE_IDENTIFIER_REGEX, type LinearIssue } from "@/lib/types";
import { AuthSetupPanel } from "./auth-setup";
import { CreateIssueDialog } from "./create-issue-dialog";
import { IssueDetailView } from "./issue-detail-view";
import {
  LabelChip,
  PriorityBadge,
  StateIndicator,
  formatRelativeTime,
} from "./issue-visuals";

type StatusFilter = "unstarted" | "started" | "backlog" | "completed" | "all";

function parseIssueSubPath(subPath: string): string | null {
  const firstSegment = subPath.split("/").filter(Boolean)[0];
  if (!firstSegment) return null;
  const decoded = decodeURIComponent(firstSegment).trim();
  if (ISSUE_IDENTIFIER_REGEX.test(decoded)) {
    return decoded.toUpperCase();
  }
  return decoded || null;
}

export function LinearNavHeaderContent() {
  const rpc = useRpc<typeof rpcContract>();
  const [syncing, setSyncing] = useState(false);

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await rpc.call("issues_sync", null);
      toast.success(`Synced ${res.issueCount} Linear issues`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 px-2 text-xs"
        disabled={syncing}
        onClick={() => void handleSync()}
      >
        <Icon name="RefreshCw" className={`size-3.5 ${syncing ? "animate-spin" : ""}`} />
        {syncing ? "Syncing…" : "Sync"}
      </Button>
    </div>
  );
}

export function LinearNavPage({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof rpcContract>();

  const selectedIssueId = parseIssueSubPath(subPath);

  const authQuery = useRpcQuery({
    contract: rpcContract,
    method: "auth_status",
    input: null,
  });

  const connected = authQuery.data?.connected === true;

  const teamsQuery = useRpcQuery({
    contract: rpcContract,
    method: "teams_list",
    input: null,
    enabled: connected,
  });

  const [teamFilter, setTeamFilter] = useState("__all__");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unstarted");
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const defaultKey = authQuery.data?.defaultTeamKey;
    if (defaultKey && teamFilter === "__all__" && teamsQuery.data?.teams.length) {
      const match = teamsQuery.data.teams.find(
        (t) => t.key.toUpperCase() === defaultKey.toUpperCase(),
      );
      if (match) setTeamFilter(match.id);
    }
  }, [authQuery.data?.defaultTeamKey, teamsQuery.data?.teams, teamFilter]);

  const issueQueryInput = {
    ...(teamFilter !== "__all__" ? { teamId: teamFilter } : {}),
    ...(statusFilter === "unstarted"
      ? { stateType: "unstarted" }
      : statusFilter === "started"
        ? { stateType: "started" }
        : statusFilter === "backlog"
          ? { stateType: "backlog" }
          : statusFilter === "completed"
            ? { stateType: "completed", includeCompleted: true }
            : { includeCompleted: true }),
    ...(assignedToMe ? { assignedToMe: true } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    limit: 50,
  };

  const issuesQuery = useRpcQuery({
    contract: rpcContract,
    method: "issues_list",
    input: issueQueryInput,
    enabled: connected && !selectedIssueId,
  });

  useRealtime("auth-changed", () => {
    void authQuery.refetch();
  });

  useRealtime("issues-changed", () => {
    if (connected) void issuesQuery.refetch();
  });

  if (authQuery.isLoading && !authQuery.data) {
    return (
      <div className="h-full overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-4xl space-y-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
    );
  }

  if (!connected) {
    return (
      <div className="h-full overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-2xl space-y-4 pt-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-foreground">Connect Linear to BB</h1>
            <p className="text-sm text-muted-foreground">
              Browse issues, launch coding threads directly from tickets, link threads to Linear,
              and give agents native Linear tools and <code>bb linear</code> CLI commands.
            </p>
          </div>
          <AuthSetupPanel
            onConnected={() => {
              void authQuery.refetch();
              void teamsQuery.refetch();
            }}
          />
        </div>
      </div>
    );
  }

  if (selectedIssueId) {
    return (
      <div className="h-full overflow-y-auto">
        <IssueDetailView
          idOrIdentifier={selectedIssueId}
          mode="page"
          defaultProjectId={authQuery.data?.defaultProject}
          onBack={() => navigate.toPluginPanel("issues", { subPath: "" })}
          onSelectSubIssue={(id) => navigate.toPluginPanel("issues", { subPath: id })}
        />
      </div>
    );
  }

  const teams = teamsQuery.data?.teams ?? [];
  const issues = issuesQuery.data?.issues ?? [];

  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-6">
        {/* Top toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 max-w-sm">
              <Icon
                name="Search"
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search issues or ENG-42…"
                aria-label="Search Linear issues"
                className="h-8 pl-8 text-sm"
              />
            </div>

            {teams.length > 0 ? (
              <Select value={teamFilter} onValueChange={setTeamFilter}>
                <SelectTrigger className="h-8 w-auto min-w-32 text-xs">
                  <SelectValue placeholder="All teams" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All teams</SelectItem>
                  {teams.map((team) => (
                    <SelectItem key={team.id} value={team.id}>
                      {team.key} · {team.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            <Button
              type="button"
              variant={assignedToMe ? "secondary" : "outline"}
              size="sm"
              className="h-8 text-xs"
              onClick={() => setAssignedToMe((prev) => !prev)}
            >
              <Icon name="User" className="size-3.5" />
              Assigned to me
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            onClick={() => setCreateOpen(true)}
            disabled={teams.length === 0}
          >
            <Icon name="Plus" className="size-3.5" />
            New issue
          </Button>
        </div>

        {/* Status filter tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            value={statusFilter}
            onValueChange={(val) => setStatusFilter(val as StatusFilter)}
          >
            <TabsList className="h-8">
              <TabsTrigger value="unstarted" className="text-xs">
                Todo
              </TabsTrigger>
              <TabsTrigger value="started" className="text-xs">
                In Progress
              </TabsTrigger>
              <TabsTrigger value="backlog" className="text-xs">
                Backlog
              </TabsTrigger>
              <TabsTrigger value="completed" className="text-xs">
                Completed
              </TabsTrigger>
              <TabsTrigger value="all" className="text-xs">
                All
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {authQuery.data?.viewer ? (
            <span className="text-xs text-muted-foreground">
              {authQuery.data.viewer.organizationName}
              {issuesQuery.data?.lastSyncedAt
                ? ` · synced ${formatRelativeTime(issuesQuery.data.lastSyncedAt)}`
                : ""}
            </span>
          ) : null}
        </div>

        {issuesQuery.error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
          >
            <span>{issuesQuery.error.message}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void issuesQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : null}

        {/* Issue list */}
        {issuesQuery.isLoading && issues.length === 0 ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : issues.length === 0 ? (
          <div
            role="status"
            className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
          >
            <p>No Linear issues match the current filters.</p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearchInput("");
                  setStatusFilter("all");
                  setAssignedToMe(false);
                }}
              >
                Reset filters
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void rpc.call("issues_sync", null).then(() => issuesQuery.refetch())}
              >
                Sync from Linear
              </Button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {issues.map((issue) => (
              <IssueListRow
                key={issue.id}
                issue={issue}
                onSelect={() =>
                  navigate.toPluginPanel("issues", { subPath: issue.identifier })
                }
              />
            ))}
          </div>
        )}
      </div>

      <CreateIssueDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        teams={teams}
        defaultTeamKey={authQuery.data?.defaultTeamKey}
        onCreated={(issue) => {
          void issuesQuery.refetch();
          navigate.toPluginPanel("issues", { subPath: issue.identifier });
        }}
      />
    </div>
  );
}

function IssueListRow({
  issue,
  onSelect,
}: {
  issue: LinearIssue;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/50"
    >
      <StateIndicator state={issue.state} />

      <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">
        {issue.identifier}
      </span>

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">{issue.title}</div>
      </div>

      <div className="hidden items-center gap-1.5 md:flex">
        {issue.labels.slice(0, 2).map((label) => (
          <LabelChip key={label.id} label={label} />
        ))}
      </div>

      {issue.linkedThreadCount && issue.linkedThreadCount > 0 ? (
        <Badge
          variant="secondary"
          className="shrink-0 gap-1 px-1.5 py-0 text-[11px] font-normal"
          title={`${issue.linkedThreadCount} linked BB thread(s)`}
        >
          <Icon name="MessageSquare" className="size-3" />
          {issue.linkedThreadCount}
        </Badge>
      ) : null}

      <div className="hidden shrink-0 sm:block">
        <PriorityBadge priority={issue.priority} compact />
      </div>

      <span className="hidden w-24 shrink-0 truncate text-right text-xs text-muted-foreground lg:inline">
        {issue.assignee?.displayName ?? "Unassigned"}
      </span>

      <span className="w-14 shrink-0 text-right text-xs text-muted-foreground">
        {formatRelativeTime(issue.updatedAt)}
      </span>
    </button>
  );
}

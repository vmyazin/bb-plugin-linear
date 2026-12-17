import { useMemo, useState, type FormEvent } from "react";
import {
  Markdown,
  UrlLink,
  experimental_NewThreadComposer as NewThreadComposer,
  experimental_copyToClipboard as copyToClipboard,
  experimental_usePluginId as usePluginId,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useSidebarThreads as useSidebarThreads,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { rpcContract } from "@/lib/contract";
import {
  LabelChip,
  PriorityBadge,
  StateIndicator,
  formatRelativeTime,
} from "./issue-visuals";

const MAX_PROMPT_DESCRIPTION_CHARS = 2_000;
const MAX_PROMPT_COMMENTS = 20;
const MAX_PROMPT_COMMENT_CHARS = 2_000;

export function buildIssuePromptSeed(issue: {
  identifier: string;
  title: string;
  url: string;
  branchName: string | null;
  description: string | null;
  comments?: ReadonlyArray<{
    body: string;
    createdAt: string;
    user: { displayName: string } | null;
  }>;
}): string {
  const lines = [
    `Work on Linear issue ${issue.identifier}: ${issue.title}`,
    `Linear URL: ${issue.url}`,
  ];
  if (issue.branchName) {
    lines.push(`Suggested branch: ${issue.branchName}`);
  }
  if (issue.description && issue.description.trim().length > 0) {
    const trimmed = issue.description.trim();
    const snippet =
      trimmed.length > MAX_PROMPT_DESCRIPTION_CHARS
        ? `${trimmed.slice(0, MAX_PROMPT_DESCRIPTION_CHARS)}…`
        : trimmed;
    lines.push("", "Issue description:", snippet);
  }
  const nonEmptyComments = (issue.comments ?? [])
    .map((comment) => ({
      author: comment.user?.displayName ?? "Unknown",
      createdAt: comment.createdAt,
      body: comment.body.trim(),
    }))
    .filter((comment) => comment.body.length > 0);
  if (nonEmptyComments.length > 0) {
    const recentComments = nonEmptyComments.slice(-MAX_PROMPT_COMMENTS);
    lines.push("", "Issue comments:");
    for (const [index, comment] of recentComments.entries()) {
      if (index > 0) {
        lines.push("");
      }
      const snippet =
        comment.body.length > MAX_PROMPT_COMMENT_CHARS
          ? `${comment.body.slice(0, MAX_PROMPT_COMMENT_CHARS)}…`
          : comment.body;
      lines.push(`${comment.author} (${comment.createdAt}):`, snippet);
    }
  }
  return lines.join("\n");
}

function readStoredProjectId(storageKey: string): string | null {
  try {
    const value = window.localStorage.getItem(storageKey);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeStoredProjectId(storageKey: string, projectId: string): void {
  try {
    window.localStorage.setItem(storageKey, projectId);
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function IssueDetailView({
  idOrIdentifier,
  mode = "page",
  defaultProjectId,
  onBack,
  onUnlink,
  onSelectSubIssue,
}: {
  idOrIdentifier: string;
  mode?: "page" | "panel";
  defaultProjectId?: string | null;
  onBack?: () => void;
  onUnlink?: () => Promise<void> | void;
  onSelectSubIssue?: (identifier: string) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const pluginId = usePluginId();
  const { projects: bbProjects } = useSidebarThreads();
  const projectStorageKey = `${pluginId}:spawn-project-id`;

  const detailQuery = useRpcQuery({
    contract: rpcContract,
    method: "issues_get",
    input: { idOrIdentifier },
  });

  const teamsQuery = useRpcQuery({
    contract: rpcContract,
    method: "teams_list",
    input: null,
  });

  const [commentText, setCommentText] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [updatingField, setUpdatingField] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [pickedProjectId, setPickedProjectId] = useState<string | null>(() =>
    readStoredProjectId(projectStorageKey),
  );

  const sortedProjects = useMemo(() => {
    const ordinary = bbProjects.filter((p) => !p.isPersonal);
    const personal = bbProjects.filter((p) => p.isPersonal);
    return [...ordinary, ...personal];
  }, [bbProjects]);

  const effectiveProjectId = useMemo(() => {
    if (sortedProjects.length === 0) {
      return pickedProjectId ?? defaultProjectId ?? null;
    }
    if (pickedProjectId && sortedProjects.some((p) => p.id === pickedProjectId)) {
      return pickedProjectId;
    }
    if (defaultProjectId && sortedProjects.some((p) => p.id === defaultProjectId)) {
      return defaultProjectId;
    }
    return sortedProjects[0]?.id ?? null;
  }, [sortedProjects, pickedProjectId, defaultProjectId]);

  const selectedProject = useMemo(
    () => sortedProjects.find((p) => p.id === effectiveProjectId) ?? null,
    [sortedProjects, effectiveProjectId],
  );

  const handleSelectProject = (projectId: string) => {
    setPickedProjectId(projectId);
    writeStoredProjectId(projectStorageKey, projectId);
  };

  const issue = detailQuery.data?.issue ?? null;
  const team = useMemo(
    () => teamsQuery.data?.teams.find((t) => t.id === issue?.team.id) ?? null,
    [teamsQuery.data?.teams, issue?.team.id],
  );

  const promptSeed = useMemo(
    () => (issue ? buildIssuePromptSeed(issue) : ""),
    [issue],
  );

  const handleStateChange = async (stateId: string) => {
    if (!issue || updatingField) return;
    setUpdatingField(true);
    try {
      await rpc.call("issues_update", {
        idOrIdentifier: issue.id,
        stateId,
      });
      toast.success(`Updated ${issue.identifier} status`);
      await detailQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setUpdatingField(false);
    }
  };

  const handlePriorityChange = async (priorityStr: string) => {
    if (!issue || updatingField) return;
    setUpdatingField(true);
    try {
      await rpc.call("issues_update", {
        idOrIdentifier: issue.id,
        priority: Number(priorityStr),
      });
      toast.success(`Updated ${issue.identifier} priority`);
      await detailQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setUpdatingField(false);
    }
  };

  const handleAddComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!issue || !commentText.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      await rpc.call("issues_comment", {
        idOrIdentifier: issue.id,
        body: commentText.trim(),
      });
      setCommentText("");
      toast.success(`Comment posted on ${issue.identifier}`);
      await detailQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleCopyBranch = async () => {
    if (!issue?.branchName) return;
    const ok = await copyToClipboard({ text: issue.branchName });
    if (ok) toast.success(`Copied branch name: ${issue.branchName}`);
  };

  const handleCopyIdentifier = async () => {
    if (!issue) return;
    const ok = await copyToClipboard({ text: issue.identifier });
    if (ok) toast.success(`Copied ${issue.identifier}`);
  };

  if (detailQuery.isLoading && !issue) {
    return (
      <div className="space-y-3 p-4">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (detailQuery.error && !issue) {
    return (
      <div className="space-y-3 p-4">
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {detailQuery.error.message}
        </div>
        <div className="flex gap-2">
          {onBack ? (
            <Button variant="outline" size="sm" onClick={onBack}>
              Back to issues
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void detailQuery.refetch()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!issue) return null;

  return (
    <div className={mode === "page" ? "mx-auto w-full max-w-4xl space-y-5 p-4 md:p-6" : "space-y-4 p-3"}>
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {onBack ? (
            <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 h-7 px-2">
              <Icon name="ArrowLeft" className="size-3.5" />
              Issues
            </Button>
          ) : null}
          <button
            type="button"
            onClick={handleCopyIdentifier}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Copy issue identifier"
          >
            {issue.identifier}
          </button>
          <span className="text-xs text-muted-foreground">· {issue.team.name}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {issue.branchName ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleCopyBranch}
              aria-label={`Copy git branch: ${issue.branchName}`}
            >
              <Icon name="GitBranch" className="size-3" />
              <span className="max-w-36 truncate font-mono">{issue.branchName}</span>
            </Button>
          ) : null}
          <Button variant="outline" size="sm" className="h-7 px-2 text-xs" asChild>
            <UrlLink href={issue.url}>
              <Icon name="ExternalLink" className="size-3" />
              Linear
            </UrlLink>
          </Button>
          {onUnlink ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              onClick={() => void onUnlink()}
              aria-label="Unlink this Linear issue from the thread"
            >
              <Icon name="X" className="size-3.5" />
              Unlink
            </Button>
          ) : null}
        </div>
      </div>

      {/* Title */}
      <div className="space-y-2">
        <h1 className={mode === "page" ? "text-xl font-semibold tracking-tight text-foreground" : "text-base font-semibold text-foreground"}>
          {issue.title}
        </h1>

        {/* Controls row: Status, Priority, Assignee, Project, Labels */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {team && team.states.length > 0 ? (
            <Select
              value={issue.state?.id ?? ""}
              onValueChange={(val) => void handleStateChange(val)}
              disabled={updatingField}
            >
              <SelectTrigger className="h-8 w-auto min-w-32 gap-1.5 text-xs">
                <StateIndicator state={issue.state} />
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {team.states.map((state) => (
                  <SelectItem key={state.id} value={state.id}>
                    <span className="flex items-center gap-2">
                      <StateIndicator state={state} />
                      {state.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : issue.state ? (
            <Badge variant="outline" className="gap-1.5 text-xs">
              <StateIndicator state={issue.state} />
              {issue.state.name}
            </Badge>
          ) : null}

          <Select
            value={String(issue.priority)}
            onValueChange={(val) => void handlePriorityChange(val)}
            disabled={updatingField}
          >
            <SelectTrigger className="h-8 w-auto min-w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">No priority</SelectItem>
              <SelectItem value="1">Urgent</SelectItem>
              <SelectItem value="2">High</SelectItem>
              <SelectItem value="3">Medium</SelectItem>
              <SelectItem value="4">Low</SelectItem>
            </SelectContent>
          </Select>

          <Badge variant="secondary" className="gap-1 text-xs font-normal">
            <Icon name="User" className="size-3" />
            {issue.assignee?.displayName ?? "Unassigned"}
          </Badge>

          {issue.project ? (
            <Badge variant="outline" className="text-xs font-normal">
              {issue.project.name}
            </Badge>
          ) : null}

          {issue.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
        </div>
      </div>

      {/* Start BB Thread composer (full page mode only) */}
      {mode === "page" ? (
        <div className="rounded-lg border border-border bg-card p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">Work on this issue in BB</div>
              <div className="text-xs text-muted-foreground">
                Spawns a new agent thread pre-seeded with {issue.identifier} and links it automatically.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {sortedProjects.length > 0 ? (
                <Select
                  value={effectiveProjectId ?? ""}
                  onValueChange={handleSelectProject}
                >
                  <SelectTrigger
                    aria-label="Select BB project"
                    className="h-8 w-auto min-w-40 max-w-56 gap-1.5 text-xs"
                  >
                    <Icon
                      name={selectedProject?.isPersonal ? "User" : "Folder"}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {sortedProjects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.isPersonal ? "Personal (no project)" : project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant={showComposer ? "outline" : "default"}
                onClick={() => setShowComposer((prev) => !prev)}
              >
                <Icon name={showComposer ? "ChevronUp" : "Play"} className="size-3.5" />
                {showComposer ? "Hide composer" : "Start BB thread"}
              </Button>
            </div>
          </div>
          {showComposer ? (
            <div className="mt-3 pt-3 border-t border-border">
              <NewThreadComposer
                defaultProjectId={effectiveProjectId ?? undefined}
                initialPrompt={promptSeed}
                draftKey={`linear-issue-${issue.identifier}`}
                placeholder={`Instruct the agent on ${issue.identifier}…`}
                onSubmit={async (request) => {
                  const { threadId } = await rpc.call("thread_spawn_from_issue", {
                    idOrIdentifier: issue.identifier,
                    request: request as unknown as Record<string, unknown>,
                  });
                  toast.success(`Started thread for ${issue.identifier}`);
                  setShowComposer(false);
                  navigate.toThread(threadId);
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Linked BB threads */}
      {issue.linkedThreads.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Linked BB Threads ({issue.linkedThreads.length})
          </h2>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {issue.linkedThreads.map((t) => (
              <button
                key={t.threadId}
                type="button"
                onClick={() => navigate.toThread(t.threadId)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon name="MessageSquare" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-foreground">{t.title}</span>
                </span>
                <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
                  {t.status}
                </Badge>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Description */}
      <div className="space-y-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Description
        </h2>
        <div className="rounded-lg border border-border bg-card p-3.5 text-sm">
          {issue.description && issue.description.trim().length > 0 ? (
            <Markdown content={issue.description} />
          ) : (
            <p className="italic text-muted-foreground">No description provided.</p>
          )}
        </div>
      </div>

      {/* Sub-issues */}
      {issue.children.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Sub-issues ({issue.children.length})
          </h2>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {issue.children.map((child) => (
              <div
                key={child.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <button
                  type="button"
                  onClick={() => onSelectSubIssue?.(child.identifier)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline"
                >
                  <StateIndicator state={child.state} />
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {child.identifier}
                  </span>
                  <span className="truncate text-foreground">{child.title}</span>
                </button>
                <PriorityBadge priority={child.priority} compact />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <Separator />

      {/* Comments */}
      <div className="space-y-3">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Comments ({issue.comments.length})
        </h2>

        {issue.comments.length > 0 ? (
          <div className="space-y-2.5">
            {issue.comments.map((comment) => (
              <div
                key={comment.id}
                className="rounded-lg border border-border bg-card p-3 text-sm"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {comment.user?.displayName ?? "Unknown"}
                  </span>
                  <span>{formatRelativeTime(comment.createdAt)}</span>
                </div>
                <Markdown content={comment.body} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No comments yet.</p>
        )}

        <form onSubmit={handleAddComment} className="space-y-2">
          <Textarea
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder={`Add a comment to ${issue.identifier}…`}
            rows={3}
          />
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={submittingComment || commentText.trim().length === 0}
            >
              {submittingComment ? "Posting…" : "Post comment"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

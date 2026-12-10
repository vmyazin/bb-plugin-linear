import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { priorityLabel, type LinearLabel, type LinearWorkflowState } from "@/lib/types";

export function StateIndicator({
  state,
  className,
}: {
  state: Pick<LinearWorkflowState, "name" | "type" | "color"> | null | undefined;
  className?: string;
}) {
  const color = state?.color || "currentColor";
  const type = state?.type ?? "unstarted";
  const isCompleted = type === "completed";
  const isCanceled = type === "canceled";
  const isStarted = type === "started";

  return (
    <span
      className={cn("inline-flex size-3.5 shrink-0 items-center justify-center", className)}
      title={state?.name ?? "Unknown"}
      aria-hidden="true"
    >
      {isCompleted ? (
        <span
          className="inline-flex size-3 items-center justify-center rounded-full"
          style={{ backgroundColor: color }}
        >
          <span className="size-1 rounded-full bg-background" />
        </span>
      ) : isCanceled ? (
        <span
          className="inline-block size-2.5 rounded-full border border-dashed opacity-60"
          style={{ borderColor: color }}
        />
      ) : isStarted ? (
        <span
          className="inline-block size-2.5 rounded-full border-2"
          style={{ borderColor: color, backgroundColor: `${color}44` }}
        />
      ) : (
        <span
          className="inline-block size-2.5 rounded-full border-2"
          style={{ borderColor: color }}
        />
      )}
    </span>
  );
}

export function PriorityBadge({
  priority,
  compact = false,
}: {
  priority: number;
  compact?: boolean;
}) {
  const label = priorityLabel(priority);
  if (priority === 0 && compact) return null;

  const tone =
    priority === 1
      ? "text-destructive border-destructive/30 bg-destructive/10"
      : priority === 2
        ? "text-foreground border-border bg-accent/60"
        : "text-muted-foreground border-border bg-muted/40";

  const iconName =
    priority === 1
      ? "AlertCircle"
      : priority === 2
        ? "ArrowUp"
        : priority === 3
          ? "Minus"
          : priority === 4
            ? "ArrowDown"
            : "Circle";

  return (
    <Badge
      variant="outline"
      className={cn("gap-1 font-normal", compact ? "px-1.5 py-0 text-[11px]" : "text-xs", tone)}
      title={`Priority: ${label}`}
    >
      <Icon name={iconName} className="size-3 shrink-0" />
      {compact ? (priority === 1 ? "Urgent" : priority === 2 ? "High" : label) : label}
    </Badge>
  );
}

export function LabelChip({ label }: { label: LinearLabel }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: label.color || "currentColor" }}
      />
      <span className="max-w-28 truncate">{label.name}</span>
    </span>
  );
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString();
}

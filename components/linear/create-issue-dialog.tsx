import { useEffect, useState, type FormEvent } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { rpcContract } from "@/lib/contract";
import type { LinearIssue, LinearTeam } from "@/lib/types";

export function CreateIssueDialog({
  open,
  onOpenChange,
  teams,
  defaultTeamKey,
  linkThreadId,
  initialTitle = "",
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teams: LinearTeam[];
  defaultTeamKey?: string;
  linkThreadId?: string;
  initialTitle?: string;
  onCreated?: (issue: LinearIssue) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();

  const defaultTeam =
    teams.find((t) => defaultTeamKey && t.key.toUpperCase() === defaultTeamKey.toUpperCase()) ??
    teams[0];

  const [teamId, setTeamId] = useState(defaultTeam?.id ?? "");
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("0");
  const [stateId, setStateId] = useState("__default__");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      const nextTeam =
        teams.find((t) => defaultTeamKey && t.key.toUpperCase() === defaultTeamKey.toUpperCase()) ??
        teams[0];
      if (!teamId && nextTeam) setTeamId(nextTeam.id);
      if (initialTitle && !title) setTitle(initialTitle);
    }
  }, [open, teams, defaultTeamKey, teamId, initialTitle, title]);

  const activeTeam = teams.find((t) => t.id === teamId) ?? defaultTeam;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const resolvedTeamId = activeTeam?.id;
    if (!trimmedTitle || !resolvedTeamId || submitting) return;

    setSubmitting(true);
    try {
      const { issue } = await rpc.call("issues_create", {
        teamId: resolvedTeamId,
        title: trimmedTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
        priority: Number(priority),
        ...(stateId !== "__default__" ? { stateId } : {}),
        ...(linkThreadId ? { linkThreadId } : {}),
      });
      toast.success(`Created ${issue.identifier}: ${issue.title}`);
      setTitle("");
      setDescription("");
      setPriority("0");
      setStateId("__default__");
      onOpenChange(false);
      onCreated?.(issue);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New Linear issue</DialogTitle>
          <DialogDescription>
            {linkThreadId
              ? "Create a Linear issue and automatically link it to this thread."
              : "Create an issue directly in your Linear workspace."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Team</label>
              <Select
                value={activeTeam?.id ?? ""}
                onValueChange={(val) => {
                  setTeamId(val);
                  setStateId("__default__");
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select team" />
                </SelectTrigger>
                <SelectContent>
                  {teams.map((team) => (
                    <SelectItem key={team.id} value={team.id}>
                      {team.key} · {team.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Priority</label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger>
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
            </div>
          </div>

          {activeTeam && activeTeam.states.length > 0 ? (
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <Select value={stateId} onValueChange={setStateId}>
                <SelectTrigger>
                  <SelectValue placeholder="Team default" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">Team default</SelectItem>
                  {activeTeam.states.map((state) => (
                    <SelectItem key={state.id} value={state.id}>
                      {state.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Title</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short summary of the issue"
              required
              autoFocus
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Description (Markdown)</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add acceptance criteria, steps to reproduce, or technical notes…"
              rows={5}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !title.trim() || !activeTeam}>
              {submitting ? "Creating…" : "Create issue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { z } from "zod";

export const linearStateTypeSchema = z.enum([
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
]);
export type LinearStateType = z.infer<typeof linearStateTypeSchema>;

export const linearWorkflowStateSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  color: z.string(),
  position: z.number(),
});
export type LinearWorkflowState = z.infer<typeof linearWorkflowStateSchema>;

export const linearLabelSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
});
export type LinearLabel = z.infer<typeof linearLabelSchema>;

export const linearUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type LinearUser = z.infer<typeof linearUserSchema>;

export const linearProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  state: z.string().nullable(),
  color: z.string().nullable(),
});
export type LinearProject = z.infer<typeof linearProjectSchema>;

export const linearTeamSummarySchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
});
export type LinearTeamSummary = z.infer<typeof linearTeamSummarySchema>;

export const linearTeamSchema = linearTeamSummarySchema.extend({
  states: z.array(linearWorkflowStateSchema),
  labels: z.array(linearLabelSchema),
  projects: z.array(linearProjectSchema),
});
export type LinearTeam = z.infer<typeof linearTeamSchema>;

export const linearCommentSchema = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  user: linearUserSchema.nullable(),
});
export type LinearComment = z.infer<typeof linearCommentSchema>;

export const linearSubIssueSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  state: linearWorkflowStateSchema.nullable(),
  priority: z.number(),
  url: z.string(),
});
export type LinearSubIssue = z.infer<typeof linearSubIssueSchema>;

export const linearIssueSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  priority: z.number(),
  priorityLabel: z.string(),
  url: z.string(),
  branchName: z.string().nullable(),
  state: linearWorkflowStateSchema.nullable(),
  team: linearTeamSummarySchema,
  assignee: linearUserSchema.nullable(),
  labels: z.array(linearLabelSchema),
  project: linearProjectSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  linkedThreadCount: z.number().optional(),
});
export type LinearIssue = z.infer<typeof linearIssueSchema>;

export const linkedThreadSummarySchema = z.object({
  threadId: z.string(),
  title: z.string(),
  status: z.string(),
  projectId: z.string().nullable(),
  linkedAt: z.string(),
});
export type LinkedThreadSummary = z.infer<typeof linkedThreadSummarySchema>;

export const linearIssueDetailSchema = linearIssueSchema.extend({
  comments: z.array(linearCommentSchema),
  parent: linearSubIssueSchema.nullable(),
  children: z.array(linearSubIssueSchema),
  linkedThreads: z.array(linkedThreadSummarySchema),
});
export type LinearIssueDetail = z.infer<typeof linearIssueDetailSchema>;

export const threadLinearLinkSchema = z.object({
  threadId: z.string(),
  issueId: z.string(),
  issueIdentifier: z.string(),
  title: z.string(),
  url: z.string(),
  stateName: z.string().nullable(),
  stateType: z.string().nullable(),
  stateColor: z.string().nullable(),
  priority: z.number(),
  teamKey: z.string().nullable(),
  branchName: z.string().nullable(),
  linkedAt: z.string(),
});
export type ThreadLinearLink = z.infer<typeof threadLinearLinkSchema>;

export const authModeSchema = z.enum(["api-key", "oauth"]);
export type AuthMode = z.infer<typeof authModeSchema>;

export const linearViewerSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  organizationId: z.string(),
  organizationName: z.string(),
  organizationUrlKey: z.string(),
});
export type LinearViewer = z.infer<typeof linearViewerSchema>;

export const authStatusSchema = z.object({
  authMode: authModeSchema,
  connected: z.boolean(),
  hasApiKey: z.boolean(),
  hasOAuthClient: z.boolean(),
  hasOAuthToken: z.boolean(),
  oauthRedirectUri: z.string(),
  viewer: linearViewerSchema.nullable(),
  lastSyncedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  defaultTeamKey: z.string(),
  defaultProject: z.string().nullable(),
  autoCommentOnThreadComplete: z.boolean(),
});
export type AuthStatus = z.infer<typeof authStatusSchema>;

export const PRIORITY_LABELS: Record<number, string> = {
  0: "No priority",
  1: "Urgent",
  2: "High",
  3: "Medium",
  4: "Low",
};

export function priorityLabel(priority: number): string {
  return PRIORITY_LABELS[priority] ?? "No priority";
}

export const ISSUE_IDENTIFIER_REGEX = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

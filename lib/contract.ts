import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  authStatusSchema,
  linearCommentSchema,
  linearIssueDetailSchema,
  linearIssueSchema,
  linearTeamSchema,
  linearViewerSchema,
  threadLinearLinkSchema,
} from "./types";

export const rpcContract = defineRpcContract({
  auth_status: {
    input: z.null(),
    output: authStatusSchema,
    tags: () => ["auth"],
  },
  auth_save_api_key: {
    input: z.object({ apiKey: z.string().trim().min(1) }).strict(),
    output: z.object({
      ok: z.boolean(),
      viewer: linearViewerSchema.nullable(),
      error: z.string().nullable(),
    }),
  },
  auth_save_oauth_config: {
    input: z
      .object({
        clientId: z.string().trim().min(1),
        clientSecret: z.string().trim().optional(),
        redirectUri: z.string().trim().optional(),
      })
      .strict(),
    output: z.object({
      ok: z.boolean(),
      oauthRedirectUri: z.string(),
    }),
  },
  auth_set_mode: {
    input: z.object({ authMode: z.enum(["api-key", "oauth"]) }).strict(),
    output: authStatusSchema,
  },
  auth_oauth_start: {
    input: z
      .object({
        scope: z.string().trim().optional(),
      })
      .strict()
      .nullable(),
    output: z.object({
      authorizeUrl: z.string(),
      redirectUri: z.string(),
    }),
  },
  auth_oauth_disconnect: {
    input: z.null(),
    output: z.object({ disconnected: z.boolean() }),
  },
  auth_test: {
    input: z.null(),
    output: z.object({
      ok: z.boolean(),
      viewer: linearViewerSchema.nullable(),
      error: z.string().nullable(),
    }),
  },
  teams_list: {
    input: z
      .object({
        refresh: z.boolean().optional(),
      })
      .strict()
      .nullable(),
    output: z.object({
      teams: z.array(linearTeamSchema),
    }),
    tags: () => ["teams"],
  },
  issues_list: {
    input: z
      .object({
        teamId: z.string().optional(),
        teamKey: z.string().optional(),
        stateType: z.string().optional(),
        assignedToMe: z.boolean().optional(),
        search: z.string().optional(),
        includeCompleted: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        refresh: z.boolean().optional(),
      })
      .strict(),
    output: z.object({
      issues: z.array(linearIssueSchema),
      fromCache: z.boolean(),
      lastSyncedAt: z.string().nullable(),
    }),
    tags: () => ["issues"],
  },
  issues_badge: {
    input: z.null(),
    output: z.object({
      activeCount: z.number().int().min(0),
      connected: z.boolean(),
    }),
    tags: () => ["issues", "auth"],
  },
  issues_get: {
    input: z
      .object({
        idOrIdentifier: z.string().trim().min(1),
      })
      .strict(),
    output: z.object({
      issue: linearIssueDetailSchema,
    }),
    tags: ({ idOrIdentifier }) => ["issues", `issue:${idOrIdentifier.toUpperCase()}`],
  },
  issues_create: {
    input: z
      .object({
        teamId: z.string().min(1),
        title: z.string().trim().min(1).max(500),
        description: z.string().max(65_536).optional(),
        priority: z.number().int().min(0).max(4).optional(),
        stateId: z.string().optional(),
        assigneeId: z.string().optional(),
        labelIds: z.array(z.string()).optional(),
        projectId: z.string().optional(),
        linkThreadId: z.string().optional(),
      })
      .strict(),
    output: z.object({
      issue: linearIssueSchema,
    }),
  },
  issues_update: {
    input: z
      .object({
        idOrIdentifier: z.string().trim().min(1),
        title: z.string().trim().min(1).max(500).optional(),
        description: z.string().max(65_536).nullable().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        stateId: z.string().optional(),
        assigneeId: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
      })
      .strict(),
    output: z.object({
      issue: linearIssueSchema,
    }),
  },
  issues_comment: {
    input: z
      .object({
        idOrIdentifier: z.string().trim().min(1),
        body: z.string().trim().min(1).max(65_536),
      })
      .strict(),
    output: z.object({
      comment: linearCommentSchema,
    }),
  },
  issues_sync: {
    input: z.null(),
    output: z.object({
      teamCount: z.number().int().min(0),
      issueCount: z.number().int().min(0),
      syncedAt: z.string(),
    }),
  },
  threads_links_by_keys: {
    input: z
      .object({
        keys: z.array(z.string()),
      })
      .strict(),
    output: z.record(z.string(), threadLinearLinkSchema.nullable()),
    keyTags: (key) => [`thread-link:${key}`],
  },
  thread_link_get: {
    input: z.object({ threadId: z.string().min(1) }).strict(),
    output: z.object({
      link: threadLinearLinkSchema.nullable(),
    }),
    tags: ({ threadId }) => [`thread-link:${threadId}`],
  },
  thread_link_set: {
    input: z
      .object({
        threadId: z.string().min(1),
        idOrIdentifier: z.string().trim().min(1),
      })
      .strict(),
    output: z.object({
      link: threadLinearLinkSchema,
    }),
  },
  thread_link_remove: {
    input: z.object({ threadId: z.string().min(1) }).strict(),
    output: z.object({
      removed: z.boolean(),
    }),
  },
  thread_spawn_from_issue: {
    input: z
      .object({
        idOrIdentifier: z.string().trim().min(1),
        request: z.record(z.string(), z.unknown()),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      link: threadLinearLinkSchema,
    }),
  },
});

export type LinearRpcContract = typeof rpcContract;

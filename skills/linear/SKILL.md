---
name: linear
description: "Interact with Linear issues, teams, comments, and BB thread links using the `bb linear` CLI or native `linear_*` agent tools."
---

# Linear Integration

This plugin connects BB to Linear via either a **Personal API Key** or **OAuth2 App** configured in **Settings → Linear** (or via `bb plugin config linear`).

## Native Agent Tools

When available in your session, prefer the native tools for structured reads and mutations:

- `linear_list_issues` — Search or list issues by `teamKey`, `stateType` (`triage`, `backlog`, `unstarted`, `started`, `completed`, `canceled`), `assignedToMe`, `includeCompleted`, `search`, and `limit`.
- `linear_get_issue` — Fetch full issue details, markdown description, sub-issues, and recent comments by identifier (e.g. `ENG-42`) or UUID.
- `linear_create_issue` — Create a new issue (`teamKey`, `title`, optional `description`, `priority` 0–4, `stateName`, `linkToCurrentThread`).
- `linear_update_issue` — Update an issue's `stateName` (e.g. `"In Progress"`, `"Done"`), `priority`, `title`, or `description`.
- `linear_add_comment` — Post a markdown comment on an issue.
- `linear_link_thread` — Link a Linear issue to the current BB thread so status badges and context stay in sync.

## CLI Commands (`bb linear`)

All commands support `--json` for machine-readable output:

```bash
bb linear status [--test] [--json]
bb linear teams [--refresh] [--json]
bb linear list [--team ENG] [--state started] [--mine] [--all] [--query "auth"] [--limit 25] [--json]
bb linear view ENG-42 [--json]
bb linear create --team ENG --title "Fix token refresh" [--description "..."] [--priority 2] [--state "Todo"] [--link] [--json]
bb linear update ENG-42 [--state "In Progress"] [--priority 1] [--title "..."] [--json]
bb linear comment ENG-42 "Implemented fix in PR #123" [--json]
bb linear link ENG-42 [--thread thr_xxx] [--json]
bb linear unlink [--thread thr_xxx] [--json]
bb linear sync [--json]
```

## Configuration & Settings

- `authMode`: `"api-key"` (Personal API Key) or `"oauth"` (Linear OAuth2 App).
- `apiKey` (secret): Set via Settings → Linear or `bb plugin config linear set apiKey <lin_api_...>`.
- `oauthClientId` / `oauthClientSecret` (secret) / `oauthRedirectUri`: Configure an OAuth2 app from `https://linear.app/settings/api/applications` and authorize via Settings → Linear.
- `defaultTeamKey`: Default Linear team key (e.g. `ENG`) used when `--team` is omitted.
- `defaultProject`: Default BB project pre-selected when launching a thread from a Linear issue.
- `autoCommentOnThreadComplete`: Opt-in toggle (default `false`) to post a summary comment on the linked Linear issue when a thread finishes.

## Guidelines

- Check if the current thread already has a linked Linear issue in your session instructions before asking the user which issue to work on.
- Only mutate Linear state or post comments when the user asks or it is clearly part of the requested workflow.
- Pass `--json` when parsing command output programmatically.

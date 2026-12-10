Work on Linear issues directly inside BB without switching tabs. Browse your workspace backlog, launch agent threads pre-seeded with ticket context, keep thread status linked to issues, and let agents inspect or update Linear through native tools and the CLI.

## What you get

- **Linear sidebar page**: Filter issues by team, workflow state, assignment, or search query; inspect descriptions, sub-issues, comments, and branch names; update status and priority, post comments, and create new issues.
- **Spawn and link threads**: Launch a new BB thread directly from any issue using BB's native composer, or link and unlink existing threads from the **Linear Issue** thread panel tab, thread menu action, Thread Context Card, and sidebar row metadata badges.
- **Composer mentions**: Reference Linear issues in prompts with `@` or `#` to attach structured issue details as agent context.
- **CLI and agent tools**: Run `bb linear` (`status`, `teams`, `list`, `view`, `create`, `update`, `comment`, `link`, `unlink`, `sync`) or let agents call `linear_list_issues`, `linear_get_issue`, `linear_create_issue`, `linear_update_issue`, `linear_add_comment`, and `linear_link_thread`.

## How it works

Connect your workspace in **Settings → Linear** using either a Linear Personal API Key or a Linear OAuth2 application (PKCE with automatic token refresh). Issues and teams sync into a plugin-local SQLite cache every five minutes so badges, mentions, and thread views stay fast. Linked threads automatically share their issue identifier with agent sessions, and an opt-in setting can post a summary comment back to Linear when a linked thread finishes.

## Requirements

- A [Linear](https://linear.app) account and either a Personal API Key or a Linear OAuth2 application.

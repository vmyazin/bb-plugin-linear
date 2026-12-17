# bb-plugin-linear

A [BB](https://getbb.app) plugin that connects BB to the **Linear** project tracker.

![Linear plugin in BB](./assets/screenshot.png)

## Features

- **Dual Authentication (Personal API Key & OAuth2)**:
  - **Personal API Key**: Paste your key from Linear Settings → Account → Security & access for instant setup.
  - **OAuth2 App**: Configure your Linear OAuth Client ID & Secret, copy the plugin's callback URL, and sign in with Linear (PKCE S256 + CSRF state validation + automatic token refresh).
- **Linear Issues Sidebar View**:
  - Browse, search, and filter issues by team, workflow state, and assignment.
  - Inspect full markdown descriptions, sub-issues, comments, and linked BB threads.
  - Update issue status & priority, post comments, copy suggested git branch names, and create new issues.
  - Launch new BB coding threads directly from an issue using BB's native composer, pre-seeded with issue context and automatically linked.
- **Deep Thread Integration**:
  - Sidebar thread row badges showing linked issue identifier and status dot (`experimental_threadRowMetadata`).
  - Thread Context Card row, compact banner segment, and Thread Info section.
  - Thread right-panel **Linear Issue** tab to view/update the linked issue, link an existing issue, or create & link a new one.
  - Thread menu action (`Linear issue`) across thread headers and sidebar rows.
  - `@` / `#` composer mention provider for referencing Linear issues directly in prompts.
- **CLI & Agent Integration**:
  - `bb linear` CLI (`status`, `teams`, `list`, `view`, `create`, `update`, `comment`, `link`, `unlink`, `sync`) with `--json` support.
  - Native agent tools: `linear_list_issues`, `linear_get_issue`, `linear_create_issue`, `linear_update_issue`, `linear_add_comment`, `linear_link_thread`.
  - Automatic linked-issue context injection for agent sessions (`bb.agents.configure`) + bundled `skills/linear/SKILL.md`.
  - Local SQLite cache + 5-minute background sync schedule.

## Installation

Install directly from GitHub in BB:

```bash
bb plugin install https://github.com/vmyazin/bb-plugin-linear
```

Or pin to a semver release range:

```bash
bb plugin install git:https://github.com/vmyazin/bb-plugin-linear.git@^0.1.0
```

## Development

```bash
npm install
npm run typecheck
npm test
bb plugin build
bb plugin install .
```

During active development:

```bash
bb plugin dev
```

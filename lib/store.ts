import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type {
  LinearIssue,
  LinearTeam,
  LinearViewer,
  ThreadLinearLink,
} from "./types";

export interface StoredOAuthToken {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string | null;
  updatedAt: string;
}

export interface StoredOAuthState {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: string;
}

export interface ThreadLinkRecord {
  threadId: string;
  issueId: string;
  issueIdentifier: string;
  title: string;
  url: string;
  stateName: string | null;
  stateType: string | null;
  stateColor: string | null;
  priority: number;
  teamKey: string | null;
  branchName: string | null;
  linkedAt: string;
  lastCommentedAt: string | null;
}

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS cached_teams (
    id TEXT PRIMARY KEY,
    team_key TEXT NOT NULL,
    name TEXT NOT NULL,
    data_json TEXT NOT NULL,
    synced_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cached_issues (
    id TEXT PRIMARY KEY,
    identifier TEXT NOT NULL UNIQUE,
    team_id TEXT NOT NULL,
    team_key TEXT NOT NULL,
    title TEXT NOT NULL,
    state_name TEXT,
    state_type TEXT,
    state_color TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    assignee_id TEXT,
    assignee_name TEXT,
    url TEXT NOT NULL,
    branch_name TEXT,
    updated_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cached_issues_team_key ON cached_issues(team_key)`,
  `CREATE INDEX IF NOT EXISTS idx_cached_issues_updated_at ON cached_issues(updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS thread_links (
    thread_id TEXT PRIMARY KEY,
    issue_id TEXT NOT NULL,
    issue_identifier TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    state_name TEXT,
    state_type TEXT,
    state_color TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    team_key TEXT,
    branch_name TEXT,
    linked_at TEXT NOT NULL,
    last_commented_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_thread_links_issue_id ON thread_links(issue_id)`,
  `CREATE INDEX IF NOT EXISTS idx_thread_links_issue_identifier ON thread_links(issue_identifier)`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (
    id TEXT PRIMARY KEY,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    expires_at TEXT,
    scope TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_pending_states (
    state TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS plugin_meta (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
  )`,
];

export class LinearStore {
  private readonly db: ReturnType<BbPluginApi["storage"]["database"]>;

  constructor(bb: BbPluginApi) {
    this.db = bb.storage.database();
    bb.storage.migrate(this.db, MIGRATIONS);
  }

  // --- Metadata ---

  getMeta<T>(key: string): T | null {
    const row = this.db
      .prepare("SELECT value_json FROM plugin_meta WHERE key = ?")
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  setMeta(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO plugin_meta (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(key, JSON.stringify(value));
  }

  deleteMeta(key: string): void {
    this.db.prepare("DELETE FROM plugin_meta WHERE key = ?").run(key);
  }

  getViewerCache(): LinearViewer | null {
    return this.getMeta<LinearViewer>("viewer");
  }

  setViewerCache(viewer: LinearViewer | null): void {
    if (viewer === null) this.deleteMeta("viewer");
    else this.setMeta("viewer", viewer);
  }

  getLastSyncedAt(): string | null {
    return this.getMeta<string>("lastSyncedAt");
  }

  setLastSyncedAt(iso: string): void {
    this.setMeta("lastSyncedAt", iso);
  }

  getLastError(): string | null {
    return this.getMeta<string>("lastError");
  }

  setLastError(message: string | null): void {
    if (message === null) this.deleteMeta("lastError");
    else this.setMeta("lastError", message);
  }

  // --- OAuth state & tokens ---

  savePendingOAuthState(entry: StoredOAuthState): void {
    // Prune expired pending states before inserting
    const now = new Date().toISOString();
    this.db.prepare("DELETE FROM oauth_pending_states WHERE expires_at < ?").run(now);
    this.db
      .prepare(
        `INSERT INTO oauth_pending_states (state, code_verifier, redirect_uri, expires_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(entry.state, entry.codeVerifier, entry.redirectUri, entry.expiresAt);
  }

  consumePendingOAuthState(state: string): StoredOAuthState | null {
    const row = this.db
      .prepare(
        `SELECT state, code_verifier, redirect_uri, expires_at
         FROM oauth_pending_states WHERE state = ?`,
      )
      .get(state) as
      | {
          state: string;
          code_verifier: string;
          redirect_uri: string;
          expires_at: string;
        }
      | undefined;

    if (!row) return null;
    this.db.prepare("DELETE FROM oauth_pending_states WHERE state = ?").run(state);

    if (Date.parse(row.expires_at) < Date.now()) {
      return null;
    }

    return {
      state: row.state,
      codeVerifier: row.code_verifier,
      redirectUri: row.redirect_uri,
      expiresAt: row.expires_at,
    };
  }

  getOAuthToken(): StoredOAuthToken | null {
    const row = this.db
      .prepare(
        `SELECT access_token, refresh_token, expires_at, scope, updated_at
         FROM oauth_tokens WHERE id = 'default'`,
      )
      .get() as
      | {
          access_token: string;
          refresh_token: string | null;
          expires_at: string | null;
          scope: string | null;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      accessToken: row.access_token,
      refreshToken: row.refresh_token,
      expiresAt: row.expires_at,
      scope: row.scope,
      updatedAt: row.updated_at,
    };
  }

  saveOAuthToken(token: StoredOAuthToken): void {
    this.db
      .prepare(
        `INSERT INTO oauth_tokens (id, access_token, refresh_token, expires_at, scope, updated_at)
         VALUES ('default', ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           access_token = excluded.access_token,
           refresh_token = excluded.refresh_token,
           expires_at = excluded.expires_at,
           scope = excluded.scope,
           updated_at = excluded.updated_at`,
      )
      .run(
        token.accessToken,
        token.refreshToken,
        token.expiresAt,
        token.scope,
        token.updatedAt,
      );
  }

  clearOAuthToken(): boolean {
    const res = this.db.prepare("DELETE FROM oauth_tokens WHERE id = 'default'").run();
    return res.changes > 0;
  }

  // --- Teams cache ---

  replaceTeams(teams: LinearTeam[], syncedAt: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM cached_teams").run();
      const stmt = this.db.prepare(
        `INSERT INTO cached_teams (id, team_key, name, data_json, synced_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const team of teams) {
        stmt.run(team.id, team.key, team.name, JSON.stringify(team), syncedAt);
      }
    });
    tx();
  }

  listCachedTeams(): LinearTeam[] {
    const rows = this.db
      .prepare("SELECT data_json FROM cached_teams ORDER BY name ASC")
      .all() as Array<{ data_json: string }>;
    return rows.flatMap((row) => {
      try {
        return [JSON.parse(row.data_json) as LinearTeam];
      } catch {
        return [];
      }
    });
  }

  // --- Issues cache ---

  upsertIssues(issues: LinearIssue[], syncedAt: string): void {
    const tx = this.db.transaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO cached_issues (
           id, identifier, team_id, team_key, title,
           state_name, state_type, state_color, priority,
           assignee_id, assignee_name, url, branch_name,
           updated_at, synced_at, data_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           identifier = excluded.identifier,
           team_id = excluded.team_id,
           team_key = excluded.team_key,
           title = excluded.title,
           state_name = excluded.state_name,
           state_type = excluded.state_type,
           state_color = excluded.state_color,
           priority = excluded.priority,
           assignee_id = excluded.assignee_id,
           assignee_name = excluded.assignee_name,
           url = excluded.url,
           branch_name = excluded.branch_name,
           updated_at = excluded.updated_at,
           synced_at = excluded.synced_at,
           data_json = excluded.data_json`,
      );
      const updateLinkStmt = this.db.prepare(
        `UPDATE thread_links
         SET issue_identifier = ?, title = ?, url = ?, state_name = ?, state_type = ?,
             state_color = ?, priority = ?, team_key = ?, branch_name = ?
         WHERE issue_id = ?`,
      );
      for (const issue of issues) {
        stmt.run(
          issue.id,
          issue.identifier,
          issue.team.id,
          issue.team.key,
          issue.title,
          issue.state?.name ?? null,
          issue.state?.type ?? null,
          issue.state?.color ?? null,
          issue.priority,
          issue.assignee?.id ?? null,
          issue.assignee?.displayName ?? issue.assignee?.name ?? null,
          issue.url,
          issue.branchName ?? null,
          issue.updatedAt,
          syncedAt,
          JSON.stringify(issue),
        );
        updateLinkStmt.run(
          issue.identifier,
          issue.title,
          issue.url,
          issue.state?.name ?? null,
          issue.state?.type ?? null,
          issue.state?.color ?? null,
          issue.priority,
          issue.team.key,
          issue.branchName ?? null,
          issue.id,
        );
      }
    });
    tx();
  }

  getCachedIssue(idOrIdentifier: string): LinearIssue | null {
    const trimmed = idOrIdentifier.trim();
    const row = this.db
      .prepare(
        `SELECT data_json FROM cached_issues
         WHERE id = ? OR UPPER(identifier) = UPPER(?)
         LIMIT 1`,
      )
      .get(trimmed, trimmed) as { data_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.data_json) as LinearIssue;
    } catch {
      return null;
    }
  }

  listCachedIssues(options: {
    teamId?: string;
    teamKey?: string;
    stateType?: string;
    assigneeId?: string;
    search?: string;
    includeCompleted?: boolean;
    limit?: number;
  } = {}): LinearIssue[] {
    const where: string[] = [];
    const params: unknown[] = [];

    if (options.teamId) {
      where.push("team_id = ?");
      params.push(options.teamId);
    } else if (options.teamKey) {
      where.push("UPPER(team_key) = UPPER(?)");
      params.push(options.teamKey);
    }

    if (options.stateType) {
      where.push("state_type = ?");
      params.push(options.stateType);
    } else if (!options.includeCompleted) {
      where.push("(state_type IS NULL OR state_type NOT IN ('completed', 'canceled'))");
    }

    if (options.assigneeId) {
      where.push("assignee_id = ?");
      params.push(options.assigneeId);
    }

    if (options.search && options.search.trim().length > 0) {
      const pattern = `%${options.search.trim().toLowerCase()}%`;
      where.push("(LOWER(identifier) LIKE ? OR LOWER(title) LIKE ?)");
      params.push(pattern, pattern);
    }

    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const sql = `SELECT data_json FROM cached_issues ${
      where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""
    } ORDER BY updated_at DESC LIMIT ?`;

    const rows = this.db.prepare(sql).all(...params, limit) as Array<{
      data_json: string;
    }>;

    return rows.flatMap((row) => {
      try {
        return [JSON.parse(row.data_json) as LinearIssue];
      } catch {
        return [];
      }
    });
  }

  hasTodoIssuesAssignedTo(assigneeId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM cached_issues
         WHERE assignee_id = ? AND state_type = 'unstarted'
         LIMIT 1`,
      )
      .get(assigneeId) as { found: number } | undefined;
    return row !== undefined;
  }

  pruneStaleAssignedTodoIssues(assigneeId: string, currentTodoIssueIds: readonly string[]): void {
    if (currentTodoIssueIds.length === 0) {
      this.db
        .prepare(
          `DELETE FROM cached_issues
           WHERE assignee_id = ? AND state_type = 'unstarted'`,
        )
        .run(assigneeId);
      return;
    }
    const placeholders = currentTodoIssueIds.map(() => "?").join(", ");
    this.db
      .prepare(
        `DELETE FROM cached_issues
         WHERE assignee_id = ? AND state_type = 'unstarted' AND id NOT IN (${placeholders})`,
      )
      .run(assigneeId, ...currentTodoIssueIds);
  }

  // --- Thread links ---

  linkThreadToIssue(threadId: string, issue: LinearIssue): ThreadLinearLink {
    const linkedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO thread_links (
           thread_id, issue_id, issue_identifier, title, url,
           state_name, state_type, state_color, priority, team_key, branch_name, linked_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           issue_id = excluded.issue_id,
           issue_identifier = excluded.issue_identifier,
           title = excluded.title,
           url = excluded.url,
           state_name = excluded.state_name,
           state_type = excluded.state_type,
           state_color = excluded.state_color,
           priority = excluded.priority,
           team_key = excluded.team_key,
           branch_name = excluded.branch_name,
           linked_at = excluded.linked_at`,
      )
      .run(
        threadId,
        issue.id,
        issue.identifier,
        issue.title,
        issue.url,
        issue.state?.name ?? null,
        issue.state?.type ?? null,
        issue.state?.color ?? null,
        issue.priority,
        issue.team.key,
        issue.branchName ?? null,
        linkedAt,
      );

    return {
      threadId,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
      title: issue.title,
      url: issue.url,
      stateName: issue.state?.name ?? null,
      stateType: issue.state?.type ?? null,
      stateColor: issue.state?.color ?? null,
      priority: issue.priority,
      teamKey: issue.team.key,
      branchName: issue.branchName ?? null,
      linkedAt,
    };
  }

  unlinkThread(threadId: string): ThreadLinkRecord | null {
    const existing = this.getThreadLinkRecord(threadId);
    if (!existing) return null;
    this.db.prepare("DELETE FROM thread_links WHERE thread_id = ?").run(threadId);
    return existing;
  }

  getThreadLinkRecord(threadId: string): ThreadLinkRecord | null {
    const row = this.db
      .prepare(
        `SELECT thread_id, issue_id, issue_identifier, title, url,
                state_name, state_type, state_color, priority, team_key,
                branch_name, linked_at, last_commented_at
         FROM thread_links WHERE thread_id = ?`,
      )
      .get(threadId) as
      | {
          thread_id: string;
          issue_id: string;
          issue_identifier: string;
          title: string;
          url: string;
          state_name: string | null;
          state_type: string | null;
          state_color: string | null;
          priority: number;
          team_key: string | null;
          branch_name: string | null;
          linked_at: string;
          last_commented_at: string | null;
        }
      | undefined;

    if (!row) return null;
    return {
      threadId: row.thread_id,
      issueId: row.issue_id,
      issueIdentifier: row.issue_identifier,
      title: row.title,
      url: row.url,
      stateName: row.state_name,
      stateType: row.state_type,
      stateColor: row.state_color,
      priority: row.priority,
      teamKey: row.team_key,
      branchName: row.branch_name,
      linkedAt: row.linked_at,
      lastCommentedAt: row.last_commented_at,
    };
  }

  getThreadLink(threadId: string): ThreadLinearLink | null {
    const record = this.getThreadLinkRecord(threadId);
    if (!record) return null;
    const { lastCommentedAt: _, ...link } = record;
    return link;
  }

  getThreadLinksByIds(threadIds: readonly string[]): Record<string, ThreadLinearLink | null> {
    const result: Record<string, ThreadLinearLink | null> = {};
    for (const id of threadIds) {
      result[id] = null;
    }
    if (threadIds.length === 0) return result;

    const placeholders = threadIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT thread_id, issue_id, issue_identifier, title, url,
                state_name, state_type, state_color, priority, team_key,
                branch_name, linked_at
         FROM thread_links WHERE thread_id IN (${placeholders})`,
      )
      .all(...threadIds) as Array<{
      thread_id: string;
      issue_id: string;
      issue_identifier: string;
      title: string;
      url: string;
      state_name: string | null;
      state_type: string | null;
      state_color: string | null;
      priority: number;
      team_key: string | null;
      branch_name: string | null;
      linked_at: string;
    }>;

    for (const row of rows) {
      result[row.thread_id] = {
        threadId: row.thread_id,
        issueId: row.issue_id,
        issueIdentifier: row.issue_identifier,
        title: row.title,
        url: row.url,
        stateName: row.state_name,
        stateType: row.state_type,
        stateColor: row.state_color,
        priority: row.priority,
        teamKey: row.team_key,
        branchName: row.branch_name,
        linkedAt: row.linked_at,
      };
    }
    return result;
  }

  listThreadsForIssue(issueIdOrIdentifier: string): ThreadLinkRecord[] {
    const rows = this.db
      .prepare(
        `SELECT thread_id, issue_id, issue_identifier, title, url,
                state_name, state_type, state_color, priority, team_key,
                branch_name, linked_at, last_commented_at
         FROM thread_links
         WHERE issue_id = ? OR UPPER(issue_identifier) = UPPER(?)
         ORDER BY linked_at DESC`,
      )
      .all(issueIdOrIdentifier, issueIdOrIdentifier) as Array<{
      thread_id: string;
      issue_id: string;
      issue_identifier: string;
      title: string;
      url: string;
      state_name: string | null;
      state_type: string | null;
      state_color: string | null;
      priority: number;
      team_key: string | null;
      branch_name: string | null;
      linked_at: string;
      last_commented_at: string | null;
    }>;

    return rows.map((row) => ({
      threadId: row.thread_id,
      issueId: row.issue_id,
      issueIdentifier: row.issue_identifier,
      title: row.title,
      url: row.url,
      stateName: row.state_name,
      stateType: row.state_type,
      stateColor: row.state_color,
      priority: row.priority,
      teamKey: row.team_key,
      branchName: row.branch_name,
      linkedAt: row.linked_at,
      lastCommentedAt: row.last_commented_at,
    }));
  }

  getLinkedThreadCounts(): Map<string, number> {
    const rows = this.db
      .prepare("SELECT issue_id, COUNT(*) AS count FROM thread_links GROUP BY issue_id")
      .all() as Array<{ issue_id: string; count: number }>;
    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.issue_id, row.count);
    }
    return map;
  }

  markThreadAutoCommented(threadId: string, iso: string): void {
    this.db
      .prepare("UPDATE thread_links SET last_commented_at = ? WHERE thread_id = ?")
      .run(iso, threadId);
  }
}

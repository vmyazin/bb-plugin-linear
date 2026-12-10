import { createHash, randomBytes } from "node:crypto";
import {
  ISSUE_IDENTIFIER_REGEX,
  priorityLabel,
  type LinearComment,
  type LinearIssue,
  type LinearIssueDetail,
  type LinearLabel,
  type LinearProject,
  type LinearSubIssue,
  type LinearTeam,
  type LinearUser,
  type LinearViewer,
  type LinearWorkflowState,
} from "./types";

export const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";
export const LINEAR_OAUTH_AUTHORIZE_URL = "https://linear.app/oauth/authorize";
export const LINEAR_OAUTH_TOKEN_URL = "https://api.linear.app/oauth/token";
export const DEFAULT_LINEAR_OAUTH_SCOPE = "read,write,issues:create,comments:create";

export interface LinearAuthCredentials {
  mode: "api-key" | "oauth";
  token: string;
}

export class LinearApiError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly isAuthError: boolean;

  constructor(
    message: string,
    options?: { status?: number; code?: string; isAuthError?: boolean },
  ) {
    super(message);
    this.name = "LinearApiError";
    this.status = options?.status;
    this.code = options?.code;
    this.isAuthError = options?.isAuthError ?? false;
  }
}

export interface LinearClientOptions {
  credentials: LinearAuthCredentials;
  graphqlUrl?: string;
  fetchImpl?: typeof fetch;
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{
    message?: string;
    extensions?: { code?: string };
  }>;
}

const ISSUE_FIELDS = `
  id
  identifier
  title
  description
  priority
  priorityLabel
  url
  branchName
  createdAt
  updatedAt
  state { id name type color position }
  team { id key name }
  assignee { id name displayName email avatarUrl }
  labels(first: 10) { nodes { id name color } }
  project { id name state color }
`;

function mapWorkflowState(raw: Record<string, unknown> | null | undefined): LinearWorkflowState | null {
  if (!raw || typeof raw.id !== "string") return null;
  return {
    id: raw.id,
    name: String(raw.name ?? ""),
    type: String(raw.type ?? "unstarted"),
    color: String(raw.color ?? "#888888"),
    position: typeof raw.position === "number" ? raw.position : 0,
  };
}

function mapUser(raw: Record<string, unknown> | null | undefined): LinearUser | null {
  if (!raw || typeof raw.id !== "string") return null;
  const name = String(raw.name ?? "");
  return {
    id: raw.id,
    name,
    displayName: String(raw.displayName ?? name),
    email: typeof raw.email === "string" ? raw.email : null,
    avatarUrl: typeof raw.avatarUrl === "string" ? raw.avatarUrl : null,
  };
}

function mapLabel(raw: Record<string, unknown>): LinearLabel {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    color: String(raw.color ?? "#888888"),
  };
}

function mapProject(raw: Record<string, unknown> | null | undefined): LinearProject | null {
  if (!raw || typeof raw.id !== "string") return null;
  return {
    id: raw.id,
    name: String(raw.name ?? ""),
    state: typeof raw.state === "string" ? raw.state : null,
    color: typeof raw.color === "string" ? raw.color : null,
  };
}

function mapIssue(raw: Record<string, unknown>): LinearIssue {
  const priority = typeof raw.priority === "number" ? raw.priority : 0;
  const teamRaw = (raw.team ?? {}) as Record<string, unknown>;
  const labelsRaw = ((raw.labels as { nodes?: unknown[] } | undefined)?.nodes ?? []) as Record<
    string,
    unknown
  >[];
  return {
    id: String(raw.id ?? ""),
    identifier: String(raw.identifier ?? ""),
    title: String(raw.title ?? ""),
    description: typeof raw.description === "string" ? raw.description : null,
    priority,
    priorityLabel:
      typeof raw.priorityLabel === "string" && raw.priorityLabel.length > 0
        ? raw.priorityLabel
        : priorityLabel(priority),
    url: String(raw.url ?? ""),
    branchName: typeof raw.branchName === "string" ? raw.branchName : null,
    state: mapWorkflowState(raw.state as Record<string, unknown> | null | undefined),
    team: {
      id: String(teamRaw.id ?? ""),
      key: String(teamRaw.key ?? ""),
      name: String(teamRaw.name ?? ""),
    },
    assignee: mapUser(raw.assignee as Record<string, unknown> | null | undefined),
    labels: labelsRaw.map(mapLabel),
    project: mapProject(raw.project as Record<string, unknown> | null | undefined),
    createdAt: String(raw.createdAt ?? ""),
    updatedAt: String(raw.updatedAt ?? ""),
  };
}

function mapSubIssue(raw: Record<string, unknown>): LinearSubIssue {
  return {
    id: String(raw.id ?? ""),
    identifier: String(raw.identifier ?? ""),
    title: String(raw.title ?? ""),
    state: mapWorkflowState(raw.state as Record<string, unknown> | null | undefined),
    priority: typeof raw.priority === "number" ? raw.priority : 0,
    url: String(raw.url ?? ""),
  };
}

function mapComment(raw: Record<string, unknown>): LinearComment {
  return {
    id: String(raw.id ?? ""),
    body: String(raw.body ?? ""),
    createdAt: String(raw.createdAt ?? ""),
    updatedAt: String(raw.updatedAt ?? ""),
    user: mapUser(raw.user as Record<string, unknown> | null | undefined),
  };
}

export class LinearClient {
  private readonly credentials: LinearAuthCredentials;
  private readonly graphqlUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LinearClientOptions) {
    this.credentials = options.credentials;
    this.graphqlUrl = options.graphqlUrl ?? LINEAR_GRAPHQL_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private authorizationHeader(): string {
    // Linear Personal API keys are sent raw without "Bearer "; OAuth2 tokens use "Bearer ".
    if (this.credentials.mode === "oauth") {
      return `Bearer ${this.credentials.token}`;
    }
    return this.credentials.token;
  }

  async query<T>(
    query: string,
    variables?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("Linear API request timed out")), 20_000);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeout);
        throw new LinearApiError("Request aborted");
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      const response = await this.fetchImpl(this.graphqlUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: this.authorizationHeader(),
        },
        body: JSON.stringify({ query, variables: variables ?? {} }),
        signal: controller.signal,
      });

      const text = await response.text();
      let payload: GraphQLResponse<T> | null = null;
      try {
        payload = JSON.parse(text) as GraphQLResponse<T>;
      } catch {
        // Non-JSON response handled below
      }

      if (!response.ok) {
        const message =
          payload?.errors?.[0]?.message ||
          `Linear API HTTP ${response.status}: ${text.slice(0, 200)}`;
        const isAuthError = response.status === 401 || response.status === 403;
        throw new LinearApiError(message, {
          status: response.status,
          code: payload?.errors?.[0]?.extensions?.code,
          isAuthError,
        });
      }

      if (payload?.errors && payload.errors.length > 0) {
        const first = payload.errors[0];
        const code = first?.extensions?.code;
        const message = first?.message || "Linear GraphQL request failed";
        const isAuthError =
          code === "AUTHENTICATION_ERROR" ||
          code === "FORBIDDEN" ||
          /authentication|unauthorized|invalid token/i.test(message);
        throw new LinearApiError(message, { code, isAuthError });
      }

      if (!payload?.data) {
        throw new LinearApiError("Linear API returned an empty response");
      }

      return payload.data;
    } catch (error) {
      if (error instanceof LinearApiError) throw error;
      if (error instanceof Error) {
        throw new LinearApiError(error.message);
      }
      throw new LinearApiError(String(error));
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  async getViewer(signal?: AbortSignal): Promise<LinearViewer> {
    const data = await this.query<{
      viewer: {
        id: string;
        name: string;
        displayName: string;
        email?: string | null;
      };
      organization: {
        id: string;
        name: string;
        urlKey: string;
      };
    }>(
      `query Viewer {
        viewer { id name displayName email }
        organization { id name urlKey }
      }`,
      undefined,
      signal,
    );

    return {
      id: data.viewer.id,
      name: data.viewer.name,
      displayName: data.viewer.displayName || data.viewer.name,
      email: data.viewer.email ?? null,
      organizationId: data.organization.id,
      organizationName: data.organization.name,
      organizationUrlKey: data.organization.urlKey,
    };
  }

  async listTeams(signal?: AbortSignal): Promise<LinearTeam[]> {
    // Use flat top-level connections so nested `first` multipliers stay well
    // below Linear's 10,000-point GraphQL complexity limit.
    const data = await this.query<{
      teams: {
        nodes: Array<{ id: string; key: string; name: string }>;
      };
      workflowStates: {
        nodes: Array<Record<string, unknown> & { team?: { id?: string } | null }>;
      };
      issueLabels: {
        nodes: Array<Record<string, unknown> & { team?: { id?: string } | null }>;
      };
      projects: {
        nodes: Array<
          Record<string, unknown> & {
            teams?: { nodes?: Array<{ id: string }> } | null;
          }
        >;
      };
    }>(
      `query ListTeams {
        teams(first: 25) {
          nodes { id key name }
        }
        workflowStates(first: 100) {
          nodes { id name type color position team { id } }
        }
        issueLabels(first: 100) {
          nodes { id name color team { id } }
        }
        projects(first: 50) {
          nodes { id name state color teams(first: 5) { nodes { id } } }
        }
      }`,
      undefined,
      signal,
    );

    const statesByTeam = new Map<string, LinearWorkflowState[]>();
    for (const raw of data.workflowStates.nodes) {
      const teamId = raw.team?.id;
      const state = mapWorkflowState(raw);
      if (!teamId || !state) continue;
      const list = statesByTeam.get(teamId) ?? [];
      list.push(state);
      statesByTeam.set(teamId, list);
    }

    const labelsByTeam = new Map<string, LinearLabel[]>();
    const workspaceLabels: LinearLabel[] = [];
    for (const raw of data.issueLabels.nodes) {
      const label = mapLabel(raw);
      const teamId = raw.team?.id;
      if (teamId) {
        const list = labelsByTeam.get(teamId) ?? [];
        list.push(label);
        labelsByTeam.set(teamId, list);
      } else {
        workspaceLabels.push(label);
      }
    }

    const projectsByTeam = new Map<string, LinearProject[]>();
    for (const raw of data.projects.nodes) {
      const project = mapProject(raw);
      if (!project) continue;
      for (const teamRef of raw.teams?.nodes ?? []) {
        const list = projectsByTeam.get(teamRef.id) ?? [];
        list.push(project);
        projectsByTeam.set(teamRef.id, list);
      }
    }

    return data.teams.nodes.map((team) => ({
      id: team.id,
      key: team.key,
      name: team.name,
      states: (statesByTeam.get(team.id) ?? []).sort((a, b) => a.position - b.position),
      labels: [...(labelsByTeam.get(team.id) ?? []), ...workspaceLabels],
      projects: projectsByTeam.get(team.id) ?? [],
    }));
  }

  async listIssues(
    options: {
      teamId?: string;
      teamKey?: string;
      stateType?: string;
      assignedToMe?: boolean;
      search?: string;
      includeCompleted?: boolean;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<LinearIssue[]> {
    const first = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const trimmedSearch = options.search?.trim();

    if (trimmedSearch && trimmedSearch.length > 0) {
      // If the search looks like an exact identifier (e.g. ENG-42), look it up directly too
      if (ISSUE_IDENTIFIER_REGEX.test(trimmedSearch)) {
        try {
          const single = await this.getIssue(trimmedSearch, signal);
          if (single) return [single];
        } catch {
          // Fall through to searchIssues
        }
      }

      const filter: Record<string, unknown> = {};
      if (options.teamId) filter.team = { id: { eq: options.teamId } };
      else if (options.teamKey) filter.team = { key: { eqIgnoreCase: options.teamKey } };
      if (options.stateType) filter.state = { type: { eq: options.stateType } };
      else if (!options.includeCompleted) {
        filter.state = { type: { nin: ["completed", "canceled"] } };
      }
      if (options.assignedToMe) filter.assignee = { isMe: { eq: true } };

      const data = await this.query<{
        searchIssues: { nodes: Record<string, unknown>[] };
      }>(
        `query SearchIssues($term: String!, $first: Int!, $filter: IssueFilter) {
          searchIssues(term: $term, first: $first, filter: $filter) {
            nodes { ${ISSUE_FIELDS} }
          }
        }`,
        {
          term: trimmedSearch,
          first,
          filter: Object.keys(filter).length > 0 ? filter : undefined,
        },
        signal,
      );
      return data.searchIssues.nodes.map(mapIssue);
    }

    const filter: Record<string, unknown> = {};
    if (options.teamId) {
      filter.team = { id: { eq: options.teamId } };
    } else if (options.teamKey) {
      filter.team = { key: { eqIgnoreCase: options.teamKey } };
    }
    if (options.stateType) {
      filter.state = { type: { eq: options.stateType } };
    } else if (!options.includeCompleted) {
      filter.state = { type: { nin: ["completed", "canceled"] } };
    }
    if (options.assignedToMe) {
      filter.assignee = { isMe: { eq: true } };
    }

    const data = await this.query<{
      issues: { nodes: Record<string, unknown>[] };
    }>(
      `query ListIssues($first: Int!, $filter: IssueFilter) {
        issues(first: $first, filter: $filter, orderBy: updatedAt) {
          nodes { ${ISSUE_FIELDS} }
        }
      }`,
      {
        first,
        filter: Object.keys(filter).length > 0 ? filter : undefined,
      },
      signal,
    );
    return data.issues.nodes.map(mapIssue);
  }

  async getIssue(
    idOrIdentifier: string,
    signal?: AbortSignal,
  ): Promise<Omit<LinearIssueDetail, "linkedThreads"> | null> {
    const trimmed = idOrIdentifier.trim();
    if (!trimmed) return null;

    // Linear's `issue(id: String!)` accepts both UUIDs and identifiers like "ENG-42".
    const data = await this.query<{
      issue: (Record<string, unknown> & {
        comments?: { nodes: Record<string, unknown>[] };
        parent?: Record<string, unknown> | null;
        children?: { nodes: Record<string, unknown>[] };
      }) | null;
    }>(
      `query GetIssue($id: String!) {
        issue(id: $id) {
          ${ISSUE_FIELDS}
          comments(first: 25) {
            nodes {
              id
              body
              createdAt
              updatedAt
              user { id name displayName email avatarUrl }
            }
          }
          parent {
            id identifier title priority url
            state { id name type color position }
          }
          children(first: 25) {
            nodes {
              id identifier title priority url
              state { id name type color position }
            }
          }
        }
      }`,
      { id: trimmed },
      signal,
    );

    if (!data.issue) return null;
    const base = mapIssue(data.issue);
    return {
      ...base,
      comments: (data.issue.comments?.nodes ?? []).map(mapComment),
      parent: data.issue.parent ? mapSubIssue(data.issue.parent) : null,
      children: (data.issue.children?.nodes ?? []).map(mapSubIssue),
    };
  }

  async createIssue(
    input: {
      teamId: string;
      title: string;
      description?: string;
      priority?: number;
      stateId?: string;
      assigneeId?: string;
      labelIds?: string[];
      projectId?: string;
    },
    signal?: AbortSignal,
  ): Promise<LinearIssue> {
    const issueInput: Record<string, unknown> = {
      teamId: input.teamId,
      title: input.title,
    };
    if (input.description !== undefined) issueInput.description = input.description;
    if (input.priority !== undefined) issueInput.priority = input.priority;
    if (input.stateId !== undefined) issueInput.stateId = input.stateId;
    if (input.assigneeId !== undefined) issueInput.assigneeId = input.assigneeId;
    if (input.labelIds !== undefined && input.labelIds.length > 0) {
      issueInput.labelIds = input.labelIds;
    }
    if (input.projectId !== undefined) issueInput.projectId = input.projectId;

    const data = await this.query<{
      issueCreate: {
        success: boolean;
        issue: Record<string, unknown> | null;
      };
    }>(
      `mutation CreateIssue($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue { ${ISSUE_FIELDS} }
        }
      }`,
      { input: issueInput },
      signal,
    );

    if (!data.issueCreate.success || !data.issueCreate.issue) {
      throw new LinearApiError("Failed to create Linear issue");
    }
    return mapIssue(data.issueCreate.issue);
  }

  async updateIssue(
    id: string,
    input: {
      title?: string;
      description?: string | null;
      priority?: number;
      stateId?: string;
      assigneeId?: string | null;
      projectId?: string | null;
    },
    signal?: AbortSignal,
  ): Promise<LinearIssue> {
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.description !== undefined) patch.description = input.description;
    if (input.priority !== undefined) patch.priority = input.priority;
    if (input.stateId !== undefined) patch.stateId = input.stateId;
    if (input.assigneeId !== undefined) patch.assigneeId = input.assigneeId;
    if (input.projectId !== undefined) patch.projectId = input.projectId;

    const data = await this.query<{
      issueUpdate: {
        success: boolean;
        issue: Record<string, unknown> | null;
      };
    }>(
      `mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
        issueUpdate(id: $id, input: $input) {
          success
          issue { ${ISSUE_FIELDS} }
        }
      }`,
      { id, input: patch },
      signal,
    );

    if (!data.issueUpdate.success || !data.issueUpdate.issue) {
      throw new LinearApiError("Failed to update Linear issue");
    }
    return mapIssue(data.issueUpdate.issue);
  }

  async addComment(
    issueId: string,
    body: string,
    signal?: AbortSignal,
  ): Promise<LinearComment> {
    const data = await this.query<{
      commentCreate: {
        success: boolean;
        comment: Record<string, unknown> | null;
      };
    }>(
      `mutation CreateComment($input: CommentCreateInput!) {
        commentCreate(input: $input) {
          success
          comment {
            id
            body
            createdAt
            updatedAt
            user { id name displayName email avatarUrl }
          }
        }
      }`,
      { input: { issueId, body } },
      signal,
    );

    if (!data.commentCreate.success || !data.commentCreate.comment) {
      throw new LinearApiError("Failed to add Linear comment");
    }
    return mapComment(data.commentCreate.comment);
  }
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

export function generateOAuthPkce(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const state = randomBytes(24).toString("base64url");
  return { codeVerifier, codeChallenge, state };
}

export function buildLinearAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope?: string;
}): string {
  const url = new URL(LINEAR_OAUTH_AUTHORIZE_URL);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", params.scope || DEFAULT_LINEAR_OAUTH_SCOPE);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

export interface OAuthTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string | null;
  tokenType: string;
}

export async function exchangeLinearOAuthCode(
  params: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    codeVerifier: string;
    tokenUrl?: string;
    fetchImpl?: typeof fetch;
  },
  signal?: AbortSignal,
): Promise<OAuthTokenResponse> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  const response = await fetchImpl(params.tokenUrl ?? LINEAR_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal,
  });

  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Non-JSON error
  }

  if (!response.ok || typeof json.access_token !== "string") {
    const message =
      typeof json.error_description === "string"
        ? json.error_description
        : typeof json.error === "string"
          ? json.error
          : `Linear OAuth token exchange failed (HTTP ${response.status})`;
    throw new LinearApiError(message, { status: response.status, isAuthError: true });
  }

  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : null;
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresAt:
      expiresIn !== null ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    scope: typeof json.scope === "string" ? json.scope : null,
    tokenType: typeof json.token_type === "string" ? json.token_type : "Bearer",
  };
}

export async function refreshLinearOAuthToken(
  params: {
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    tokenUrl?: string;
    fetchImpl?: typeof fetch;
  },
  signal?: AbortSignal,
): Promise<OAuthTokenResponse> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const response = await fetchImpl(params.tokenUrl ?? LINEAR_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal,
  });

  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Non-JSON error
  }

  if (!response.ok || typeof json.access_token !== "string") {
    const message =
      typeof json.error_description === "string"
        ? json.error_description
        : typeof json.error === "string"
          ? json.error
          : `Linear OAuth token refresh failed (HTTP ${response.status})`;
    throw new LinearApiError(message, { status: response.status, isAuthError: true });
  }

  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : null;
  return {
    accessToken: json.access_token,
    refreshToken:
      typeof json.refresh_token === "string" ? json.refresh_token : params.refreshToken,
    expiresAt:
      expiresIn !== null ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    scope: typeof json.scope === "string" ? json.scope : null,
    tokenType: typeof json.token_type === "string" ? json.token_type : "Bearer",
  };
}

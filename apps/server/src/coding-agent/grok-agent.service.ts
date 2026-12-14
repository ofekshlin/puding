import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "../config/config.service";
import { CredentialStore } from "../credentials/credential-store";
import { GrokSecret } from "../credentials/credential.types";
import {
  AgentMessage,
  AgentNotConnectedError,
  AgentPullRequest,
  AgentSession,
  AgentSessionState,
  CodingAgentError,
  CodingAgentService,
  ListSessionsOptions,
  StartSessionInput,
} from "../devin/coding-agent.interface";

const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;
const MAX_RUN_PAGES = 20;
const TITLE_MAX_CHARS = 60;
const ACTIVE_RUN_STATUSES = new Set([
  "CREATING",
  "RUNNING",
  "WAITING_FOR_BACKGROUND_WORK",
]);
const REPO_SLUG_PATTERN = /^[\w.-]+\/[\w.-]+$/;

interface GrokRunBranch {
  repoUrl?: string;
  branch?: string;
  prUrl?: string;
}

interface GrokRun {
  id: string;
  agentId?: string;
  status: string;
  prompt?: { text?: string };
  result?: string | null;
  error?: string | null;
  git?: { branches?: GrokRunBranch[] };
  createdAt?: string | number;
  updatedAt?: string | number;
}

interface GrokAgent {
  id: string;
  name?: string | null;
  status?: string;
  latestRunId?: string | null;
  url?: string | null;
  createdAt?: string | number;
  updatedAt?: string | number;
}

interface GrokCreateResponse {
  agent?: GrokAgent;
  run?: GrokRun;
  id?: string;
  name?: string | null;
  status?: string;
  latestRunId?: string | null;
  url?: string | null;
  updatedAt?: string | number;
}

interface GrokAgentList {
  items?: GrokAgent[];
  agents?: GrokAgent[];
  nextCursor?: string;
}

interface GrokRunList {
  items?: GrokRun[];
  runs?: GrokRun[];
  nextCursor?: string;
}

@Injectable()
export class GrokAgentService extends CodingAgentService {
  private readonly logger = new Logger(GrokAgentService.name);

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(CredentialStore) private readonly credentials: CredentialStore,
  ) {
    super();
  }

  isConfigured(): boolean {
    return (
      !this.configService.isPreview() ||
      this.configService.isGrokEnabledInPreview()
    );
  }

  async startSession(
    userId: string,
    input: StartSessionInput,
  ): Promise<AgentSession> {
    const task = input.task.trim();
    if (!task) {
      throw new CodingAgentError("I need a task to give Grok.");
    }
    const repoUrl = await this.resolveRepoUrl(userId, input.repo);
    const modelId = await this.resolveModel(userId, input.model);
    await this.assertActiveSessionCapacity(userId);

    const body: Record<string, unknown> = {
      prompt: { text: GrokAgentService.buildPrompt(task, input.intent) },
      name: GrokAgentService.buildTitle(task),
      mode: input.intent === "plan" ? "plan" : "agent",
      autoCreatePR: input.intent === "build",
    };
    if (repoUrl) body.repos = [{ url: repoUrl }];
    if (modelId) body.model = { id: modelId };

    this.logger.log(
      `Starting Grok ${input.intent} agent${repoUrl ? ` on ${repoUrl}` : ""}.`,
    );
    const created = await this.request<GrokCreateResponse>(
      userId,
      "POST",
      "/v1/agents",
      body,
    );
    const agent: GrokAgent = created.agent ?? {
      id: created.id ?? "",
      name: created.name,
      status: created.status ?? "ACTIVE",
      latestRunId: created.latestRunId ?? created.run?.id,
      url: created.url,
      updatedAt: created.updatedAt,
    };
    return GrokAgentService.toAgentSession(agent, created.run);
  }

  async listSessions(
    userId: string,
    opts: ListSessionsOptions = {},
  ): Promise<AgentSession[]> {
    const limit = Math.min(opts.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT);
    const query = new URLSearchParams({
      limit: String(limit),
      includeArchived: "false",
    });
    const page = await this.request<GrokAgentList>(
      userId,
      "GET",
      `/v1/agents?${query.toString()}`,
    );
    const rawAgents = page.items ?? page.agents ?? [];
    const hydrated = await Promise.all(
      rawAgents.map(async (agent) => {
        const run = agent.latestRunId
          ? await this.tryGetRun(userId, agent.id, agent.latestRunId)
          : undefined;
        return GrokAgentService.toAgentSession(agent, run);
      }),
    );
    return hydrated
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  async getSession(userId: string, id: string): Promise<AgentSession> {
    const agent = await this.request<GrokAgent>(
      userId,
      "GET",
      `/v1/agents/${encodeURIComponent(id)}`,
    );
    const run = agent.latestRunId
      ? await this.tryGetRun(userId, agent.id, agent.latestRunId)
      : undefined;
    return GrokAgentService.toAgentSession(agent, run);
  }

  async getMessages(
    userId: string,
    id: string,
    opts: { last?: number } = {},
  ): Promise<AgentMessage[]> {
    const runs: GrokRun[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < MAX_RUN_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(MAX_LIST_LIMIT) });
      if (cursor) query.set("cursor", cursor);

      const result = await this.request<GrokRunList>(
        userId,
        "GET",
        `/v1/agents/${encodeURIComponent(id)}/runs?${query.toString()}`,
      );
      runs.push(...(result.items ?? result.runs ?? []));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }

    // List runs returns newest first; reverse into chronological order.
    const messages: AgentMessage[] = [];
    for (const run of runs.reverse()) {
      const promptText = run.prompt?.text?.trim();
      if (promptText) {
        messages.push({
          from: "user",
          text: promptText,
          at: GrokAgentService.toMillis(run.createdAt),
        });
      }
      const replyText = run.result?.trim();
      if (replyText) {
        messages.push({
          from: "agent",
          text: replyText,
          at: GrokAgentService.toMillis(run.updatedAt ?? run.createdAt),
        });
      }
    }

    return opts.last ? messages.slice(-opts.last) : messages;
  }

  async sendMessage(
    userId: string,
    id: string,
    text: string,
  ): Promise<AgentSession> {
    const message = text.trim();
    if (!message) {
      throw new CodingAgentError("There's nothing to send to Grok.");
    }
    const agent = await this.request<GrokAgent>(
      userId,
      "GET",
      `/v1/agents/${encodeURIComponent(id)}`,
    );
    const path = `/v1/agents/${encodeURIComponent(id)}/runs`;
    const isActive = agent.status === "ACTIVE";
    const body: Record<string, unknown> = {
      prompt: { text: message },
      ...(isActive ? { delivery: "steer" } : {}),
    };

    let run: GrokRun;
    try {
      run = await this.request<GrokRun>(userId, "POST", path, body);
    } catch (error) {
      if (
        !isActive &&
        error instanceof CodingAgentError &&
        error.status === 409
      ) {
        run = await this.request<GrokRun>(userId, "POST", path, {
          prompt: { text: message },
          delivery: "steer",
        });
      } else {
        throw error;
      }
    }

    return GrokAgentService.toAgentSession(
      { ...agent, status: "ACTIVE", latestRunId: run.id ?? agent.latestRunId },
      run,
    );
  }

  async stopSession(userId: string, id: string): Promise<void> {
    const agent = await this.request<GrokAgent>(
      userId,
      "GET",
      `/v1/agents/${encodeURIComponent(id)}`,
    );
    if (agent.latestRunId && agent.status === "ACTIVE") {
      try {
        await this.request<unknown>(
          userId,
          "POST",
          `/v1/agents/${encodeURIComponent(id)}/runs/${encodeURIComponent(agent.latestRunId)}/cancel`,
        );
      } catch (error) {
        if (!(error instanceof CodingAgentError && error.status === 409)) {
          throw error;
        }
      }
    }
    await this.request<unknown>(
      userId,
      "POST",
      `/v1/agents/${encodeURIComponent(id)}/archive`,
    );
    this.logger.log(`Stopped and archived Grok agent ${id}.`);
  }

  public static buildPrompt(
    task: string,
    intent: StartSessionInput["intent"],
  ): string {
    if (intent === "plan") {
      return [
        "Investigate the repository and produce an implementation plan for the task below.",
        "Do NOT write code or open a PR. Send the plan, then wait for my approval.",
        "",
        `Task: ${task}`,
      ].join("\n");
    }
    return `${task}\n\nOpen a PR when done.`;
  }

  public static buildTitle(task: string): string {
    const singleLine = task.replace(/\s+/g, " ").trim();
    if (singleLine.length <= TITLE_MAX_CHARS) return singleLine;
    const cut = singleLine.slice(0, TITLE_MAX_CHARS);
    const lastSpace = cut.lastIndexOf(" ");
    return `${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }

  public static normalizeRepoUrl(repo: string): string {
    const trimmed = repo.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (REPO_SLUG_PATTERN.test(trimmed)) {
      return `https://github.com/${trimmed}`;
    }
    return trimmed;
  }

  public static mapState(
    agentStatus?: string | null,
    runStatus?: string | null,
    runError?: string | null,
  ): { state: AgentSessionState; reason?: string } {
    if (agentStatus === "ARCHIVED") {
      return { state: "stopped", reason: "archived" };
    }
    if (runStatus) {
      if (ACTIVE_RUN_STATUSES.has(runStatus)) {
        return { state: "working" };
      }
      if (runStatus === "FINISHED") {
        return { state: "finished" };
      }
      if (
        runStatus === "ERROR" ||
        runStatus === "CANCELLED" ||
        runStatus === "EXPIRED"
      ) {
        return {
          state: "stopped",
          reason: runError?.trim() || runStatus.toLowerCase(),
        };
      }
    }
    if (agentStatus === "ACTIVE") return { state: "working" };
    if (agentStatus === "IDLE") return { state: "finished" };
    return { state: "stopped" };
  }

  public static toAgentSession(
    agent: GrokAgent,
    run?: GrokRun,
  ): AgentSession {
    const { state, reason } = GrokAgentService.mapState(
      agent.status,
      run?.status,
      run?.error,
    );
    const pullRequests: AgentPullRequest[] = (run?.git?.branches ?? [])
      .map((branch) => branch.prUrl)
      .filter((url): url is string => Boolean(url))
      .map((url) => ({ url }));

    return {
      id: agent.id,
      title: agent.name?.trim() || "Untitled Grok agent",
      state,
      ...(reason && { stateReason: reason }),
      url: agent.url || `https://grok.com/build/agents/${agent.id}`,
      tags: [],
      pullRequests,
      updatedAt: GrokAgentService.toMillis(
        run?.updatedAt ?? agent.updatedAt ?? agent.createdAt,
      ),
    };
  }

  private async tryGetRun(
    userId: string,
    agentId: string,
    runId: string,
  ): Promise<GrokRun | undefined> {
    try {
      return await this.request<GrokRun>(
        userId,
        "GET",
        `/v1/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`,
      );
    } catch (error) {
      this.logger.warn(
        `Could not hydrate run ${runId} for agent ${agentId}: ${(error as Error).message}`,
      );
      return undefined;
    }
  }

  private async resolveRepoUrl(
    userId: string,
    spoken?: string,
  ): Promise<string | undefined> {
    const settings = (await this.credentials.get(userId, "grok"))?.settings;
    const aliases = GrokAgentService.readAliases(
      settings?.repoAliases,
      this.configService.getGrokRepoAliases(),
    );
    const defaultRepo =
      (typeof settings?.defaultRepo === "string" && settings.defaultRepo) ||
      this.configService.getGrokDefaultRepo();

    const raw = spoken?.trim();
    if (!raw) {
      return defaultRepo
        ? GrokAgentService.normalizeRepoUrl(defaultRepo)
        : undefined;
    }
    const lower = raw.toLowerCase();
    if (aliases[lower]) {
      return GrokAgentService.normalizeRepoUrl(aliases[lower]);
    }
    if (/^https?:\/\//i.test(raw) || REPO_SLUG_PATTERN.test(raw)) {
      return GrokAgentService.normalizeRepoUrl(raw);
    }
    for (const [alias, repo] of Object.entries(aliases)) {
      if (lower.includes(alias) || alias.includes(lower)) {
        return GrokAgentService.normalizeRepoUrl(repo);
      }
    }
    const known = Object.keys(aliases);
    throw new CodingAgentError(
      known.length
        ? `I don't know a repo called "${raw}". Known repos are: ${known.join(", ")}.`
        : `I don't know a repo called "${raw}". Say it as owner slash name.`,
    );
  }

  private async resolveModel(
    userId: string,
    explicit?: string,
  ): Promise<string | undefined> {
    if (explicit?.trim()) return explicit.trim();
    const settings = (await this.credentials.get(userId, "grok"))?.settings;
    if (typeof settings?.defaultModel === "string" && settings.defaultModel.trim()) {
      return settings.defaultModel.trim();
    }
    return this.configService.getGrokDefaultModel();
  }

  private async assertActiveSessionCapacity(userId: string): Promise<void> {
    const cap = this.configService.getGrokMaxActiveAgents();
    const sessions = await this.listSessions(userId, { limit: MAX_LIST_LIMIT });
    const active = sessions.filter((s) => s.state === "working").length;
    if (active >= cap) {
      throw new CodingAgentError(
        `You already have ${active} active Grok ${active === 1 ? "agent" : "agents"} running (limit ${cap}). Stop one or wait for a run to finish first.`,
      );
    }
  }

  private async secretFor(userId: string): Promise<GrokSecret> {
    const cred = await this.credentials.get(userId, "grok");
    if (!cred?.secret?.apiKey) {
      throw new AgentNotConnectedError();
    }
    return cred.secret;
  }

  private async request<T>(
    userId: string,
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const { apiKey } = await this.secretFor(userId);
    const url = `${this.configService.getGrokAgentsApiBase()}${path}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.error(
        `Grok ${method} ${path} failed: ${(error as Error).message}`,
      );
      throw new CodingAgentError(
        "I couldn't reach Grok right now. Try again in a moment.",
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      this.logger.error(
        `Grok ${method} ${path} returned ${response.status}: ${detail.slice(0, 200)}`,
      );
      if (response.status === 401 || response.status === 403) {
        throw new CodingAgentError(
          "Grok rejected the API key. Check your Grok Build key in Settings.",
          response.status,
        );
      }
      if (response.status === 404) {
        throw new CodingAgentError("I couldn't find that Grok agent.", 404);
      }
      if (response.status === 409) {
        throw new CodingAgentError(
          "That Grok agent is currently busy.",
          409,
        );
      }
      if (response.status === 429) {
        throw new CodingAgentError(
          "Grok is rate-limiting requests right now. Try again in a moment.",
          429,
        );
      }
      throw new CodingAgentError(
        `Grok returned an error (${response.status}).`,
        response.status,
      );
    }

    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : (undefined as T);
  }

  private static readAliases(
    raw: unknown,
    fallback: Record<string, string>,
  ): Record<string, string> {
    if (!raw || typeof raw !== "object") return fallback;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) {
        out[k.trim().toLowerCase()] = v.trim();
      }
    }
    return Object.keys(out).length ? out : fallback;
  }

  private static toMillis(value?: string | number | null): number {
    if (typeof value === "number") {
      return value > 1e12 ? value : value * 1000;
    }
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return 0;
  }
}

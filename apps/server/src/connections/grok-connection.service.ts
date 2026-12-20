import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "../config/config.service";
import { CredentialStore } from "../credentials/credential-store";
import { ConnectionSummary } from "../credentials/credential.types";

const VALIDATION_TIMEOUT_MS = 10_000;
const REPO_PATTERN = /^(?:[\w.-]+\/[\w.-]+|https?:\/\/\S+)$/i;

export interface GrokConnectionInput {
  apiKey?: unknown;
  defaultRepo?: unknown;
  repoAliases?: unknown;
  defaultModel?: unknown;
}

/** Why a Grok Build key was refused; the settings form shows a message per reason. */
export type GrokKeyProblem =
  | "missing_key"
  | "invalid_repo"
  | "rejected"
  | "unreachable"
  | "disabled";

export class GrokKeyError extends Error {
  constructor(public readonly reason: GrokKeyProblem) {
    super(reason);
    this.name = "GrokKeyError";
  }
}

/**
 * Validates a pasted Grok Build API key against the Cloud Agents API v1 and
 * stores it, with the user's default repo, aliases, and optional default model.
 */
@Injectable()
export class GrokConnectionService {
  private readonly logger = new Logger(GrokConnectionService.name);

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(CredentialStore) private readonly credentials: CredentialStore,
  ) {}

  public async connect(
    userId: string,
    input: GrokConnectionInput,
  ): Promise<ConnectionSummary> {
    if (this.config.isPreview() && !this.config.isGrokEnabledInPreview()) {
      throw new GrokKeyError("disabled");
    }
    const apiKey = GrokConnectionService.text(input.apiKey);
    if (!apiKey) throw new GrokKeyError("missing_key");

    const defaultRepo = GrokConnectionService.text(input.defaultRepo);
    const repoAliases = GrokConnectionService.aliases(input.repoAliases);
    const defaultModel = GrokConnectionService.text(input.defaultModel);
    const repos = [defaultRepo, ...Object.values(repoAliases)].filter(
      (repo): repo is string => Boolean(repo),
    );
    if (repos.some((repo) => !REPO_PATTERN.test(repo))) {
      throw new GrokKeyError("invalid_repo");
    }

    await this.validate(apiKey);

    const keyHint = GrokConnectionService.hint(apiKey);
    const settings: Record<string, unknown> = {
      repoAliases,
      keyHint,
    };
    if (defaultRepo) settings.defaultRepo = defaultRepo;
    if (defaultModel) settings.defaultModel = defaultModel;

    const accountLabel = defaultRepo ?? keyHint;
    await this.credentials.save(userId, {
      provider: "grok",
      kind: "static_token",
      secret: { apiKey },
      settings,
      accountLabel,
    });
    this.logger.log(`Grok Build connected for user ${userId}.`);

    const summary = (await this.credentials.listConnected(userId)).find(
      (connection) => connection.provider === "grok",
    );
    return (
      summary ?? {
        provider: "grok",
        kind: "static_token",
        source: "db",
        settings,
        accountLabel,
      }
    );
  }

  /** One cheap authenticated call proves the API key is accepted. */
  private async validate(apiKey: string): Promise<void> {
    let response: Response;
    try {
      response = await fetch(
        `${this.config.getGrokAgentsApiBase()}/v1/agents?limit=1`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VALIDATION_TIMEOUT_MS),
        },
      );
    } catch (error) {
      this.logger.warn(
        `Grok key validation could not reach Grok Build: ${(error as Error).message}`,
      );
      throw new GrokKeyError("unreachable");
    }
    if (response.ok) return;
    this.logger.warn(`Grok key validation returned ${response.status}.`);
    throw new GrokKeyError(
      response.status === 401 || response.status === 403
        ? "rejected"
        : "unreachable",
    );
  }

  /** `grok_…abcd`: enough to recognise the key, never enough to use it. */
  public static hint(apiKey: string): string {
    const prefix = apiKey.includes("_") ? apiKey.split("_")[0] + "_" : "";
    return `${prefix}…${apiKey.slice(-4)}`;
  }

  private static text(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  }

  /** Accepts `{ alias: "owner/repo" }` or the env-style `alias=owner/repo, …` string. */
  private static aliases(value: unknown): Record<string, string> {
    const entries: [string, unknown][] =
      typeof value === "string"
        ? value
            .split(",")
            .map((pair) => pair.split("=") as [string, string])
            .filter((pair) => pair.length === 2)
        : value && typeof value === "object"
          ? Object.entries(value)
          : [];
    const aliases: Record<string, string> = {};
    for (const [alias, repo] of entries) {
      const name = alias.trim().toLowerCase();
      if (name && typeof repo === "string" && repo.trim()) {
        aliases[name] = repo.trim();
      }
    }
    return aliases;
  }
}

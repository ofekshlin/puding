import { ConfigService } from "../config/config.service";
import { CredentialStore } from "../credentials/credential-store";
import {
  AgentNotConnectedError,
  CodingAgentError,
} from "../devin/coding-agent.interface";
import { GrokAgentService } from "./grok-agent.service";

function makeConfig(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    isPreview: () => Boolean(overrides.preview),
    isGrokEnabledInPreview: () => Boolean(overrides.enabledInPreview),
    getGrokAgentsApiBase: () =>
      (overrides.apiBase as string) ?? "https://api.cursor.com",
    getGrokDefaultRepo: () => overrides.defaultRepo as string | undefined,
    getGrokRepoAliases: () =>
      (overrides.repoAliases as Record<string, string>) ?? {},
    getGrokDefaultModel: () => overrides.defaultModel as string | undefined,
    getGrokMaxActiveAgents: () => (overrides.maxActive as number) ?? 3,
  } as unknown as ConfigService;
}

function makeCredentials(
  secret: { apiKey: string } | null = { apiKey: "grok_test_key" },
  settings: Record<string, unknown> = {},
) {
  return {
    get: jest.fn(async () =>
      secret
        ? {
            provider: "grok" as const,
            kind: "static_token" as const,
            secret,
            settings,
          }
        : null,
    ),
  } as unknown as CredentialStore;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GrokAgentService", () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.MockedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("gates preview environments by GROK_ENABLE_IN_PREVIEW", () => {
    expect(
      new GrokAgentService(
        makeConfig({ preview: true, enabledInPreview: false }),
        makeCredentials(),
      ).isConfigured(),
    ).toBe(false);
    expect(
      new GrokAgentService(
        makeConfig({ preview: true, enabledInPreview: true }),
        makeCredentials(),
      ).isConfigured(),
    ).toBe(true);
    expect(
      new GrokAgentService(
        makeConfig({ preview: false }),
        makeCredentials(),
      ).isConfigured(),
    ).toBe(true);
  });

  it("creates a plan agent with normalized GitHub repo URL and optional model", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ items: [] })) // capacity check
      .mockResolvedValueOnce(
        jsonResponse({
          agent: {
            id: "bc-123",
            name: "Plan dark mode",
            status: "ACTIVE",
            latestRunId: "run-1",
            url: "https://grok.com/build/agents/bc-123",
            updatedAt: "2026-12-14T10:00:00Z",
          },
          run: {
            id: "run-1",
            status: "RUNNING",
            updatedAt: "2026-12-14T10:00:05Z",
          },
        }),
      );

    const service = new GrokAgentService(
      makeConfig({ defaultModel: "grok-4.7" }),
      makeCredentials(
        { apiKey: "grok_secret" },
        { defaultRepo: "ofekshlin/puding", repoAliases: { app: "ofekshlin/puding" } },
      ),
    );

    const session = await service.startSession("u1", {
      task: "Plan dark mode",
      repo: "app",
      intent: "plan",
    });

    expect(session.id).toBe("bc-123");
    expect(session.state).toBe("working");
    expect(session.url).toBe("https://grok.com/build/agents/bc-123");

    const [postUrl, postInit] = fetchMock.mock.calls[1];
    expect(postUrl).toBe("https://api.cursor.com/v1/agents");
    expect(postInit?.method).toBe("POST");
    expect(postInit?.headers).toMatchObject({
      Authorization: "Bearer grok_secret",
    });
    const sent = JSON.parse(String(postInit?.body));
    expect(sent.mode).toBe("plan");
    expect(sent.autoCreatePR).toBe(false);
    expect(sent.repos).toEqual([{ url: "https://github.com/ofekshlin/puding" }]);
    expect(sent.model).toEqual({ id: "grok-4.7" });
    expect(sent.prompt.text).toContain("Do NOT write code or open a PR");
  });

  it("rejects starting a new agent when active capacity is reached", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            { id: "bc-1", status: "ACTIVE", latestRunId: "r-1" },
          ],
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: "r-1", status: "RUNNING" }));

    const service = new GrokAgentService(
      makeConfig({ maxActive: 1 }),
      makeCredentials(),
    );

    await expect(
      service.startSession("u1", { task: "Build feature", intent: "build" }),
    ).rejects.toThrow(/already have 1 active Grok agent/);
  });

  it("lists agents, hydrates latest run PR URLs, and sorts newest first", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "bc-old",
              name: "Old task",
              status: "IDLE",
              latestRunId: "r-old",
              updatedAt: "2026-12-14T08:00:00Z",
            },
            {
              id: "bc-new",
              name: "New task",
              status: "IDLE",
              latestRunId: "r-new",
              updatedAt: "2026-12-14T09:00:00Z",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: "r-old",
          status: "FINISHED",
          updatedAt: "2026-12-14T08:05:00Z",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: "r-new",
          status: "FINISHED",
          git: {
            branches: [
              {
                repoUrl: "https://github.com/ofekshlin/puding",
                branch: "cursor/dark-mode",
                prUrl: "https://github.com/ofekshlin/puding/pull/99",
              },
            ],
          },
          updatedAt: "2026-12-14T09:05:00Z",
        }),
      );

    const service = new GrokAgentService(makeConfig(), makeCredentials());
    const sessions = await service.listSessions("u1");

    expect(sessions.map((s) => s.id)).toEqual(["bc-new", "bc-old"]);
    expect(sessions[0].state).toBe("finished");
    expect(sessions[0].pullRequests).toEqual([
      { url: "https://github.com/ofekshlin/puding/pull/99" },
    ]);
  });

  it("assembles chronological messages from run history", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        items: [
          {
            id: "r-2",
            status: "FINISHED",
            prompt: { text: "Use pnpm" },
            result: "Updated to pnpm.",
            createdAt: "2026-12-14T10:10:00Z",
            updatedAt: "2026-12-14T10:12:00Z",
          },
          {
            id: "r-1",
            status: "FINISHED",
            prompt: { text: "Plan dark mode" },
            result: "Here is the plan.",
            createdAt: "2026-12-14T10:00:00Z",
            updatedAt: "2026-12-14T10:05:00Z",
          },
        ],
      }),
    );

    const service = new GrokAgentService(makeConfig(), makeCredentials());
    const messages = await service.getMessages("u1", "bc-123");

    expect(messages.map((m) => [m.from, m.text])).toEqual([
      ["user", "Plan dark mode"],
      ["agent", "Here is the plan."],
      ["user", "Use pnpm"],
      ["agent", "Updated to pnpm."],
    ]);
  });

  it("uses delivery='steer' when messaging an ACTIVE agent and plain run when IDLE", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: "bc-123", name: "Task", status: "ACTIVE" }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: "r-2", status: "RUNNING" }));

    const service = new GrokAgentService(makeConfig(), makeCredentials());
    await service.sendMessage("u1", "bc-123", "Use pnpm");

    const [, postInit] = fetchMock.mock.calls[1];
    expect(JSON.parse(String(postInit?.body))).toEqual({
      prompt: { text: "Use pnpm" },
      delivery: "steer",
    });
  });

  it("cancels an active run and archives the agent on stopSession", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          id: "bc-123",
          status: "ACTIVE",
          latestRunId: "r-9",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ status: "CANCELLED" }))
      .mockResolvedValueOnce(jsonResponse({ status: "ARCHIVED" }));

    const service = new GrokAgentService(makeConfig(), makeCredentials());
    await service.stopSession("u1", "bc-123");

    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://api.cursor.com/v1/agents/bc-123/runs/r-9/cancel",
    );
    expect(fetchMock.mock.calls[2][0]).toBe(
      "https://api.cursor.com/v1/agents/bc-123/archive",
    );
  });

  it("rejects an unrecognized repo alias instead of falling back to the default repo", async () => {
    const service = new GrokAgentService(makeConfig(), makeCredentials());
    await expect(
      service.startSession("u1", {
        task: "Fix login",
        intent: "build",
        repo: "nonexistent-repo",
      }),
    ).rejects.toThrow(/don't know a repo called "nonexistent-repo"/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws AgentNotConnectedError when user has no grok credential", async () => {
    const service = new GrokAgentService(makeConfig(), makeCredentials(null));
    await expect(service.listSessions("u1")).rejects.toBeInstanceOf(
      AgentNotConnectedError,
    );
  });

  it("translates 401 and network failures into spoken-friendly CodingAgentError", async () => {
    fetchMock.mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
    const service = new GrokAgentService(makeConfig(), makeCredentials());
    await expect(service.getSession("u1", "bc-1")).rejects.toBeInstanceOf(
      CodingAgentError,
    );

    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(service.getSession("u1", "bc-1")).rejects.toThrow(
      /couldn't reach Grok/,
    );
  });
});

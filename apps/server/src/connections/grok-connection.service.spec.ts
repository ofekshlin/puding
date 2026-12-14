import { ConfigService } from "../config/config.service";
import { CredentialStore } from "../credentials/credential-store";
import {
  GrokConnectionService,
  GrokKeyError,
} from "./grok-connection.service";

describe("GrokConnectionService", () => {
  const credentials = {
    save: jest.fn(),
    listConnected: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<CredentialStore>;
  const config = {
    isPreview: () => false,
    isGrokEnabledInPreview: () => false,
    getGrokAgentsApiBase: () => "https://api.cursor.com",
  } as unknown as ConfigService;
  const service = new GrokConnectionService(config, credentials);
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    credentials.listConnected.mockResolvedValue([]);
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  async function reason(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      expect(error).toBeInstanceOf(GrokKeyError);
      return (error as GrokKeyError).reason;
    }
    throw new Error("expected a GrokKeyError");
  }

  it("validates the key against Grok Build and stores it encrypted with settings", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ agents: [] }), { status: 200 }));
    global.fetch = fetchMock as typeof fetch;

    const summary = await service.connect("u1", {
      apiKey: "grok_secret_1234",
      defaultRepo: "ofekshlin/puding",
      repoAliases: "puding=ofekshlin/puding, web=ofekshlin/site",
      defaultModel: "grok-4.7",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.cursor.com/v1/agents?limit=1",
      expect.objectContaining({
        headers: { Authorization: "Bearer grok_secret_1234" },
      }),
    );
    expect(credentials.save).toHaveBeenCalledWith("u1", {
      provider: "grok",
      kind: "static_token",
      secret: { apiKey: "grok_secret_1234" },
      settings: {
        defaultRepo: "ofekshlin/puding",
        defaultModel: "grok-4.7",
        repoAliases: {
          puding: "ofekshlin/puding",
          web: "ofekshlin/site",
        },
        keyHint: "grok_…1234",
      },
      accountLabel: "ofekshlin/puding",
    });
    expect(summary).toMatchObject({
      provider: "grok",
      accountLabel: "ofekshlin/puding",
    });
  });

  it("refuses missing keys and bad repos without calling Grok Build", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;

    expect(await reason(service.connect("u1", {}))).toBe("missing_key");
    expect(
      await reason(
        service.connect("u1", {
          apiKey: "grok_1234",
          defaultRepo: "not a repo",
        }),
      ),
    ).toBe("invalid_repo");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps Grok Build responses onto rejected or unreachable", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockRejectedValueOnce(new Error("offline")) as typeof fetch;

    expect(await reason(service.connect("u1", { apiKey: "grok_1" }))).toBe(
      "rejected",
    );
    expect(await reason(service.connect("u1", { apiKey: "grok_1" }))).toBe(
      "unreachable",
    );
    expect(await reason(service.connect("u1", { apiKey: "grok_1" }))).toBe(
      "unreachable",
    );
  });

  it("is off on previews where Grok is disabled", async () => {
    const preview = new GrokConnectionService(
      {
        isPreview: () => true,
        isGrokEnabledInPreview: () => false,
        getGrokAgentsApiBase: () => "https://api.cursor.com",
      } as unknown as ConfigService,
      credentials,
    );
    expect(await reason(preview.connect("u1", { apiKey: "grok_1" }))).toBe(
      "disabled",
    );
  });
});

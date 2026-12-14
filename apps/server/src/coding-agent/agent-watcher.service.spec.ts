import { ConnectionEvents } from "../credentials/connection-events";
import { ConfigService } from "../config/config.service";
import { AgentSession, CodingAgentService } from "./coding-agent.interface";
import { AgentUpdateSubscriber, AgentWatcher } from "./agent-watcher.service";
import { DilemmaParser } from "./dilemma-parser.service";
import { SpokenReader } from "./spoken-reader.service";

const session = (state: AgentSession["state"]): AgentSession => ({
  id: "bc-dark",
  title: "Add dark mode toggle",
  state,
  url: "https://build.grok.com/agents/bc-dark",
  tags: [],
  pullRequests: [],
  updatedAt: 0,
});

describe("AgentWatcher", () => {
  let agent: jest.Mocked<CodingAgentService>;
  let config: jest.Mocked<ConfigService>;
  let reader: SpokenReader;
  let watcher: AgentWatcher;
  let subscriber: AgentUpdateSubscriber & { onAgentUpdate: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    agent = {
      isConfigured: jest.fn().mockReturnValue(true),
      listSessions: jest.fn().mockResolvedValue([session("working")]),
      getMessages: jest.fn().mockResolvedValue([]),
    } as any;
    config = {
      isPreview: jest.fn().mockReturnValue(false),
      isGrokEnabledInPreview: jest.fn().mockReturnValue(false),
      getGrokPollIntervalMs: jest.fn().mockReturnValue(20000),
      getGrokMaxWatchedUsers: jest.fn().mockReturnValue(10),
    } as any;
    reader = new SpokenReader();
    watcher = new AgentWatcher(
      agent,
      config,
      new DilemmaParser(),
      reader,
      new ConnectionEvents(),
    );
    subscriber = { sessionId: "conv", userId: "u1", onAgentUpdate: jest.fn() };
  });

  afterEach(() => {
    watcher.onModuleDestroy();
    jest.useRealTimers();
  });

  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  it("seeds state on the first poll without announcing", async () => {
    agent.listSessions.mockResolvedValue([session("finished")]);
    watcher.subscribe(subscriber);
    await flush();
    expect(agent.listSessions).toHaveBeenCalledTimes(1);
    expect(subscriber.onAgentUpdate).not.toHaveBeenCalled();
  });

  it("announces a transition into a finished state with a card and a note", async () => {
    watcher.subscribe(subscriber);
    await flush();

    agent.listSessions.mockResolvedValue([session("finished")]);
    agent.getMessages.mockResolvedValue([
      { from: "agent", text: "I opened the PR. All checks pass.", at: 1 },
    ]);
    await watcher.poll("u1");

    expect(subscriber.onAgentUpdate).toHaveBeenCalledTimes(1);
    const update = subscriber.onAgentUpdate.mock.calls[0][0];
    expect(update.note).toContain(
      '[Grok update] Session "Add dark mode toggle" is now finished.',
    );
    expect(update.note).not.toContain("I opened the PR");
    expect(update.card).toMatchObject({
      type: "grok",
      data: {
        kind: "session",
        state: "finished",
        latestMessage: "I opened the PR. All checks pass.",
      },
    });

    await watcher.poll("u1");
    expect(subscriber.onAgentUpdate).toHaveBeenCalledTimes(1);
  });

  it("does not announce transitions into working or asleep", async () => {
    agent.listSessions.mockResolvedValue([session("waiting_for_user")]);
    watcher.subscribe(subscriber);
    await flush();
    agent.listSessions.mockResolvedValue([session("working")]);
    await watcher.poll("u1");
    agent.listSessions.mockResolvedValue([session("sleeping")]);
    await watcher.poll("u1");
    expect(subscriber.onAgentUpdate).not.toHaveBeenCalled();
  });

  it("maps a finished Grok run with a dilemma to waiting_for_user and primes the reader", async () => {
    watcher.subscribe(subscriber);
    await flush();

    agent.listSessions.mockResolvedValue([session("finished")]);
    agent.getMessages.mockResolvedValue([
      { from: "agent", text: "Which database?\nA) Postgres\nB) SQLite", at: 1 },
    ]);
    await watcher.poll("u1");

    const update = subscriber.onAgentUpdate.mock.calls[0][0];
    expect(update.state).toBe("waiting_for_user");
    expect(update.card.data).toMatchObject({ state: "waiting_for_user" });
    expect(update.note).toContain("Grok has a question with 2 options");
    expect(update.note).toContain("read_grok_message");
    expect(
      reader.lastDilemma({ sessionId: "conv", userId: "u1" }, "bc-dark")
        ?.options,
    ).toHaveLength(2);
  });

  it("does not mistake a numbered summary without a question mark for a dilemma", async () => {
    watcher.subscribe(subscriber);
    await flush();

    agent.listSessions.mockResolvedValue([session("finished")]);
    agent.getMessages.mockResolvedValue([
      {
        from: "agent",
        text: "Here is what I changed:\n1. Updated auth.\n2. Added tests.",
        at: 1,
      },
    ]);
    await watcher.poll("u1");

    const update = subscriber.onAgentUpdate.mock.calls[0][0];
    expect(update.state).toBe("finished");
    expect(update.note).not.toContain("has a question");
  });

  it("polls on an interval only while someone is subscribed", async () => {
    const unsubscribe = watcher.subscribe(subscriber);
    await flush();
    jest.advanceTimersByTime(20000);
    await flush();
    expect(agent.listSessions).toHaveBeenCalledTimes(2);

    unsubscribe();
    jest.advanceTimersByTime(60000);
    await flush();
    expect(agent.listSessions).toHaveBeenCalledTimes(2);
  });

  it("does nothing when Grok is disabled", () => {
    agent.isConfigured.mockReturnValue(false);
    watcher.subscribe(subscriber);
    expect(agent.listSessions).not.toHaveBeenCalled();
  });

  it("discards a poll that finishes after the last client left", async () => {
    let resolveList!: (s: AgentSession[]) => void;
    agent.listSessions.mockImplementation(
      () => new Promise((resolve) => (resolveList = resolve)),
    );
    const unsubscribe = watcher.subscribe(subscriber);
    unsubscribe();
    resolveList([session("working")]);
    await flush();

    agent.listSessions.mockResolvedValue([session("finished")]);
    const late = { sessionId: "late", userId: "u1", onAgentUpdate: jest.fn() };
    watcher.subscribe(late);
    await flush();
    expect(late.onAgentUpdate).not.toHaveBeenCalled();
  });

  it("swallows polling errors", async () => {
    agent.listSessions.mockRejectedValue(new Error("Grok is down"));
    await expect(watcher.poll("u1")).resolves.toBeUndefined();
  });

  it("polls each user's Grok sessions with that user's credentials", async () => {
    watcher.subscribe(subscriber);
    watcher.subscribe({
      sessionId: "conv-2",
      userId: "u2",
      onAgentUpdate: jest.fn(),
    });
    await flush();
    const users = agent.listSessions.mock.calls.map(([userId]) => userId);
    expect(users).toEqual(expect.arrayContaining(["u1", "u2"]));
  });

  it("stops adding users at GROK_MAX_WATCHED_USERS", async () => {
    config.getGrokMaxWatchedUsers.mockReturnValue(1);
    watcher.subscribe(subscriber);
    watcher.subscribe({
      sessionId: "conv-2",
      userId: "u2",
      onAgentUpdate: jest.fn(),
    });
    await flush();
    const users = agent.listSessions.mock.calls.map(([userId]) => userId);
    expect(users).toEqual(["u1"]);
  });
});

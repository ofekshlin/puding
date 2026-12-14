import { ConfigService } from "../../config/config.service";
import { AgentSession, CodingAgentService } from "../coding-agent.interface";
import { DilemmaParser } from "../dilemma-parser.service";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import { GetGrokSessionTool } from "./get-grok-session.tool";
import { ListGrokSessionsTool } from "./list-grok-sessions.tool";
import { MessageGrokSessionTool } from "./message-grok-session.tool";
import { StartGrokSessionTool } from "./start-grok-session.tool";
import { StopGrokSessionTool } from "./stop-grok-session.tool";

function session(
  id: string,
  title: string,
  state: AgentSession["state"] = "working",
): AgentSession {
  return {
    id,
    title,
    state,
    url: `https://build.grok.com/agents/${id}`,
    tags: [],
    pullRequests: [],
    updatedAt: 0,
  };
}

describe("Grok tools", () => {
  const ctx = { sessionId: "conv-1", userId: "u1" };
  const darkMode = session("bc-dark", "Add dark mode toggle");

  let agent: jest.Mocked<CodingAgentService>;
  let resolver: SessionResolver;
  let dilemmas: DilemmaParser;
  let config: jest.Mocked<ConfigService>;

  beforeEach(() => {
    agent = {
      isConfigured: jest.fn().mockReturnValue(true),
      startSession: jest.fn().mockResolvedValue(darkMode),
      listSessions: jest.fn().mockResolvedValue([darkMode]),
      getSession: jest.fn().mockResolvedValue(darkMode),
      getMessages: jest.fn().mockResolvedValue([]),
      sendMessage: jest.fn().mockResolvedValue(darkMode),
      stopSession: jest.fn().mockResolvedValue(undefined),
    } as any;
    resolver = new SessionResolver(agent);
    dilemmas = new DilemmaParser();
    config = {
      getGrokDefaultRepo: jest.fn().mockReturnValue("ofekshlin/puding"),
    } as any;
  });

  it("declares names matching declarations and shares server instructions", () => {
    const tools = [
      new StartGrokSessionTool(agent, resolver, config),
      new ListGrokSessionsTool(agent, resolver),
      new GetGrokSessionTool(agent, resolver, dilemmas),
      new MessageGrokSessionTool(agent, resolver),
      new StopGrokSessionTool(agent, resolver),
    ];
    for (const tool of tools) {
      expect(tool.declaration.name).toBe(tool.name);
      expect(tool.requires).toBe("grok");
      expect(tool.instructions).toBe(GROK_TOOL_INSTRUCTIONS);
    }
  });

  describe("start_grok_session", () => {
    let tool: StartGrokSessionTool;
    beforeEach(() => {
      tool = new StartGrokSessionTool(agent, resolver, config);
    });

    it("only reads back when not confirmed", async () => {
      const { output } = await tool.execute(
        { task: "Add dark mode toggle", confirmed: false },
        ctx,
      );
      expect(output).toMatchObject({
        status: "needs_confirmation",
        readBack:
          'Start a Grok plan session on ofekshlin/puding: "Add dark mode toggle"?',
      });
      expect(agent.startSession).not.toHaveBeenCalled();
    });

    it("treats a missing confirmed flag as not confirmed", async () => {
      await tool.execute({ task: "x", intent: "build" } as any, ctx);
      expect(agent.startSession).not.toHaveBeenCalled();
    });

    it("starts the session once confirmed and focuses it", async () => {
      const { output } = await tool.execute(
        {
          task: "Add dark mode toggle",
          intent: "build",
          repo: "site",
          model: "grok-4.7",
          confirmed: true,
        },
        ctx,
      );
      expect(agent.startSession).toHaveBeenCalledWith("u1", {
        task: "Add dark mode toggle",
        intent: "build",
        repo: "site",
        model: "grok-4.7",
      });
      expect(output).toMatchObject({ status: "started", intent: "build" });
      expect(await resolver.resolve(ctx, "it")).toMatchObject({
        status: "resolved",
        session: darkMode,
      });
    });
  });

  it("list_grok_sessions filters, numbers rows and remembers them for ordinals", async () => {
    const waiting = session("bc-w", "Fix login", "waiting_for_user");
    const done = session("bc-f", "Old task", "finished");
    agent.listSessions.mockResolvedValue([waiting, darkMode, done]);
    const tool = new ListGrokSessionsTool(agent, resolver);

    const { output } = await tool.execute({ filter: "needs_me" }, ctx);
    expect(output.sessions).toEqual([
      { index: 1, title: "Fix login", state: "waiting for you", prCount: 0 },
    ]);

    const active = await tool.execute({}, ctx);
    expect(active.output.sessions.map((s: any) => s.title)).toEqual([
      "Fix login",
      "Add dark mode toggle",
    ]);
    expect(await resolver.resolve(ctx, "the second one")).toMatchObject({
      session: darkMode,
    });
  });

  it("get_grok_session summarises Grok's latest message without code or links", async () => {
    agent.getSession.mockResolvedValue(
      session("bc-dark", "Add dark mode toggle", "waiting_for_user"),
    );
    agent.getMessages.mockResolvedValue([
      { from: "user", text: "Plan it", at: 1 },
      {
        from: "agent",
        text: "## Plan\nI'll add **CSS variables** in [globals](https://x.y).\n```css\n:root{}\n```\nShould I persist the choice?",
        at: 2,
      },
    ]);
    const tool = new GetGrokSessionTool(agent, resolver, dilemmas);

    const { output } = await tool.execute({ session: "bc-dark" }, ctx);
    expect(output).toMatchObject({
      title: "Add dark mode toggle",
      state: "waiting for you",
      hasQuestion: true,
      spokenSummary:
        "Plan I'll add CSS variables in globals. Should I persist the choice?",
    });
  });

  it("returns ambiguity to Gemini instead of acting", async () => {
    agent.listSessions.mockResolvedValue([
      session("bc-1", "Fix the login bug"),
      session("bc-2", "Redesign the login page"),
    ]);
    const tool = new MessageGrokSessionTool(agent, resolver);

    const { output } = await tool.execute(
      { session: "the login one", message: "go ahead" },
      ctx,
    );
    expect(output).toMatchObject({
      status: "ambiguous",
      candidates: ["Fix the login bug", "Redesign the login page"],
    });
    expect(agent.sendMessage).not.toHaveBeenCalled();
  });

  it("message_grok_session sends the message to the resolved session", async () => {
    resolver.setFocus(ctx, darkMode);
    const tool = new MessageGrokSessionTool(agent, resolver);
    const { output } = await tool.execute(
      { session: "it", message: "Go ahead, but skip the settings page" },
      ctx,
    );
    expect(agent.sendMessage).toHaveBeenCalledWith(
      "u1",
      "bc-dark",
      "Go ahead, but skip the settings page",
    );
    expect(output).toMatchObject({ status: "sent" });
  });

  it("stop_grok_session needs confirmation before archiving", async () => {
    const tool = new StopGrokSessionTool(agent, resolver);

    const first = await tool.execute({ session: "bc-dark" }, ctx);
    expect(first.output).toMatchObject({
      status: "needs_confirmation",
      readBack: `Stop and archive the Grok session "Add dark mode toggle"?`,
    });
    expect(agent.stopSession).not.toHaveBeenCalled();

    const second = await tool.execute(
      { session: "bc-dark", confirmed: true },
      ctx,
    );
    expect(agent.stopSession).toHaveBeenCalledWith("u1", "bc-dark");
    expect(second.output).toEqual({
      status: "stopped",
      title: "Add dark mode toggle",
    });
  });
});

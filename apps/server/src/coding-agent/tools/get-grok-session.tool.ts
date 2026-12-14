import { Inject, Injectable } from "@nestjs/common";
import {
  GeminiTool,
  ToolContext,
  requireUserId,
} from "../../gemini/gemini-tool.interface";
import { AgentSession, CodingAgentService } from "../coding-agent.interface";
import { DilemmaParser } from "../dilemma-parser.service";
import { sessionCard } from "../grok-card";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import {
  SESSION_ARG,
  spokenState,
  unresolvedOutput,
} from "./grok-tool.helpers";

const SUMMARY_MAX_CHARS = 240;

@Injectable()
export class GetGrokSessionTool extends GeminiTool {
  readonly name = "get_grok_session";
  readonly requires = "grok" as const;
  readonly instructions = GROK_TOOL_INSTRUCTIONS;

  readonly declaration = {
    name: this.name,
    description:
      "Gets a quick status of one Grok session: its state, pull requests, and a one-line summary of Grok's latest message.",
    parameters: {
      type: "OBJECT",
      properties: { session: SESSION_ARG },
      required: ["session"],
    },
  };

  constructor(
    @Inject(CodingAgentService)
    private readonly codingAgent: CodingAgentService,
    @Inject(SessionResolver) private readonly resolver: SessionResolver,
    @Inject(DilemmaParser) private readonly dilemmas: DilemmaParser,
  ) {
    super();
  }

  async execute(args: { session?: string }, context?: ToolContext) {
    const result = await this.resolver.resolve(context, args.session);
    if (result.status !== "resolved") {
      return { output: unresolvedOutput(result) };
    }

    const session = result.session;
    const messages = await this.codingAgent.getMessages(
      requireUserId(context),
      session.id,
      {
        last: 10,
      },
    );
    const latest = [...messages].reverse().find((m) => m.from === "agent");
    const parsedDilemma =
      latest &&
      (session.state === "waiting_for_user" || session.state === "finished")
        ? this.dilemmas.parse(latest.text)
        : undefined;
    const hasDilemma = Boolean(
      parsedDilemma &&
        (session.state === "waiting_for_user" ||
          parsedDilemma.question.includes("?")),
    );
    const effectiveSession: AgentSession = hasDilemma
      ? { ...session, state: "waiting_for_user" }
      : session;
    const waiting =
      effectiveSession.state === "waiting_for_user" ||
      effectiveSession.state === "waiting_for_approval";

    return {
      clientIntegration: sessionCard(effectiveSession, latest?.text),
      output: {
        title: effectiveSession.title,
        state: spokenState(effectiveSession),
        pullRequests: effectiveSession.pullRequests.map((pr) => ({
          state: pr.state ?? "unknown",
        })),
        spokenSummary: latest
          ? GetGrokSessionTool.summarize(latest.text)
          : "Grok hasn't said anything yet.",
        hasQuestion: Boolean(hasDilemma || (waiting && latest?.text.includes("?"))),
      },
    };
  }

  /**
   * First sentence or two of a Markdown message, without code, links or markup.
   */
  public static summarize(markdown: string): string {
    const plain = markdown
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^\s*(#+|[-*+]|\d+\.|>)\s*/gm, "")
      .replace(/[*_~|]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (plain.length <= SUMMARY_MAX_CHARS) return plain;
    const cut = plain.slice(0, SUMMARY_MAX_CHARS);
    const sentenceEnd = Math.max(
      cut.lastIndexOf(". "),
      cut.lastIndexOf("? "),
      cut.lastIndexOf("! "),
    );
    return sentenceEnd > 40
      ? cut.slice(0, sentenceEnd + 1)
      : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
  }
}

import { Inject, Injectable } from "@nestjs/common";
import {
  GeminiTool,
  ToolContext,
  requireUserId,
} from "../../gemini/gemini-tool.interface";
import { CodingAgentService } from "../coding-agent.interface";
import { sessionCard } from "../grok-card";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import {
  SESSION_ARG,
  spokenState,
  unresolvedOutput,
} from "./grok-tool.helpers";

@Injectable()
export class MessageGrokSessionTool extends GeminiTool {
  readonly name = "message_grok_session";
  readonly requires = "grok" as const;
  readonly instructions = GROK_TOOL_INSTRUCTIONS;

  readonly declaration = {
    name: this.name,
    description:
      "Sends a message to a Grok session: approving a plan ('go ahead'), answering, or steering an active run. Starts a follow-up run if the agent is idle.",
    parameters: {
      type: "OBJECT",
      properties: {
        session: SESSION_ARG,
        message: {
          type: "STRING",
          description:
            "The message for Grok, keeping every detail and condition the user gave.",
        },
      },
      required: ["session", "message"],
    },
  };

  constructor(
    @Inject(CodingAgentService)
    private readonly codingAgent: CodingAgentService,
    @Inject(SessionResolver) private readonly resolver: SessionResolver,
  ) {
    super();
  }

  async execute(
    args: { session?: string; message: string },
    context?: ToolContext,
  ) {
    const result = await this.resolver.resolve(context, args.session);
    if (result.status !== "resolved") {
      return { output: unresolvedOutput(result) };
    }

    const updated = await this.codingAgent.sendMessage(
      requireUserId(context),
      result.session.id,
      args.message,
    );
    return {
      clientIntegration: sessionCard(updated),
      output: {
        status: "sent",
        title: updated.title,
        state: spokenState(updated),
      },
    };
  }
}

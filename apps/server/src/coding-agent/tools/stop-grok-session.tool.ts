import { Inject, Injectable } from "@nestjs/common";
import {
  GeminiTool,
  ToolContext,
  requireUserId,
} from "../../gemini/gemini-tool.interface";
import { CodingAgentService } from "../coding-agent.interface";
import { grokCard, sessionCard } from "../grok-card";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import { SESSION_ARG, unresolvedOutput } from "./grok-tool.helpers";

@Injectable()
export class StopGrokSessionTool extends GeminiTool {
  readonly name = "stop_grok_session";
  readonly requires = "grok" as const;
  readonly instructions = GROK_TOOL_INSTRUCTIONS;

  readonly declaration = {
    name: this.name,
    description:
      "Cancels any active run and archives a Grok session. Call first with confirmed=false to get a read-back, read it to the user, and call again with confirmed=true only after they agree.",
    parameters: {
      type: "OBJECT",
      properties: {
        session: SESSION_ARG,
        confirmed: {
          type: "BOOLEAN",
          description:
            "true only after the user explicitly agreed to the read-back.",
        },
      },
      required: ["session", "confirmed"],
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
    args: { session?: string; confirmed?: boolean },
    context?: ToolContext,
  ) {
    const result = await this.resolver.resolve(context, args.session);
    if (result.status !== "resolved") {
      return { output: unresolvedOutput(result) };
    }
    const { session } = result;

    if (args.confirmed !== true) {
      const readBack = `Stop and archive the Grok session "${session.title}"?`;
      return {
        clientIntegration: grokCard({
          kind: "confirm",
          action: "stop",
          readBack,
        }),
        output: {
          status: "needs_confirmation",
          readBack,
          instruction:
            "Read this back and call again with confirmed=true only after the user says yes.",
        },
      };
    }

    await this.codingAgent.stopSession(requireUserId(context), session.id);
    return {
      clientIntegration: sessionCard({
        ...session,
        state: "stopped",
        stateReason: undefined,
      }),
      output: { status: "stopped", title: session.title },
    };
  }
}

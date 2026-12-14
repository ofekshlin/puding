import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "../../config/config.service";
import {
  GeminiTool,
  ToolContext,
  requireUserId,
} from "../../gemini/gemini-tool.interface";
import { AgentIntent, CodingAgentService } from "../coding-agent.interface";
import { grokCard, sessionCard } from "../grok-card";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import { spokenState } from "./grok-tool.helpers";

@Injectable()
export class StartGrokSessionTool extends GeminiTool {
  readonly name = "start_grok_session";
  readonly requires = "grok" as const;
  readonly instructions = GROK_TOOL_INSTRUCTIONS;

  readonly declaration = {
    name: this.name,
    description:
      "Starts a new Grok Build Cloud Agent session. Call first with confirmed=false to get a read-back, read it to the user, and call again with confirmed=true only after they agree. Starting a session uses Grok Build credits.",
    parameters: {
      type: "OBJECT",
      properties: {
        task: {
          type: "STRING",
          description:
            "What Grok should do, in the user's words, with every detail they gave.",
        },
        intent: {
          type: "STRING",
          enum: ["plan", "build"],
          description:
            "'plan' (default): Grok investigates and sends a plan, then waits for approval. 'build': Grok implements and opens a PR.",
        },
        repo: {
          type: "STRING",
          description:
            "Optional repository: a spoken alias like 'puding' or 'owner/name'. Omit for the default repo.",
        },
        model: {
          type: "STRING",
          description:
            "Optional Grok model override (e.g. 'grok-4.7'). Omit unless the user asks for a specific model.",
        },
        confirmed: {
          type: "BOOLEAN",
          description:
            "true only after the user explicitly agreed to the read-back.",
        },
      },
      required: ["task", "confirmed"],
    },
  };

  constructor(
    @Inject(CodingAgentService)
    private readonly codingAgent: CodingAgentService,
    @Inject(SessionResolver) private readonly resolver: SessionResolver,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {
    super();
  }

  async execute(
    args: {
      task: string;
      intent?: AgentIntent;
      repo?: string;
      model?: string;
      confirmed?: boolean;
    },
    context?: ToolContext,
  ) {
    const intent: AgentIntent = args.intent === "build" ? "build" : "plan";
    const task = (args.task ?? "").trim();
    const repoLabel =
      args.repo?.trim() ||
      this.configService.getGrokDefaultRepo() ||
      "the default repo";

    if (args.confirmed !== true) {
      const readBack = `Start a Grok ${intent} session on ${repoLabel}: "${task}"?`;
      return {
        clientIntegration: grokCard({
          kind: "confirm",
          action: "start",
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

    const session = await this.codingAgent.startSession(
      requireUserId(context),
      {
        task,
        intent,
        repo: args.repo,
        model: args.model,
      },
    );
    this.resolver.setFocus(context, session);

    return {
      clientIntegration: sessionCard(session),
      output: {
        status: "started",
        title: session.title,
        intent,
        state: spokenState(session),
      },
    };
  }
}

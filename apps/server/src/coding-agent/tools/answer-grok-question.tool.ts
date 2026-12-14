import { Inject, Injectable } from "@nestjs/common";
import {
  GeminiTool,
  ToolContext,
  requireUserId,
} from "../../gemini/gemini-tool.interface";
import { CodingAgentService } from "../coding-agent.interface";
import { DilemmaParser } from "../dilemma-parser.service";
import { sessionCard } from "../grok-card";
import { GROK_TOOL_INSTRUCTIONS } from "../grok-instructions";
import { SessionResolver } from "../session-resolver.service";
import { SpokenReader } from "../spoken-reader.service";
import {
  SESSION_ARG,
  spokenState,
  unresolvedOutput,
} from "./grok-tool.helpers";

@Injectable()
export class AnswerGrokQuestionTool extends GeminiTool {
  readonly name = "answer_grok_question";
  readonly requires = "grok" as const;
  readonly instructions = GROK_TOOL_INSTRUCTIONS;

  readonly declaration = {
    name: this.name,
    description:
      "Answers Grok's open question. Resolves the user's choice ('option two', 'B', 'the one you recommended') and sends Grok the full option text plus anything the user added.",
    parameters: {
      type: "OBJECT",
      properties: {
        session: SESSION_ARG,
        choice: {
          type: "STRING",
          description:
            "The chosen option as the user said it: a number, a letter, 'recommended', or words from the option. Omit for a free-form answer.",
        },
        extra: {
          type: "STRING",
          description:
            "Anything the user added or changed, in their words (e.g. 'and default to dark'), or the whole free-form answer.",
        },
      },
      required: ["session"],
    },
  };

  constructor(
    @Inject(CodingAgentService)
    private readonly codingAgent: CodingAgentService,
    @Inject(SessionResolver) private readonly resolver: SessionResolver,
    @Inject(SpokenReader) private readonly reader: SpokenReader,
    @Inject(DilemmaParser) private readonly dilemmas: DilemmaParser,
  ) {
    super();
  }

  async execute(
    args: { session?: string; choice?: string | number; extra?: string },
    context?: ToolContext,
  ) {
    const result = await this.resolver.resolve(context, args.session);
    if (result.status !== "resolved") {
      return { output: unresolvedOutput(result) };
    }
    const session = result.session;
    const extra = args.extra?.trim();
    const hasChoice =
      args.choice !== undefined && String(args.choice).trim() !== "";

    let reply: string;
    if (hasChoice) {
      const dilemma =
        this.reader.lastDilemma(context, session.id) ??
        (await this.latestDilemma(requireUserId(context), session.id));
      if (!dilemma) {
        return {
          output: {
            status: "no_question",
            message:
              "I couldn't find options in Grok's latest message. Send the answer as a free-form message instead.",
          },
        };
      }
      const option = this.dilemmas.resolveChoice(dilemma, args.choice!);
      if (!option) {
        return {
          output: {
            status: "unclear_choice",
            options: dilemma.options,
            instruction: "Ask the user which option they mean.",
          },
        };
      }
      reply = `Option ${option.label}: ${option.text}${extra ? `\n\n${extra}` : ""}`;
    } else if (extra) {
      reply = extra;
    } else {
      return {
        output: { status: "no_answer", message: "What should I tell Grok?" },
      };
    }

    const updated = await this.codingAgent.sendMessage(
      requireUserId(context),
      session.id,
      reply,
    );
    return {
      clientIntegration: sessionCard(updated),
      output: { status: "sent", sent: reply, state: spokenState(updated) },
    };
  }

  private async latestDilemma(userId: string, agentId: string) {
    const messages = await this.codingAgent.getMessages(userId, agentId, {
      last: 10,
    });
    const latest = [...messages].reverse().find((m) => m.from === "agent");
    return latest ? this.dilemmas.parse(latest.text) : undefined;
  }
}

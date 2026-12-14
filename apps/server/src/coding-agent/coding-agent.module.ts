import { Module } from "@nestjs/common";
import { ConfigModule } from "../config/config.module";
import { AgentWatcher } from "./agent-watcher.service";
import { CodingAgentService } from "./coding-agent.interface";
import { DilemmaParser } from "./dilemma-parser.service";
import { GrokAgentService } from "./grok-agent.service";
import { SessionResolver } from "./session-resolver.service";
import { SpokenReader } from "./spoken-reader.service";
import { AnswerGrokQuestionTool } from "./tools/answer-grok-question.tool";
import { GetGrokSessionTool } from "./tools/get-grok-session.tool";
import { ListGrokSessionsTool } from "./tools/list-grok-sessions.tool";
import { MessageGrokSessionTool } from "./tools/message-grok-session.tool";
import { ReadGrokMessageTool } from "./tools/read-grok-message.tool";
import { StartGrokSessionTool } from "./tools/start-grok-session.tool";
import { StopGrokSessionTool } from "./tools/stop-grok-session.tool";

const GROK_TOOLS = [
  StartGrokSessionTool,
  ListGrokSessionsTool,
  GetGrokSessionTool,
  MessageGrokSessionTool,
  StopGrokSessionTool,
  ReadGrokMessageTool,
  AnswerGrokQuestionTool,
];

@Module({
  imports: [ConfigModule],
  providers: [
    { provide: CodingAgentService, useClass: GrokAgentService },
    SessionResolver,
    SpokenReader,
    DilemmaParser,
    AgentWatcher,
    ...GROK_TOOLS,
  ],
  exports: [CodingAgentService, SessionResolver, AgentWatcher, ...GROK_TOOLS],
})
export class CodingAgentModule {}

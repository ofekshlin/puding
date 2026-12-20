import { Module } from "@nestjs/common";
import { GeminiService } from "./gemini.service";
import { SessionToolResolver } from "./session-tool-resolver";
import { LiveSessionService } from "../session/live-session.service";
import { SessionModule } from "../session/session.module";
import { NotionModule } from "../notion/notion.module";
import { ReadNotionPageTool } from "../notion/tools/read-notion-page.tool";
import { CreateNotionPageTool } from "../notion/tools/create-notion-page.tool";
import { WriteNotionPageTool } from "../notion/tools/write-notion-page.tool";
import { GeminiTool } from "./gemini-tool.interface";
import { SearchModule } from "../search/search.module";
import { SearchWebTool } from "../search/tools/search-web.tool";
import { SpotifyModule } from "../spotify/spotify.module";
import { SpotifyAuthService } from "../spotify/spotify-auth.service";
import { PlaySongTool } from "../spotify/tools/play-song.tool";
import { QueueSongTool } from "../spotify/tools/queue-song.tool";
import { AddSongToPlaylistTool } from "../spotify/tools/add-song-to-playlist.tool";
import { ConfigService } from "../config/config.service";
import { CodingAgentModule } from "../coding-agent/coding-agent.module";
import { CodingAgentService } from "../coding-agent/coding-agent.interface";
import { grokEnabled } from "../coding-agent/agent-watcher.service";
import { StartGrokSessionTool } from "../coding-agent/tools/start-grok-session.tool";
import { ListGrokSessionsTool } from "../coding-agent/tools/list-grok-sessions.tool";
import { GetGrokSessionTool } from "../coding-agent/tools/get-grok-session.tool";
import { MessageGrokSessionTool } from "../coding-agent/tools/message-grok-session.tool";
import { StopGrokSessionTool } from "../coding-agent/tools/stop-grok-session.tool";
import { ReadGrokMessageTool } from "../coding-agent/tools/read-grok-message.tool";
import { AnswerGrokQuestionTool } from "../coding-agent/tools/answer-grok-question.tool";

@Module({
  imports: [
    SessionModule,
    NotionModule,
    SearchModule,
    SpotifyModule,
    CodingAgentModule,
  ],
  providers: [
    SessionToolResolver,
    {
      provide: LiveSessionService,
      useClass: GeminiService,
    },
    {
      provide: "GEMINI_TOOLS",
      useFactory: (
        read: ReadNotionPageTool,
        create: CreateNotionPageTool,
        write: WriteNotionPageTool,
        search: SearchWebTool,
        spotifyAuth: SpotifyAuthService,
        play: PlaySongTool,
        queue: QueueSongTool,
        addToPlaylist: AddSongToPlaylistTool,
        config: ConfigService,
        codingAgent: CodingAgentService,
        startGrok: StartGrokSessionTool,
        listGrok: ListGrokSessionsTool,
        getGrok: GetGrokSessionTool,
        messageGrok: MessageGrokSessionTool,
        stopGrok: StopGrokSessionTool,
        readGrok: ReadGrokMessageTool,
        answerGrok: AnswerGrokQuestionTool,
      ): GeminiTool[] => [
        read,
        create,
        write,
        search,
        ...(spotifyAuth.isConfigured() ? [play, queue, addToPlaylist] : []),
        ...(grokEnabled(config, codingAgent)
          ? [
              startGrok,
              listGrok,
              getGrok,
              messageGrok,
              stopGrok,
              readGrok,
              answerGrok,
            ]
          : []),
      ],
      inject: [
        ReadNotionPageTool,
        CreateNotionPageTool,
        WriteNotionPageTool,
        SearchWebTool,
        SpotifyAuthService,
        PlaySongTool,
        QueueSongTool,
        AddSongToPlaylistTool,
        ConfigService,
        CodingAgentService,
        StartGrokSessionTool,
        ListGrokSessionsTool,
        GetGrokSessionTool,
        MessageGrokSessionTool,
        StopGrokSessionTool,
        ReadGrokMessageTool,
        AnswerGrokQuestionTool,
      ],
    },
  ],
  exports: [LiveSessionService],
})
export class GeminiModule {}

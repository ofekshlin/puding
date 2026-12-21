import { Global, Module } from "@nestjs/common";
import { ProfileEvents } from "./profile-events";
import { VoicePreviewService } from "./voice-preview.service";

@Global()
@Module({
  providers: [ProfileEvents, VoicePreviewService],
  exports: [ProfileEvents, VoicePreviewService],
})
export class ProfileModule {}

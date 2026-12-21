import { Global, Module } from "@nestjs/common";
import { ProfileEvents } from "./profile-events";

@Global()
@Module({
  providers: [ProfileEvents],
  exports: [ProfileEvents],
})
export class ProfileModule {}

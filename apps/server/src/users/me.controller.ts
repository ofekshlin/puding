import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Put,
  ServiceUnavailableException,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { AuthService } from "../auth/auth.service";
import { UserAccessEvents } from "../auth/user-access-events";
import { AllowPending, CurrentUser, UserGuard } from "../auth/user.guard";
import { SignupMode } from "../config/config.service";
import { CredentialStore } from "../credentials/credential-store";
import { ConnectionSummary } from "../credentials/credential.types";
import { ProfileEvents } from "../profile/profile-events";
import { VoicePreviewService } from "../profile/voice-preview.service";
import {
  ProfileOptionsResponse,
  UserProfile,
} from "../profile/profile.types";
import {
  getProfileOptions,
  resolveUserProfile,
  validateProfileUpdate,
} from "../profile/voice-catalog";
import { SignupPolicy } from "./signup-policy";
import { PudingUser, UserDirectory } from "./user-directory";

export const MAX_REQUEST_NOTE_LENGTH = 500;

export interface MeResponse extends PudingUser {
  profile: UserProfile;
  connections: ConnectionSummary[];
  signupMode: SignupMode;
  /** Admins only: access requests waiting for a decision. */
  pendingRequests?: number;
}

@Controller("me")
@UseGuards(UserGuard)
export class MeController {
  constructor(
    @Inject(CredentialStore) private readonly credentials: CredentialStore,
    @Inject(UserDirectory) private readonly users: UserDirectory,
    @Inject(SignupPolicy) private readonly policy: SignupPolicy,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(UserAccessEvents) private readonly events: UserAccessEvents,
    @Inject(ProfileEvents) private readonly profileEvents: ProfileEvents,
    @Inject(VoicePreviewService)
    private readonly voicePreview: VoicePreviewService,
  ) {}

  /** The signed-in user, their status, profile, and (once approved) their connections. */
  @Get()
  @AllowPending({ rejected: true })
  public async getMe(@CurrentUser() user: PudingUser): Promise<MeResponse> {
    const connections =
      user.status === "approved"
        ? await this.credentials.listConnected(user.id)
        : [];
    const me: MeResponse = {
      ...user,
      profile: resolveUserProfile(user.profile),
      connections,
      signupMode: this.policy.getMode(),
    };
    if (user.role === "admin" && user.status === "approved") {
      me.pendingRequests = (await this.users.list("pending")).length;
    }
    return me;
  }

  /** Curated voice and language options for the per-user profile form. */
  @Get("profile/options")
  public getProfileOptions(): ProfileOptionsResponse {
    return getProfileOptions();
  }

  /** Updates the user's fixed voice, default language, and optional personality prompt. */
  @Put("profile")
  public async updateProfile(
    @CurrentUser() user: PudingUser,
    @Body() body: unknown,
  ): Promise<UserProfile> {
    const validated = validateProfileUpdate(body);
    if (!validated.ok) {
      throw new BadRequestException({ reason: validated.reason });
    }
    const updated = await this.users.updateProfile(user.id, validated.value);
    if (!updated) {
      throw new ServiceUnavailableException({ reason: "no_database" });
    }
    this.auth.forget(user.id);
    this.profileEvents.changed(user.id);
    return resolveUserProfile(updated.profile);
  }

  @Post("profile/preview")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  public async previewProfile(
    @CurrentUser() user: PudingUser,
    @Body() body: unknown,
  ): Promise<StreamableFile> {
    const validated = validateProfileUpdate(body);
    if (!validated.ok) {
      throw new BadRequestException({ reason: validated.reason });
    }
    const wav = await this.voicePreview.synthesize(user.id, validated.value);
    return new StreamableFile(wav, { type: "audio/wav" });
  }

  /** A pending user asks an admin for access (only in `request` mode). */
  @Post("access-request")
  @AllowPending()
  public async requestAccess(
    @CurrentUser() user: PudingUser,
    @Body() body: { note?: unknown } | undefined,
  ): Promise<MeResponse> {
    if (this.policy.getMode() !== "request") {
      throw new ConflictException({ reason: "requests_closed" });
    }
    if (user.status !== "pending") {
      throw new ConflictException({ reason: "not_pending" });
    }
    const note =
      typeof body?.note === "string"
        ? body.note.trim().slice(0, MAX_REQUEST_NOTE_LENGTH) || null
        : null;
    const updated = await this.users.recordAccessRequest(user.id, note);
    if (!updated) {
      throw new ServiceUnavailableException({ reason: "no_database" });
    }
    this.auth.forget(updated.id);
    return {
      ...updated,
      profile: resolveUserProfile(updated.profile),
      connections: [],
      signupMode: this.policy.getMode(),
    };
  }

  /** Deletes the account and every connection; live sockets are told to sign out. */
  @Delete()
  @HttpCode(204)
  @AllowPending({ rejected: true })
  public async deleteMe(@CurrentUser() user: PudingUser): Promise<void> {
    const deleted = await this.users.delete(user.id);
    if (!deleted) {
      throw new ServiceUnavailableException({ reason: "no_database" });
    }
    this.auth.forget(user.id);
    this.events.deleted(user.id);
  }
}

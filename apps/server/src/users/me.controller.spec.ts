import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { AuthService } from "../auth/auth.service";
import { UserAccessEvents } from "../auth/user-access-events";
import { CredentialStore } from "../credentials/credential-store";
import { ProfileEvents } from "../profile/profile-events";
import { VoicePreviewService } from "../profile/voice-preview.service";
import {
  CURATED_LANGUAGES,
  CURATED_VOICES,
  DEFAULT_USER_PROFILE,
} from "../profile/voice-catalog";
import { LOCAL_USER } from "./env-user-directory";
import { MeController } from "./me.controller";
import { SignupPolicy } from "./signup-policy";
import { PudingUser, UserDirectory } from "./user-directory";

const PENDING: PudingUser = {
  id: "u1",
  email: "p@x.dev",
  role: "user",
  status: "pending",
};

describe("MeController", () => {
  const listConnected = jest
    .fn()
    .mockResolvedValue([
      { provider: "notion", kind: "static_token", source: "env", settings: {} },
    ]);
  const users = {
    list: jest.fn().mockResolvedValue([PENDING, PENDING]),
    recordAccessRequest: jest.fn(),
    updateProfile: jest.fn(),
    delete: jest.fn(),
  };
  const forget = jest.fn();
  const events = { deleted: jest.fn() } as unknown as UserAccessEvents & {
    deleted: jest.Mock;
  };
  const profileEvents = { changed: jest.fn() } as unknown as ProfileEvents & {
    changed: jest.Mock;
  };
  const voicePreview = {
    synthesize: jest.fn().mockResolvedValue(Buffer.from("RIFFtest")),
  } as unknown as VoicePreviewService & { synthesize: jest.Mock };
  let mode = "request";
  const controller = new MeController(
    { listConnected } as unknown as CredentialStore,
    users as unknown as UserDirectory,
    { getMode: () => mode } as unknown as SignupPolicy,
    { forget } as unknown as AuthService,
    events,
    profileEvents,
    voicePreview,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mode = "request";
  });

  it("returns an approved admin with connections and the pending count", async () => {
    expect(await controller.getMe({ ...LOCAL_USER })).toEqual({
      ...LOCAL_USER,
      connections: [expect.objectContaining({ provider: "notion" })],
      signupMode: "request",
      pendingRequests: 2,
    });
    expect(listConnected).toHaveBeenCalledWith("local");
    expect(users.list).toHaveBeenCalledWith("pending");
  });

  it("shows a pending user their status but no connections", async () => {
    const me = await controller.getMe(PENDING);
    expect(me).toMatchObject({ status: "pending", connections: [] });
    expect(me.pendingRequests).toBeUndefined();
    expect(listConnected).not.toHaveBeenCalled();
  });

  it("records a trimmed access request and drops the cached status", async () => {
    users.recordAccessRequest.mockResolvedValue({
      ...PENDING,
      requestNote: "Ofek's brother",
      requestedAt: "2026-10-22T00:00:00.000Z",
    });
    const me = await controller.requestAccess(PENDING, {
      note: "  Ofek's brother  ",
    });
    expect(users.recordAccessRequest).toHaveBeenCalledWith(
      "u1",
      "Ofek's brother",
    );
    expect(forget).toHaveBeenCalledWith("u1");
    expect(me).toMatchObject({ requestNote: "Ofek's brother" });
  });

  it("stores no note when it is missing or blank", async () => {
    users.recordAccessRequest.mockResolvedValue(PENDING);
    await controller.requestAccess(PENDING, undefined);
    await controller.requestAccess(PENDING, { note: "   " });
    expect(users.recordAccessRequest).toHaveBeenNthCalledWith(1, "u1", null);
    expect(users.recordAccessRequest).toHaveBeenNthCalledWith(2, "u1", null);
  });

  it("refuses requests outside request mode or from non-pending users", async () => {
    mode = "allowlist";
    await expect(controller.requestAccess(PENDING, {})).rejects.toThrow(
      ConflictException,
    );
    mode = "request";
    await expect(
      controller.requestAccess({ ...PENDING, status: "rejected" }, {}),
    ).rejects.toThrow(ConflictException);
    expect(users.recordAccessRequest).not.toHaveBeenCalled();
  });

  it("reports when there is no database to store the request", async () => {
    users.recordAccessRequest.mockResolvedValue(null);
    await expect(controller.requestAccess(PENDING, {})).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it("deletes the account, forgets its cached session and signs out live sockets", async () => {
    users.delete.mockResolvedValue(true);
    await controller.deleteMe(PENDING);
    expect(users.delete).toHaveBeenCalledWith("u1");
    expect(forget).toHaveBeenCalledWith("u1");
    expect(events.deleted).toHaveBeenCalledWith("u1");
  });

  it("returns curated profile options", () => {
    expect(controller.getProfileOptions()).toEqual({
      voices: CURATED_VOICES,
      languages: CURATED_LANGUAGES,
      defaults: DEFAULT_USER_PROFILE,
      maxPersonalityPromptLength: 500,
    });
  });

  it("updates the profile, drops cached auth, and notifies live sessions", async () => {
    const savedProfile = {
      voiceName: "Aoede",
      defaultLanguage: "he",
      personalityPrompt: "Keep replies warm.",
    };
    users.updateProfile.mockResolvedValue({
      ...LOCAL_USER,
      id: "u1",
      profile: savedProfile,
    });

    const result = await controller.updateProfile(
      { ...LOCAL_USER, id: "u1" },
      {
        voiceName: "Aoede",
        defaultLanguage: "he",
        personalityPrompt: "  Keep replies warm.  ",
      },
    );
    expect(result).toEqual(savedProfile);
    expect(users.updateProfile).toHaveBeenCalledWith("u1", savedProfile);
    expect(forget).toHaveBeenCalledWith("u1");
    expect(profileEvents.changed).toHaveBeenCalledWith("u1");
  });

  it("rejects invalid profile payloads with 400 and no-DB with 503", async () => {
    await expect(
      controller.updateProfile(LOCAL_USER, {
        voiceName: "FreeTextVoice",
        defaultLanguage: "en",
      }),
    ).rejects.toThrow(BadRequestException);
    expect(users.updateProfile).not.toHaveBeenCalled();

    users.updateProfile.mockResolvedValue(null);
    await expect(
      controller.updateProfile(LOCAL_USER, {
        voiceName: "Kore",
        defaultLanguage: "en",
        personalityPrompt: null,
      }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(profileEvents.changed).not.toHaveBeenCalled();
  });

  it("synthesizes a WAV preview for valid profile payloads and rejects invalid ones", async () => {
    await expect(
      controller.previewProfile(LOCAL_USER, {
        voiceName: "NotAVoice",
        defaultLanguage: "en",
      }),
    ).rejects.toThrow(BadRequestException);
    expect(voicePreview.synthesize).not.toHaveBeenCalled();

    const file = await controller.previewProfile(LOCAL_USER, {
      voiceName: "Aoede",
      defaultLanguage: "en",
      personalityPrompt: null,
    });
    expect(file).toBeInstanceOf(StreamableFile);
    expect(voicePreview.synthesize).toHaveBeenCalledWith(LOCAL_USER.id, {
      voiceName: "Aoede",
      defaultLanguage: "en",
      personalityPrompt: null,
    });
  });

  it("reports when there is no stored account to delete", async () => {
    users.delete.mockResolvedValue(false);
    await expect(controller.deleteMe(LOCAL_USER)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(events.deleted).not.toHaveBeenCalled();
  });
});
